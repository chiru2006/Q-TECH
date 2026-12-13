-- Q-Tech backend, part 2: helpers, the single API door, sign-in and customer accounts.
--
-- HOW A CALL WORKS
--   browser -> public.qt_api(method, token, args, client)
--     1. looks the method up in qt.methods (unknown method = 404)
--     2. checks the session token for that method's realm and role (401 / 403)
--     3. runs qt.m_<method>(me, args), where "me" is the signed-in person read from the DATABASE,
--        never taken from the browser
--   Errors come back as {"__err": {code, key, vars}} so the browser can show the right message.
--   A plain validation error rolls back everything the call did. A few errors (wrong password,
--   wrong code) must keep their side effects (the failure counter), so they are returned as values.

-- ---------------------------------------------------------------- small helpers
create or replace function qt.now_ms() returns bigint language sql stable as $$
  select (extract(epoch from coalesce(nullif(current_setting('qt.fake_now', true), '')::timestamptz, clock_timestamp())) * 1000)::bigint
$$;

-- "Today" is India time, so a branch day does not roll over at 5:30 in the morning.
create or replace function qt.local_ts(ms bigint) returns timestamp language sql immutable as $$
  select to_timestamp(ms / 1000.0) at time zone 'Asia/Kolkata'
$$;
create or replace function qt.ymd(ms bigint) returns text language sql immutable as $$
  select to_char(qt.local_ts(ms), 'YYYY-MM-DD')
$$;
create or replace function qt.today() returns text language sql stable as $$ select qt.ymd(qt.now_ms()) $$;
create or replace function qt.hm_now() returns text language sql stable as $$ select to_char(qt.local_ts(qt.now_ms()), 'HH24:MI') $$;
create or replace function qt.dow(d text) returns int language sql immutable as $$ select extract(dow from d::date)::int $$;

create or replace function qt.fail(p_code int, p_key text, p_vars jsonb default '{}'::jsonb) returns void language plpgsql as $$
begin
  raise exception 'QT|%|%|%', p_code, p_key, coalesce(p_vars, '{}'::jsonb)::text using errcode = 'P0001';
end $$;

create or replace function qt.err(p_code int, p_key text, p_vars jsonb default '{}'::jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object('__err', jsonb_build_object('code', p_code, 'key', p_key, 'vars', coalesce(p_vars, '{}'::jsonb)))
$$;

create or replace function qt.is_err(j jsonb) returns boolean language sql immutable as $$
  select j is not null and jsonb_typeof(j) = 'object' and j ? '__err'
$$;

create or replace function qt.uid() returns text language sql volatile as $$ select gen_random_uuid()::text $$;

create or replace function qt.sha(t text) returns text language sql immutable as $$
  select encode(extensions.digest(t, 'sha256'), 'hex')
$$;

-- Trim the three language texts; always returns {en, hi, kn}.
create or replace function qt.cl(x jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'en', btrim(coalesce(x->>'en', '')),
    'hi', btrim(coalesce(x->>'hi', '')),
    'kn', btrim(coalesce(x->>'kn', '')))
$$;

create or replace function qt.is_int(n numeric, lo numeric, hi numeric) returns boolean language sql immutable as $$
  select n is not null and n = trunc(n) and n >= lo and n <= hi
$$;

-- Safe number from JSON text (null when it is not a number).
create or replace function qt.num(t text) returns numeric language plpgsql immutable as $$
begin
  return t::numeric;
exception when others then
  return null;
end $$;

create or replace function qt.validate_email(e text) returns void language plpgsql as $$
begin
  if e is null or btrim(e) !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then perform qt.fail(422, 'err.email_invalid'); end if;
end $$;
create or replace function qt.validate_phone(p text) returns void language plpgsql as $$
begin
  if p is null or btrim(p) !~ '^\d{10}$' then perform qt.fail(422, 'err.phone_invalid'); end if;
end $$;
create or replace function qt.validate_password(p text) returns void language plpgsql as $$
begin
  if p is null or length(p) < 8 or p !~ '\d' then perform qt.fail(422, 'err.password_weak'); end if;
end $$;
create or replace function qt.validate_name(n text) returns void language plpgsql as $$
begin
  if n is null or length(btrim(n)) < 2 then perform qt.fail(422, 'err.name_required'); end if;
end $$;

-- How a person looks to the screens: no password, no counters.
create or replace function qt.user_json(u qt.users) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', u.id, 'name', u.name, 'email', u.email, 'phone', u.phone, 'role', u.role,
    'bankId', u.bank_id, 'branchId', u.branch_id))
$$;

-- The person for audit lines: id, name, email, role, bankId, branchId.
create or replace function qt.actor(me jsonb) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', me->>'id', 'name', me->>'name', 'email', me->>'email', 'role', me->>'role',
    'bankId', me->>'bankId', 'branchId', me->>'branchId'))
$$;

-- ---------------------------------------------------------------- audit and notices
-- extra may hold: targetId, targetName, detail, bankId, branchId. Office entries default to the actor's bank / branch.
create or replace function qt.log(actor jsonb, p_action text, extra jsonb default '{}'::jsonb) returns void language plpgsql as $$
begin
  insert into qt.audit(at, actor_id, actor_name, actor_email, actor_role, action, bank_id, branch_id, target_id, target_name, detail)
  values (
    qt.now_ms(),
    coalesce(actor->>'id', '-'), coalesce(actor->>'name', '-'), coalesce(actor->>'email', '-'), coalesce(actor->>'role', 'unknown'),
    p_action,
    coalesce(extra->>'bankId', actor->>'bankId'),
    coalesce(extra->>'branchId', actor->>'branchId'),
    extra->>'targetId',
    extra->'targetName',
    extra->'detail');
end $$;

-- A text message to a customer (SMS / email later). Shown in the demo inbox for now.
create or replace function qt.notify(p_user text, p_text jsonb) returns void language plpgsql as $$
declare u qt.users;
begin
  select * into u from qt.users where id = p_user;
  if not found then return; end if;
  insert into qt.inbox(user_id, to_email, text, purpose, sent_at) values (u.id, u.email, p_text, 'notice', qt.now_ms());
  delete from qt.inbox where user_id = u.id and id not in (select id from qt.inbox where user_id = u.id order by id desc limit 20);
end $$;

-- ---------------------------------------------------------------- one-time codes (real behaviour, demo delivery)
create or replace function qt.create_otp(p_email text, p_purpose text) returns jsonb language plpgsql as $$
declare
  b bytea := extensions.gen_random_bytes(4);
  code text := lpad(((get_byte(b,0)*16777216::bigint + get_byte(b,1)*65536 + get_byte(b,2)*256 + get_byte(b,3)) % 900000 + 100000)::text, 6, '0');
  t bigint := qt.now_ms();
  cl text := nullif(current_setting('qt.client', true), '');
begin
  delete from qt.otps where email = p_email and purpose = p_purpose;
  insert into qt.otps(email, purpose, code_hash, expires_at, sent_at, attempts)
  values (p_email, p_purpose, qt.sha(code || ':' || p_email), t + 300000, t, 0);
  -- Demo delivery: the code is shown in the inbox of the browser that asked for it.
  -- Before real use, send it by SMS / email instead and remove this line.
  insert into qt.inbox(client, to_email, code, purpose, sent_at) values (cl, p_email, code, p_purpose, t);
  if cl is not null then
    delete from qt.inbox where client = cl and id not in (select id from qt.inbox where client = cl order by id desc limit 20);
  end if;
  return jsonb_build_object('resendAfterSeconds', 30, 'expiresInSeconds', 300);
end $$;

-- Returns null when the code is right, or an error value (kept, so the attempt counter counts).
create or replace function qt.check_otp(p_email text, p_purpose text, p_code text) returns jsonb language plpgsql as $$
declare r qt.otps; left_n int;
begin
  select * into r from qt.otps where email = p_email and purpose = p_purpose for update;
  if not found then return qt.err(400, 'err.otp_none'); end if;
  if qt.now_ms() > r.expires_at then
    delete from qt.otps where email = p_email and purpose = p_purpose;
    return qt.err(400, 'err.otp_expired');
  end if;
  if r.attempts >= 3 then return qt.err(429, 'err.otp_locked'); end if;
  if r.code_hash <> qt.sha(btrim(p_code) || ':' || p_email) then
    update qt.otps set attempts = attempts + 1 where email = p_email and purpose = p_purpose;
    left_n := 3 - (r.attempts + 1);
    if left_n <= 0 then return qt.err(429, 'err.otp_locked'); end if;
    return qt.err(400, 'err.otp_wrong', jsonb_build_object('left', left_n));
  end if;
  delete from qt.otps where email = p_email and purpose = p_purpose;
  return null;
end $$;

-- ---------------------------------------------------------------- sessions
create or replace function qt.start_session(u qt.users, p_realm text, p_ttl_ms bigint) returns jsonb language plpgsql as $$
declare tok text := encode(extensions.gen_random_bytes(32), 'hex'); t bigint := qt.now_ms();
begin
  insert into qt.sessions(token_hash, user_id, realm, created_at, expires_at) values (qt.sha(tok), u.id, p_realm, t, t + p_ttl_ms);
  -- tidy: drop expired sessions of this person
  delete from qt.sessions where user_id = u.id and expires_at < t;
  if p_realm = 'customer' then
    return jsonb_build_object('token', tok, 'user', qt.user_json(u));
  end if;
  return jsonb_build_object('token', tok, 'user', qt.user_json(u), 'realm', p_realm, 'expiresAt', t + p_ttl_ms);
end $$;

-- Resolve a session token to the person ("me"), or an error value. Staff sessions end after 30 minutes idle.
create or replace function qt.auth(p_token text, p_realm text, p_roles text[]) returns jsonb language plpgsql as $$
declare
  s qt.sessions; u qt.users; t bigint := qt.now_ms();
  c_realm text; allowed text[];
begin
  if p_token is null or p_token = '' then return qt.err(401, 'err.not_logged_in'); end if;
  select * into s from qt.sessions where token_hash = qt.sha(p_token);
  if not found then return qt.err(401, 'err.not_logged_in'); end if;
  -- "console" = a method both consoles use (e.g. the audit log); the session's own console decides the roles.
  if p_realm = 'console' then
    if s.realm not in ('admin', 'staff') then return qt.err(401, 'err.not_logged_in'); end if;
    c_realm := s.realm;
  else
    c_realm := p_realm;
    if s.realm <> c_realm then return qt.err(401, 'err.not_logged_in'); end if;
  end if;
  select * into u from qt.users where id = s.user_id;
  if not found then
    delete from qt.sessions where token_hash = s.token_hash;
    return qt.err(401, 'err.not_logged_in');
  end if;
  if s.expires_at < t then
    delete from qt.sessions where token_hash = s.token_hash;
    if c_realm <> 'customer' then
      perform qt.log(qt.actor(qt.user_json(u)), 'auth.timeout', jsonb_build_object('detail', jsonb_build_object('realm', c_realm)));
      return qt.err(401, 'err.session_expired');
    end if;
    return qt.err(401, 'err.not_logged_in');
  end if;
  -- A customer-site session that is not a customer's (never issued by this backend) is refused like the offline version.
  if c_realm = 'customer' and u.role <> 'customer' then return qt.err(403, 'err.forbidden'); end if;
  allowed := case c_realm when 'customer' then array['customer'] when 'admin' then array['admin','superadmin'] else array['clerk','manager'] end;
  if not (u.role = any (allowed)) then
    delete from qt.sessions where token_hash = s.token_hash;
    return qt.err(401, 'err.not_logged_in');
  end if;
  if u.disabled then
    delete from qt.sessions where token_hash = s.token_hash;
    return qt.err(401, 'err.account_disabled');
  end if;
  if p_roles is not null and not (u.role = any (p_roles)) then return qt.err(403, 'err.forbidden'); end if;
  if c_realm <> 'customer' then
    update qt.sessions set expires_at = t + 1800000 where token_hash = s.token_hash;   -- 30 min idle timeout
  end if;
  return qt.user_json(u) || jsonb_build_object('sid', s.token_hash);
end $$;

-- ---------------------------------------------------------------- the one public door
create or replace function public.qt_api(
  method text,
  token  text  default null,
  args   jsonb default '{}'::jsonb,
  client text  default null
) returns jsonb
language plpgsql security definer set search_path = qt, extensions, public
as $$
declare
  pol qt.methods; me jsonb := null; res jsonb; msg text; vars_at int;
begin
  select * into pol from qt.methods where name = method;
  if not found then return qt.err(404, 'err.not_found'); end if;
  perform set_config('qt.client', coalesce(left(client, 64), ''), true);
  if pol.realm = 'any' then
    me := qt.auth(token, 'customer', null);
    if qt.is_err(me) then me := null; end if;
  elsif pol.realm <> 'public' then
    me := qt.auth(token, pol.realm, pol.roles);
    if qt.is_err(me) then return me; end if;
  end if;
  begin
    execute format('select qt.%I($1, $2)', 'm_' || method) into res using me, coalesce(args, '{}'::jsonb);
  exception when sqlstate 'P0001' then
    get stacked diagnostics msg = message_text;
    if msg like 'QT|%' then
      vars_at := length(split_part(msg, '|', 1)) + length(split_part(msg, '|', 2)) + length(split_part(msg, '|', 3)) + 4;
      return qt.err(split_part(msg, '|', 2)::int, split_part(msg, '|', 3), substr(msg, vars_at)::jsonb);
    end if;
    raise;
  end;
  return coalesce(res, 'null'::jsonb);
end $$;

revoke all on function public.qt_api(text, text, jsonb, text) from public;
grant execute on function public.qt_api(text, text, jsonb, text) to anon, authenticated;

create or replace function qt.reg(p_name text, p_realm text, p_roles text[] default null) returns void language sql as $$
  insert into qt.methods(name, realm, roles) values (p_name, p_realm, p_roles)
  on conflict (name) do update set realm = excluded.realm, roles = excluded.roles
$$;

-- ---------------------------------------------------------------- customer account
create or replace function qt.m_register(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  nm text := a->>'name'; em text := lower(btrim(coalesce(a->>'email', ''))); ph text := a->>'phone'; pw text := a->>'password';
  ex qt.users;
begin
  perform qt.validate_name(nm);
  perform qt.validate_email(a->>'email');
  perform qt.validate_phone(ph);
  perform qt.validate_password(pw);
  select * into ex from qt.users where email = em;
  if found and (ex.verified or ex.role <> 'customer') then perform qt.fail(409, 'err.email_taken'); end if;
  insert into qt.users(id, name, email, phone, role, password_hash, verified, created_at)
  values (coalesce(ex.id, qt.uid()), btrim(nm), em, btrim(ph), 'customer', extensions.crypt(pw, extensions.gen_salt('bf')), false, qt.now_ms())
  on conflict (email) do update set name = excluded.name, phone = excluded.phone, password_hash = excluded.password_hash,
    verified = false, failed_logins = 0, locked_until = 0;
  return qt.create_otp(em, 'register');
end $$;

create or replace function qt.m_resend_otp(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', ''))); pur text := a->>'purpose'; r qt.otps; wait_ms bigint;
begin
  if pur not in ('register', 'reset') then perform qt.fail(400, 'err.forbidden'); end if;
  select * into r from qt.otps where email = em and purpose = pur;
  if found then
    wait_ms := 30000 - (qt.now_ms() - r.sent_at);
    if wait_ms > 0 then perform qt.fail(429, 'err.otp_wait', jsonb_build_object('s', ceil(wait_ms / 1000.0)::int)); end if;
  end if;
  if not exists (select 1 from qt.users where email = em) then perform qt.fail(404, 'err.no_account'); end if;
  return qt.create_otp(em, pur);
end $$;

create or replace function qt.m_verify_register_otp(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', ''))); code text := coalesce(a->>'code', ''); e jsonb; u qt.users;
begin
  if btrim(code) !~ '^\d{6}$' then perform qt.fail(422, 'err.otp_format'); end if;
  e := qt.check_otp(em, 'register', code);
  if e is not null then return e; end if;
  select * into u from qt.users where email = em and role = 'customer';
  if not found then perform qt.fail(404, 'err.no_account'); end if;
  update qt.users set verified = true where id = u.id returning * into u;
  return qt.start_session(u, 'customer', 30::bigint * 86400000);
end $$;

create or replace function qt.m_login(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', ''))); u qt.users; t bigint := qt.now_ms();
begin
  perform qt.validate_email(a->>'email');
  select * into u from qt.users where email = em;
  -- The customer site never signs in staff or admin accounts.
  if not found or u.role <> 'customer' then return qt.err(401, 'err.invalid_credentials'); end if;
  if u.locked_until > t then return qt.err(429, 'err.locked', jsonb_build_object('m', ceil((u.locked_until - t) / 60000.0)::int)); end if;
  if u.password_hash <> extensions.crypt(coalesce(a->>'password', ''), u.password_hash) then
    if u.failed_logins + 1 >= 5 then
      update qt.users set failed_logins = 0, locked_until = t + 300000 where id = u.id;
      return qt.err(429, 'err.locked', jsonb_build_object('m', 5));
    end if;
    update qt.users set failed_logins = failed_logins + 1 where id = u.id;
    return qt.err(401, 'err.invalid_credentials');
  end if;
  if not u.verified then return qt.err(403, 'err.not_verified'); end if;
  update qt.users set failed_logins = 0 where id = u.id returning * into u;
  return qt.start_session(u, 'customer', 30::bigint * 86400000);
end $$;

create or replace function qt.m_logout(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  if me is not null then delete from qt.sessions where token_hash = me->>'sid'; end if;
  return null;
end $$;

create or replace function qt.m_request_password_reset(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', '')));
begin
  perform qt.validate_email(a->>'email');
  if not exists (select 1 from qt.users where email = em and role = 'customer') then perform qt.fail(404, 'err.no_account'); end if;
  return qt.create_otp(em, 'reset');
end $$;

create or replace function qt.m_reset_password(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', ''))); code text := coalesce(a->>'code', ''); e jsonb; u qt.users;
begin
  perform qt.validate_password(a->>'newPassword');
  if btrim(code) !~ '^\d{6}$' then perform qt.fail(422, 'err.otp_format'); end if;
  e := qt.check_otp(em, 'reset', code);
  if e is not null then return e; end if;
  select * into u from qt.users where email = em and role = 'customer';
  if not found then perform qt.fail(404, 'err.no_account'); end if;
  update qt.users set password_hash = extensions.crypt(a->>'newPassword', extensions.gen_salt('bf')), failed_logins = 0, locked_until = 0 where id = u.id;
  -- Everyone signed in with the old password is signed out.
  delete from qt.sessions where user_id = u.id;
  return null;
end $$;

create or replace function qt.m_get_profile(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare u qt.users;
begin
  select * into u from qt.users where id = me->>'id';
  if not found then perform qt.fail(401, 'err.not_logged_in'); end if;
  return qt.user_json(u);
end $$;

create or replace function qt.m_update_profile(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare u qt.users;
begin
  perform qt.validate_name(a->>'name');
  perform qt.validate_phone(a->>'phone');
  update qt.users set name = btrim(a->>'name'), phone = btrim(a->>'phone') where id = me->>'id' returning * into u;
  if not found then perform qt.fail(401, 'err.not_logged_in'); end if;
  return qt.user_json(u);
end $$;

-- ---------------------------------------------------------------- demo inbox
-- A browser sees the codes it asked for (by its own random client id) and, when a customer is signed in, their notices.
create or replace function qt.m_get_demo_inbox(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare cl text := nullif(current_setting('qt.client', true), '');
begin
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', i.id::text, 'to', i.to_email, 'code', i.code, 'text', i.text, 'purpose', i.purpose, 'sentAt', i.sent_at)) order by i.id desc)
    from (
      select * from qt.inbox
      where (cl is not null and client = cl) or (me is not null and user_id = me->>'id')
      order by id desc limit 20
    ) i), '[]'::jsonb);
end $$;

create or replace function qt.m_clear_demo_inbox(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare cl text := nullif(current_setting('qt.client', true), '');
begin
  delete from qt.inbox where (cl is not null and client = cl) or (me is not null and user_id = me->>'id');
  return null;
end $$;

-- ---------------------------------------------------------------- console (admin / staff) sign-in
-- Password first, then a code (second factor). Each console has its own session.
create or replace function qt.realm_roles(r text) returns text[] language sql immutable as $$
  select case r when 'admin' then array['admin','superadmin'] else array['clerk','manager'] end
$$;
create or replace function qt.otp_purpose(r text) returns text language sql immutable as $$
  select case r when 'admin' then 'admin-login' else 'staff-login' end
$$;

create or replace function qt.console_login(r text, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', ''))); u qt.users; t bigint := qt.now_ms();
begin
  perform qt.validate_email(a->>'email');
  select * into u from qt.users where email = em;
  -- Same answer for "no such account here" and "wrong password", so nobody can probe which emails are staff.
  if not found or not (u.role = any (qt.realm_roles(r))) then
    perform qt.log(jsonb_build_object('id', '-', 'name', '-', 'email', left(em, 100), 'role', 'unknown'), 'auth.login_failed',
      jsonb_build_object('detail', jsonb_build_object('reason', 'unknown_account', 'realm', r)));
    return qt.err(401, 'err.invalid_credentials');
  end if;
  if u.locked_until > t then return qt.err(429, 'err.locked', jsonb_build_object('m', ceil((u.locked_until - t) / 60000.0)::int)); end if;
  if u.password_hash <> extensions.crypt(coalesce(a->>'password', ''), u.password_hash) then
    if u.failed_logins + 1 >= 5 then
      update qt.users set failed_logins = 0, locked_until = t + 300000 where id = u.id;
      perform qt.log(qt.actor(qt.user_json(u)), 'auth.locked', jsonb_build_object('detail', jsonb_build_object('minutes', 5, 'realm', r)));
      return qt.err(429, 'err.locked', jsonb_build_object('m', 5));
    end if;
    update qt.users set failed_logins = failed_logins + 1 where id = u.id;
    perform qt.log(qt.actor(qt.user_json(u)), 'auth.login_failed', jsonb_build_object('detail', jsonb_build_object('reason', 'wrong_password', 'realm', r)));
    return qt.err(401, 'err.invalid_credentials');
  end if;
  if u.disabled then
    perform qt.log(qt.actor(qt.user_json(u)), 'auth.login_failed', jsonb_build_object('detail', jsonb_build_object('reason', 'disabled', 'realm', r)));
    return qt.err(403, 'err.account_disabled');
  end if;
  return jsonb_build_object('email', em, 'otp', qt.create_otp(em, qt.otp_purpose(r)));
end $$;

create or replace function qt.console_resend_otp(r text, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', ''))); rec qt.otps; wait_ms bigint;
begin
  select * into rec from qt.otps where email = em and purpose = qt.otp_purpose(r);
  if not found or qt.now_ms() > rec.expires_at then perform qt.fail(400, 'err.login_again'); end if;
  wait_ms := 30000 - (qt.now_ms() - rec.sent_at);
  if wait_ms > 0 then perform qt.fail(429, 'err.otp_wait', jsonb_build_object('s', ceil(wait_ms / 1000.0)::int)); end if;
  return qt.create_otp(em, qt.otp_purpose(r));
end $$;

create or replace function qt.console_verify_otp(r text, a jsonb) returns jsonb language plpgsql as $$
declare em text := lower(btrim(coalesce(a->>'email', ''))); code text := coalesce(a->>'code', ''); u qt.users; e jsonb; prev bigint;
begin
  if btrim(code) !~ '^\d{6}$' then perform qt.fail(422, 'err.otp_format'); end if;
  select * into u from qt.users where email = em and role = any (qt.realm_roles(r));
  if not found or u.disabled then perform qt.fail(400, 'err.login_again'); end if;
  e := qt.check_otp(em, qt.otp_purpose(r), code);
  if e is not null then
    if e->'__err'->>'key' in ('err.otp_none', 'err.otp_expired') then return qt.err(400, 'err.login_again'); end if;
    if e->'__err'->>'key' = 'err.otp_locked' then
      -- Stricter than customers: too many wrong codes throws the login away; start again with the password.
      delete from qt.otps where email = em and purpose = qt.otp_purpose(r);
      perform qt.log(qt.actor(qt.user_json(u)), 'auth.otp_failed', jsonb_build_object('detail', jsonb_build_object('realm', r)));
      return qt.err(429, 'err.admin_otp_locked');
    end if;
    return e;
  end if;
  update qt.users set failed_logins = 0 where id = u.id returning * into u;
  -- When this person last signed in (shown in the console, so they can spot a sign-in that was not theirs).
  prev := (select max(at) from qt.audit where actor_id = u.id and action = 'auth.login');
  perform qt.log(qt.actor(qt.user_json(u)), 'auth.login', jsonb_build_object('detail', jsonb_build_object('realm', r)));
  return qt.start_session(u, r, 1800000) || jsonb_build_object('lastLoginAt', prev);
end $$;

create or replace function qt.console_logout(r text, me jsonb) returns jsonb language plpgsql as $$
begin
  if me is not null then
    perform qt.log(qt.actor(me), 'auth.logout', jsonb_build_object('detail', jsonb_build_object('realm', r)));
    delete from qt.sessions where token_hash = me->>'sid';
  end if;
  return null;
end $$;

create or replace function qt.m_admin_login(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_login('admin', a) $$;
create or replace function qt.m_staff_login(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_login('staff', a) $$;
create or replace function qt.m_admin_resend_otp(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_resend_otp('admin', a) $$;
create or replace function qt.m_staff_resend_otp(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_resend_otp('staff', a) $$;
create or replace function qt.m_admin_verify_otp(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_verify_otp('admin', a) $$;
create or replace function qt.m_staff_verify_otp(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_verify_otp('staff', a) $$;
create or replace function qt.m_admin_logout(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_logout('admin', me) $$;
create or replace function qt.m_staff_logout(me jsonb, a jsonb) returns jsonb language sql as $$ select qt.console_logout('staff', me) $$;

do $$ begin perform qt.reg('register', 'public'); end $$;
do $$ begin perform qt.reg('resend_otp', 'public'); end $$;
do $$ begin perform qt.reg('verify_register_otp', 'public'); end $$;
do $$ begin perform qt.reg('login', 'public'); end $$;
do $$ begin perform qt.reg('logout', 'any'); end $$;
do $$ begin perform qt.reg('request_password_reset', 'public'); end $$;
do $$ begin perform qt.reg('reset_password', 'public'); end $$;
do $$ begin perform qt.reg('get_profile', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('update_profile', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('get_demo_inbox', 'any'); end $$;
do $$ begin perform qt.reg('clear_demo_inbox', 'any'); end $$;
do $$ begin perform qt.reg('admin_login', 'public'); end $$;
do $$ begin perform qt.reg('staff_login', 'public'); end $$;
do $$ begin perform qt.reg('admin_resend_otp', 'public'); end $$;
do $$ begin perform qt.reg('staff_resend_otp', 'public'); end $$;
do $$ begin perform qt.reg('admin_verify_otp', 'public'); end $$;
do $$ begin perform qt.reg('staff_verify_otp', 'public'); end $$;
do $$ begin perform qt.reg('admin_logout', 'admin', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('staff_logout', 'staff', array['clerk', 'manager']); end $$;
