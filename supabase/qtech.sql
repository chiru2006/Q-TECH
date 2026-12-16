-- Q-Tech: the whole backend in one file. Paste it into Supabase > SQL Editor and press Run.
-- Safe to run again on the same project (it updates functions and keeps your data).
-- Built from: 001_schema.sql, 002_core.sql, 003_catalog.sql, 004_booking.sql, 005_apps.sql, 006_office.sql, 007_seed.sql, 008_mail.sql, 009_secure.sql, 010_stage16.sql, 011_stage18.sql, 012_stage19.sql, 013_stage20.sql, 014_stage21.sql, 015_n8n_mail.sql

-- ======================== 001_schema.sql
-- Q-Tech backend, part 1: tables.
--
-- Everything lives in the private schema "qt", which the Supabase API does NOT expose.
-- The only door in is one function, public.qt_api(...) (part 2), which checks the session
-- and the role before it runs anything. The browser never reads or writes a table directly.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists qt;

-- Remove old grants so nothing here is reachable by the public API roles.
revoke all on schema qt from public;

create table if not exists qt.settings (
  key   text primary key,
  value jsonb not null
);

create table if not exists qt.banks (
  id        text primary key,
  name      jsonb not null,            -- {en, hi, kn}
  short     text  not null,
  sector    text  not null check (sector in ('public','private')),
  active    boolean not null default true,
  gold_rate jsonb,                     -- {perGram, at, by}
  features  jsonb not null default '{}'::jsonb,  -- {booking:false, ...}; a missing key means on
  sort      integer not null default 100           -- order in lists
);
alter table qt.banks add column if not exists sort integer not null default 100;

create table if not exists qt.branches (
  id      text primary key,
  bank_id text not null references qt.banks(id),
  name    jsonb not null,
  city    jsonb not null,
  address jsonb not null,
  active  boolean not null default true,
  hours   jsonb                        -- null = default hours
);
create index if not exists branches_bank on qt.branches(bank_id);

create table if not exists qt.services (
  id            text primary key,
  bank_id       text not null references qt.banks(id),
  prefix        text not null,
  name          jsonb not null,
  department    jsonb not null,
  description   jsonb not null,
  fee           integer not null default 0,
  processing_days integer not null default 1,
  avg_minutes   integer not null default 10,
  gold          boolean not null default false,
  active        boolean not null default false,
  documents     jsonb not null default '[]'::jsonb,
  doc_version   integer not null default 0,
  updated_at    bigint not null default 0,
  updated_by    text not null default 'Starter data'
);
create index if not exists services_bank on qt.services(bank_id);

create table if not exists qt.users (
  id            text primary key,
  name          text not null,
  email         text not null unique,
  phone         text not null,
  role          text not null check (role in ('customer','clerk','manager','admin','superadmin')),
  bank_id       text references qt.banks(id),
  branch_id     text references qt.branches(id),
  password_hash text not null,
  verified      boolean not null default false,
  failed_logins integer not null default 0,
  locked_until  bigint  not null default 0,
  disabled      boolean not null default false,
  created_at    bigint  not null default 0
);
create index if not exists users_branch on qt.users(branch_id);
create index if not exists users_bank on qt.users(bank_id);

-- A session is a random token the browser keeps; only its hash is stored here.
create table if not exists qt.sessions (
  token_hash text primary key,
  user_id    text not null references qt.users(id) on delete cascade,
  realm      text not null check (realm in ('customer','admin','staff')),
  created_at bigint not null,
  expires_at bigint not null
);
create index if not exists sessions_user on qt.sessions(user_id);

create table if not exists qt.otps (
  email      text not null,
  purpose    text not null,
  code_hash  text not null,
  expires_at bigint not null,
  sent_at    bigint not null,
  attempts   integer not null default 0,
  primary key (email, purpose)
);

-- Demo delivery: codes and notices appear on screen instead of SMS / email.
-- A row belongs to the browser that asked for it (client) and/or to a customer (user_id).
create table if not exists qt.inbox (
  id       bigserial primary key,
  client   text,
  user_id  text,
  to_email text not null,
  code     text,
  text     jsonb,
  purpose  text not null,
  sent_at  bigint not null
);
create index if not exists inbox_client on qt.inbox(client);
create index if not exists inbox_user on qt.inbox(user_id);

create table if not exists qt.bookings (
  id         text primary key,
  user_id    text not null references qt.users(id),
  service_id text not null references qt.services(id),
  branch_id  text not null references qt.branches(id),
  date       text not null,            -- YYYY-MM-DD (India time)
  time       text not null,            -- HH:MM
  number     text not null,
  status     text not null check (status in ('booked','cancelled','expired','served','no_show')),
  created_at bigint not null,
  called_counter integer,
  called_at      bigint,
  called_by      text,
  finished_at    bigint
);
-- One live booking per slot, and one live booking per customer. The database enforces both,
-- so two people pressing "Book" at the same moment cannot both win.
-- (Stage 16 replaces this index with bookings_slot_live2, which leaves walk-in tokens out; see 010_stage16.sql.)
do $$ begin if to_regclass('qt.bookings_slot_live2') is null then
  create unique index if not exists bookings_slot_live
    on qt.bookings(service_id, branch_id, date, time) where status = 'booked';
end if; end $$;
create unique index if not exists bookings_one_live_per_user
  on qt.bookings(user_id) where status = 'booked';
create index if not exists bookings_branch_date on qt.bookings(branch_id, date);
-- Stage 9: priority (emergency) queue, missed turns, repeat announcements.
alter table qt.bookings add column if not exists priority   jsonb;      -- {kind, by, at}
alter table qt.bookings add column if not exists skipped_at bigint;
alter table qt.bookings add column if not exists recalls    integer not null default 0;

-- Counters the staff closed for now. A pause lasts for the day it was set.
create table if not exists qt.counter_pauses (
  branch_id text not null references qt.branches(id),
  date      text not null,
  counter   integer not null,
  at        bigint not null,
  by_name   text not null,
  primary key (branch_id, date, counter)
);

-- An application is one row; "doc" holds everything the screens show (form, files, checks, history ...).
-- The columns beside it exist so lists and scope checks are fast.
create table if not exists qt.applications (
  id           text primary key,
  user_id      text not null references qt.users(id),
  service_id   text not null references qt.services(id),
  bank_id      text not null references qt.banks(id),
  branch_id    text not null references qt.branches(id),
  status       text not null,
  number       text unique,
  created_at   bigint not null,
  updated_at   bigint not null,
  submitted_at bigint,
  doc          jsonb not null
);
create index if not exists apps_user on qt.applications(user_id);
create index if not exists apps_branch on qt.applications(branch_id, status);
-- One open (not finished) application per customer per service.
create unique index if not exists apps_one_open
  on qt.applications(user_id, service_id) where status not in ('approved','rejected','withdrawn');

create table if not exists qt.files (
  app_id text not null references qt.applications(id) on delete cascade,
  doc_id text not null,
  mime   text not null,
  data   bytea not null,
  primary key (app_id, doc_id)
);

create table if not exists qt.audit (
  id          bigserial primary key,
  at          bigint not null,
  actor_id    text not null,
  actor_name  text not null,
  actor_email text not null,
  actor_role  text not null,
  action      text not null,
  bank_id     text,
  branch_id   text,
  target_id   text,
  target_name jsonb,
  detail      jsonb
);
-- Hash chain (part 9): each entry carries a fingerprint of the one before it.
alter table qt.audit add column if not exists prev_hash text;
alter table qt.audit add column if not exists hash text;
create index if not exists audit_bank on qt.audit(bank_id, at desc);
create index if not exists audit_branch on qt.audit(branch_id, at desc);

create sequence if not exists qt.app_seq;

-- Which function each API method runs, who may call it, and how it is authenticated.
-- realm: public (nobody signed in), any (signed in or not), customer, admin (admin console), staff (staff console),
--        console (either console; the roles decide).
create table if not exists qt.methods (
  name  text primary key,
  realm text not null check (realm in ('public','any','customer','admin','staff','console')),
  roles text[]            -- allowed roles inside the realm; null = any role of that realm
);

-- Lock every table: only the SECURITY DEFINER functions (owned by the schema owner) can touch them.
alter table qt.settings     enable row level security;
alter table qt.banks        enable row level security;
alter table qt.branches     enable row level security;
alter table qt.services     enable row level security;
alter table qt.users        enable row level security;
alter table qt.sessions     enable row level security;
alter table qt.otps         enable row level security;
alter table qt.inbox        enable row level security;
alter table qt.bookings     enable row level security;
alter table qt.applications enable row level security;
alter table qt.files        enable row level security;
alter table qt.audit        enable row level security;
alter table qt.methods      enable row level security;
alter table qt.counter_pauses enable row level security;

-- ======================== 002_core.sql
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

-- ======================== 003_catalog.sql
-- Q-Tech backend, part 3: banks, branches, services, opening hours (public lists and admin control).

-- ---------------------------------------------------------------- shapes the screens use
create or replace function qt.bank_json(b qt.banks) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', b.id, 'name', b.name, 'short', b.short, 'sector', b.sector, 'active', b.active, 'features', b.features)
    || case when b.gold_rate is null then '{}'::jsonb else jsonb_build_object('goldRate', b.gold_rate) end
$$;

create or replace function qt.branch_json(br qt.branches) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', br.id, 'bankId', br.bank_id, 'name', br.name, 'city', br.city, 'address', br.address, 'active', br.active)
    || case when br.hours is null then '{}'::jsonb else jsonb_build_object('hours', br.hours) end
$$;

create or replace function qt.service_json(s qt.services) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'id', s.id, 'bankId', s.bank_id, 'prefix', s.prefix, 'name', s.name, 'department', s.department,
    'description', s.description, 'fee', s.fee, 'processingDays', s.processing_days, 'avgMinutes', s.avg_minutes,
    'active', s.active, 'documents', s.documents, 'docVersion', s.doc_version, 'updatedAt', s.updated_at, 'updatedBy', s.updated_by)
    || case when s.gold then jsonb_build_object('gold', true) else '{}'::jsonb end
$$;

create or replace function qt.lname(x jsonb) returns jsonb language sql immutable as $$
  select coalesce(x, '{"en":"—","hi":"—","kn":"—"}'::jsonb)
$$;

-- ---------------------------------------------------------------- feature switches
-- On unless the bank admin turned it off.
create or replace function qt.feat(p_bank text, p_key text) returns boolean language sql stable as $$
  select coalesce((select (features->>p_key)::boolean from qt.banks where id = p_bank), true)
$$;
create or replace function qt.need_feature(p_bank text, p_key text) returns void language plpgsql as $$
begin
  if not qt.feat(p_bank, p_key) then perform qt.fail(409, 'err.feature_off.' || p_key); end if;
end $$;

-- What customers see: with the document check switched off, documents carry no check.
create or replace function qt.no_ai(docs jsonb) returns jsonb language sql immutable as $$
  select coalesce((select jsonb_agg(d - 'ai' order by o) from jsonb_array_elements(docs) with ordinality as x(d, o)), '[]'::jsonb)
$$;
create or replace function qt.as_offered(s qt.services) returns jsonb language sql stable as $$
  select case when qt.feat(s.bank_id, 'aiCheck') then qt.service_json(s)
              else qt.service_json(s) || jsonb_build_object('documents', qt.no_ai(s.documents)) end
$$;

-- ---------------------------------------------------------------- hours, slots and open days
create or replace function qt.default_hours() returns jsonb language sql immutable as $$
  select '{"open":"10:00","close":"17:00","breakFrom":"13:00","breakTo":"14:00","slotMinutes":15,"closedDays":[0],"holidays":[]}'::jsonb
$$;
create or replace function qt.hours_of(h jsonb) returns jsonb language sql immutable as $$
  select qt.default_hours() || coalesce(h, '{}'::jsonb)
$$;
create or replace function qt.mins(hm text) returns int language sql immutable as $$
  select substr(hm, 1, 2)::int * 60 + substr(hm, 4, 2)::int
$$;
create or replace function qt.hm(m int) returns text language sql immutable as $$
  select lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0')
$$;

-- The bookable times of a branch on any open day. One booking per service per slot.
create or replace function qt.slot_times(hraw jsonb) returns text[] language plpgsql immutable as $$
declare h jsonb := qt.hours_of(hraw); b0 int := -1; b1 int := -1; step int; m int; stop int; out text[] := '{}';
begin
  if coalesce(h->>'breakFrom', '') <> '' then b0 := qt.mins(h->>'breakFrom'); end if;
  if coalesce(h->>'breakTo', '') <> '' then b1 := qt.mins(h->>'breakTo'); end if;
  step := (h->>'slotMinutes')::int;
  m := qt.mins(h->>'open');
  stop := qt.mins(h->>'close');
  while m + step <= stop loop
    if not (m >= b0 and m < b1) then out := out || qt.hm(m); end if;
    m := m + step;
  end loop;
  return out;
end $$;

-- The next 7 days the branch is open (weekly closed days and holidays skipped).
create or replace function qt.bookable_dates(hraw jsonb) returns text[] language plpgsql stable as $$
declare h jsonb := qt.hours_of(hraw); d date := qt.today()::date; i int := 0; out text[] := '{}'; ymd text;
begin
  while i < 30 and coalesce(array_length(out, 1), 0) < 7 loop
    ymd := to_char(d + i, 'YYYY-MM-DD');
    if not (h->'closedDays' @> to_jsonb(extract(dow from d + i)::int))
       and not exists (select 1 from jsonb_array_elements(h->'holidays') x where x->>'date' = ymd) then
      out := out || ymd;
    end if;
    i := i + 1;
  end loop;
  return out;
end $$;

create or replace function qt.valid_ymd(t text) returns boolean language plpgsql immutable as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
  return to_char(t::date, 'YYYY-MM-DD') = t;
exception when others then
  return false;
end $$;

-- ---------------------------------------------------------------- lookups with the right "not found"
create or replace function qt.find_service(p_id text) returns qt.services language plpgsql as $$
declare s qt.services;
begin
  select * into s from qt.services where id = p_id;
  if not found then perform qt.fail(404, 'err.service_not_found'); end if;
  return s;
end $$;

create or replace function qt.bank_active(p_bank text) returns boolean language sql stable as $$
  select exists (select 1 from qt.banks where id = p_bank and active)
$$;

-- Customers may only use active services of an active bank (gold loans only while the bank offers them).
create or replace function qt.active_service(p_id text) returns qt.services language plpgsql as $$
declare s qt.services;
begin
  s := qt.find_service(p_id);
  if not s.active or not qt.bank_active(s.bank_id) or (s.gold and not qt.feat(s.bank_id, 'gold')) then
    perform qt.fail(404, 'err.service_not_found');
  end if;
  return s;
end $$;

-- The branch must be open and belong to the service's bank.
create or replace function qt.branch_for(s qt.services, p_branch text) returns qt.branches language plpgsql as $$
declare br qt.branches;
begin
  select * into br from qt.branches where id = p_branch;
  if not found or not br.active or br.bank_id <> s.bank_id then perform qt.fail(422, 'err.branch_invalid'); end if;
  return br;
end $$;

create or replace function qt.can_see_bank(me jsonb, p_bank text) returns boolean language sql immutable as $$
  select me->>'role' = 'superadmin' or me->>'bankId' = p_bank
$$;

-- ---------------------------------------------------------------- public lists
create or replace function qt.m_list_banks(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(qt.bank_json(b) order by b.sort, b.id), '[]'::jsonb) from qt.banks b where b.active
$$;

create or replace function qt.m_list_branches(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(qt.branch_json(br) order by br.name->>'en'), '[]'::jsonb)
  from qt.branches br where br.bank_id = a->>'bankId' and br.active
$$;

create or replace function qt.m_list_services(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare q text := lower(btrim(coalesce(a->>'q', '')));
begin
  return coalesce((
    select jsonb_agg(qt.as_offered(s) order by s.bank_id, s.name->>'en')
    from qt.services s join qt.banks b on b.id = s.bank_id
    where s.active and b.active and (not s.gold or qt.feat(s.bank_id, 'gold'))
      and (coalesce(a->>'bankId', '') = '' or s.bank_id = a->>'bankId')
      and (coalesce(a->>'department', '') = '' or s.department->>'en' = a->>'department')
      and (q = '' or exists (
        select 1 from jsonb_each_text(s.name || '{}') t where strpos(lower(t.value), q) > 0
        union all select 1 from jsonb_each_text(s.department) t where strpos(lower(t.value), q) > 0
        union all select 1 from jsonb_each_text(s.description) t where strpos(lower(t.value), q) > 0
        union all select 1 from jsonb_each_text(b.name) t where strpos(lower(t.value), q) > 0
        union all select 1 where strpos(lower(b.short), q) > 0))
  ), '[]'::jsonb);
end $$;

create or replace function qt.m_get_service(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  return qt.as_offered(qt.active_service(a->>'id'));
end $$;

create or replace function qt.m_get_gold_rate(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select (select gold_rate from qt.banks where id = a->>'bankId' and active)
$$;

-- Open days of a branch (or the default week when no branch is chosen yet).
create or replace function qt.m_get_bookable_dates(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare h jsonb := null;
begin
  if coalesce(a->>'branchId', '') <> '' then select hours into h from qt.branches where id = a->>'branchId'; end if;
  return to_jsonb(qt.bookable_dates(h));
end $$;

-- ---------------------------------------------------------------- services: admin (bank admin = own bank, super-admin = all)
create or replace function qt.my_service(p_id text, me jsonb) returns qt.services language plpgsql as $$
declare s qt.services;
begin
  select * into s from qt.services where id = p_id for update;
  -- Another bank's service looks missing.
  if not found or not qt.can_see_bank(me, s.bank_id) then perform qt.fail(404, 'err.service_not_found'); end if;
  return s;
end $$;

create or replace function qt.clean_service_input(i jsonb, self_id text, p_bank text) returns jsonb language plpgsql as $$
declare
  o jsonb;
  pfx text := upper(btrim(coalesce(i->>'prefix', '')));
  fee numeric := qt.num(i->>'fee'); pd numeric := qt.num(i->>'processingDays'); am numeric := qt.num(i->>'avgMinutes');
begin
  o := jsonb_build_object('prefix', pfx, 'name', qt.cl(i->'name'), 'department', qt.cl(i->'department'),
    'description', qt.cl(i->'description'), 'fee', fee, 'processingDays', pd, 'avgMinutes', am,
    'gold', coalesce((i->>'gold') = 'true', false));
  -- names and prefixes are unique within a bank
  if length(o->'name'->>'en') < 3 then perform qt.fail(422, 'err.svc_name_required', '{"field":"name"}'); end if;
  if exists (select 1 from qt.services where bank_id = p_bank and id is distinct from self_id and lower(name->>'en') = lower(o->'name'->>'en')) then
    perform qt.fail(409, 'err.svc_name_taken', '{"field":"name"}');
  end if;
  if length(o->'department'->>'en') < 3 then perform qt.fail(422, 'err.svc_dept_required', '{"field":"department"}'); end if;
  if length(o->'description'->>'en') < 10 then perform qt.fail(422, 'err.svc_desc_required', '{"field":"description"}'); end if;
  if pfx !~ '^[A-Z]{1,2}$' then perform qt.fail(422, 'err.svc_prefix_invalid', '{"field":"prefix"}'); end if;
  if exists (select 1 from qt.services where bank_id = p_bank and id is distinct from self_id and prefix = pfx) then
    perform qt.fail(409, 'err.svc_prefix_taken', jsonb_build_object('field', 'prefix', 'p', pfx));
  end if;
  if not qt.is_int(fee, 0, 100000) then perform qt.fail(422, 'err.svc_fee_invalid', '{"field":"fee"}'); end if;
  if not qt.is_int(pd, 1, 365) then perform qt.fail(422, 'err.svc_days_invalid', '{"field":"processingDays"}'); end if;
  if not qt.is_int(am, 1, 120) then perform qt.fail(422, 'err.svc_minutes_invalid', '{"field":"avgMinutes"}'); end if;
  return o;
end $$;

create or replace function qt.safe_id(x jsonb) returns boolean language sql immutable as $$
  select jsonb_typeof(x) = 'string' and (x #>> '{}') ~ '^[a-zA-Z0-9-]{1,64}$'
$$;

-- Check and tidy a document list before publishing. Errors name the row (n = 1-based).
create or replace function qt.clean_docs(docs jsonb) returns jsonb language plpgsql as $$
declare
  d jsonb; n int := 0; nm jsonb; id text; types jsonb; doc jsonb; out jsonb := '[]'::jsonb;
  ids text[] := '{}'; names text[] := '{}'; lbl jsonb; g record; first jsonb;
  ai_kinds text[] := array['pan','aadhaar','voter','passport','dl','photo','salary_slip','bank_statement','utility_bill',
                           'itr','form16','form60','admission','marksheet','property','gold_bill'];
begin
  if docs is null or jsonb_typeof(docs) <> 'array' then perform qt.fail(422, 'err.doc_invalid'); end if;
  if jsonb_array_length(docs) > 30 then perform qt.fail(422, 'err.doc_too_many'); end if;
  for d in select x from jsonb_array_elements(docs) x loop
    n := n + 1;
    nm := qt.cl(d->'name');
    if length(nm->>'en') < 2 then perform qt.fail(422, 'err.doc_name_required', jsonb_build_object('n', n)); end if;
    if lower(nm->>'en') = any (names) then perform qt.fail(422, 'err.doc_duplicate', jsonb_build_object('name', nm->>'en')); end if;
    names := names || lower(nm->>'en');
    select coalesce(jsonb_agg(k order by o), '[]'::jsonb) into types
      from unnest(array['pdf','jpg','png']) with ordinality as t(k, o)
      where jsonb_typeof(d->'types') = 'array' and d->'types' @> to_jsonb(k);
    if jsonb_array_length(types) = 0 then perform qt.fail(422, 'err.doc_types_required', jsonb_build_object('n', n)); end if;
    if qt.num(d->>'maxMb') is null or qt.num(d->>'maxMb') not in (1, 2, 5, 10, 20) then
      perform qt.fail(422, 'err.doc_size_invalid', jsonb_build_object('n', n));
    end if;
    id := case when qt.safe_id(d->'id') then d->>'id' else 'doc-' || left(qt.uid(), 8) end;
    while id = any (ids) loop id := 'doc-' || left(qt.uid(), 8); end loop;
    ids := ids || id;
    doc := jsonb_build_object('id', id, 'name', nm, 'instructions', qt.cl(d->'instructions'),
      'mandatory', coalesce((d->>'mandatory') = 'true', false), 'types', types, 'maxMb', qt.num(d->>'maxMb')::int);
    if jsonb_typeof(d->'ai') = 'object' and (d->'ai'->>'kind') = any (ai_kinds) and (d->'ai'->>'mode') in ('strict', 'advisory') then
      doc := doc || jsonb_build_object('ai', jsonb_build_object('kind', d->'ai'->>'kind', 'mode', d->'ai'->>'mode')
        || case when d->'ai'->'checkName' = 'false'::jsonb then '{"checkName":false}'::jsonb else '{}'::jsonb end);
    end if;
    if jsonb_typeof(d->'group') = 'object' then
      lbl := qt.cl(d->'group'->'label');
      if not qt.safe_id(d->'group'->'id') then perform qt.fail(422, 'err.doc_invalid'); end if;
      if length(lbl->>'en') < 2 then perform qt.fail(422, 'err.group_label_required', jsonb_build_object('n', n)); end if;
      doc := doc || jsonb_build_object('group', jsonb_build_object('id', d->'group'->>'id', 'label', lbl));
    end if;
    out := out || jsonb_build_array(doc);
  end loop;
  -- "Any one of" groups need at least 2 choices, one label and one mandatory setting.
  for g in
    select x->'group'->>'id' as gid, count(*) as c,
           count(distinct x->'mandatory') as m, count(distinct x->'group'->'label') as l
    from jsonb_array_elements(out) x where x ? 'group' group by 1
  loop
    select x into first from jsonb_array_elements(out) x where x->'group'->>'id' = g.gid limit 1;
    if g.c < 2 then perform qt.fail(422, 'err.group_too_small', jsonb_build_object('name', first->'group'->'label'->>'en')); end if;
    if g.m > 1 or g.l > 1 then perform qt.fail(422, 'err.group_mixed', jsonb_build_object('name', first->'group'->'label'->>'en')); end if;
  end loop;
  return out;
end $$;

create or replace function qt.m_admin_list_services(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(qt.service_json(s) || jsonb_build_object(
      'activeBookings', (select count(*) from qt.bookings b where b.service_id = s.id and b.status = 'booked'),
      'totalBookings', (select count(*) from qt.bookings b where b.service_id = s.id))
    order by s.bank_id, s.name->>'en'), '[]'::jsonb)
  from qt.services s where qt.can_see_bank(me, s.bank_id)
$$;

create or replace function qt.m_admin_get_service(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  return qt.service_json(qt.my_service(a->>'id', me));
end $$;

-- Service categories already used (in this bank, for a bank admin).
create or replace function qt.m_get_departments(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(d order by d->>'en'), '[]'::jsonb) from (
    select distinct on (department->>'en') department as d from qt.services
    where qt.can_see_bank(me, bank_id) order by department->>'en', id) x
$$;

-- A bank admin creates services for their own bank; the super-admin must say which bank.
create or replace function qt.m_create_service(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare bank text; c jsonb; slug text; s qt.services;
begin
  bank := case when me->>'role' = 'superadmin' then coalesce(a->>'bankId', '') else me->>'bankId' end;
  if not exists (select 1 from qt.banks where id = bank) then perform qt.fail(422, 'err.bank_required', '{"field":"bank"}'); end if;
  c := qt.clean_service_input(a->'input', null, bank);
  slug := left(regexp_replace(regexp_replace(lower(c->'name'->>'en'), '[^a-z0-9]+', '-', 'g'), '^-|-$', '', 'g'), 30);
  if slug = '' then slug := 'service'; end if;
  insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold,
                          active, documents, doc_version, updated_at, updated_by)
  values (bank || '-' || slug || '-' || left(qt.uid(), 6), bank, c->>'prefix', c->'name', c->'department', c->'description',
          (c->>'fee')::int, (c->>'processingDays')::int, (c->>'avgMinutes')::int, (c->>'gold')::boolean,
          false,          -- a new service starts as a draft; customers cannot see it until it is activated
          '[]'::jsonb, 0, -- 0 = no document list published yet
          qt.now_ms(), me->>'name')
  returning * into s;
  perform qt.log(qt.actor(me), 'service.create', jsonb_build_object('targetId', s.id, 'targetName', s.name, 'bankId', bank,
    'detail', jsonb_build_object('prefix', s.prefix)));
  return qt.service_json(s);
end $$;

create or replace function qt.m_update_service_details(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services; c jsonb; before jsonb; fields text[] := '{}'; k text;
begin
  s := qt.my_service(a->>'id', me);
  c := qt.clean_service_input(a->'input', s.id, s.bank_id);
  before := jsonb_build_object('prefix', s.prefix, 'name', s.name, 'department', s.department, 'description', s.description,
    'fee', s.fee, 'processingDays', s.processing_days, 'avgMinutes', s.avg_minutes, 'gold', s.gold);
  foreach k in array array['prefix','name','department','description','fee','processingDays','avgMinutes','gold'] loop
    if c->k is distinct from before->k then fields := fields || k; end if;
  end loop;
  if coalesce(array_length(fields, 1), 0) = 0 then return qt.service_json(s); end if;
  update qt.services set prefix = c->>'prefix', name = c->'name', department = c->'department', description = c->'description',
    fee = (c->>'fee')::int, processing_days = (c->>'processingDays')::int, avg_minutes = (c->>'avgMinutes')::int,
    gold = (c->>'gold')::boolean, updated_at = qt.now_ms(), updated_by = me->>'name'
  where id = s.id returning * into s;
  perform qt.log(qt.actor(me), 'service.update', jsonb_build_object('targetId', s.id, 'targetName', s.name, 'bankId', s.bank_id,
    'detail', jsonb_build_object('fields', array_to_string(fields, ', '))));
  return qt.service_json(s);
end $$;

-- Publish a new required-document list. baseVersion = the version the admin started from; if someone else
-- published meanwhile, this is refused (409) instead of silently overwriting their work.
create or replace function qt.m_update_service_documents(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services; c jsonb; added text; removed text; changed int; det jsonb; v_from int;
begin
  s := qt.my_service(a->>'id', me);
  if qt.num(a->>'baseVersion') is distinct from s.doc_version then
    perform qt.fail(409, 'err.version_conflict', jsonb_build_object('v', s.doc_version));
  end if;
  c := qt.clean_docs(a->'docs');
  if c = s.documents and s.doc_version > 0 then return qt.service_json(s); end if;   -- nothing changed
  select string_agg(n->'name'->>'en', ', ' order by o) into added from jsonb_array_elements(c) with ordinality x(n, o)
    where not exists (select 1 from jsonb_array_elements(s.documents) b where b->>'id' = n->>'id');
  select string_agg(b->'name'->>'en', ', ' order by o) into removed from jsonb_array_elements(s.documents) with ordinality x(b, o)
    where not exists (select 1 from jsonb_array_elements(c) n where n->>'id' = b->>'id');
  select count(*) into changed from jsonb_array_elements(c) n join jsonb_array_elements(s.documents) b on b->>'id' = n->>'id' where b <> n;
  v_from := s.doc_version;
  update qt.services set documents = c, doc_version = v_from + 1, updated_at = qt.now_ms(), updated_by = me->>'name'
  where id = s.id returning * into s;
  det := jsonb_build_object('from', v_from, 'to', s.doc_version, 'count', jsonb_array_length(c));
  if added is not null then det := det || jsonb_build_object('added', added); end if;
  if removed is not null then det := det || jsonb_build_object('removed', removed); end if;
  if changed > 0 then det := det || jsonb_build_object('changed', changed); end if;
  perform qt.log(qt.actor(me), 'service.docs', jsonb_build_object('targetId', s.id, 'targetName', s.name, 'bankId', s.bank_id, 'detail', det));
  return qt.service_json(s);
end $$;

create or replace function qt.m_set_service_active(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services; on_ boolean := (a->>'active') = 'true'; kept int;
begin
  s := qt.my_service(a->>'id', me);
  if s.active = on_ then return qt.service_json(s); end if;
  if on_ and s.doc_version < 1 then perform qt.fail(409, 'err.svc_no_docs'); end if;
  update qt.services set active = on_, updated_at = qt.now_ms(), updated_by = me->>'name' where id = s.id returning * into s;
  select count(*) into kept from qt.bookings where service_id = s.id and status = 'booked';
  perform qt.log(qt.actor(me), case when on_ then 'service.activate' else 'service.deactivate' end,
    jsonb_build_object('targetId', s.id, 'targetName', s.name, 'bankId', s.bank_id,
      'detail', case when on_ then '{}'::jsonb else jsonb_build_object('bookingsKept', kept) end));
  return qt.service_json(s);
end $$;

create or replace function qt.m_delete_service(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services;
begin
  s := qt.my_service(a->>'id', me);
  -- Records that point at a service must stay readable, so a used service can only be deactivated.
  if exists (select 1 from qt.bookings where service_id = s.id) or exists (select 1 from qt.applications where service_id = s.id) then
    perform qt.fail(409, 'err.service_in_use');
  end if;
  delete from qt.services where id = s.id;
  perform qt.log(qt.actor(me), 'service.delete', jsonb_build_object('targetId', s.id, 'targetName', s.name, 'bankId', s.bank_id,
    'detail', jsonb_build_object('prefix', s.prefix)));
  return null;
end $$;

-- ---------------------------------------------------------------- banks and branches
create or replace function qt.m_admin_list_banks(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(qt.bank_json(b) || jsonb_build_object(
      'services', (select count(*) from qt.services s where s.bank_id = b.id),
      'branches', coalesce((select jsonb_agg(qt.branch_json(br) || jsonb_build_object('staff',
          (select count(*) from qt.users u where u.branch_id = br.id and not u.disabled)) order by br.id)
        from qt.branches br where br.bank_id = b.id), '[]'::jsonb))
    order by b.sort, b.id), '[]'::jsonb)
  from qt.banks b where qt.can_see_bank(me, b.id)
$$;

create or replace function qt.m_set_bank_active(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.banks; on_ boolean := (a->>'active') = 'true';
begin
  select * into b from qt.banks where id = a->>'id' for update;
  if not found then perform qt.fail(404, 'err.bank_not_found'); end if;
  if b.active = on_ then return qt.bank_json(b); end if;
  update qt.banks set active = on_ where id = b.id returning * into b;
  perform qt.log(qt.actor(me), case when on_ then 'bank.activate' else 'bank.deactivate' end,
    jsonb_build_object('targetId', b.id, 'targetName', b.name, 'bankId', b.id));
  return qt.bank_json(b);
end $$;

-- The bank's lending rate per gram of 22 carat gold.
create or replace function qt.m_set_gold_rate(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.banks; rate numeric := qt.num(a->>'perGram'); old numeric;
begin
  select * into b from qt.banks where id = a->>'bankId' for update;
  if not found or not qt.can_see_bank(me, b.id) then perform qt.fail(404, 'err.bank_not_found'); end if;
  if not qt.is_int(rate, 1000, 100000) then perform qt.fail(422, 'err.gold_rate_invalid', '{"field":"rate"}'); end if;
  old := coalesce((b.gold_rate->>'perGram')::numeric, 0);
  update qt.banks set gold_rate = jsonb_build_object('perGram', rate::int, 'at', qt.now_ms(), 'by', me->>'name')
  where id = b.id returning * into b;
  perform qt.log(qt.actor(me), 'bank.gold_rate', jsonb_build_object('targetId', b.id, 'targetName', b.name, 'bankId', b.id,
    'detail', jsonb_build_object('from', old, 'to', rate::int)));
  return qt.bank_json(b);
end $$;

create or replace function qt.m_set_bank_feature(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.banks; k text := a->>'key'; on_ boolean := (a->>'on') = 'true';
begin
  select * into b from qt.banks where id = a->>'bankId' for update;
  if not found or not qt.can_see_bank(me, b.id) then perform qt.fail(404, 'err.bank_not_found'); end if;
  if k is null or k not in ('booking', 'apply', 'aiCheck', 'gold', 'priority') then perform qt.fail(422, 'err.feature_invalid'); end if;
  if coalesce((b.features->>k)::boolean, true) = on_ then return qt.bank_json(b); end if;
  update qt.banks set features = features || jsonb_build_object(k, on_) where id = b.id returning * into b;
  perform qt.log(qt.actor(me), 'bank.feature', jsonb_build_object('targetId', b.id, 'targetName', b.name, 'bankId', b.id,
    'detail', jsonb_build_object('feature', k, 'to', case when on_ then 'on' else 'off' end)));
  return qt.bank_json(b);
end $$;

create or replace function qt.my_branch(p_id text, me jsonb) returns qt.branches language plpgsql as $$
declare br qt.branches;
begin
  select * into br from qt.branches where id = p_id for update;
  if not found or not qt.can_see_bank(me, br.bank_id) then perform qt.fail(404, 'err.branch_invalid'); end if;
  return br;
end $$;

-- Opening hours, break, slot length and weekly closed days of a branch. Existing bookings are kept.
create or replace function qt.m_update_branch_hours(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  br qt.branches; i jsonb := a->'hours'; hm_re text := '^([01]\d|2[0-3]):[0-5]\d$';
  o text := coalesce(i->>'open', ''); c text := coalesce(i->>'close', '');
  bf text := coalesce(i->>'breakFrom', ''); bt text := coalesce(i->>'breakTo', '');
  slot numeric := qt.num(i->>'slotMinutes'); days jsonb; nxt jsonb;
begin
  br := qt.my_branch(a->>'id', me);
  if o !~ hm_re or c !~ hm_re or qt.mins(c) - qt.mins(o) < 60 then perform qt.fail(422, 'err.hours_range', '{"field":"close"}'); end if;
  if (bf <> '' or bt <> '') and not (bf ~ hm_re and bt ~ hm_re and qt.mins(bf) >= qt.mins(o) and qt.mins(bt) <= qt.mins(c) and qt.mins(bt) > qt.mins(bf)) then
    perform qt.fail(422, 'err.hours_break', '{"field":"break"}');
  end if;
  if slot is null or slot not in (10, 15, 20, 30) then perform qt.fail(422, 'err.hours_slot', '{"field":"slot"}'); end if;
  select coalesce(jsonb_agg(d order by d), '[]'::jsonb) into days from (
    select distinct qt.num(x #>> '{}') as d from jsonb_array_elements(case when jsonb_typeof(i->'closedDays') = 'array' then i->'closedDays' else '[]' end) x
  ) z where d is not null and d = trunc(d) and d between 0 and 6;
  if jsonb_array_length(days) > 6 then perform qt.fail(422, 'err.hours_days', '{"field":"days"}'); end if;
  nxt := jsonb_build_object('open', o, 'close', c, 'breakFrom', bf, 'breakTo', bt, 'slotMinutes', slot::int,
    'closedDays', (select jsonb_agg(x::int) from jsonb_array_elements_text(days) x), 'holidays', qt.hours_of(br.hours)->'holidays');
  if nxt->'closedDays' = 'null'::jsonb then nxt := nxt || '{"closedDays":[]}'; end if;
  if coalesce(array_length(qt.slot_times(nxt), 1), 0) = 0 then perform qt.fail(422, 'err.hours_range', '{"field":"close"}'); end if;
  update qt.branches set hours = nxt where id = br.id returning * into br;
  perform qt.log(qt.actor(me), 'branch.hours', jsonb_build_object('targetId', br.id, 'targetName', br.name, 'bankId', br.bank_id, 'branchId', br.id,
    'detail', jsonb_build_object('open', o, 'close', c, 'slot', slot::int,
      'closed', coalesce(nullif((select string_agg(x, ',') from jsonb_array_elements_text(nxt->'closedDays') x), ''), '-'))));
  return qt.branch_json(br);
end $$;

-- Close a branch for one day. That day's tokens are cancelled and each customer is told.
create or replace function qt.m_add_holiday(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  br qt.branches; d text := coalesce(a->>'date', ''); nm text := left(btrim(coalesce(a->>'name', '')), 60);
  today text := qt.today(); h jsonb; bk record; n int := 0;
begin
  br := qt.my_branch(a->>'id', me);
  if not qt.valid_ymd(d) or d < today then perform qt.fail(422, 'err.holiday_date', '{"field":"date"}'); end if;
  if length(nm) < 2 then perform qt.fail(422, 'err.holiday_name', '{"field":"name"}'); end if;
  h := qt.hours_of(br.hours);
  if exists (select 1 from jsonb_array_elements(h->'holidays') x where x->>'date' = d) then
    perform qt.fail(409, 'err.holiday_exists', '{"field":"date"}');
  end if;
  h := h || jsonb_build_object('holidays', (
    select jsonb_agg(x order by x->>'date') from (
      select x from jsonb_array_elements(h->'holidays') x where x->>'date' >= today
      union all select jsonb_build_object('date', d, 'name', nm)) z));
  update qt.branches set hours = h where id = br.id returning * into br;
  for bk in update qt.bookings set status = 'cancelled' where status = 'booked' and branch_id = br.id and date = d returning user_id, number loop
    n := n + 1;
    perform qt.notify(bk.user_id, jsonb_build_object(
      'en', format('Your token %s on %s is cancelled: %s branch is closed that day (%s). Please book another day.', bk.number, d, br.name->>'en', nm),
      'hi', format('%s का आपका टोकन %s रद्द हुआ: %s शाखा उस दिन बंद है (%s)। कृपया दूसरा दिन बुक करें।', d, bk.number, coalesce(nullif(br.name->>'hi', ''), br.name->>'en'), nm),
      'kn', format('%s ರ ನಿಮ್ಮ ಟೋಕನ್ %s ರದ್ದಾಗಿದೆ: %s ಶಾಖೆ ಆ ದಿನ ಮುಚ್ಚಿರುತ್ತದೆ (%s). ದಯವಿಟ್ಟು ಬೇರೆ ದಿನ ಬುಕ್ ಮಾಡಿ.', d, bk.number, coalesce(nullif(br.name->>'kn', ''), br.name->>'en'), nm)));
  end loop;
  perform qt.log(qt.actor(me), 'branch.holiday_add', jsonb_build_object('targetId', br.id, 'targetName', br.name, 'bankId', br.bank_id, 'branchId', br.id,
    'detail', jsonb_build_object('date', d, 'name', nm, 'cancelled', n)));
  return jsonb_build_object('branch', qt.branch_json(br), 'cancelled', n);
end $$;

create or replace function qt.m_remove_holiday(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare br qt.branches; h jsonb; d text := a->>'date';
begin
  br := qt.my_branch(a->>'id', me);
  h := qt.hours_of(br.hours);
  if not exists (select 1 from jsonb_array_elements(h->'holidays') x where x->>'date' = d) then return qt.branch_json(br); end if;
  h := h || jsonb_build_object('holidays', coalesce((select jsonb_agg(x order by x->>'date') from jsonb_array_elements(h->'holidays') x where x->>'date' <> d), '[]'::jsonb));
  update qt.branches set hours = h where id = br.id returning * into br;
  perform qt.log(qt.actor(me), 'branch.holiday_remove', jsonb_build_object('targetId', br.id, 'targetName', br.name, 'bankId', br.bank_id, 'branchId', br.id,
    'detail', jsonb_build_object('date', d)));
  return qt.branch_json(br);
end $$;

create or replace function qt.m_create_branch(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare bank text; nm jsonb := qt.cl(a->'input'->'name'); addr jsonb := qt.cl(a->'input'->'address'); br qt.branches;
begin
  bank := case when me->>'role' = 'superadmin' then a->>'bankId' else me->>'bankId' end;
  if not exists (select 1 from qt.banks where id = bank) then perform qt.fail(422, 'err.bank_required', '{"field":"bank"}'); end if;
  if length(nm->>'en') < 3 then perform qt.fail(422, 'err.branch_name', '{"field":"name"}'); end if;
  if length(addr->>'en') < 5 then perform qt.fail(422, 'err.branch_address', '{"field":"address"}'); end if;
  if exists (select 1 from qt.branches where bank_id = bank and lower(name->>'en') = lower(nm->>'en')) then
    perform qt.fail(409, 'err.branch_exists', '{"field":"name"}');
  end if;
  insert into qt.branches(id, bank_id, name, city, address, active)
  values (bank || '-' || left(qt.uid(), 6), bank, nm, qt.cl(a->'input'->'city'), addr, true) returning * into br;
  perform qt.log(qt.actor(me), 'branch.create', jsonb_build_object('targetId', br.id, 'targetName', br.name, 'bankId', bank, 'branchId', br.id));
  return qt.branch_json(br);
end $$;

create or replace function qt.m_set_branch_active(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare br qt.branches; on_ boolean := (a->>'active') = 'true';
begin
  br := qt.my_branch(a->>'id', me);
  if br.active = on_ then return qt.branch_json(br); end if;
  update qt.branches set active = on_ where id = br.id returning * into br;
  perform qt.log(qt.actor(me), case when on_ then 'branch.activate' else 'branch.deactivate' end,
    jsonb_build_object('targetId', br.id, 'targetName', br.name, 'bankId', br.bank_id, 'branchId', br.id));
  return qt.branch_json(br);
end $$;

do $$ begin perform qt.reg('list_banks', 'public'); end $$;
do $$ begin perform qt.reg('list_branches', 'public'); end $$;
do $$ begin perform qt.reg('list_services', 'public'); end $$;
do $$ begin perform qt.reg('get_service', 'public'); end $$;
do $$ begin perform qt.reg('get_gold_rate', 'public'); end $$;
do $$ begin perform qt.reg('get_bookable_dates', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('admin_list_services', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('admin_get_service', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('get_departments', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('create_service', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('update_service_details', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('update_service_documents', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('set_service_active', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('delete_service', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('admin_list_banks', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('set_bank_active', 'console', array['superadmin']); end $$;
do $$ begin perform qt.reg('set_gold_rate', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('set_bank_feature', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('update_branch_hours', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('add_holiday', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('remove_holiday', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('create_branch', 'console', array['admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('set_branch_active', 'console', array['admin', 'superadmin']); end $$;

-- ======================== 004_booking.sql
-- Q-Tech backend, part 4: slot booking (customers) and the counter queue (clerks).

-- Tokens of past days that were never used become "expired".
create or replace function qt.expire_old() returns void language sql as $$
  update qt.bookings set status = 'expired' where status = 'booked' and date < qt.today()
$$;

-- The order tokens are called in: the priority queue first, then everyone by slot time,
-- then people who missed their turn (in the order they missed it).
create or replace function qt.q_rank(b qt.bookings) returns int language sql immutable as $$
  select case when b.skipped_at is not null then 2 when b.priority is not null then 0 else 1 end
$$;

create or replace function qt.token_json(b qt.bookings) returns jsonb language plpgsql stable as $$
declare s qt.services; ahead int;
begin
  select * into s from qt.services where id = b.service_id;
  select count(*) into ahead from qt.bookings x
    where x.id <> b.id and x.status = 'booked' and x.service_id = b.service_id and x.branch_id = b.branch_id
      and x.date = b.date
      and (qt.q_rank(x), coalesce(x.skipped_at, 0), x.time, x.created_at) < (qt.q_rank(b), coalesce(b.skipped_at, 0), b.time, b.created_at);
  return jsonb_build_object(
    'id', b.id, 'number', b.number, 'serviceId', b.service_id, 'service', qt.lname(s.name),
    'bank', qt.lname((select name from qt.banks where id = s.bank_id)),
    'branch', qt.lname((select name from qt.branches where id = b.branch_id)),
    'bankId', coalesce(s.bank_id, ''), 'branchId', b.branch_id, 'date', b.date, 'time', b.time,
    'peopleAhead', ahead, 'estWaitMinutes', ahead * coalesce(s.avg_minutes, 10),
    'qr', format('QTECH|%s|%s|%s|%s', b.number, b.id, b.date, b.time))
    || case when b.called_counter is null then '{}'::jsonb
            else jsonb_build_object('called', jsonb_build_object('counter', b.called_counter, 'at', b.called_at)) end
    || case when b.priority is null then '{}'::jsonb else jsonb_build_object('priority', b.priority->>'kind') end
    || case when b.skipped_at is not null and b.called_counter is null then '{"skipped":true}'::jsonb else '{}'::jsonb end;
end $$;

-- Each branch has its own counters, so the same time can be booked at two branches.
create or replace function qt.slot_state(p_svc text, p_branch text, p_date text, p_time text, p_me text) returns text language plpgsql stable as $$
declare holder text;
begin
  select user_id into holder from qt.bookings
    where status = 'booked' and service_id = p_svc and branch_id = p_branch and date = p_date and time = p_time;
  if found then return case when holder = p_me then 'mine' else 'taken' end; end if;
  if p_date = qt.today() and p_time <= qt.hm_now() then return 'past'; end if;
  return 'free';
end $$;

create or replace function qt.check_slot_input(p_date text, p_time text, br qt.branches) returns void language plpgsql as $$
begin
  if not (p_date = any (qt.bookable_dates(br.hours))) then perform qt.fail(422, 'err.date_invalid'); end if;
  if p_time is not null and not (p_time = any (qt.slot_times(br.hours))) then perform qt.fail(422, 'err.slot_invalid'); end if;
end $$;

-- Next token number for a service at a branch on a day: P-001, P-002 ...
create or replace function qt.next_number(s qt.services, p_branch text, p_date text) returns text language plpgsql as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('num|' || s.id || '|' || p_branch || '|' || p_date));
  select coalesce(max(substring(number from '(\d+)$')::int), 0) + 1 into n
    from qt.bookings where service_id = s.id and branch_id = p_branch and date = p_date;
  return s.prefix || '-' || lpad(n::text, 3, '0');
end $$;

create or replace function qt.m_get_available_slots(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services; br qt.branches;
begin
  perform qt.expire_old();
  s := qt.active_service(a->>'serviceId');
  perform qt.need_feature(s.bank_id, 'booking');
  br := qt.branch_for(s, a->>'branchId');
  perform qt.check_slot_input(a->>'date', null, br);
  return coalesce((select jsonb_agg(jsonb_build_object('time', t, 'state', qt.slot_state(s.id, br.id, a->>'date', t, me->>'id')) order by o)
    from unnest(qt.slot_times(br.hours)) with ordinality x(t, o)), '[]'::jsonb);
end $$;

create or replace function qt.m_book_slot(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services; br qt.branches; st text; b qt.bookings;
begin
  perform qt.expire_old();
  s := qt.find_service(a->>'serviceId');
  if not s.active or not qt.bank_active(s.bank_id) then perform qt.fail(409, 'err.service_inactive'); end if;
  perform qt.need_feature(s.bank_id, 'booking');
  br := qt.branch_for(s, a->>'branchId');
  perform qt.check_slot_input(a->>'date', a->>'time', br);
  if exists (select 1 from qt.bookings where user_id = me->>'id' and status = 'booked') then perform qt.fail(409, 'err.already_booked'); end if;
  st := qt.slot_state(s.id, br.id, a->>'date', a->>'time', me->>'id');
  if st = 'past' then perform qt.fail(409, 'err.slot_past'); end if;
  if st = 'taken' then perform qt.fail(409, 'err.slot_taken'); end if;
  -- Priority queue: the customer says why; the branch checks at the counter and can move them back.
  if a ? 'priority' and a->'priority' <> 'null'::jsonb then
    if coalesce(a->>'priority', '') not in ('senior', 'disability', 'urgent') then perform qt.fail(422, 'err.priority_kind'); end if;
    perform qt.need_feature(s.bank_id, 'priority');
  end if;
  begin
    insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at, priority)
    values (qt.uid(), me->>'id', s.id, br.id, a->>'date', a->>'time', qt.next_number(s, br.id, a->>'date'), 'booked', qt.now_ms(),
            case when coalesce(a->>'priority', '') <> '' then jsonb_build_object('kind', a->>'priority', 'by', 'customer', 'at', qt.now_ms()) end)
    returning * into b;
  exception when unique_violation then
    -- Someone else took the slot (or this customer booked in another tab) a moment earlier.
    if exists (select 1 from qt.bookings where user_id = me->>'id' and status = 'booked') then perform qt.fail(409, 'err.already_booked'); end if;
    perform qt.fail(409, 'err.slot_taken');
  end;
  return qt.token_json(b);
end $$;

-- Move the active token to another date / time at the same branch.
create or replace function qt.m_reschedule_booking(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; s qt.services; st text;
begin
  perform qt.expire_old();
  select * into b from qt.bookings where user_id = me->>'id' and status = 'booked' for update;
  if not found then perform qt.fail(404, 'err.no_booking'); end if;
  if b.called_counter is not null then perform qt.fail(409, 'err.already_called'); end if;
  s := qt.find_service(b.service_id);
  perform qt.need_feature(s.bank_id, 'booking');
  perform qt.check_slot_input(a->>'date', a->>'time', qt.branch_for(s, b.branch_id));
  st := qt.slot_state(s.id, b.branch_id, a->>'date', a->>'time', me->>'id');
  if st = 'past' then perform qt.fail(409, 'err.slot_past'); end if;
  if st = 'taken' then perform qt.fail(409, 'err.slot_taken'); end if;
  if st <> 'mine' then
    begin
      update qt.bookings set
        number = case when a->>'date' <> b.date then qt.next_number(s, b.branch_id, a->>'date') else number end,
        date = a->>'date', time = a->>'time'
      where id = b.id returning * into b;
    exception when unique_violation then
      perform qt.fail(409, 'err.slot_taken');
    end;
  end if;
  return qt.token_json(b);
end $$;

create or replace function qt.m_cancel_booking(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  perform qt.expire_old();
  update qt.bookings set status = 'cancelled' where user_id = me->>'id' and status = 'booked';
  if not found then perform qt.fail(404, 'err.no_booking'); end if;
  return null;
end $$;

-- Tokens only exist after booking, so a new customer has none.
create or replace function qt.m_get_my_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings;
begin
  perform qt.expire_old();
  select * into b from qt.bookings where user_id = me->>'id' and status = 'booked';
  if not found then return null; end if;
  return qt.token_json(b);
end $$;

-- ---------------------------------------------------------------- counter queue (clerk / manager, own branch, today)
create or replace function qt.entry_json(b qt.bookings) returns jsonb language plpgsql stable as $$
declare ap qt.applications;
begin
  select * into ap from qt.applications
    where user_id = b.user_id and service_id = b.service_id and status <> 'draft'
    order by updated_at desc limit 1;
  return jsonb_build_object(
    'id', b.id, 'number', b.number, 'branchId', b.branch_id, 'date', b.date, 'time', b.time, 'serviceId', b.service_id,
    'service', qt.lname((select name from qt.services where id = b.service_id)),
    'citizenName', coalesce((select name from qt.users where id = b.user_id), '—'),
    'state', case when b.status = 'served' then 'served' when b.status = 'no_show' then 'no_show'
                  when b.called_counter is not null then 'called' else 'waiting' end,
    'appId', ap.id, 'appNumber', ap.number, 'appStatus', ap.status)
    || case when b.called_counter is null then '{}'::jsonb
            else jsonb_build_object('counter', b.called_counter, 'calledAt', b.called_at) end
    || case when b.priority is null then '{}'::jsonb
            else jsonb_build_object('priority', b.priority->>'kind', 'priorityBy', b.priority->>'by') end
    || case when b.skipped_at is not null and b.status = 'booked' and b.called_counter is null then '{"skipped":true}'::jsonb else '{}'::jsonb end
    || case when b.recalls > 0 then jsonb_build_object('recalls', b.recalls) else '{}'::jsonb end;
end $$;

create or replace function qt.m_get_queue(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  perform qt.expire_old();
  return coalesce((select jsonb_agg(qt.entry_json(b) order by b.time, b.created_at) from qt.bookings b
    where b.branch_id = me->>'branchId' and b.date = qt.today() and b.status in ('booked', 'served', 'no_show')
      and (coalesce(a->>'serviceId', '') = '' or b.service_id = a->>'serviceId')), '[]'::jsonb);
end $$;

-- The counter must be open (not paused) and not already serving someone.
create or replace function qt.counter_free(p_branch text, ctr numeric) returns void language plpgsql as $$
declare busy qt.bookings;
begin
  if not qt.is_int(ctr, 1, 20) then perform qt.fail(422, 'err.counter_invalid'); end if;
  if exists (select 1 from qt.counter_pauses where branch_id = p_branch and date = qt.today() and counter = ctr::int) then
    perform qt.fail(409, 'err.counter_paused', jsonb_build_object('counter', ctr::int));
  end if;
  select * into busy from qt.bookings
    where branch_id = p_branch and status = 'booked' and date = qt.today() and called_counter = ctr::int limit 1;
  if found then perform qt.fail(409, 'err.counter_busy', jsonb_build_object('number', busy.number, 'counter', ctr::int)); end if;
end $$;

create or replace function qt.turn_text(p_number text, ctr int) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'en', format('Token %s: it is your turn. Please go to Counter %s.', p_number, ctr),
    'hi', format('टोकन %s: आपकी बारी है। कृपया काउंटर %s पर जाएँ।', p_number, ctr),
    'kn', format('ಟೋಕನ್ %s: ನಿಮ್ಮ ಸರದಿ ಬಂದಿದೆ. ದಯವಿಟ್ಟು ಕೌಂಟರ್ %s ಗೆ ಬನ್ನಿ.', p_number, ctr))
$$;

create or replace function qt.call_to(nx qt.bookings, ctr int, me jsonb) returns jsonb language plpgsql as $$
begin
  update qt.bookings set called_counter = ctr, called_at = qt.now_ms(), called_by = me->>'id' where id = nx.id returning * into nx;
  perform qt.notify(nx.user_id, qt.turn_text(nx.number, ctr));
  perform qt.log(qt.actor(me), 'queue.call', jsonb_build_object('targetId', nx.id, 'detail',
    jsonb_build_object('number', nx.number, 'counter', ctr)
      || case when nx.priority is null then '{}'::jsonb else jsonb_build_object('priority', nx.priority->>'kind') end));
  return qt.entry_json(nx);
end $$;

create or replace function qt.m_call_next(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare ctr numeric := qt.num(a->>'counter'); nx qt.bookings;
begin
  perform qt.expire_old();
  -- One clerk calls at a time per branch, so two counters never get the same token.
  perform pg_advisory_xact_lock(hashtext('queue|' || (me->>'branchId')));
  perform qt.counter_free(me->>'branchId', ctr);
  select * into nx from qt.bookings b
    where branch_id = me->>'branchId' and status = 'booked' and date = qt.today() and called_counter is null
      and (coalesce(a->>'serviceId', '') = '' or service_id = a->>'serviceId')
    order by qt.q_rank(b), coalesce(skipped_at, 0), time, created_at limit 1 for update;
  if not found then perform qt.fail(404, 'err.queue_empty'); end if;
  return qt.call_to(nx, ctr::int, me);
end $$;

-- Call one particular waiting token (for example someone who missed their turn and came back).
create or replace function qt.m_call_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; ctr numeric := qt.num(a->>'counter');
begin
  perform qt.expire_old();
  perform pg_advisory_xact_lock(hashtext('queue|' || (me->>'branchId')));
  select * into b from qt.bookings where id = a->>'bookingId' for update;
  if not found or b.branch_id <> me->>'branchId' or b.status <> 'booked' or b.date <> qt.today() then perform qt.fail(404, 'err.token_not_found'); end if;
  if b.called_counter is not null then perform qt.fail(409, 'err.already_called'); end if;
  perform qt.counter_free(me->>'branchId', ctr);
  return qt.call_to(b, ctr::int, me);
end $$;

-- A token of this clerk's branch that is at a counter now and that this clerk may act on.
-- called_by is null after a transfer: whoever sits at that counter serves it.
create or replace function qt.called_token(p_id text, me jsonb) returns qt.bookings language plpgsql as $$
declare b qt.bookings;
begin
  perform pg_advisory_xact_lock(hashtext('queue|' || (me->>'branchId')));
  select * into b from qt.bookings where id = p_id for update;
  if not found or b.branch_id <> me->>'branchId' or b.status <> 'booked' or b.called_counter is null then
    perform qt.fail(409, 'err.not_called');
  end if;
  if b.called_by is not null and b.called_by <> me->>'id' then perform qt.fail(403, 'err.not_your_token'); end if;
  return b;
end $$;

-- The customer did not come: back in the queue (after the people waiting), counter free again.
create or replace function qt.m_skip_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings := qt.called_token(a->>'bookingId', me); ctr int;
begin
  ctr := b.called_counter;
  update qt.bookings set called_counter = null, called_at = null, called_by = null, skipped_at = qt.now_ms() where id = b.id returning * into b;
  perform qt.notify(b.user_id, jsonb_build_object(
    'en', format('Token %s: you were called but did not come. Tell the staff at the branch when you are there and they will call you again.', b.number),
    'hi', format('टोकन %s: आपको बुलाया गया पर आप नहीं आए। शाखा पहुँचकर कर्मचारियों को बताएँ, वे आपको फिर बुलाएँगे।', b.number),
    'kn', format('ಟೋಕನ್ %s: ನಿಮ್ಮನ್ನು ಕರೆಯಲಾಯಿತು ಆದರೆ ನೀವು ಬರಲಿಲ್ಲ. ಶಾಖೆಗೆ ಬಂದಾಗ ಸಿಬ್ಬಂದಿಗೆ ತಿಳಿಸಿ, ಅವರು ಮತ್ತೆ ಕರೆಯುತ್ತಾರೆ.', b.number)));
  perform qt.log(qt.actor(me), 'queue.skip', jsonb_build_object('targetId', b.id, 'detail', jsonb_build_object('number', b.number, 'counter', ctr)));
  return qt.entry_json(b);
end $$;

-- Announce the token again.
create or replace function qt.m_recall_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings := qt.called_token(a->>'bookingId', me);
begin
  if b.recalls >= 5 then perform qt.fail(409, 'err.recall_limit'); end if;
  update qt.bookings set recalls = recalls + 1, called_at = qt.now_ms() where id = b.id returning * into b;
  perform qt.notify(b.user_id, qt.turn_text(b.number, b.called_counter));
  perform qt.log(qt.actor(me), 'queue.recall', jsonb_build_object('targetId', b.id, 'detail',
    jsonb_build_object('number', b.number, 'counter', b.called_counter, 'times', b.recalls)));
  return qt.entry_json(b);
end $$;

-- Send the customer to another counter. Whoever sits there serves the token.
create or replace function qt.m_transfer_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings := qt.called_token(a->>'bookingId', me); dest numeric := qt.num(a->>'counter'); src int;
begin
  src := b.called_counter;
  if dest = src then perform qt.fail(422, 'err.transfer_same'); end if;
  perform qt.counter_free(me->>'branchId', dest);
  update qt.bookings set called_counter = dest::int, called_at = qt.now_ms(), called_by = null where id = b.id returning * into b;
  perform qt.notify(b.user_id, jsonb_build_object(
    'en', format('Token %s: please go to Counter %s.', b.number, dest::int),
    'hi', format('टोकन %s: कृपया काउंटर %s पर जाएँ।', b.number, dest::int),
    'kn', format('ಟೋಕನ್ %s: ದಯವಿಟ್ಟು ಕೌಂಟರ್ %s ಗೆ ಹೋಗಿ.', b.number, dest::int)));
  perform qt.log(qt.actor(me), 'queue.transfer', jsonb_build_object('targetId', b.id, 'detail', jsonb_build_object('number', b.number, 'from', src, 'to', dest::int)));
  return qt.entry_json(b);
end $$;

-- Put a waiting token in the priority queue, or take it out (kind = null). Staff decide at the branch.
create or replace function qt.m_set_token_priority(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; k text := a->>'kind'; was text;
begin
  if k is not null and k not in ('senior', 'disability', 'urgent') then perform qt.fail(422, 'err.priority_kind'); end if;
  select * into b from qt.bookings where id = a->>'bookingId' for update;
  if not found or b.branch_id <> me->>'branchId' or b.status <> 'booked' then perform qt.fail(404, 'err.token_not_found'); end if;
  if b.called_counter is not null then perform qt.fail(409, 'err.already_called'); end if;
  was := coalesce(b.priority->>'kind', '');
  if was = coalesce(k, '') then return qt.entry_json(b); end if;
  update qt.bookings set priority = case when k is null then null else jsonb_build_object('kind', k, 'by', 'staff', 'at', qt.now_ms()) end
    where id = b.id returning * into b;
  perform qt.log(qt.actor(me), case when k is null then 'queue.priority_clear' else 'queue.priority' end, jsonb_build_object('targetId', b.id,
    'detail', jsonb_build_object('number', b.number) || case when k is null then jsonb_build_object('was', was) else jsonb_build_object('kind', k) end));
  return qt.entry_json(b);
end $$;

-- ---------------------------------------------------------------- counters: pause / resume
create or replace function qt.pauses_json(p_branch text) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('counter', counter, 'at', at, 'by', by_name) order by counter), '[]'::jsonb)
  from qt.counter_pauses where branch_id = p_branch and date = qt.today()
$$;

create or replace function qt.m_get_counter_pauses(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select qt.pauses_json(me->>'branchId')
$$;

-- Close a counter for now (nobody can be called to it), or open it again.
create or replace function qt.m_set_counter_paused(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare ctr numeric := qt.num(a->>'counter'); on_ boolean := (a->>'paused') = 'true'; has boolean; busy qt.bookings;
begin
  if not qt.is_int(ctr, 1, 20) then perform qt.fail(422, 'err.counter_invalid'); end if;
  perform pg_advisory_xact_lock(hashtext('queue|' || (me->>'branchId')));
  delete from qt.counter_pauses where date < qt.today();
  has := exists (select 1 from qt.counter_pauses where branch_id = me->>'branchId' and date = qt.today() and counter = ctr::int);
  if on_ and not has then
    select * into busy from qt.bookings
      where branch_id = me->>'branchId' and status = 'booked' and date = qt.today() and called_counter = ctr::int limit 1;
    if found then perform qt.fail(409, 'err.counter_busy', jsonb_build_object('number', busy.number, 'counter', ctr::int)); end if;
    insert into qt.counter_pauses(branch_id, date, counter, at, by_name) values (me->>'branchId', qt.today(), ctr::int, qt.now_ms(), me->>'name');
    perform qt.log(qt.actor(me), 'queue.pause', jsonb_build_object('detail', jsonb_build_object('counter', ctr::int)));
  elsif not on_ and has then
    delete from qt.counter_pauses where branch_id = me->>'branchId' and date = qt.today() and counter = ctr::int;
    perform qt.log(qt.actor(me), 'queue.resume', jsonb_build_object('detail', jsonb_build_object('counter', ctr::int)));
  end if;
  return qt.pauses_json(me->>'branchId');
end $$;

-- The branch's public "now serving" screen: token numbers and counters only (no names, no services).
create or replace function qt.m_get_board(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare br qt.branches; bk qt.banks; today text := qt.today();
begin
  select * into br from qt.branches where id = a->>'branchId' and active;
  if found then select * into bk from qt.banks where id = br.bank_id and active; end if;
  if br.id is null or bk.id is null then perform qt.fail(404, 'err.branch_invalid'); end if;
  return jsonb_build_object('bankName', bk.name, 'branchName', br.name, 'date', today,
    'serving', coalesce((select jsonb_agg(jsonb_build_object('number', number, 'counter', called_counter, 'priority', priority is not null,
        'calledAt', called_at, 'recalls', recalls) order by called_counter)
      from qt.bookings where branch_id = br.id and date = today and status = 'booked' and called_counter is not null), '[]'::jsonb),
    'next', coalesce((select jsonb_agg(jsonb_build_object('number', q.number, 'priority', q.priority is not null) order by q.rn) from (
        select b.number, b.priority, row_number() over (order by qt.q_rank(b), b.time, b.created_at) rn
        from qt.bookings b where branch_id = br.id and date = today and status = 'booked' and called_counter is null and skipped_at is null) q
      where q.rn <= 8), '[]'::jsonb),
    'waiting', (select count(*) from qt.bookings where branch_id = br.id and date = today and status = 'booked' and called_counter is null),
    'paused', coalesce((select jsonb_agg(counter order by counter) from qt.counter_pauses where branch_id = br.id and date = today), '[]'::jsonb));
end $$;

create or replace function qt.m_finish_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; outcome text := a->>'outcome';
begin
  if outcome is null or outcome not in ('served', 'no_show') then perform qt.fail(422, 'err.forbidden'); end if;
  select * into b from qt.bookings where id = a->>'bookingId' for update;
  if not found or b.branch_id <> me->>'branchId' or b.status <> 'booked' or b.called_counter is null then
    perform qt.fail(409, 'err.not_called');
  end if;
  if b.called_by is not null and b.called_by <> me->>'id' then perform qt.fail(403, 'err.not_your_token'); end if;   -- null = transferred here
  update qt.bookings set status = outcome, finished_at = qt.now_ms() where id = b.id returning * into b;
  perform qt.log(qt.actor(me), case when outcome = 'served' then 'queue.serve' else 'queue.no_show' end,
    jsonb_build_object('targetId', b.id, 'detail', jsonb_build_object('number', b.number, 'counter', b.called_counter)));
  return qt.entry_json(b);
end $$;

do $$ begin perform qt.reg('get_available_slots', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('book_slot', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('reschedule_booking', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('cancel_booking', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('get_my_token', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('get_queue', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('call_next', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('finish_token', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('call_token', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('skip_token', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('recall_token', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('transfer_token', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('set_token_priority', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('get_counter_pauses', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('set_counter_paused', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('get_board', 'public'); end $$;

-- ======================== 005_apps.sql
-- Q-Tech backend, part 5: applications (customer side) and gold loan rules.

-- ---------------------------------------------------------------- gold (RBI 2025 directions; same rules as src/lib/gold.ts)
create or replace function qt.gold_value(grams numeric, karat int, rate numeric) returns bigint language sql immutable as $$
  select floor(grams * (karat / 22.0) * rate)::bigint
$$;

-- Most that can be lent against gold worth v: 85% up to 2.5 lakh, 80% up to 5 lakh, 75% above (each capped at its slab).
create or replace function qt.max_loan(v numeric) returns jsonb language plpgsql immutable as $$
declare best_amt bigint := 0; best_ltv numeric := 0; amt bigint; s record;
begin
  for s in select * from (values (250000::numeric, 0.85), (500000::numeric, 0.8), (null::numeric, 0.75)) x(up_to, ltv) loop
    amt := floor(case when s.up_to is null then v * s.ltv else least(v * s.ltv, s.up_to) end)::bigint;
    if amt > best_amt then best_amt := amt; best_ltv := s.ltv; end if;
  end loop;
  return jsonb_build_object('amount', best_amt, 'ltv', best_ltv);
end $$;

-- First problem with a declared gold list, as an error; nothing when the list is fine.
create or replace function qt.gold_problem(items jsonb) returns void language plpgsql as $$
declare it jsonb; n int := 0; orn numeric := 0; coin numeric := 0; g numeric; k numeric; pcs numeric;
begin
  if jsonb_array_length(items) = 0 then perform qt.fail(422, 'err.gold_items_required', '{"field":"gold"}'); end if;
  if jsonb_array_length(items) > 20 then perform qt.fail(422, 'err.gold_too_many', '{"field":"gold"}'); end if;
  for it in select x from jsonb_array_elements(items) x loop
    n := n + 1;
    g := qt.num(it->>'grams'); k := qt.num(it->>'karat'); pcs := qt.num(it->>'pieces');
    if it->>'type' not in ('ornament', 'coin') then
      perform qt.fail(422, 'err.gold_type', jsonb_build_object('field', 'gold', 'n', n));
    elsif not ((it->>'type' = 'ornament' and k in (22, 20, 18)) or (it->>'type' = 'coin' and k in (24, 22))) then
      perform qt.fail(422, 'err.gold_karat', jsonb_build_object('field', 'gold', 'n', n));
    end if;
    if length(btrim(coalesce(it->>'description', ''))) < 2 or length(coalesce(it->>'description', '')) > 60 then
      perform qt.fail(422, 'err.gold_desc', jsonb_build_object('field', 'gold', 'n', n));
    end if;
    if not qt.is_int(pcs, 1, 50) then perform qt.fail(422, 'err.gold_pieces', jsonb_build_object('field', 'gold', 'n', n)); end if;
    if g is null or g <= 0 or g > 1000 then perform qt.fail(422, 'err.gold_grams', jsonb_build_object('field', 'gold', 'n', n)); end if;
    if it->>'type' = 'coin' then coin := coin + g; else orn := orn + g; end if;
  end loop;
  if round(orn, 1) > 1000 then perform qt.fail(422, 'err.gold_ornament_limit', '{"field":"gold","g":1000}'); end if;
  if round(coin, 1) > 50 then perform qt.fail(422, 'err.gold_coin_limit', '{"field":"gold","g":50}'); end if;
end $$;

-- Tidy a declared gold list from the browser (shape only; the rules are checked above).
create or replace function qt.clean_gold(raw jsonb) returns jsonb language plpgsql as $$
begin
  if raw is null or jsonb_typeof(raw) <> 'array' then perform qt.fail(422, 'err.gold_items_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', case when jsonb_typeof(x->'id') = 'string' and (x->>'id') ~ '^[a-zA-Z0-9-]{1,40}$' then x->>'id' else qt.uid() end,
      'type', case when x->>'type' = 'coin' then 'coin' else 'ornament' end,
      'description', left(btrim(coalesce(x->>'description', '')), 80),
      'pieces', qt.num(x->>'pieces'),
      'grams', round(qt.num(x->>'grams') * 10) / 10,
      'karat', qt.num(x->>'karat')) order by o)
    from jsonb_array_elements(raw) with ordinality t(x, o) where o <= 21), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- application rows
create or replace function qt.save_app(a jsonb) returns jsonb language plpgsql as $$
begin
  insert into qt.applications(id, user_id, service_id, bank_id, branch_id, status, number, created_at, updated_at, submitted_at, doc)
  values (a->>'id', a->>'userId', a->>'serviceId', a->>'bankId', a->>'branchId', a->>'status', a->>'number',
          (a->>'createdAt')::bigint, (a->>'updatedAt')::bigint, (a->>'submittedAt')::bigint, a)
  on conflict (id) do update set status = excluded.status, number = excluded.number, updated_at = excluded.updated_at,
    submitted_at = excluded.submitted_at, doc = excluded.doc;
  return a;
end $$;

-- What a customer may see: no reviewer identity, no internal recommendation or notes.
create or replace function qt.for_citizen(a jsonb) returns jsonb language plpgsql stable as $$
declare o jsonb := a - 'reviewer' - 'recommendation';
begin
  o := jsonb_set(o, '{history}', coalesce((select jsonb_agg(h order by i) from jsonb_array_elements(a->'history') with ordinality x(h, i)
                                           where coalesce((h->>'internal')::boolean, false) = false), '[]'::jsonb));
  o := jsonb_set(o, '{checks}', coalesce((select jsonb_object_agg(k, v - 'by') from jsonb_each(a->'checks') x(k, v)), '{}'::jsonb));
  if o ? 'decision' then o := jsonb_set(o, '{decision,by}', '{"id":"","name":""}'); end if;
  if o ? 'appraisal' then o := jsonb_set(o, '{appraisal}', (o->'appraisal') - 'by'); end if;
  if not qt.feat(a->>'bankId', 'aiCheck') then o := jsonb_set(o, '{documents}', qt.no_ai(a->'documents')); end if;
  return o;
end $$;

-- The customer's own application (locked for this call). Someone else's looks exactly like a missing one.
create or replace function qt.own_app(p_id text, me jsonb) returns jsonb language plpgsql as $$
declare d jsonb;
begin
  select doc into d from qt.applications where id = p_id and user_id = me->>'id' for update;
  if not found then perform qt.fail(404, 'err.app_not_found'); end if;
  return d;
end $$;

-- Documents the customer may change right now.
create or replace function qt.can_change_doc(a jsonb, p_doc text) returns boolean language sql immutable as $$
  select a->>'status' = 'draft'
      or (a->>'status' = 'action_required' and (a->'files') ? p_doc and coalesce(a->'checks'->p_doc->>'status', '') <> 'verified')
$$;

-- A draft follows the bank's latest published list. Uploads that no longer fit are dropped and listed in a notice.
-- Submitted applications are never touched: they keep the list they were submitted with.
create or replace function qt.refresh_draft(a jsonb) returns jsonb language plpgsql as $$
declare s qt.services; f jsonb; d jsonb; gid text; used text[] := '{}'; removed text[] := '{}'; kept jsonb := '{}'; t bigint := qt.now_ms();
begin
  if a->>'status' <> 'draft' then return a; end if;
  select * into s from qt.services where id = a->>'serviceId';
  if not found or s.doc_version = (a->>'docVersion')::int then return a; end if;
  for f in select v from jsonb_each(a->'files') x(k, v) order by (v->>'uploadedAt')::bigint loop
    select x into d from jsonb_array_elements(s.documents) x where x->>'id' = f->>'docId';
    gid := d->'group'->>'id';
    if d is not null and (d->'types') ? (f->>'kind') and (f->>'size')::bigint <= (d->>'maxMb')::bigint * 1048576
       and not (gid is not null and gid = any (used)) then
      kept := kept || jsonb_build_object(f->>'docId', f);
      if gid is not null then used := used || gid; end if;
    else
      removed := removed || coalesce((select x->'name'->>'en' from jsonb_array_elements(a->'documents') x where x->>'id' = f->>'docId'), f->>'name');
      delete from qt.files where app_id = a->>'id' and doc_id = f->>'docId';
    end if;
  end loop;
  a := a || jsonb_build_object('documents', s.documents, 'docVersion', s.doc_version, 'serviceName', s.name, 'files', kept,
    'listNotice', jsonb_build_object('at', t, 'removed', to_jsonb(removed)), 'updatedAt', t);
  return qt.save_app(a);
end $$;

-- Refresh every draft of one customer (lists show the latest document lists).
create or replace function qt.refresh_drafts_of(p_user text) returns void language plpgsql as $$
declare d jsonb;
begin
  for d in select doc from qt.applications where user_id = p_user and status = 'draft' for update loop
    perform qt.refresh_draft(d);
  end loop;
end $$;

-- Mandatory requirements still missing ("any one of" groups count once).
create or replace function qt.docs_missing(docs jsonb, files jsonb) returns int language sql immutable as $$
  with x as (
    select d, o, coalesce(d->'group'->>'id', 'single:' || (d->>'id')) as b
    from jsonb_array_elements(docs) with ordinality t(d, o)),
  blocks as (
    select b, (array_agg((d->>'mandatory')::boolean order by o))[1] as mandatory, bool_or(files ? (d->>'id')) as done
    from x group by b)
  select count(*)::int from blocks where mandatory and not done
$$;

-- The same checks as the form on screen (src/lib/requirements.ts). Returns {field, key} of the first problem, or null.
create or replace function qt.form_problem(f jsonb) returns jsonb language plpgsql stable as $$
declare
  name_re text := '^([A-Za-z .''-]|[^\x01-\x7f]){3,80}$';
  dob text := coalesce(f->>'dob', ''); age numeric;
begin
  if btrim(coalesce(f->>'fullName', '')) !~ name_re then return '{"field":"fullName","key":"err.app_name"}'; end if;
  if btrim(coalesce(f->>'guardianName', '')) !~ name_re then return '{"field":"guardianName","key":"err.app_guardian"}'; end if;
  if not qt.valid_ymd(dob) then return '{"field":"dob","key":"err.app_dob"}'; end if;
  age := (qt.today()::date - dob::date) / 365.25;
  if age < 0 or age > 120 then return '{"field":"dob","key":"err.app_dob"}'; end if;
  if coalesce(f->>'gender', '') not in ('male', 'female', 'other') then return '{"field":"gender","key":"err.app_gender"}'; end if;
  if length(btrim(coalesce(f->>'address', ''))) not between 10 and 200 then return '{"field":"address","key":"err.app_address"}'; end if;
  if length(btrim(coalesce(f->>'district', ''))) not between 2 and 60 then return '{"field":"district","key":"err.app_district"}'; end if;
  if btrim(coalesce(f->>'pincode', '')) !~ '^[1-9]\d{5}$' then return '{"field":"pincode","key":"err.app_pincode"}'; end if;
  if length(btrim(coalesce(f->>'purpose', ''))) not between 5 and 200 then return '{"field":"purpose","key":"err.app_purpose"}'; end if;
  return null;
end $$;

create or replace function qt.clean_form(f jsonb) returns jsonb language plpgsql immutable as $$
declare o jsonb := '{}'; k text;
begin
  foreach k in array array['fullName','guardianName','dob','gender','address','district','pincode','purpose'] loop
    o := o || jsonb_build_object(k, left(coalesce(case when jsonb_typeof(f->k) in ('string', 'number') then f->>k end, ''), 300));
  end loop;
  if o->>'gender' not in ('', 'male', 'female', 'other') then o := o || '{"gender":""}'; end if;
  return o;
end $$;

-- ---------------------------------------------------------------- customer: applications
-- Start (or reopen) a draft at the branch that will handle it. One open application per service.
create or replace function qt.m_start_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare op qt.applications; s qt.services; br qt.branches; t bigint := qt.now_ms(); d jsonb;
begin
  perform qt.refresh_drafts_of(me->>'id');
  select * into op from qt.applications where user_id = me->>'id' and service_id = a->>'serviceId'
    and status not in ('approved', 'rejected', 'withdrawn');
  if found and op.status = 'draft' then return qt.for_citizen(op.doc); end if;
  if found then perform qt.fail(409, 'err.app_active', jsonb_build_object('number', coalesce(op.number, ''))); end if;
  s := qt.active_service(a->>'serviceId');
  perform qt.need_feature(s.bank_id, 'apply');
  br := qt.branch_for(s, a->>'branchId');
  d := jsonb_build_object(
    'id', qt.uid(), 'number', null, 'userId', me->>'id', 'serviceId', s.id, 'serviceName', s.name, 'prefix', s.prefix,
    'bankId', s.bank_id, 'branchId', br.id, 'bankName', qt.lname((select name from qt.banks where id = s.bank_id)), 'branchName', br.name,
    'docVersion', s.doc_version, 'documents', s.documents,
    'form', qt.clean_form(jsonb_build_object('fullName', me->>'name')),
    'files', '{}'::jsonb, 'checks', '{}'::jsonb, 'status', 'draft', 'createdAt', t, 'updatedAt', t, 'submittedAt', null,
    'history', jsonb_build_array(jsonb_build_object('at', t, 'status', 'draft', 'by', 'citizen')))
    || case when s.gold then '{"gold":[]}'::jsonb else '{}'::jsonb end;
  begin
    perform qt.save_app(d);
  exception when unique_violation then
    -- Started at the same moment in another tab: use that one.
    select * into op from qt.applications where user_id = me->>'id' and service_id = s.id and status = 'draft';
    if found then return qt.for_citizen(op.doc); end if;
    raise;
  end;
  return qt.for_citizen(d);
end $$;

create or replace function qt.m_list_my_applications(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  perform qt.refresh_drafts_of(me->>'id');
  return coalesce((select jsonb_agg(qt.for_citizen(doc) order by updated_at desc) from qt.applications where user_id = me->>'id'), '[]'::jsonb);
end $$;

create or replace function qt.m_get_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  return qt.for_citizen(qt.refresh_draft(qt.own_app(a->>'id', me)));
end $$;

create or replace function qt.m_save_application_form(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me);
begin
  if d->>'status' <> 'draft' then perform qt.fail(409, 'err.app_locked'); end if;
  d := d || jsonb_build_object('form', qt.clean_form(a->'form'), 'updatedAt', qt.now_ms());
  return qt.for_citizen(qt.save_app(d));
end $$;

-- Gold loans: save the list of gold the customer will bring (draft only).
create or replace function qt.m_save_gold_items(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me); items jsonb;
begin
  if not (d ? 'gold') then perform qt.fail(422, 'err.not_gold'); end if;
  if d->>'status' <> 'draft' then perform qt.fail(409, 'err.app_locked'); end if;
  items := qt.clean_gold(a->'items');
  if jsonb_array_length(items) > 0 then perform qt.gold_problem(items); end if;   -- an empty list may be saved while filling it in
  d := d || jsonb_build_object('gold', items, 'updatedAt', qt.now_ms());
  return qt.for_citizen(qt.save_app(d));
end $$;

-- Apply the bank's document-check rule. Returns the result to store (or null), or fails.
-- NOTE: the check itself runs on the customer's phone; the server checks the result's shape and the bank's rule.
create or replace function qt.check_ai(doc jsonb, ai jsonb) returns jsonb language plpgsql as $$
declare c jsonb;
begin
  if not (doc ? 'ai') then return null; end if;
  if ai is null or jsonb_typeof(ai) <> 'object' or ai->>'expected' is distinct from doc->'ai'->>'kind' then
    if doc->'ai'->>'mode' = 'strict' then perform qt.fail(422, 'err.ai_missing'); end if;
    return null;
  end if;
  c := jsonb_build_object('expected', ai->>'expected', 'verdict', ai->>'verdict', 'detected', ai->>'detected',
    'findings', coalesce((select jsonb_agg(f order by o) from jsonb_array_elements_text(case when jsonb_typeof(ai->'findings') = 'array' then ai->'findings' else '[]' end)
                          with ordinality x(f, o) where f like 'ai.f.%' and o <= 8), '[]'::jsonb),
    'engine', ai->>'engine', 'ms', coalesce(qt.num(ai->>'ms'), 0), 'checkedAt', coalesce(qt.num(ai->>'checkedAt'), qt.now_ms()));
  if c->>'verdict' not in ('match', 'mismatch', 'unreadable') then perform qt.fail(422, 'err.ai_missing'); end if;
  if coalesce(ai->>'number', '') <> '' then c := c || jsonb_build_object('number', left(ai->>'number', 20)); end if;
  if ai->>'masked' = 'true' then c := c || '{"masked":true}'::jsonb; end if;
  if coalesce(doc->'ai'->>'checkName', '') <> 'false' and ai ? 'nameMatch' then c := c || jsonb_build_object('nameMatch', ai->'nameMatch'); end if;
  if doc->'ai'->>'mode' = 'strict' and c->>'verdict' = 'mismatch' then
    perform qt.fail(422, 'err.ai_mismatch', jsonb_build_object('expected', c->>'expected', 'detected', c->>'detected'));
  end if;
  if doc->'ai'->>'mode' = 'strict' and c->>'verdict' = 'unreadable' then
    perform qt.fail(422, 'err.ai_unreadable', jsonb_build_object('expected', c->>'expected'));
  end if;
  return c;
end $$;

-- Upload one document. The file arrives as base64 and is checked by CONTENT (first bytes), type and size.
create or replace function qt.m_upload_document(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  d jsonb; doc jsonb; other jsonb; fname text := coalesce(a->>'name', ''); ext text; kind text; bytes bytea; sz bigint;
  types text; ai jsonb; mime text; t bigint := qt.now_ms(); v_doc text := a->>'docId';
begin
  d := qt.refresh_draft(qt.own_app(a->>'id', me));
  -- The customer must have agreed to the privacy notice (part 9) before the first document.
  if not qt.has_consent(me) then perform qt.fail(428, 'err.consent_needed'); end if;
  select x into doc from jsonb_array_elements(d->'documents') x where x->>'id' = v_doc;
  if doc is null then perform qt.fail(404, 'err.doc_not_found'); end if;
  if not qt.can_change_doc(d, v_doc) then perform qt.fail(409, 'err.app_locked'); end if;
  -- "Any one of": only one document per group.
  if doc ? 'group' then
    select x into other from jsonb_array_elements(d->'documents') x
      where x->'group'->>'id' = doc->'group'->>'id' and x->>'id' <> v_doc and (d->'files') ? (x->>'id') limit 1;
    if other is not null then perform qt.fail(409, 'err.group_has_file', jsonb_build_object('name', other->'name'->>'en')); end if;
  end if;
  select string_agg(upper(x), ', ') into types from jsonb_array_elements_text(doc->'types') x;
  ext := lower(regexp_replace(fname, '^.*\.', ''));
  kind := case when fname !~ '\.' then null when ext = 'pdf' then 'pdf' when ext in ('jpg', 'jpeg') then 'jpg' when ext = 'png' then 'png' end;
  if kind is null or not ((doc->'types') ? kind) then perform qt.fail(422, 'err.file_type', jsonb_build_object('types', types)); end if;
  begin
    bytes := decode(coalesce(a->>'dataB64', ''), 'base64');
  exception when others then
    perform qt.fail(422, 'err.file_corrupt', jsonb_build_object('kind', upper(kind)));
  end;
  sz := octet_length(bytes);
  if sz = 0 then perform qt.fail(422, 'err.file_empty'); end if;
  if sz > (doc->>'maxMb')::bigint * 1048576 then perform qt.fail(422, 'err.file_too_big', jsonb_build_object('mb', (doc->>'maxMb')::int)); end if;
  if not ((kind = 'pdf' and substring(bytes from 1 for 5) = '\x255044462d'::bytea)
       or (kind = 'jpg' and substring(bytes from 1 for 3) = '\xffd8ff'::bytea)
       or (kind = 'png' and substring(bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea)) then
    perform qt.fail(422, 'err.file_corrupt', jsonb_build_object('kind', upper(kind)));
  end if;
  -- The bank can switch the document check off; files then go to the clerk unchecked.
  if qt.feat(d->>'bankId', 'aiCheck') then ai := qt.check_ai(doc, a->'ai'); end if;
  -- Aadhaar: the phone hides the first 8 digits before upload; a file that says it was not hidden is refused.
  if doc->'ai'->>'kind' = 'aadhaar' and coalesce(a->'ai'->>'masked', '') <> 'true' then
    perform qt.fail(422, 'err.aadhaar_unmasked');
  end if;
  -- Stage 18: an Aadhaar card found in any other slot (e.g. as address proof) must be masked too.
  if a->'ai'->>'detected' = 'aadhaar' and coalesce(a->'ai'->>'masked', '') <> 'true' then
    perform qt.fail(422, 'err.aadhaar_unmasked');
  end if;
  mime := case kind when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg' else 'image/png' end;
  -- Stored encrypted (AES-256, key in Supabase Vault): a copy of the table alone shows only scrambled bytes.
  insert into qt.files(app_id, doc_id, mime, data, enc) values (d->>'id', v_doc, mime, qt.seal(bytes), true)
  on conflict (app_id, doc_id) do update set mime = excluded.mime, data = excluded.data, enc = true;
  d := jsonb_set(d, array['files', v_doc], jsonb_build_object('docId', v_doc, 'name', left(fname, 120), 'size', sz, 'mime', mime,
    'kind', kind, 'uploadedAt', t, 'rotation', 0) || case when ai is null then '{}'::jsonb else jsonb_build_object('ai', ai) end);
  if d->>'status' = 'action_required' then d := jsonb_set(d, array['checks', v_doc], '{"status":"pending"}'); end if;
  d := d || jsonb_build_object('updatedAt', t);
  return qt.for_citizen(qt.save_app(d));
end $$;

create or replace function qt.m_remove_document(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me); v_doc text := a->>'docId';
begin
  if not ((d->'files') ? v_doc) then perform qt.fail(404, 'err.doc_not_found'); end if;
  if not qt.can_change_doc(d, v_doc) then perform qt.fail(409, 'err.app_locked'); end if;
  delete from qt.files where app_id = d->>'id' and doc_id = v_doc;
  d := jsonb_set(d, '{files}', (d->'files') - v_doc) || jsonb_build_object('updatedAt', qt.now_ms());
  return qt.for_citizen(qt.save_app(d));
end $$;

create or replace function qt.m_set_document_rotation(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me); v_doc text := a->>'docId'; deg numeric := coalesce(qt.num(a->>'deg'), 0); r int;
begin
  if not ((d->'files') ? v_doc) or d->'files'->v_doc->>'kind' = 'pdf' then perform qt.fail(404, 'err.doc_not_found'); end if;
  if not qt.can_change_doc(d, v_doc) then perform qt.fail(409, 'err.app_locked'); end if;
  r := ((((round(deg / 90) * 90)::int % 360) + 360) % 360);
  d := jsonb_set(d, array['files', v_doc, 'rotation'], to_jsonb(r)) || jsonb_build_object('updatedAt', qt.now_ms());
  return qt.for_citizen(qt.save_app(d));
end $$;

create or replace function qt.file_out(p_app text, p_doc text) returns jsonb language plpgsql as $$
declare f qt.files;
begin
  select * into f from qt.files where app_id = p_app and doc_id = p_doc;
  if not found then perform qt.fail(404, 'err.file_missing'); end if;
  return jsonb_build_object('mime', f.mime, 'dataB64', translate(encode(case when f.enc then qt.unseal(f.data) else f.data end, 'base64'), E'\n', ''));
end $$;

create or replace function qt.m_get_document_file(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me);
begin
  if not ((d->'files') ? (a->>'docId')) then perform qt.fail(404, 'err.doc_not_found'); end if;
  if (d->'files'->(a->>'docId')->>'blocked') = 'true' then perform qt.fail(410, 'err.file_blocked'); end if;
  return qt.file_out(d->>'id', a->>'docId');
end $$;

create or replace function qt.m_submit_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me); p jsonb; missing int; k text; t bigint;
begin
  if d->>'status' <> 'draft' then perform qt.fail(409, 'err.app_locked'); end if;
  d := qt.refresh_draft(d);
  -- Keep what they typed even if the submission is refused below (returned as a value, so it is not rolled back).
  d := qt.save_app(d || jsonb_build_object('form', qt.clean_form(a->'form'), 'updatedAt', qt.now_ms()));
  p := qt.form_problem(d->'form');
  if p is not null then return qt.err(422, p->>'key', jsonb_build_object('field', p->>'field')); end if;
  begin
    perform qt.active_service(d->>'serviceId');   -- the office may have deactivated it meanwhile
    if d ? 'gold' then perform qt.gold_problem(d->'gold'); end if;
  exception when sqlstate 'P0001' then
    return qt.err(split_part(sqlerrm, '|', 2)::int, split_part(sqlerrm, '|', 3),
                  substr(sqlerrm, length(split_part(sqlerrm, '|', 1)) + length(split_part(sqlerrm, '|', 2)) + length(split_part(sqlerrm, '|', 3)) + 4)::jsonb);
  end;
  missing := qt.docs_missing(d->'documents', d->'files');
  if missing > 0 then return qt.err(422, 'err.docs_missing', jsonb_build_object('n', missing)); end if;
  for k in select jsonb_object_keys(d->'files') loop
    if not exists (select 1 from qt.files where app_id = d->>'id' and doc_id = k) then return qt.err(422, 'err.file_missing'); end if;
  end loop;
  if coalesce((a->>'declared')::boolean, false) is not true then return qt.err(422, 'err.declaration'); end if;
  t := qt.now_ms();
  d := d || jsonb_build_object(
    'number', format('QT-%s-%s', to_char(qt.local_ts(t), 'YYYY'), lpad(nextval('qt.app_seq')::text, 6, '0')),
    'status', 'submitted', 'submittedAt', t, 'updatedAt', t,
    'checks', coalesce((select jsonb_object_agg(x, '{"status":"pending"}'::jsonb) from jsonb_object_keys(d->'files') x), '{}'::jsonb),
    'history', (d->'history') || jsonb_build_array(jsonb_build_object('at', t, 'status', 'submitted', 'by', 'citizen')));
  d := d - 'listNotice';
  perform qt.save_app(d);
  perform qt.log(qt.actor(me), 'app.submit', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'bankId', d->>'bankId', 'branchId', d->>'branchId', 'detail', jsonb_build_object('number', d->>'number')));
  return qt.for_citizen(d);
end $$;

create or replace function qt.m_withdraw_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me); t bigint := qt.now_ms();
begin
  if d->>'status' <> 'submitted' then perform qt.fail(409, 'err.app_cannot_withdraw'); end if;
  d := d || jsonb_build_object('status', 'withdrawn', 'updatedAt', t,
    'history', (d->'history') || jsonb_build_array(jsonb_build_object('at', t, 'status', 'withdrawn', 'by', 'citizen')));
  perform qt.save_app(d);
  perform qt.log(qt.actor(me), 'app.withdraw', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'bankId', d->>'bankId', 'branchId', d->>'branchId', 'detail', jsonb_build_object('number', coalesce(d->>'number', ''))));
  return qt.for_citizen(d);
end $$;

create or replace function qt.m_discard_draft(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me);
begin
  if d->>'status' <> 'draft' then perform qt.fail(409, 'err.app_locked'); end if;
  delete from qt.applications where id = d->>'id';   -- its files go with it
  return null;
end $$;

-- Anyone with the number + registered mobile: status, bank and branch only. No personal data, no files.
create or replace function qt.m_track_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare num text := upper(btrim(coalesce(a->>'number', ''))); ph text := btrim(coalesce(a->>'phone', '')); ap qt.applications; owner_phone text;
begin
  if num !~ '^QT-\d{4}-\d{6}$' then perform qt.fail(422, 'err.track_format'); end if;
  perform qt.validate_phone(ph);
  select * into ap from qt.applications where number = num;
  if found then select phone into owner_phone from qt.users where id = ap.user_id; end if;
  -- Same answer for "no such number" and "wrong mobile", so numbers cannot be probed.
  if ap.id is null or owner_phone is distinct from ph then perform qt.fail(404, 'err.track_not_found'); end if;
  return jsonb_build_object('number', num, 'serviceName', ap.doc->'serviceName', 'bankName', ap.doc->'bankName',
    'branchName', ap.doc->'branchName', 'status', ap.status, 'submittedAt', coalesce(ap.submitted_at, ap.created_at),
    'history', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at', h->'at', 'status', h->'status', 'by', h->'by', 'resubmitted', h->'resubmitted'))
                          order by i) from jsonb_array_elements(ap.doc->'history') with ordinality x(h, i)
                        where coalesce((h->>'internal')::boolean, false) = false), '[]'::jsonb));
end $$;

create or replace function qt.m_resubmit_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me); left_n int; t bigint := qt.now_ms();
begin
  if d->>'status' <> 'action_required' then perform qt.fail(409, 'err.app_locked'); end if;
  select count(*) into left_n from jsonb_each(d->'checks') x(k, v) where v->>'status' = 'rejected';
  if left_n > 0 then perform qt.fail(422, 'err.rejected_left', jsonb_build_object('n', left_n)); end if;
  -- Back in the office queue; documents already verified stay verified.
  d := (d - 'reviewer' - 'citizenMessage') || jsonb_build_object('status', 'submitted', 'updatedAt', t,
    'history', (d->'history') || jsonb_build_array(jsonb_build_object('at', t, 'status', 'submitted', 'by', 'citizen', 'resubmitted', true)));
  perform qt.save_app(d);
  perform qt.log(qt.actor(me), 'app.resubmit', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'bankId', d->>'bankId', 'branchId', d->>'branchId', 'detail', jsonb_build_object('number', coalesce(d->>'number', ''))));
  return qt.for_citizen(d);
end $$;

do $$ begin perform qt.reg('start_application', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('list_my_applications', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('get_application', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('save_application_form', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('save_gold_items', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('upload_document', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('remove_document', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('set_document_rotation', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('get_document_file', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('submit_application', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('withdraw_application', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('discard_draft', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('track_application', 'public'); end $$;
do $$ begin perform qt.reg('resubmit_application', 'customer', array['customer']); end $$;

-- ======================== 006_office.sql
-- Q-Tech backend, part 6: the office side. Application review (clerk -> manager, four-eyes rule),
-- staff accounts, audit log, reports, spreadsheet export and the overview numbers.

-- ---------------------------------------------------------------- review helpers
create or replace function qt.ref(me jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', me->>'id', 'name', me->>'name')
$$;

create or replace function qt.to_staff_app(d jsonb) returns jsonb language sql stable as $$
  select d || jsonb_build_object('applicant', coalesce(
    (select jsonb_build_object('name', u.name, 'email', u.email, 'phone', u.phone) from qt.users u where u.id = d->>'userId'),
    '{"name":"—","email":"—","phone":"—"}'::jsonb))
$$;

-- Staff only see submitted applications of their own branch; anything else looks missing.
create or replace function qt.staff_app(p_id text, me jsonb) returns jsonb language plpgsql as $$
declare d jsonb;
begin
  select doc into d from qt.applications where id = p_id and status <> 'draft' and branch_id = me->>'branchId' for update;
  if not found then perform qt.fail(404, 'err.app_not_found'); end if;
  return d;
end $$;

-- Only the clerk who started the review may change its checks or move it on.
create or replace function qt.as_reviewer(d jsonb, me jsonb) returns void language plpgsql as $$
begin
  if d->>'status' <> 'under_review' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  if d->'reviewer'->>'id' is distinct from me->>'id' then
    perform qt.fail(409, 'err.not_reviewer', jsonb_build_object('name', coalesce(d->'reviewer'->>'name', '')));
  end if;
end $$;

create or replace function qt.unchecked(d jsonb) returns int language sql immutable as $$
  select count(*)::int from jsonb_object_keys(d->'files') k where coalesce(d->'checks'->k->>'status', 'pending') = 'pending'
$$;

create or replace function qt.save_staff_app(d jsonb) returns jsonb language plpgsql as $$
begin
  return qt.to_staff_app(qt.save_app(d || jsonb_build_object('updatedAt', qt.now_ms())));
end $$;

create or replace function qt.push_history(d jsonb, ev jsonb) returns jsonb language sql immutable as $$
  select jsonb_set(d, '{history}', (d->'history') || jsonb_build_array(ev))
$$;

-- ---------------------------------------------------------------- review (clerk, manager)
create or replace function qt.m_list_applications_for_staff(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare q text := lower(btrim(coalesce(a->>'q', '')));
begin
  return coalesce((
    select jsonb_agg(x.s order by coalesce((x.s->>'submittedAt')::bigint, 0))   -- oldest first: first come, first served
    from (select qt.to_staff_app(doc) s from qt.applications
          where status <> 'draft' and branch_id = me->>'branchId'
            and (coalesce(a->>'status', '') = '' or status = a->>'status')) x
    where q = '' or exists (select 1 from unnest(array[coalesce(x.s->>'number', ''), x.s->'applicant'->>'name', x.s->'applicant'->>'email',
                                                      x.s->'applicant'->>'phone', x.s->'form'->>'fullName', x.s->'serviceName'->>'en']) v
                            where strpos(lower(v), q) > 0)
  ), '[]'::jsonb);
end $$;

create or replace function qt.m_get_application_for_staff(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  return qt.to_staff_app(qt.staff_app(a->>'id', me));
end $$;

create or replace function qt.m_get_staff_document_file(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me);
begin
  if not ((d->'files') ? (a->>'docId')) then perform qt.fail(404, 'err.doc_not_found'); end if;
  if (d->'files'->(a->>'docId')->>'blocked') = 'true' then perform qt.fail(410, 'err.file_blocked'); end if;
  perform qt.log_view(me, d, a->>'docId');   -- every staff view is recorded; the customer can see who looked
  return qt.file_out(d->>'id', a->>'docId');
end $$;

create or replace function qt.m_start_review(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me);
begin
  if d->>'status' = 'under_review' and d->'reviewer'->>'id' = me->>'id' then return qt.to_staff_app(d); end if;
  if d->>'status' = 'under_review' then perform qt.fail(409, 'err.review_taken', jsonb_build_object('name', coalesce(d->'reviewer'->>'name', ''))); end if;
  if d->>'status' <> 'submitted' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  d := qt.push_history(d || jsonb_build_object('status', 'under_review', 'reviewer', qt.ref(me)),
                       jsonb_build_object('at', qt.now_ms(), 'status', 'under_review', 'by', 'clerk'));
  perform qt.log(qt.actor(me), 'app.review_start', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''))));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_set_doc_check(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); v_doc text := a->>'docId'; st text := a->>'status';
        reason text := left(btrim(coalesce(a->>'reason', '')), 200); doc_name text;
begin
  perform qt.as_reviewer(d, me);
  if not ((d->'files') ? v_doc) then perform qt.fail(404, 'err.doc_not_found'); end if;
  if st is null or st not in ('verified', 'rejected') then perform qt.fail(422, 'err.forbidden'); end if;
  if st = 'rejected' and length(reason) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"reason"}'); end if;
  d := jsonb_set(d, array['checks', v_doc], jsonb_build_object('status', st, 'by', me->>'name', 'at', qt.now_ms())
         || case when st = 'rejected' then jsonb_build_object('reason', reason) else '{}'::jsonb end);
  doc_name := coalesce((select x->'name'->>'en' from jsonb_array_elements(d->'documents') x where x->>'id' = v_doc), v_doc);
  perform qt.log(qt.actor(me), case when st = 'verified' then 'app.doc_verify' else 'app.doc_reject' end,
    jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName', 'detail',
      jsonb_build_object('number', coalesce(d->>'number', ''), 'doc', doc_name)
        || case when st = 'rejected' then jsonb_build_object('reason', reason) else '{}'::jsonb end));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_send_back_to_citizen(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); pend int; rej int; msg text := left(btrim(coalesce(a->>'message', '')), 300);
begin
  perform qt.as_reviewer(d, me);
  pend := qt.unchecked(d);
  if pend > 0 then perform qt.fail(422, 'err.checks_pending', jsonb_build_object('n', pend)); end if;
  select count(*) into rej from jsonb_each(d->'checks') x(k, v) where v->>'status' = 'rejected';
  if rej = 0 then perform qt.fail(422, 'err.none_rejected'); end if;
  d := (d - 'citizenMessage') || jsonb_build_object('status', 'action_required')
       || case when msg <> '' then jsonb_build_object('citizenMessage', msg) else '{}'::jsonb end;
  d := qt.push_history(d, jsonb_build_object('at', qt.now_ms(), 'status', 'action_required', 'by', 'clerk')
                          || case when msg <> '' then jsonb_build_object('note', msg) else '{}'::jsonb end);
  perform qt.notify(d->>'userId', jsonb_build_object(
    'en', format('Application %s: %s document(s) need to be uploaded again. Open Q-Tech to see why.', d->>'number', rej),
    'hi', format('आवेदन %s: %s दस्तावेज़ फिर से अपलोड करने हैं। कारण देखने के लिए Q-Tech खोलें।', d->>'number', rej),
    'kn', format('ಅರ್ಜಿ %s: %s ದಾಖಲೆ(ಗಳನ್ನು) ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಬೇಕು. ಕಾರಣ ನೋಡಲು Q-Tech ತೆರೆಯಿರಿ.', d->>'number', rej)));
  perform qt.log(qt.actor(me), 'app.send_back', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'rejected', rej)));
  return qt.save_staff_app(d);
end $$;

-- Gold loans: the clerk records the test of the gold, done at the branch in front of the customer.
create or replace function qt.m_record_appraisal(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  d jsonb := qt.staff_app(a->>'id', me); i jsonb := coalesce(a->'input', '{}');
  gross numeric := round(qt.num(i->>'grossGrams') * 100) / 100; net numeric := round(qt.num(i->>'netGrams') * 100) / 100;
  k numeric := qt.num(i->>'karat'); ded text := left(btrim(coalesce(i->>'deductions', '')), 300); rate numeric; val bigint; ml jsonb;
begin
  perform qt.as_reviewer(d, me);
  if not (d ? 'gold') then perform qt.fail(422, 'err.not_gold'); end if;
  if gross is null or gross <= 0 or gross > 1050 then perform qt.fail(422, 'err.appr_gross', '{"field":"gross"}'); end if;
  if net is null or net <= 0 or net > gross then perform qt.fail(422, 'err.appr_net', '{"field":"net"}'); end if;
  if k is null or k not in (24, 22, 20, 18) then perform qt.fail(422, 'err.gold_karat', '{"field":"karat","n":1}'); end if;
  -- RBI: any deduction must be explained to the borrower.
  if net < gross and length(ded) < 5 then perform qt.fail(422, 'err.appr_deductions', '{"field":"deductions"}'); end if;
  select (gold_rate->>'perGram')::numeric into rate from qt.banks where id = d->>'bankId';
  if rate is null then perform qt.fail(409, 'err.gold_rate_missing'); end if;
  val := qt.gold_value(net, k::int, rate);
  ml := qt.max_loan(val);
  d := d || jsonb_build_object('appraisal', jsonb_build_object('grossGrams', gross, 'netGrams', net, 'karat', k::int, 'deductions', ded,
    'rate', rate, 'value', val, 'loan', ml->'amount', 'ltv', ml->'ltv', 'by', qt.ref(me), 'at', qt.now_ms()));
  perform qt.log(qt.actor(me), 'app.appraise', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'net', net, 'karat', k::int, 'value', val, 'loan', ml->'amount')));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_forward_to_manager(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); pend int; rec text := a->>'recommendation'; note text := left(btrim(coalesce(a->>'note', '')), 300);
begin
  perform qt.as_reviewer(d, me);
  pend := qt.unchecked(d);
  if pend > 0 then perform qt.fail(422, 'err.checks_pending', jsonb_build_object('n', pend)); end if;
  if rec is null or rec not in ('approve', 'reject') then perform qt.fail(422, 'err.forbidden'); end if;
  if rec = 'approve' and exists (select 1 from jsonb_each(d->'checks') x(k, v) where v->>'status' = 'rejected') then
    perform qt.fail(422, 'err.cannot_recommend_approve');
  end if;
  -- Gold loans: the gold must have been tested at the branch before anyone can recommend lending against it.
  if rec = 'approve' and d ? 'gold' and not (d ? 'appraisal') then perform qt.fail(422, 'err.gold_appraisal_required'); end if;
  if rec = 'reject' and length(note) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"note"}'); end if;
  d := qt.push_history(d || jsonb_build_object('status', 'forwarded',
         'recommendation', jsonb_build_object('decision', rec, 'note', note, 'by', qt.ref(me), 'at', qt.now_ms())),
       jsonb_build_object('at', qt.now_ms(), 'status', 'forwarded', 'by', 'clerk'));
  perform qt.log(qt.actor(me), 'app.forward', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'recommendation', rec)));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_decide_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); dec text := a->>'decision'; note text := left(btrim(coalesce(a->>'note', '')), 300); st text;
begin
  if d->>'status' <> 'forwarded' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  -- Four-eyes rule: whoever reviewed the documents cannot also give the final decision.
  if d->'reviewer'->>'id' = me->>'id' or d->'recommendation'->'by'->>'id' = me->>'id' then perform qt.fail(403, 'err.own_work'); end if;
  if dec is null or dec not in ('approve', 'reject') then perform qt.fail(422, 'err.forbidden'); end if;
  if dec = 'reject' and length(note) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"note"}'); end if;
  st := case when dec = 'approve' then 'approved' else 'rejected' end;
  d := qt.push_history(d || jsonb_build_object('status', st,
         'decision', jsonb_build_object('decision', dec, 'note', note, 'by', qt.ref(me), 'at', qt.now_ms())),
       jsonb_build_object('at', qt.now_ms(), 'status', st, 'by', 'manager') || case when note <> '' then jsonb_build_object('note', note) else '{}'::jsonb end);
  perform qt.notify(d->>'userId', case when dec = 'approve' then jsonb_build_object(
      'en', format('Application %s is APPROVED. Open Q-Tech for details.', d->>'number'),
      'hi', format('आवेदन %s स्वीकृत हो गया है। विवरण के लिए Q-Tech खोलें।', d->>'number'),
      'kn', format('ಅರ್ಜಿ %s ಅನುಮೋದನೆಯಾಗಿದೆ. ವಿವರಗಳಿಗೆ Q-Tech ತೆರೆಯಿರಿ.', d->>'number'))
    else jsonb_build_object(
      'en', format('Application %s was rejected. Open Q-Tech to see the reason.', d->>'number'),
      'hi', format('आवेदन %s अस्वीकृत हुआ। कारण देखने के लिए Q-Tech खोलें।', d->>'number'),
      'kn', format('ಅರ್ಜಿ %s ತಿರಸ್ಕೃತವಾಗಿದೆ. ಕಾರಣ ನೋಡಲು Q-Tech ತೆರೆಯಿರಿ.', d->>'number')) end);
  perform qt.log(qt.actor(me), case when dec = 'approve' then 'app.approve' else 'app.reject' end,
    jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
      'detail', jsonb_build_object('number', coalesce(d->>'number', '')) || case when note <> '' then jsonb_build_object('note', note) else '{}'::jsonb end));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_return_to_clerk(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); note text := left(btrim(coalesce(a->>'note', '')), 300);
begin
  if d->>'status' <> 'forwarded' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  if length(note) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"note"}'); end if;
  d := qt.push_history((d - 'recommendation') || '{"status":"under_review"}'::jsonb,   -- same clerk continues
       jsonb_build_object('at', qt.now_ms(), 'status', 'under_review', 'by', 'manager', 'note', note, 'internal', true));
  perform qt.log(qt.actor(me), 'app.return', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'note', note)));
  return qt.save_staff_app(d);
end $$;

-- Manager: take an application away from the clerk reviewing it. clerkId = another active clerk of this branch,
-- or null to put it back in "to review" for anyone. The document checks done so far are kept.
create or replace function qt.m_reassign_review(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); c qt.users; v_from text; v_to text := '';
begin
  if d->>'status' <> 'under_review' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  v_from := coalesce(d->'reviewer'->>'name', '');
  if coalesce(a->>'clerkId', '') <> '' then
    select * into c from qt.users where id = a->>'clerkId';
    if not found or c.role <> 'clerk' or c.branch_id is distinct from me->>'branchId' or c.disabled then
      perform qt.fail(422, 'err.clerk_invalid', '{"field":"clerk"}');
    end if;
    if c.id = d->'reviewer'->>'id' then perform qt.fail(409, 'err.same_reviewer', '{"field":"clerk"}'); end if;
    d := d || jsonb_build_object('reviewer', jsonb_build_object('id', c.id, 'name', c.name));
    v_to := c.name;
  else
    d := (d - 'reviewer') || '{"status":"submitted"}'::jsonb;
  end if;
  d := qt.push_history(d, jsonb_build_object('at', qt.now_ms(), 'status', d->>'status', 'by', 'manager', 'internal', true,
    'note', case when v_to <> '' then 'Reassigned to ' || v_to else 'Returned to the review queue' end));
  perform qt.log(qt.actor(me), 'app.reassign', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'from', v_from, 'to', case when v_to <> '' then v_to else '-' end)));
  return qt.save_staff_app(d);
end $$;

-- ---------------------------------------------------------------- staff accounts
-- Who manages whom: super-admin -> bank admins, managers, clerks of every bank; bank admin -> managers and clerks
-- of their bank; branch manager -> clerks of their branch. Nobody manages a super-admin, nobody changes themselves.
create or replace function qt.can_manage(me jsonb, t_role text, t_bank text, t_branch text) returns boolean language sql immutable as $$
  select case
    when t_role in ('superadmin', 'customer') then false
    when me->>'role' = 'superadmin' then true
    when me->>'role' = 'admin' then t_role in ('clerk', 'manager') and t_bank is not distinct from me->>'bankId'
    else me->>'role' = 'manager' and t_role = 'clerk' and t_branch is not distinct from me->>'branchId' end
$$;

create or replace function qt.account_json(u qt.users) returns jsonb language sql stable as $$
  select qt.user_json(u) || jsonb_build_object('disabled', u.disabled, 'locked', u.locked_until > qt.now_ms(), 'createdAt', u.created_at)
$$;

create or replace function qt.m_list_staff(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(qt.account_json(u) order by coalesce(u.bank_id, ''), coalesce(u.branch_id, ''),
      array_position(array['superadmin','admin','manager','clerk'], u.role), u.name), '[]'::jsonb)
  from qt.users u
  where u.role <> 'customer'
    and (me->>'role' = 'superadmin' or (case when me->>'role' = 'admin' then u.bank_id = me->>'bankId' else u.branch_id = me->>'branchId' end))
$$;

create or replace function qt.m_create_staff(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  i jsonb := coalesce(a->'input', '{}'); r text := i->>'role'; bank text; branch text; nm text := btrim(coalesce(i->>'name', ''));
  em text; ph text := btrim(coalesce(i->>'phone', '')); pw text := coalesce(i->>'password', ''); u qt.users;
begin
  if r is null or r not in ('clerk', 'manager', 'admin', 'superadmin') then perform qt.fail(403, 'err.forbidden'); end if;
  -- Where the new account belongs: forced to your own bank / branch unless you are the super-admin.
  bank := case when me->>'role' = 'superadmin' then i->>'bankId' else me->>'bankId' end;
  branch := case when me->>'role' = 'manager' then me->>'branchId' when r = 'admin' then null else i->>'branchId' end;
  if bank is null or not exists (select 1 from qt.banks where id = bank) then perform qt.fail(422, 'err.bank_required', '{"field":"bank"}'); end if;
  if r <> 'admin' and not exists (select 1 from qt.branches where id = branch and bank_id = bank) then
    perform qt.fail(422, 'err.branch_required', '{"field":"branch"}');
  end if;
  if not qt.can_manage(me, r, bank, branch) then perform qt.fail(403, 'err.forbidden'); end if;
  if length(nm) < 2 then perform qt.fail(422, 'err.name_required', '{"field":"name"}'); end if;
  perform qt.validate_email(i->>'email');
  em := lower(btrim(i->>'email'));
  if ph !~ '^\d{10}$' then perform qt.fail(422, 'err.phone_invalid', '{"field":"phone"}'); end if;
  if length(pw) < 8 or pw !~ '\d' or pw !~ '[A-Za-z]' then perform qt.fail(422, 'err.staff_password', '{"field":"password"}'); end if;
  if exists (select 1 from qt.users where email = em) then perform qt.fail(409, 'err.staff_exists', '{"field":"email"}'); end if;
  insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at)
  values ('u-' || left(replace(qt.uid(), '-', ''), 10), nm, em, ph, r, bank, case when r = 'admin' then null else branch end,
          extensions.crypt(pw, extensions.gen_salt('bf')), true, qt.now_ms())
  returning * into u;
  perform qt.log(qt.actor(me), 'staff.create', jsonb_strip_nulls(jsonb_build_object('targetId', u.id, 'bankId', u.bank_id, 'branchId', u.branch_id,
    'detail', jsonb_build_object('name', u.name, 'email', u.email, 'role', u.role))));
  return qt.account_json(u);
end $$;

create or replace function qt.manageable(me jsonb, p_id text) returns qt.users language plpgsql as $$
declare u qt.users;
begin
  select * into u from qt.users where id = p_id and role <> 'customer' for update;
  if not found then perform qt.fail(404, 'err.staff_not_found'); end if;
  if u.id = me->>'id' then perform qt.fail(409, 'err.self_change'); end if;
  if not qt.can_manage(me, u.role, u.bank_id, u.branch_id) then perform qt.fail(403, 'err.forbidden'); end if;
  return u;
end $$;

create or replace function qt.m_set_staff_active(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare u qt.users := qt.manageable(me, a->>'id'); on_ boolean := (a->>'active') = 'true';
begin
  if u.disabled = not on_ then return qt.account_json(u); end if;
  update qt.users set disabled = not on_ where id = u.id returning * into u;
  -- A disabled account's open session ends at its next call (qt.auth answers err.account_disabled).
  perform qt.log(qt.actor(me), case when on_ then 'staff.enable' else 'staff.disable' end,
    jsonb_strip_nulls(jsonb_build_object('targetId', u.id, 'bankId', u.bank_id, 'branchId', u.branch_id,
      'detail', jsonb_build_object('name', u.name, 'email', u.email))));
  return qt.account_json(u);
end $$;

create or replace function qt.m_reset_staff_password(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare u qt.users := qt.manageable(me, a->>'id'); pw text := coalesce(a->>'password', '');
begin
  if length(pw) < 8 or pw !~ '\d' or pw !~ '[A-Za-z]' then perform qt.fail(422, 'err.staff_password', '{"field":"password"}'); end if;
  update qt.users set password_hash = extensions.crypt(pw, extensions.gen_salt('bf')), failed_logins = 0, locked_until = 0 where id = u.id;
  perform qt.log(qt.actor(me), 'staff.reset', jsonb_strip_nulls(jsonb_build_object('targetId', u.id, 'bankId', u.bank_id, 'branchId', u.branch_id,
    'detail', jsonb_build_object('name', u.name, 'email', u.email))));
  return null;
end $$;

-- ---------------------------------------------------------------- audit log
create or replace function qt.audit_json(e qt.audit) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object('id', e.id::text, 'at', e.at, 'actorId', e.actor_id, 'actorName', e.actor_name,
    'actorEmail', e.actor_email, 'actorRole', e.actor_role, 'action', e.action, 'bankId', e.bank_id, 'branchId', e.branch_id,
    'targetId', e.target_id, 'targetName', e.target_name, 'detail', e.detail, 'hash', e.hash))
$$;

-- Super-admin: everything. Bank admin: their bank. Manager: their branch.
create or replace function qt.sees_audit(me jsonb, e qt.audit) returns boolean language sql immutable as $$
  select me->>'role' = 'superadmin'
      or (me->>'role' = 'admin' and e.bank_id = me->>'bankId')
      or (me->>'role' = 'manager' and e.branch_id = me->>'branchId')
$$;

create or replace function qt.m_list_audit_log(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare q text := lower(btrim(coalesce(a->>'q', ''))); act text := coalesce(a->>'action', '');
begin
  return coalesce((select jsonb_agg(qt.audit_json(e) order by e.id desc) from (
    select * from qt.audit e
    where qt.sees_audit(me, e)
      and (act = '' or e.action like act || '%')
      and (q = '' or strpos(lower(e.actor_name), q) > 0 or strpos(lower(e.actor_email), q) > 0
           or strpos(lower(coalesce(e.target_name->>'en', '')), q) > 0
           or exists (select 1 from jsonb_each_text(coalesce(e.detail, '{}')) x where strpos(lower(x.value), q) > 0))
    order by e.id desc limit 2000) e), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- reports, export, overview
-- Who may see a record: manager = own branch, bank admin = own bank, super-admin = everything.
create or replace function qt.in_scope(me jsonb, p_bank text, p_branch text) returns boolean language sql immutable as $$
  select case me->>'role' when 'superadmin' then true when 'admin' then p_bank = me->>'bankId' else p_branch = me->>'branchId' end
$$;

create or replace function qt.m_get_report(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare n int := case when qt.num(a->>'days') = 30 then 30 else 7 end; first_day date; days text[];
        tokens jsonb; apps jsonb; by_svc jsonb; by_hour jsonb;
begin
  perform qt.expire_old();
  first_day := qt.today()::date - (n - 1);
  select array_agg(to_char(first_day + i, 'YYYY-MM-DD') order by i) into days from generate_series(0, n - 1) i;

  create temp table if not exists _rb(date text, time text, status text, service_id text) on commit drop;
  create temp table if not exists _ra(service_id text, status text, sub_day text, dec_day text) on commit drop;
  truncate _rb; truncate _ra;
  insert into _rb select b.date, b.time, b.status, b.service_id from qt.bookings b join qt.branches br on br.id = b.branch_id
    where qt.in_scope(me, br.bank_id, b.branch_id) and b.date = any (days);
  insert into _ra select ap.service_id, ap.status,
      case when ap.submitted_at is not null then qt.ymd(ap.submitted_at) end,
      case when ap.status in ('approved', 'rejected') and ap.doc ? 'decision' then qt.ymd((ap.doc->'decision'->>'at')::bigint) end
    from qt.applications ap where qt.in_scope(me, ap.bank_id, ap.branch_id);

  select jsonb_agg(jsonb_build_object(
      'served', (select count(*) from _rb where date = d and status = 'served'),
      'noShow', (select count(*) from _rb where date = d and status in ('no_show', 'expired')),
      'cancelled', (select count(*) from _rb where date = d and status = 'cancelled'),
      'waiting', (select count(*) from _rb where date = d and status = 'booked')) order by o)
    into tokens from unnest(days) with ordinality x(d, o);
  select jsonb_agg(jsonb_build_object(
      'submitted', (select count(*) from _ra where sub_day = d),
      'approved', (select count(*) from _ra where dec_day = d and status = 'approved'),
      'rejected', (select count(*) from _ra where dec_day = d and status = 'rejected')) order by o)
    into apps from unnest(days) with ordinality x(d, o);
  select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'n', c) order by h), '[]'::jsonb) into by_hour from (
    select substr(time, 1, 2)::int h, count(*) c from _rb where status <> 'cancelled' group by 1) z;
  select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', coalesce(s.name, jsonb_build_object('en', z.id, 'hi', z.id, 'kn', z.id)),
      'bank', coalesce((select short from qt.banks where id = s.bank_id), ''), 'tokens', z.t, 'apps', z.ap, 'approved', z.ok)
      order by z.t + z.ap desc, coalesce(s.name->>'en', z.id)), '[]'::jsonb)
    into by_svc
    from (select id, sum(t)::int t, sum(ap)::int ap, sum(ok)::int ok from (
            select service_id id, 1 t, 0 ap, 0 ok from _rb where status <> 'cancelled'
            union all select service_id, 0, 1, 0 from _ra where sub_day = any (days)
            union all select service_id, 0, 0, 1 from _ra where dec_day = any (days) and status = 'approved') u group by id) z
    left join qt.services s on s.id = z.id;
  return jsonb_build_object('days', to_jsonb(days), 'tokens', tokens, 'apps', apps, 'byService', by_svc, 'byHour', by_hour,
    'totals', jsonb_build_object(
      'tokens', (select count(*) from _rb where status <> 'cancelled'),
      'served', (select count(*) from _rb where status = 'served'),
      'noShow', (select count(*) from _rb where status in ('no_show', 'expired')),
      'submitted', (select count(*) from _ra where sub_day = any (days)),
      'approved', (select count(*) from _ra where dec_day = any (days) and status = 'approved'),
      'rejected', (select count(*) from _ra where dec_day = any (days) and status = 'rejected')));
end $$;

create or replace function qt.stamp(ms bigint) returns text language sql immutable as $$
  select case when ms is null then '' else to_char(to_timestamp(ms / 1000.0) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') end
$$;

-- Rows for a spreadsheet (first row = column names). No phone numbers, addresses or files. Every export is logged.
create or replace function qt.m_export_rows(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare k text := a->>'kind'; rows jsonb;
begin
  perform qt.expire_old();
  if k = 'applications' then
    select jsonb_build_array(jsonb_build_array('Number', 'Bank', 'Branch', 'Service', 'Applicant', 'Status', 'Submitted (UTC)', 'Decided (UTC)', 'Decision note'))
      || coalesce(jsonb_agg(jsonb_build_array(ap.number, ap.doc->'bankName'->>'en', ap.doc->'branchName'->>'en', ap.doc->'serviceName'->>'en',
           ap.doc->'form'->>'fullName', ap.status, qt.stamp(ap.submitted_at), qt.stamp((ap.doc->'decision'->>'at')::bigint),
           coalesce(ap.doc->'decision'->>'note', '')) order by ap.submitted_at desc), '[]'::jsonb)
      into rows from qt.applications ap where ap.number is not null and qt.in_scope(me, ap.bank_id, ap.branch_id);
  elsif k = 'tokens' then
    select jsonb_build_array(jsonb_build_array('Date', 'Time', 'Token', 'Bank', 'Branch', 'Service', 'Status', 'Counter', 'Called (UTC)', 'Finished (UTC)'))
      || coalesce(jsonb_agg(jsonb_build_array(b.date, b.time, b.number, coalesce(bk.short, ''), coalesce(br.name->>'en', b.branch_id),
           coalesce(s.name->>'en', b.service_id), b.status, coalesce(b.called_counter::text, ''), qt.stamp(b.called_at), qt.stamp(b.finished_at))
           order by b.date || b.time desc), '[]'::jsonb)
      into rows from qt.bookings b join qt.branches br on br.id = b.branch_id left join qt.banks bk on bk.id = br.bank_id
      left join qt.services s on s.id = b.service_id
      where qt.in_scope(me, br.bank_id, b.branch_id);
  elsif k = 'audit' then
    select jsonb_build_array(jsonb_build_array('When (UTC)', 'Who', 'Role', 'Action', 'Target', 'Details'))
      || coalesce(jsonb_agg(jsonb_build_array(qt.stamp(e.at), e.actor_name, e.actor_role, e.action, coalesce(e.target_name->>'en', ''),
           coalesce((select string_agg(x.key || '=' || x.value, '; ') from jsonb_each_text(coalesce(e.detail, '{}')) x), ''))
           order by e.id desc), '[]'::jsonb)
      into rows from qt.audit e where qt.sees_audit(me, e);
  else
    perform qt.fail(422, 'err.export_kind');
  end if;
  perform qt.log(qt.actor(me), 'report.export', jsonb_build_object('detail', jsonb_build_object('kind', k, 'rows', jsonb_array_length(rows) - 1)));
  return rows;
end $$;

create or replace function qt.m_get_staff_overview(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare today text := qt.today();
begin
  perform qt.expire_old();
  return (
    with ap as (select status, case when doc ? 'decision' then qt.ymd((doc->'decision'->>'at')::bigint) end dec_day
                from qt.applications where qt.in_scope(me, bank_id, branch_id)),
         bk as (select b.status from qt.bookings b join qt.branches br on br.id = b.branch_id
                where b.date = today and qt.in_scope(me, br.bank_id, b.branch_id))
    select jsonb_build_object(
      'waitingReview', (select count(*) from ap where status = 'submitted'),
      'inReview', (select count(*) from ap where status = 'under_review'),
      'actionNeeded', (select count(*) from ap where status = 'action_required'),
      'awaitingDecision', (select count(*) from ap where status = 'forwarded'),
      'approvedToday', (select count(*) from ap where status = 'approved' and dec_day = today),
      'rejectedToday', (select count(*) from ap where status = 'rejected' and dec_day = today),
      'queueWaiting', (select count(*) from bk where status = 'booked'),
      'servedToday', (select count(*) from bk where status = 'served')));
end $$;

do $$ begin perform qt.reg('list_applications_for_staff', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('get_application_for_staff', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('get_staff_document_file', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('start_review', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('set_doc_check', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('send_back_to_citizen', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('record_appraisal', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('forward_to_manager', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('decide_application', 'staff', array['manager']); end $$;
do $$ begin perform qt.reg('return_to_clerk', 'staff', array['manager']); end $$;
do $$ begin perform qt.reg('list_staff', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('create_staff', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('set_staff_active', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('reset_staff_password', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('list_audit_log', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('get_report', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('export_rows', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('get_staff_overview', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('reassign_review', 'staff', array['manager']); end $$;

-- ======================== 007_seed.sql
-- Q-Tech backend, part 7: starter data (generated by scripts/make-seed-sql.ts; do not edit by hand).
-- Safe to run again: rows that already exist are left alone.
-- The demo passwords below are public (they are in the README). Change them before real use.

insert into qt.banks(id, name, short, sector, active, gold_rate, features, sort) values ('sbi', '{"en":"State Bank of India","hi":"भारतीय स्टेट बैंक","kn":"ಭಾರತೀಯ ಸ್ಟೇಟ್ ಬ್ಯಾಂಕ್"}'::jsonb, 'SBI', 'public', true, '{"perGram":13000,"at":0,"by":"Starter data"}'::jsonb, '{}'::jsonb, 1) on conflict (id) do nothing;
insert into qt.banks(id, name, short, sector, active, gold_rate, features, sort) values ('pnb', '{"en":"Punjab National Bank","hi":"पंजाब नैशनल बैंक","kn":"ಪಂಜಾಬ್ ನ್ಯಾಷನಲ್ ಬ್ಯಾಂಕ್"}'::jsonb, 'PNB', 'public', true, '{"perGram":13000,"at":0,"by":"Starter data"}'::jsonb, '{}'::jsonb, 2) on conflict (id) do nothing;
insert into qt.banks(id, name, short, sector, active, gold_rate, features, sort) values ('canara', '{"en":"Canara Bank","hi":"केनरा बैंक","kn":"ಕೆನರಾ ಬ್ಯಾಂಕ್"}'::jsonb, 'Canara', 'public', true, '{"perGram":13000,"at":0,"by":"Starter data"}'::jsonb, '{}'::jsonb, 3) on conflict (id) do nothing;
insert into qt.banks(id, name, short, sector, active, gold_rate, features, sort) values ('hdfc', '{"en":"HDFC Bank","hi":"एचडीएफसी बैंक","kn":"ಎಚ್‌ಡಿಎಫ್‌ಸಿ ಬ್ಯಾಂಕ್"}'::jsonb, 'HDFC', 'private', true, '{"perGram":13000,"at":0,"by":"Starter data"}'::jsonb, '{}'::jsonb, 4) on conflict (id) do nothing;
insert into qt.banks(id, name, short, sector, active, gold_rate, features, sort) values ('icici', '{"en":"ICICI Bank","hi":"आईसीआईसीआई बैंक","kn":"ಐಸಿಐಸಿಐ ಬ್ಯಾಂಕ್"}'::jsonb, 'ICICI', 'private', true, '{"perGram":13000,"at":0,"by":"Starter data"}'::jsonb, '{}'::jsonb, 5) on conflict (id) do nothing;
insert into qt.banks(id, name, short, sector, active, gold_rate, features, sort) values ('axis', '{"en":"Axis Bank","hi":"एक्सिस बैंक","kn":"ಆಕ್ಸಿಸ್ ಬ್ಯಾಂಕ್"}'::jsonb, 'Axis', 'private', true, '{"perGram":13000,"at":0,"by":"Starter data"}'::jsonb, '{}'::jsonb, 6) on conflict (id) do nothing;

insert into qt.branches(id, bank_id, name, city, address, active) values ('sbi-vjn', 'sbi', '{"en":"Vijayanagar","hi":"विजयनगर","kn":"ವಿಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Vijayanagar, Bengaluru","hi":"डेमो पता, विजयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ವಿಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('sbi-jng', 'sbi', '{"en":"Jayanagar","hi":"जयनगर","kn":"ಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Jayanagar, Bengaluru","hi":"डेमो पता, जयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('pnb-vjn', 'pnb', '{"en":"Vijayanagar","hi":"विजयनगर","kn":"ವಿಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Vijayanagar, Bengaluru","hi":"डेमो पता, विजयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ವಿಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('pnb-jng', 'pnb', '{"en":"Jayanagar","hi":"जयनगर","kn":"ಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Jayanagar, Bengaluru","hi":"डेमो पता, जयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('canara-vjn', 'canara', '{"en":"Vijayanagar","hi":"विजयनगर","kn":"ವಿಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Vijayanagar, Bengaluru","hi":"डेमो पता, विजयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ವಿಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('canara-jng', 'canara', '{"en":"Jayanagar","hi":"जयनगर","kn":"ಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Jayanagar, Bengaluru","hi":"डेमो पता, जयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('hdfc-vjn', 'hdfc', '{"en":"Vijayanagar","hi":"विजयनगर","kn":"ವಿಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Vijayanagar, Bengaluru","hi":"डेमो पता, विजयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ವಿಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('hdfc-jng', 'hdfc', '{"en":"Jayanagar","hi":"जयनगर","kn":"ಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Jayanagar, Bengaluru","hi":"डेमो पता, जयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('icici-vjn', 'icici', '{"en":"Vijayanagar","hi":"विजयनगर","kn":"ವಿಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Vijayanagar, Bengaluru","hi":"डेमो पता, विजयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ವಿಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('icici-jng', 'icici', '{"en":"Jayanagar","hi":"जयनगर","kn":"ಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Jayanagar, Bengaluru","hi":"डेमो पता, जयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('axis-vjn', 'axis', '{"en":"Vijayanagar","hi":"विजयनगर","kn":"ವಿಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Vijayanagar, Bengaluru","hi":"डेमो पता, विजयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ವಿಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;
insert into qt.branches(id, bank_id, name, city, address, active) values ('axis-jng', 'axis', '{"en":"Jayanagar","hi":"जयनगर","kn":"ಜಯನಗರ"}'::jsonb, '{"en":"Bengaluru","hi":"बेंगलुरु","kn":"ಬೆಂಗಳೂರು"}'::jsonb, '{"en":"Demo address, Jayanagar, Bengaluru","hi":"डेमो पता, जयनगर, बेंगलुरु","kn":"ಡೆಮೊ ವಿಳಾಸ, ಜಯನಗರ, ಬೆಂಗಳೂರು"}'::jsonb, true) on conflict (id) do nothing;

insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('sbi-savings', 'sbi', 'S', '{"en":"Savings account opening","hi":"बचत खाता खोलना","kn":"ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯುವುದು"}'::jsonb, '{"en":"Accounts","hi":"खाते","kn":"ಖಾತೆಗಳು"}'::jsonb, '{"en":"Open a regular savings account with full KYC.","hi":"पूरे केवाईसी के साथ सामान्य बचत खाता खोलें।","kn":"ಪೂರ್ಣ ಕೆವೈಸಿಯೊಂದಿಗೆ ಸಾಮಾನ್ಯ ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯಿರಿ."}'::jsonb, 0, 1, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"utility","name":{"en":"Utility bill (under 2 months old)","hi":"उपयोगिता बिल (2 महीने से कम पुराना)","kn":"ಯುಟಿಲಿಟಿ ಬಿಲ್ (2 ತಿಂಗಳೊಳಗಿನ)"},"instructions":{"en":"Only if your ID shows an old address. Electricity, water, gas or phone bill.","hi":"केवल यदि पहचान पत्र पर पुराना पता है। बिजली, पानी, गैस या फ़ोन बिल।","kn":"ನಿಮ್ಮ ಗುರುತಿನ ಚೀಟಿಯಲ್ಲಿ ಹಳೆಯ ವಿಳಾಸವಿದ್ದರೆ ಮಾತ್ರ. ವಿದ್ಯುತ್, ನೀರು, ಅನಿಲ ಅಥವಾ ಫೋನ್ ಬಿಲ್."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"utility_bill","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('sbi-rekyc', 'sbi', 'K', '{"en":"KYC update (Re-KYC)","hi":"केवाईसी अपडेट (री-केवाईसी)","kn":"ಕೆವೈಸಿ ನವೀಕರಣ (ರೀ-ಕೆವೈಸಿ)"}'::jsonb, '{"en":"KYC & updates","hi":"केवाईसी और अपडेट","kn":"ಕೆವೈಸಿ ಮತ್ತು ನವೀಕರಣ"}'::jsonb, '{"en":"Periodic KYC update for an existing account, or change of address.","hi":"मौजूदा खाते का आवधिक केवाईसी अपडेट या पते में बदलाव।","kn":"ಈಗಿನ ಖಾತೆಯ ಆವರ್ತಕ ಕೆವೈಸಿ ನವೀಕರಣ ಅಥವಾ ವಿಳಾಸ ಬದಲಾವಣೆ."}'::jsonb, 0, 2, 10, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('sbi-personal', 'sbi', 'P', '{"en":"Personal loan (salaried)","hi":"व्यक्तिगत ऋण (वेतनभोगी)","kn":"ವೈಯಕ್ತಿಕ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Unsecured loan for salaried employees.","hi":"वेतनभोगी कर्मचारियों के लिए बिना ज़मानत ऋण।","kn":"ಸಂಬಳದಾರ ಉದ್ಯೋಗಿಗಳಿಗೆ ಭದ್ರತೆ ರಹಿತ ಸಾಲ."}'::jsonb, 0, 3, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('sbi-home', 'sbi', 'H', '{"en":"Home loan (salaried)","hi":"गृह ऋण (वेतनभोगी)","kn":"ಗೃಹ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan to buy or build a home.","hi":"घर ख़रीदने या बनाने के लिए ऋण।","kn":"ಮನೆ ಖರೀದಿಸಲು ಅಥವಾ ಕಟ್ಟಲು ಸಾಲ."}'::jsonb, 0, 10, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"form16","name":{"en":"Form 16 (latest)","hi":"फ़ॉर्म 16 (नवीनतम)","kn":"ಫಾರ್ಮ್ 16 (ಇತ್ತೀಚಿನ)"},"instructions":{"en":"From your employer.","hi":"आपके नियोक्ता से।","kn":"ನಿಮ್ಮ ಉದ್ಯೋಗದಾತರಿಂದ."},"mandatory":true,"types":["pdf"],"maxMb":5,"ai":{"kind":"form16","mode":"advisory"}},{"id":"itr","name":{"en":"Income tax returns (last 2 years)","hi":"आयकर रिटर्न (पिछले 2 वर्ष)","kn":"ಆದಾಯ ತೆರಿಗೆ ರಿಟರ್ನ್ (ಕಳೆದ 2 ವರ್ಷ)"},"instructions":{"en":"ITR-V acknowledgements.","hi":"ITR-V पावती।","kn":"ITR-V ಸ್ವೀಕೃತಿಗಳು."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"itr","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}},{"id":"sale","name":{"en":"Sale agreement or allotment letter","hi":"बिक्री अनुबंध या आवंटन पत्र","kn":"ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಹಂಚಿಕೆ ಪತ್ರ"},"instructions":{"en":"Stamped agreement of sale, or builder''s allotment letter.","hi":"मुहरबंद बिक्री अनुबंध या बिल्डर का आवंटन पत्र।","kn":"ಮುದ್ರಾಂಕಿತ ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಬಿಲ್ಡರ್ ಹಂಚಿಕೆ ಪತ್ರ."},"mandatory":true,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"plan","name":{"en":"Approved building plan","hi":"स्वीकृत भवन नक्शा","kn":"ಅನುಮೋದಿತ ಕಟ್ಟಡ ನಕ್ಷೆ"},"instructions":{"en":"Copy of the sanctioned plan.","hi":"स्वीकृत नक्शे की प्रति।","kn":"ಮಂಜೂರಾದ ನಕ್ಷೆಯ ಪ್ರತಿ."},"mandatory":false,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"noc","name":{"en":"NOC from builder or society","hi":"बिल्डर या सोसाइटी से एनओसी","kn":"ಬಿಲ್ಡರ್ ಅಥವಾ ಸೊಸೈಟಿಯಿಂದ ಎನ್‌ಒಸಿ"},"instructions":{"en":"No-objection certificate, if applicable.","hi":"अनापत्ति प्रमाणपत्र, यदि लागू हो।","kn":"ಅನ್ವಯಿಸಿದರೆ ಆಕ್ಷೇಪಣೆ ರಹಿತ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":false,"types":["pdf"],"maxMb":5,"ai":{"kind":"property","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('sbi-education', 'sbi', 'E', '{"en":"Education loan","hi":"शिक्षा ऋण","kn":"ಶಿಕ್ಷಣ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan for higher studies in India or abroad, with a parent as co-borrower.","hi":"भारत या विदेश में उच्च शिक्षा के लिए ऋण, अभिभावक सह-उधारकर्ता।","kn":"ಭಾರತ ಅಥವಾ ವಿದೇಶದಲ್ಲಿ ಉನ್ನತ ಶಿಕ್ಷಣಕ್ಕೆ ಸಾಲ, ಪೋಷಕರು ಸಹ-ಸಾಲಗಾರರು."}'::jsonb, 0, 7, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"admission","name":{"en":"Admission letter","hi":"प्रवेश पत्र","kn":"ಪ್ರವೇಶ ಪತ್ರ"},"instructions":{"en":"Proof of admission to the course.","hi":"पाठ्यक्रम में प्रवेश का प्रमाण।","kn":"ಕೋರ್ಸ್‌ಗೆ ಪ್ರವೇಶದ ಪುರಾವೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"admission","mode":"advisory"}},{"id":"fees","name":{"en":"Fee structure / schedule of expenses","hi":"शुल्क संरचना / ख़र्च का विवरण","kn":"ಶುಲ್ಕ ರಚನೆ / ವೆಚ್ಚದ ವಿವರ"},"instructions":{"en":"From the college or university.","hi":"कॉलेज या विश्वविद्यालय से।","kn":"ಕಾಲೇಜು ಅಥವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಿಂದ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5},{"id":"marks","name":{"en":"Marksheet of last qualifying exam","hi":"अंतिम योग्यता परीक्षा की अंकतालिका","kn":"ಕೊನೆಯ ಅರ್ಹತಾ ಪರೀಕ್ಷೆಯ ಅಂಕಪಟ್ಟಿ"},"instructions":{"en":"Plus entrance exam result, if any.","hi":"साथ में प्रवेश परीक्षा का परिणाम, यदि हो।","kn":"ಜೊತೆಗೆ ಪ್ರವೇಶ ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶ, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"marksheet","mode":"advisory"}},{"id":"cob-pan","name":{"en":"Co-borrower (parent) PAN card","hi":"सह-उधारकर्ता (अभिभावक) पैन कार्ड","kn":"ಸಹ-ಸಾಲಗಾರ (ಪೋಷಕ) ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"PAN of the parent or guardian.","hi":"माता-पिता या अभिभावक का पैन।","kn":"ಪೋಷಕರು ಅಥವಾ ರಕ್ಷಕರ ಪ್ಯಾನ್."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict","checkName":false}},{"id":"cob-income","name":{"en":"Co-borrower income proof","hi":"सह-उधारकर्ता आय प्रमाण","kn":"ಸಹ-ಸಾಲಗಾರರ ಆದಾಯ ಪುರಾವೆ"},"instructions":{"en":"Salary slips, ITR or income certificate.","hi":"वेतन पर्ची, आईटीआर या आय प्रमाणपत्र।","kn":"ಸಂಬಳ ಚೀಟಿ, ಐಟಿಆರ್ ಅಥವಾ ಆದಾಯ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('sbi-gold', 'sbi', 'G', '{"en":"Gold loan","hi":"स्वर्ण ऋण (गोल्ड लोन)","kn":"ಚಿನ್ನದ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan against your gold ornaments or bank-sold coins. List your gold online; the branch tests and values it in front of you on your visit.","hi":"आपके सोने के गहनों या बैंक से ख़रीदे सिक्कों पर ऋण। ऑनलाइन अपने सोने की सूची दें; आपके आने पर शाखा आपके सामने उसकी जाँच और मूल्यांकन करेगी।","kn":"ನಿಮ್ಮ ಚಿನ್ನದ ಆಭರಣಗಳು ಅಥವಾ ಬ್ಯಾಂಕ್‌ನಿಂದ ಖರೀದಿಸಿದ ನಾಣ್ಯಗಳ ಮೇಲೆ ಸಾಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಚಿನ್ನದ ಪಟ್ಟಿ ನೀಡಿ; ನೀವು ಬಂದಾಗ ಶಾಖೆ ನಿಮ್ಮ ಎದುರೇ ಅದನ್ನು ಪರೀಕ್ಷಿಸಿ ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತದೆ."}'::jsonb, 0, 1, 30, true, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"gold-bill","name":{"en":"Purchase bill of the gold","hi":"सोने का ख़रीद बिल","kn":"ಚಿನ್ನದ ಖರೀದಿ ಬಿಲ್"},"instructions":{"en":"Jeweller''s invoice for the ornaments or coins, if you have it.","hi":"गहनों या सिक्कों का जौहरी का बिल, यदि आपके पास है।","kn":"ಆಭರಣ ಅಥವಾ ನಾಣ್ಯಗಳ ಆಭರಣ ವ್ಯಾಪಾರಿಯ ಬಿಲ್, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"gold_bill","mode":"advisory"},"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-decl","name":{"en":"Ownership declaration","hi":"स्वामित्व घोषणा","kn":"ಮಾಲೀಕತ್ವ ಘೋಷಣೆ"},"instructions":{"en":"If you have no bill: a signed letter saying the gold is yours and how you got it (bought, gift, inherited).","hi":"बिल न हो तो: हस्ताक्षरित पत्र कि सोना आपका है और कैसे मिला (ख़रीदा, उपहार, विरासत)।","kn":"ಬಿಲ್ ಇಲ್ಲದಿದ್ದರೆ: ಚಿನ್ನ ನಿಮ್ಮದು ಮತ್ತು ಹೇಗೆ ಬಂತು (ಖರೀದಿ, ಉಡುಗೊರೆ, ಪಿತ್ರಾರ್ಜಿತ) ಎಂದು ಸಹಿ ಮಾಡಿದ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-income","name":{"en":"Income proof (loans above ₹2.5 lakh)","hi":"आय प्रमाण (₹2.5 लाख से अधिक ऋण)","kn":"ಆದಾಯ ಪುರಾವೆ (₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಸಾಲ)"},"instructions":{"en":"Salary slips or ITR. Only needed if you want more than ₹2.5 lakh.","hi":"वेतन पर्ची या आईटीआर। केवल ₹2.5 लाख से अधिक के लिए।","kn":"ಸಂಬಳ ಚೀಟಿ ಅಥವಾ ಐಟಿಆರ್. ₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇಕಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('pnb-savings', 'pnb', 'S', '{"en":"Savings account opening","hi":"बचत खाता खोलना","kn":"ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯುವುದು"}'::jsonb, '{"en":"Accounts","hi":"खाते","kn":"ಖಾತೆಗಳು"}'::jsonb, '{"en":"Open a regular savings account with full KYC.","hi":"पूरे केवाईसी के साथ सामान्य बचत खाता खोलें।","kn":"ಪೂರ್ಣ ಕೆವೈಸಿಯೊಂದಿಗೆ ಸಾಮಾನ್ಯ ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯಿರಿ."}'::jsonb, 0, 1, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"utility","name":{"en":"Utility bill (under 2 months old)","hi":"उपयोगिता बिल (2 महीने से कम पुराना)","kn":"ಯುಟಿಲಿಟಿ ಬಿಲ್ (2 ತಿಂಗಳೊಳಗಿನ)"},"instructions":{"en":"Only if your ID shows an old address. Electricity, water, gas or phone bill.","hi":"केवल यदि पहचान पत्र पर पुराना पता है। बिजली, पानी, गैस या फ़ोन बिल।","kn":"ನಿಮ್ಮ ಗುರುತಿನ ಚೀಟಿಯಲ್ಲಿ ಹಳೆಯ ವಿಳಾಸವಿದ್ದರೆ ಮಾತ್ರ. ವಿದ್ಯುತ್, ನೀರು, ಅನಿಲ ಅಥವಾ ಫೋನ್ ಬಿಲ್."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"utility_bill","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('pnb-rekyc', 'pnb', 'K', '{"en":"KYC update (Re-KYC)","hi":"केवाईसी अपडेट (री-केवाईसी)","kn":"ಕೆವೈಸಿ ನವೀಕರಣ (ರೀ-ಕೆವೈಸಿ)"}'::jsonb, '{"en":"KYC & updates","hi":"केवाईसी और अपडेट","kn":"ಕೆವೈಸಿ ಮತ್ತು ನವೀಕರಣ"}'::jsonb, '{"en":"Periodic KYC update for an existing account, or change of address.","hi":"मौजूदा खाते का आवधिक केवाईसी अपडेट या पते में बदलाव।","kn":"ಈಗಿನ ಖಾತೆಯ ಆವರ್ತಕ ಕೆವೈಸಿ ನವೀಕರಣ ಅಥವಾ ವಿಳಾಸ ಬದಲಾವಣೆ."}'::jsonb, 0, 2, 10, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('pnb-personal', 'pnb', 'P', '{"en":"Personal loan (salaried)","hi":"व्यक्तिगत ऋण (वेतनभोगी)","kn":"ವೈಯಕ್ತಿಕ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Unsecured loan for salaried employees.","hi":"वेतनभोगी कर्मचारियों के लिए बिना ज़मानत ऋण।","kn":"ಸಂಬಳದಾರ ಉದ್ಯೋಗಿಗಳಿಗೆ ಭದ್ರತೆ ರಹಿತ ಸಾಲ."}'::jsonb, 0, 3, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('pnb-home', 'pnb', 'H', '{"en":"Home loan (salaried)","hi":"गृह ऋण (वेतनभोगी)","kn":"ಗೃಹ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan to buy or build a home.","hi":"घर ख़रीदने या बनाने के लिए ऋण।","kn":"ಮನೆ ಖರೀದಿಸಲು ಅಥವಾ ಕಟ್ಟಲು ಸಾಲ."}'::jsonb, 0, 10, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"form16","name":{"en":"Form 16 (latest)","hi":"फ़ॉर्म 16 (नवीनतम)","kn":"ಫಾರ್ಮ್ 16 (ಇತ್ತೀಚಿನ)"},"instructions":{"en":"From your employer.","hi":"आपके नियोक्ता से।","kn":"ನಿಮ್ಮ ಉದ್ಯೋಗದಾತರಿಂದ."},"mandatory":true,"types":["pdf"],"maxMb":5,"ai":{"kind":"form16","mode":"advisory"}},{"id":"itr","name":{"en":"Income tax returns (last 2 years)","hi":"आयकर रिटर्न (पिछले 2 वर्ष)","kn":"ಆದಾಯ ತೆರಿಗೆ ರಿಟರ್ನ್ (ಕಳೆದ 2 ವರ್ಷ)"},"instructions":{"en":"ITR-V acknowledgements.","hi":"ITR-V पावती।","kn":"ITR-V ಸ್ವೀಕೃತಿಗಳು."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"itr","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}},{"id":"sale","name":{"en":"Sale agreement or allotment letter","hi":"बिक्री अनुबंध या आवंटन पत्र","kn":"ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಹಂಚಿಕೆ ಪತ್ರ"},"instructions":{"en":"Stamped agreement of sale, or builder''s allotment letter.","hi":"मुहरबंद बिक्री अनुबंध या बिल्डर का आवंटन पत्र।","kn":"ಮುದ್ರಾಂಕಿತ ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಬಿಲ್ಡರ್ ಹಂಚಿಕೆ ಪತ್ರ."},"mandatory":true,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"plan","name":{"en":"Approved building plan","hi":"स्वीकृत भवन नक्शा","kn":"ಅನುಮೋದಿತ ಕಟ್ಟಡ ನಕ್ಷೆ"},"instructions":{"en":"Copy of the sanctioned plan.","hi":"स्वीकृत नक्शे की प्रति।","kn":"ಮಂಜೂರಾದ ನಕ್ಷೆಯ ಪ್ರತಿ."},"mandatory":false,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"noc","name":{"en":"NOC from builder or society","hi":"बिल्डर या सोसाइटी से एनओसी","kn":"ಬಿಲ್ಡರ್ ಅಥವಾ ಸೊಸೈಟಿಯಿಂದ ಎನ್‌ಒಸಿ"},"instructions":{"en":"No-objection certificate, if applicable.","hi":"अनापत्ति प्रमाणपत्र, यदि लागू हो।","kn":"ಅನ್ವಯಿಸಿದರೆ ಆಕ್ಷೇಪಣೆ ರಹಿತ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":false,"types":["pdf"],"maxMb":5,"ai":{"kind":"property","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('pnb-education', 'pnb', 'E', '{"en":"Education loan","hi":"शिक्षा ऋण","kn":"ಶಿಕ್ಷಣ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan for higher studies in India or abroad, with a parent as co-borrower.","hi":"भारत या विदेश में उच्च शिक्षा के लिए ऋण, अभिभावक सह-उधारकर्ता।","kn":"ಭಾರತ ಅಥವಾ ವಿದೇಶದಲ್ಲಿ ಉನ್ನತ ಶಿಕ್ಷಣಕ್ಕೆ ಸಾಲ, ಪೋಷಕರು ಸಹ-ಸಾಲಗಾರರು."}'::jsonb, 0, 7, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"admission","name":{"en":"Admission letter","hi":"प्रवेश पत्र","kn":"ಪ್ರವೇಶ ಪತ್ರ"},"instructions":{"en":"Proof of admission to the course.","hi":"पाठ्यक्रम में प्रवेश का प्रमाण।","kn":"ಕೋರ್ಸ್‌ಗೆ ಪ್ರವೇಶದ ಪುರಾವೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"admission","mode":"advisory"}},{"id":"fees","name":{"en":"Fee structure / schedule of expenses","hi":"शुल्क संरचना / ख़र्च का विवरण","kn":"ಶುಲ್ಕ ರಚನೆ / ವೆಚ್ಚದ ವಿವರ"},"instructions":{"en":"From the college or university.","hi":"कॉलेज या विश्वविद्यालय से।","kn":"ಕಾಲೇಜು ಅಥವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಿಂದ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5},{"id":"marks","name":{"en":"Marksheet of last qualifying exam","hi":"अंतिम योग्यता परीक्षा की अंकतालिका","kn":"ಕೊನೆಯ ಅರ್ಹತಾ ಪರೀಕ್ಷೆಯ ಅಂಕಪಟ್ಟಿ"},"instructions":{"en":"Plus entrance exam result, if any.","hi":"साथ में प्रवेश परीक्षा का परिणाम, यदि हो।","kn":"ಜೊತೆಗೆ ಪ್ರವೇಶ ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶ, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"marksheet","mode":"advisory"}},{"id":"cob-pan","name":{"en":"Co-borrower (parent) PAN card","hi":"सह-उधारकर्ता (अभिभावक) पैन कार्ड","kn":"ಸಹ-ಸಾಲಗಾರ (ಪೋಷಕ) ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"PAN of the parent or guardian.","hi":"माता-पिता या अभिभावक का पैन।","kn":"ಪೋಷಕರು ಅಥವಾ ರಕ್ಷಕರ ಪ್ಯಾನ್."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict","checkName":false}},{"id":"cob-income","name":{"en":"Co-borrower income proof","hi":"सह-उधारकर्ता आय प्रमाण","kn":"ಸಹ-ಸಾಲಗಾರರ ಆದಾಯ ಪುರಾವೆ"},"instructions":{"en":"Salary slips, ITR or income certificate.","hi":"वेतन पर्ची, आईटीआर या आय प्रमाणपत्र।","kn":"ಸಂಬಳ ಚೀಟಿ, ಐಟಿಆರ್ ಅಥವಾ ಆದಾಯ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('pnb-gold', 'pnb', 'G', '{"en":"Gold loan","hi":"स्वर्ण ऋण (गोल्ड लोन)","kn":"ಚಿನ್ನದ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan against your gold ornaments or bank-sold coins. List your gold online; the branch tests and values it in front of you on your visit.","hi":"आपके सोने के गहनों या बैंक से ख़रीदे सिक्कों पर ऋण। ऑनलाइन अपने सोने की सूची दें; आपके आने पर शाखा आपके सामने उसकी जाँच और मूल्यांकन करेगी।","kn":"ನಿಮ್ಮ ಚಿನ್ನದ ಆಭರಣಗಳು ಅಥವಾ ಬ್ಯಾಂಕ್‌ನಿಂದ ಖರೀದಿಸಿದ ನಾಣ್ಯಗಳ ಮೇಲೆ ಸಾಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಚಿನ್ನದ ಪಟ್ಟಿ ನೀಡಿ; ನೀವು ಬಂದಾಗ ಶಾಖೆ ನಿಮ್ಮ ಎದುರೇ ಅದನ್ನು ಪರೀಕ್ಷಿಸಿ ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತದೆ."}'::jsonb, 0, 1, 30, true, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"gold-bill","name":{"en":"Purchase bill of the gold","hi":"सोने का ख़रीद बिल","kn":"ಚಿನ್ನದ ಖರೀದಿ ಬಿಲ್"},"instructions":{"en":"Jeweller''s invoice for the ornaments or coins, if you have it.","hi":"गहनों या सिक्कों का जौहरी का बिल, यदि आपके पास है।","kn":"ಆಭರಣ ಅಥವಾ ನಾಣ್ಯಗಳ ಆಭರಣ ವ್ಯಾಪಾರಿಯ ಬಿಲ್, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"gold_bill","mode":"advisory"},"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-decl","name":{"en":"Ownership declaration","hi":"स्वामित्व घोषणा","kn":"ಮಾಲೀಕತ್ವ ಘೋಷಣೆ"},"instructions":{"en":"If you have no bill: a signed letter saying the gold is yours and how you got it (bought, gift, inherited).","hi":"बिल न हो तो: हस्ताक्षरित पत्र कि सोना आपका है और कैसे मिला (ख़रीदा, उपहार, विरासत)।","kn":"ಬಿಲ್ ಇಲ್ಲದಿದ್ದರೆ: ಚಿನ್ನ ನಿಮ್ಮದು ಮತ್ತು ಹೇಗೆ ಬಂತು (ಖರೀದಿ, ಉಡುಗೊರೆ, ಪಿತ್ರಾರ್ಜಿತ) ಎಂದು ಸಹಿ ಮಾಡಿದ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-income","name":{"en":"Income proof (loans above ₹2.5 lakh)","hi":"आय प्रमाण (₹2.5 लाख से अधिक ऋण)","kn":"ಆದಾಯ ಪುರಾವೆ (₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಸಾಲ)"},"instructions":{"en":"Salary slips or ITR. Only needed if you want more than ₹2.5 lakh.","hi":"वेतन पर्ची या आईटीआर। केवल ₹2.5 लाख से अधिक के लिए।","kn":"ಸಂಬಳ ಚೀಟಿ ಅಥವಾ ಐಟಿಆರ್. ₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇಕಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('canara-savings', 'canara', 'S', '{"en":"Savings account opening","hi":"बचत खाता खोलना","kn":"ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯುವುದು"}'::jsonb, '{"en":"Accounts","hi":"खाते","kn":"ಖಾತೆಗಳು"}'::jsonb, '{"en":"Open a regular savings account with full KYC.","hi":"पूरे केवाईसी के साथ सामान्य बचत खाता खोलें।","kn":"ಪೂರ್ಣ ಕೆವೈಸಿಯೊಂದಿಗೆ ಸಾಮಾನ್ಯ ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯಿರಿ."}'::jsonb, 0, 1, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"utility","name":{"en":"Utility bill (under 2 months old)","hi":"उपयोगिता बिल (2 महीने से कम पुराना)","kn":"ಯುಟಿಲಿಟಿ ಬಿಲ್ (2 ತಿಂಗಳೊಳಗಿನ)"},"instructions":{"en":"Only if your ID shows an old address. Electricity, water, gas or phone bill.","hi":"केवल यदि पहचान पत्र पर पुराना पता है। बिजली, पानी, गैस या फ़ोन बिल।","kn":"ನಿಮ್ಮ ಗುರುತಿನ ಚೀಟಿಯಲ್ಲಿ ಹಳೆಯ ವಿಳಾಸವಿದ್ದರೆ ಮಾತ್ರ. ವಿದ್ಯುತ್, ನೀರು, ಅನಿಲ ಅಥವಾ ಫೋನ್ ಬಿಲ್."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"utility_bill","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('canara-rekyc', 'canara', 'K', '{"en":"KYC update (Re-KYC)","hi":"केवाईसी अपडेट (री-केवाईसी)","kn":"ಕೆವೈಸಿ ನವೀಕರಣ (ರೀ-ಕೆವೈಸಿ)"}'::jsonb, '{"en":"KYC & updates","hi":"केवाईसी और अपडेट","kn":"ಕೆವೈಸಿ ಮತ್ತು ನವೀಕರಣ"}'::jsonb, '{"en":"Periodic KYC update for an existing account, or change of address.","hi":"मौजूदा खाते का आवधिक केवाईसी अपडेट या पते में बदलाव।","kn":"ಈಗಿನ ಖಾತೆಯ ಆವರ್ತಕ ಕೆವೈಸಿ ನವೀಕರಣ ಅಥವಾ ವಿಳಾಸ ಬದಲಾವಣೆ."}'::jsonb, 0, 2, 10, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('canara-personal', 'canara', 'P', '{"en":"Personal loan (salaried)","hi":"व्यक्तिगत ऋण (वेतनभोगी)","kn":"ವೈಯಕ್ತಿಕ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Unsecured loan for salaried employees.","hi":"वेतनभोगी कर्मचारियों के लिए बिना ज़मानत ऋण।","kn":"ಸಂಬಳದಾರ ಉದ್ಯೋಗಿಗಳಿಗೆ ಭದ್ರತೆ ರಹಿತ ಸಾಲ."}'::jsonb, 0, 3, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('canara-home', 'canara', 'H', '{"en":"Home loan (salaried)","hi":"गृह ऋण (वेतनभोगी)","kn":"ಗೃಹ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan to buy or build a home.","hi":"घर ख़रीदने या बनाने के लिए ऋण।","kn":"ಮನೆ ಖರೀದಿಸಲು ಅಥವಾ ಕಟ್ಟಲು ಸಾಲ."}'::jsonb, 0, 10, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"form16","name":{"en":"Form 16 (latest)","hi":"फ़ॉर्म 16 (नवीनतम)","kn":"ಫಾರ್ಮ್ 16 (ಇತ್ತೀಚಿನ)"},"instructions":{"en":"From your employer.","hi":"आपके नियोक्ता से।","kn":"ನಿಮ್ಮ ಉದ್ಯೋಗದಾತರಿಂದ."},"mandatory":true,"types":["pdf"],"maxMb":5,"ai":{"kind":"form16","mode":"advisory"}},{"id":"itr","name":{"en":"Income tax returns (last 2 years)","hi":"आयकर रिटर्न (पिछले 2 वर्ष)","kn":"ಆದಾಯ ತೆರಿಗೆ ರಿಟರ್ನ್ (ಕಳೆದ 2 ವರ್ಷ)"},"instructions":{"en":"ITR-V acknowledgements.","hi":"ITR-V पावती।","kn":"ITR-V ಸ್ವೀಕೃತಿಗಳು."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"itr","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}},{"id":"sale","name":{"en":"Sale agreement or allotment letter","hi":"बिक्री अनुबंध या आवंटन पत्र","kn":"ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಹಂಚಿಕೆ ಪತ್ರ"},"instructions":{"en":"Stamped agreement of sale, or builder''s allotment letter.","hi":"मुहरबंद बिक्री अनुबंध या बिल्डर का आवंटन पत्र।","kn":"ಮುದ್ರಾಂಕಿತ ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಬಿಲ್ಡರ್ ಹಂಚಿಕೆ ಪತ್ರ."},"mandatory":true,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"plan","name":{"en":"Approved building plan","hi":"स्वीकृत भवन नक्शा","kn":"ಅನುಮೋದಿತ ಕಟ್ಟಡ ನಕ್ಷೆ"},"instructions":{"en":"Copy of the sanctioned plan.","hi":"स्वीकृत नक्शे की प्रति।","kn":"ಮಂಜೂರಾದ ನಕ್ಷೆಯ ಪ್ರತಿ."},"mandatory":false,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"noc","name":{"en":"NOC from builder or society","hi":"बिल्डर या सोसाइटी से एनओसी","kn":"ಬಿಲ್ಡರ್ ಅಥವಾ ಸೊಸೈಟಿಯಿಂದ ಎನ್‌ಒಸಿ"},"instructions":{"en":"No-objection certificate, if applicable.","hi":"अनापत्ति प्रमाणपत्र, यदि लागू हो।","kn":"ಅನ್ವಯಿಸಿದರೆ ಆಕ್ಷೇಪಣೆ ರಹಿತ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":false,"types":["pdf"],"maxMb":5,"ai":{"kind":"property","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('canara-education', 'canara', 'E', '{"en":"Education loan","hi":"शिक्षा ऋण","kn":"ಶಿಕ್ಷಣ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan for higher studies in India or abroad, with a parent as co-borrower.","hi":"भारत या विदेश में उच्च शिक्षा के लिए ऋण, अभिभावक सह-उधारकर्ता।","kn":"ಭಾರತ ಅಥವಾ ವಿದೇಶದಲ್ಲಿ ಉನ್ನತ ಶಿಕ್ಷಣಕ್ಕೆ ಸಾಲ, ಪೋಷಕರು ಸಹ-ಸಾಲಗಾರರು."}'::jsonb, 0, 7, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"admission","name":{"en":"Admission letter","hi":"प्रवेश पत्र","kn":"ಪ್ರವೇಶ ಪತ್ರ"},"instructions":{"en":"Proof of admission to the course.","hi":"पाठ्यक्रम में प्रवेश का प्रमाण।","kn":"ಕೋರ್ಸ್‌ಗೆ ಪ್ರವೇಶದ ಪುರಾವೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"admission","mode":"advisory"}},{"id":"fees","name":{"en":"Fee structure / schedule of expenses","hi":"शुल्क संरचना / ख़र्च का विवरण","kn":"ಶುಲ್ಕ ರಚನೆ / ವೆಚ್ಚದ ವಿವರ"},"instructions":{"en":"From the college or university.","hi":"कॉलेज या विश्वविद्यालय से।","kn":"ಕಾಲೇಜು ಅಥವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಿಂದ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5},{"id":"marks","name":{"en":"Marksheet of last qualifying exam","hi":"अंतिम योग्यता परीक्षा की अंकतालिका","kn":"ಕೊನೆಯ ಅರ್ಹತಾ ಪರೀಕ್ಷೆಯ ಅಂಕಪಟ್ಟಿ"},"instructions":{"en":"Plus entrance exam result, if any.","hi":"साथ में प्रवेश परीक्षा का परिणाम, यदि हो।","kn":"ಜೊತೆಗೆ ಪ್ರವೇಶ ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶ, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"marksheet","mode":"advisory"}},{"id":"cob-pan","name":{"en":"Co-borrower (parent) PAN card","hi":"सह-उधारकर्ता (अभिभावक) पैन कार्ड","kn":"ಸಹ-ಸಾಲಗಾರ (ಪೋಷಕ) ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"PAN of the parent or guardian.","hi":"माता-पिता या अभिभावक का पैन।","kn":"ಪೋಷಕರು ಅಥವಾ ರಕ್ಷಕರ ಪ್ಯಾನ್."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict","checkName":false}},{"id":"cob-income","name":{"en":"Co-borrower income proof","hi":"सह-उधारकर्ता आय प्रमाण","kn":"ಸಹ-ಸಾಲಗಾರರ ಆದಾಯ ಪುರಾವೆ"},"instructions":{"en":"Salary slips, ITR or income certificate.","hi":"वेतन पर्ची, आईटीआर या आय प्रमाणपत्र।","kn":"ಸಂಬಳ ಚೀಟಿ, ಐಟಿಆರ್ ಅಥವಾ ಆದಾಯ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('canara-gold', 'canara', 'G', '{"en":"Gold loan","hi":"स्वर्ण ऋण (गोल्ड लोन)","kn":"ಚಿನ್ನದ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan against your gold ornaments or bank-sold coins. List your gold online; the branch tests and values it in front of you on your visit.","hi":"आपके सोने के गहनों या बैंक से ख़रीदे सिक्कों पर ऋण। ऑनलाइन अपने सोने की सूची दें; आपके आने पर शाखा आपके सामने उसकी जाँच और मूल्यांकन करेगी।","kn":"ನಿಮ್ಮ ಚಿನ್ನದ ಆಭರಣಗಳು ಅಥವಾ ಬ್ಯಾಂಕ್‌ನಿಂದ ಖರೀದಿಸಿದ ನಾಣ್ಯಗಳ ಮೇಲೆ ಸಾಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಚಿನ್ನದ ಪಟ್ಟಿ ನೀಡಿ; ನೀವು ಬಂದಾಗ ಶಾಖೆ ನಿಮ್ಮ ಎದುರೇ ಅದನ್ನು ಪರೀಕ್ಷಿಸಿ ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತದೆ."}'::jsonb, 0, 1, 30, true, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"gold-bill","name":{"en":"Purchase bill of the gold","hi":"सोने का ख़रीद बिल","kn":"ಚಿನ್ನದ ಖರೀದಿ ಬಿಲ್"},"instructions":{"en":"Jeweller''s invoice for the ornaments or coins, if you have it.","hi":"गहनों या सिक्कों का जौहरी का बिल, यदि आपके पास है।","kn":"ಆಭರಣ ಅಥವಾ ನಾಣ್ಯಗಳ ಆಭರಣ ವ್ಯಾಪಾರಿಯ ಬಿಲ್, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"gold_bill","mode":"advisory"},"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-decl","name":{"en":"Ownership declaration","hi":"स्वामित्व घोषणा","kn":"ಮಾಲೀಕತ್ವ ಘೋಷಣೆ"},"instructions":{"en":"If you have no bill: a signed letter saying the gold is yours and how you got it (bought, gift, inherited).","hi":"बिल न हो तो: हस्ताक्षरित पत्र कि सोना आपका है और कैसे मिला (ख़रीदा, उपहार, विरासत)।","kn":"ಬಿಲ್ ಇಲ್ಲದಿದ್ದರೆ: ಚಿನ್ನ ನಿಮ್ಮದು ಮತ್ತು ಹೇಗೆ ಬಂತು (ಖರೀದಿ, ಉಡುಗೊರೆ, ಪಿತ್ರಾರ್ಜಿತ) ಎಂದು ಸಹಿ ಮಾಡಿದ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-income","name":{"en":"Income proof (loans above ₹2.5 lakh)","hi":"आय प्रमाण (₹2.5 लाख से अधिक ऋण)","kn":"ಆದಾಯ ಪುರಾವೆ (₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಸಾಲ)"},"instructions":{"en":"Salary slips or ITR. Only needed if you want more than ₹2.5 lakh.","hi":"वेतन पर्ची या आईटीआर। केवल ₹2.5 लाख से अधिक के लिए।","kn":"ಸಂಬಳ ಚೀಟಿ ಅಥವಾ ಐಟಿಆರ್. ₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇಕಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('hdfc-savings', 'hdfc', 'S', '{"en":"Savings account opening","hi":"बचत खाता खोलना","kn":"ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯುವುದು"}'::jsonb, '{"en":"Accounts","hi":"खाते","kn":"ಖಾತೆಗಳು"}'::jsonb, '{"en":"Open a regular savings account with full KYC.","hi":"पूरे केवाईसी के साथ सामान्य बचत खाता खोलें।","kn":"ಪೂರ್ಣ ಕೆವೈಸಿಯೊಂದಿಗೆ ಸಾಮಾನ್ಯ ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯಿರಿ."}'::jsonb, 0, 1, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"utility","name":{"en":"Utility bill (under 2 months old)","hi":"उपयोगिता बिल (2 महीने से कम पुराना)","kn":"ಯುಟಿಲಿಟಿ ಬಿಲ್ (2 ತಿಂಗಳೊಳಗಿನ)"},"instructions":{"en":"Only if your ID shows an old address. Electricity, water, gas or phone bill.","hi":"केवल यदि पहचान पत्र पर पुराना पता है। बिजली, पानी, गैस या फ़ोन बिल।","kn":"ನಿಮ್ಮ ಗುರುತಿನ ಚೀಟಿಯಲ್ಲಿ ಹಳೆಯ ವಿಳಾಸವಿದ್ದರೆ ಮಾತ್ರ. ವಿದ್ಯುತ್, ನೀರು, ಅನಿಲ ಅಥವಾ ಫೋನ್ ಬಿಲ್."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"utility_bill","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('hdfc-rekyc', 'hdfc', 'K', '{"en":"KYC update (Re-KYC)","hi":"केवाईसी अपडेट (री-केवाईसी)","kn":"ಕೆವೈಸಿ ನವೀಕರಣ (ರೀ-ಕೆವೈಸಿ)"}'::jsonb, '{"en":"KYC & updates","hi":"केवाईसी और अपडेट","kn":"ಕೆವೈಸಿ ಮತ್ತು ನವೀಕರಣ"}'::jsonb, '{"en":"Periodic KYC update for an existing account, or change of address.","hi":"मौजूदा खाते का आवधिक केवाईसी अपडेट या पते में बदलाव।","kn":"ಈಗಿನ ಖಾತೆಯ ಆವರ್ತಕ ಕೆವೈಸಿ ನವೀಕರಣ ಅಥವಾ ವಿಳಾಸ ಬದಲಾವಣೆ."}'::jsonb, 0, 2, 10, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('hdfc-personal', 'hdfc', 'P', '{"en":"Personal loan (salaried)","hi":"व्यक्तिगत ऋण (वेतनभोगी)","kn":"ವೈಯಕ್ತಿಕ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Unsecured loan for salaried employees.","hi":"वेतनभोगी कर्मचारियों के लिए बिना ज़मानत ऋण।","kn":"ಸಂಬಳದಾರ ಉದ್ಯೋಗಿಗಳಿಗೆ ಭದ್ರತೆ ರಹಿತ ಸಾಲ."}'::jsonb, 0, 3, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 2)","hi":"वेतन पर्ची (नवीनतम 2)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 2)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 3 months)","hi":"बैंक स्टेटमेंट (पिछले 3 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 3 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('hdfc-home', 'hdfc', 'H', '{"en":"Home loan (salaried)","hi":"गृह ऋण (वेतनभोगी)","kn":"ಗೃಹ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan to buy or build a home.","hi":"घर ख़रीदने या बनाने के लिए ऋण।","kn":"ಮನೆ ಖರೀದಿಸಲು ಅಥವಾ ಕಟ್ಟಲು ಸಾಲ."}'::jsonb, 0, 10, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"form16","name":{"en":"Form 16 (latest)","hi":"फ़ॉर्म 16 (नवीनतम)","kn":"ಫಾರ್ಮ್ 16 (ಇತ್ತೀಚಿನ)"},"instructions":{"en":"From your employer.","hi":"आपके नियोक्ता से।","kn":"ನಿಮ್ಮ ಉದ್ಯೋಗದಾತರಿಂದ."},"mandatory":true,"types":["pdf"],"maxMb":5,"ai":{"kind":"form16","mode":"advisory"}},{"id":"itr","name":{"en":"Income tax returns (last 2 years)","hi":"आयकर रिटर्न (पिछले 2 वर्ष)","kn":"ಆದಾಯ ತೆರಿಗೆ ರಿಟರ್ನ್ (ಕಳೆದ 2 ವರ್ಷ)"},"instructions":{"en":"ITR-V acknowledgements.","hi":"ITR-V पावती।","kn":"ITR-V ಸ್ವೀಕೃತಿಗಳು."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"itr","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}},{"id":"sale","name":{"en":"Sale agreement or allotment letter","hi":"बिक्री अनुबंध या आवंटन पत्र","kn":"ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಹಂಚಿಕೆ ಪತ್ರ"},"instructions":{"en":"Stamped agreement of sale, or builder''s allotment letter.","hi":"मुहरबंद बिक्री अनुबंध या बिल्डर का आवंटन पत्र।","kn":"ಮುದ್ರಾಂಕಿತ ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಬಿಲ್ಡರ್ ಹಂಚಿಕೆ ಪತ್ರ."},"mandatory":true,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"plan","name":{"en":"Approved building plan","hi":"स्वीकृत भवन नक्शा","kn":"ಅನುಮೋದಿತ ಕಟ್ಟಡ ನಕ್ಷೆ"},"instructions":{"en":"Copy of the sanctioned plan.","hi":"स्वीकृत नक्शे की प्रति।","kn":"ಮಂಜೂರಾದ ನಕ್ಷೆಯ ಪ್ರತಿ."},"mandatory":false,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"noc","name":{"en":"NOC from builder or society","hi":"बिल्डर या सोसाइटी से एनओसी","kn":"ಬಿಲ್ಡರ್ ಅಥವಾ ಸೊಸೈಟಿಯಿಂದ ಎನ್‌ಒಸಿ"},"instructions":{"en":"No-objection certificate, if applicable.","hi":"अनापत्ति प्रमाणपत्र, यदि लागू हो।","kn":"ಅನ್ವಯಿಸಿದರೆ ಆಕ್ಷೇಪಣೆ ರಹಿತ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":false,"types":["pdf"],"maxMb":5,"ai":{"kind":"property","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('hdfc-education', 'hdfc', 'E', '{"en":"Education loan","hi":"शिक्षा ऋण","kn":"ಶಿಕ್ಷಣ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan for higher studies in India or abroad, with a parent as co-borrower.","hi":"भारत या विदेश में उच्च शिक्षा के लिए ऋण, अभिभावक सह-उधारकर्ता।","kn":"ಭಾರತ ಅಥವಾ ವಿದೇಶದಲ್ಲಿ ಉನ್ನತ ಶಿಕ್ಷಣಕ್ಕೆ ಸಾಲ, ಪೋಷಕರು ಸಹ-ಸಾಲಗಾರರು."}'::jsonb, 0, 7, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"admission","name":{"en":"Admission letter","hi":"प्रवेश पत्र","kn":"ಪ್ರವೇಶ ಪತ್ರ"},"instructions":{"en":"Proof of admission to the course.","hi":"पाठ्यक्रम में प्रवेश का प्रमाण।","kn":"ಕೋರ್ಸ್‌ಗೆ ಪ್ರವೇಶದ ಪುರಾವೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"admission","mode":"advisory"}},{"id":"fees","name":{"en":"Fee structure / schedule of expenses","hi":"शुल्क संरचना / ख़र्च का विवरण","kn":"ಶುಲ್ಕ ರಚನೆ / ವೆಚ್ಚದ ವಿವರ"},"instructions":{"en":"From the college or university.","hi":"कॉलेज या विश्वविद्यालय से।","kn":"ಕಾಲೇಜು ಅಥವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಿಂದ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5},{"id":"marks","name":{"en":"Marksheet of last qualifying exam","hi":"अंतिम योग्यता परीक्षा की अंकतालिका","kn":"ಕೊನೆಯ ಅರ್ಹತಾ ಪರೀಕ್ಷೆಯ ಅಂಕಪಟ್ಟಿ"},"instructions":{"en":"Plus entrance exam result, if any.","hi":"साथ में प्रवेश परीक्षा का परिणाम, यदि हो।","kn":"ಜೊತೆಗೆ ಪ್ರವೇಶ ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶ, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"marksheet","mode":"advisory"}},{"id":"cob-pan","name":{"en":"Co-borrower (parent) PAN card","hi":"सह-उधारकर्ता (अभिभावक) पैन कार्ड","kn":"ಸಹ-ಸಾಲಗಾರ (ಪೋಷಕ) ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"PAN of the parent or guardian.","hi":"माता-पिता या अभिभावक का पैन।","kn":"ಪೋಷಕರು ಅಥವಾ ರಕ್ಷಕರ ಪ್ಯಾನ್."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict","checkName":false}},{"id":"cob-income","name":{"en":"Co-borrower income proof","hi":"सह-उधारकर्ता आय प्रमाण","kn":"ಸಹ-ಸಾಲಗಾರರ ಆದಾಯ ಪುರಾವೆ"},"instructions":{"en":"Salary slips, ITR or income certificate.","hi":"वेतन पर्ची, आईटीआर या आय प्रमाणपत्र।","kn":"ಸಂಬಳ ಚೀಟಿ, ಐಟಿಆರ್ ಅಥವಾ ಆದಾಯ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('hdfc-gold', 'hdfc', 'G', '{"en":"Gold loan","hi":"स्वर्ण ऋण (गोल्ड लोन)","kn":"ಚಿನ್ನದ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan against your gold ornaments or bank-sold coins. List your gold online; the branch tests and values it in front of you on your visit.","hi":"आपके सोने के गहनों या बैंक से ख़रीदे सिक्कों पर ऋण। ऑनलाइन अपने सोने की सूची दें; आपके आने पर शाखा आपके सामने उसकी जाँच और मूल्यांकन करेगी।","kn":"ನಿಮ್ಮ ಚಿನ್ನದ ಆಭರಣಗಳು ಅಥವಾ ಬ್ಯಾಂಕ್‌ನಿಂದ ಖರೀದಿಸಿದ ನಾಣ್ಯಗಳ ಮೇಲೆ ಸಾಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಚಿನ್ನದ ಪಟ್ಟಿ ನೀಡಿ; ನೀವು ಬಂದಾಗ ಶಾಖೆ ನಿಮ್ಮ ಎದುರೇ ಅದನ್ನು ಪರೀಕ್ಷಿಸಿ ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತದೆ."}'::jsonb, 0, 1, 30, true, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"gold-bill","name":{"en":"Purchase bill of the gold","hi":"सोने का ख़रीद बिल","kn":"ಚಿನ್ನದ ಖರೀದಿ ಬಿಲ್"},"instructions":{"en":"Jeweller''s invoice for the ornaments or coins, if you have it.","hi":"गहनों या सिक्कों का जौहरी का बिल, यदि आपके पास है।","kn":"ಆಭರಣ ಅಥವಾ ನಾಣ್ಯಗಳ ಆಭರಣ ವ್ಯಾಪಾರಿಯ ಬಿಲ್, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"gold_bill","mode":"advisory"},"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-decl","name":{"en":"Ownership declaration","hi":"स्वामित्व घोषणा","kn":"ಮಾಲೀಕತ್ವ ಘೋಷಣೆ"},"instructions":{"en":"If you have no bill: a signed letter saying the gold is yours and how you got it (bought, gift, inherited).","hi":"बिल न हो तो: हस्ताक्षरित पत्र कि सोना आपका है और कैसे मिला (ख़रीदा, उपहार, विरासत)।","kn":"ಬಿಲ್ ಇಲ್ಲದಿದ್ದರೆ: ಚಿನ್ನ ನಿಮ್ಮದು ಮತ್ತು ಹೇಗೆ ಬಂತು (ಖರೀದಿ, ಉಡುಗೊರೆ, ಪಿತ್ರಾರ್ಜಿತ) ಎಂದು ಸಹಿ ಮಾಡಿದ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-income","name":{"en":"Income proof (loans above ₹2.5 lakh)","hi":"आय प्रमाण (₹2.5 लाख से अधिक ऋण)","kn":"ಆದಾಯ ಪುರಾವೆ (₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಸಾಲ)"},"instructions":{"en":"Salary slips or ITR. Only needed if you want more than ₹2.5 lakh.","hi":"वेतन पर्ची या आईटीआर। केवल ₹2.5 लाख से अधिक के लिए।","kn":"ಸಂಬಳ ಚೀಟಿ ಅಥವಾ ಐಟಿಆರ್. ₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇಕಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('icici-savings', 'icici', 'S', '{"en":"Savings account opening","hi":"बचत खाता खोलना","kn":"ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯುವುದು"}'::jsonb, '{"en":"Accounts","hi":"खाते","kn":"ಖಾತೆಗಳು"}'::jsonb, '{"en":"Open a regular savings account with full KYC.","hi":"पूरे केवाईसी के साथ सामान्य बचत खाता खोलें।","kn":"ಪೂರ್ಣ ಕೆವೈಸಿಯೊಂದಿಗೆ ಸಾಮಾನ್ಯ ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯಿರಿ."}'::jsonb, 0, 1, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"utility","name":{"en":"Utility bill (under 2 months old)","hi":"उपयोगिता बिल (2 महीने से कम पुराना)","kn":"ಯುಟಿಲಿಟಿ ಬಿಲ್ (2 ತಿಂಗಳೊಳಗಿನ)"},"instructions":{"en":"Only if your ID shows an old address. Electricity, water, gas or phone bill.","hi":"केवल यदि पहचान पत्र पर पुराना पता है। बिजली, पानी, गैस या फ़ोन बिल।","kn":"ನಿಮ್ಮ ಗುರುತಿನ ಚೀಟಿಯಲ್ಲಿ ಹಳೆಯ ವಿಳಾಸವಿದ್ದರೆ ಮಾತ್ರ. ವಿದ್ಯುತ್, ನೀರು, ಅನಿಲ ಅಥವಾ ಫೋನ್ ಬಿಲ್."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"utility_bill","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('icici-rekyc', 'icici', 'K', '{"en":"KYC update (Re-KYC)","hi":"केवाईसी अपडेट (री-केवाईसी)","kn":"ಕೆವೈಸಿ ನವೀಕರಣ (ರೀ-ಕೆವೈಸಿ)"}'::jsonb, '{"en":"KYC & updates","hi":"केवाईसी और अपडेट","kn":"ಕೆವೈಸಿ ಮತ್ತು ನವೀಕರಣ"}'::jsonb, '{"en":"Periodic KYC update for an existing account, or change of address.","hi":"मौजूदा खाते का आवधिक केवाईसी अपडेट या पते में बदलाव।","kn":"ಈಗಿನ ಖಾತೆಯ ಆವರ್ತಕ ಕೆವೈಸಿ ನವೀಕರಣ ಅಥವಾ ವಿಳಾಸ ಬದಲಾವಣೆ."}'::jsonb, 0, 2, 10, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('icici-personal', 'icici', 'P', '{"en":"Personal loan (salaried)","hi":"व्यक्तिगत ऋण (वेतनभोगी)","kn":"ವೈಯಕ್ತಿಕ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Unsecured loan for salaried employees.","hi":"वेतनभोगी कर्मचारियों के लिए बिना ज़मानत ऋण।","kn":"ಸಂಬಳದಾರ ಉದ್ಯೋಗಿಗಳಿಗೆ ಭದ್ರತೆ ರಹಿತ ಸಾಲ."}'::jsonb, 0, 3, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('icici-home', 'icici', 'H', '{"en":"Home loan (salaried)","hi":"गृह ऋण (वेतनभोगी)","kn":"ಗೃಹ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan to buy or build a home.","hi":"घर ख़रीदने या बनाने के लिए ऋण।","kn":"ಮನೆ ಖರೀದಿಸಲು ಅಥವಾ ಕಟ್ಟಲು ಸಾಲ."}'::jsonb, 0, 10, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"form16","name":{"en":"Form 16 (latest)","hi":"फ़ॉर्म 16 (नवीनतम)","kn":"ಫಾರ್ಮ್ 16 (ಇತ್ತೀಚಿನ)"},"instructions":{"en":"From your employer.","hi":"आपके नियोक्ता से।","kn":"ನಿಮ್ಮ ಉದ್ಯೋಗದಾತರಿಂದ."},"mandatory":true,"types":["pdf"],"maxMb":5,"ai":{"kind":"form16","mode":"advisory"}},{"id":"itr","name":{"en":"Income tax returns (last 2 years)","hi":"आयकर रिटर्न (पिछले 2 वर्ष)","kn":"ಆದಾಯ ತೆರಿಗೆ ರಿಟರ್ನ್ (ಕಳೆದ 2 ವರ್ಷ)"},"instructions":{"en":"ITR-V acknowledgements.","hi":"ITR-V पावती।","kn":"ITR-V ಸ್ವೀಕೃತಿಗಳು."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"itr","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}},{"id":"sale","name":{"en":"Sale agreement or allotment letter","hi":"बिक्री अनुबंध या आवंटन पत्र","kn":"ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಹಂಚಿಕೆ ಪತ್ರ"},"instructions":{"en":"Stamped agreement of sale, or builder''s allotment letter.","hi":"मुहरबंद बिक्री अनुबंध या बिल्डर का आवंटन पत्र।","kn":"ಮುದ್ರಾಂಕಿತ ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಬಿಲ್ಡರ್ ಹಂಚಿಕೆ ಪತ್ರ."},"mandatory":true,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"plan","name":{"en":"Approved building plan","hi":"स्वीकृत भवन नक्शा","kn":"ಅನುಮೋದಿತ ಕಟ್ಟಡ ನಕ್ಷೆ"},"instructions":{"en":"Copy of the sanctioned plan.","hi":"स्वीकृत नक्शे की प्रति।","kn":"ಮಂಜೂರಾದ ನಕ್ಷೆಯ ಪ್ರತಿ."},"mandatory":false,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"noc","name":{"en":"NOC from builder or society","hi":"बिल्डर या सोसाइटी से एनओसी","kn":"ಬಿಲ್ಡರ್ ಅಥವಾ ಸೊಸೈಟಿಯಿಂದ ಎನ್‌ಒಸಿ"},"instructions":{"en":"No-objection certificate, if applicable.","hi":"अनापत्ति प्रमाणपत्र, यदि लागू हो।","kn":"ಅನ್ವಯಿಸಿದರೆ ಆಕ್ಷೇಪಣೆ ರಹಿತ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":false,"types":["pdf"],"maxMb":5,"ai":{"kind":"property","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('icici-education', 'icici', 'E', '{"en":"Education loan","hi":"शिक्षा ऋण","kn":"ಶಿಕ್ಷಣ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan for higher studies in India or abroad, with a parent as co-borrower.","hi":"भारत या विदेश में उच्च शिक्षा के लिए ऋण, अभिभावक सह-उधारकर्ता।","kn":"ಭಾರತ ಅಥವಾ ವಿದೇಶದಲ್ಲಿ ಉನ್ನತ ಶಿಕ್ಷಣಕ್ಕೆ ಸಾಲ, ಪೋಷಕರು ಸಹ-ಸಾಲಗಾರರು."}'::jsonb, 0, 7, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"admission","name":{"en":"Admission letter","hi":"प्रवेश पत्र","kn":"ಪ್ರವೇಶ ಪತ್ರ"},"instructions":{"en":"Proof of admission to the course.","hi":"पाठ्यक्रम में प्रवेश का प्रमाण।","kn":"ಕೋರ್ಸ್‌ಗೆ ಪ್ರವೇಶದ ಪುರಾವೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"admission","mode":"advisory"}},{"id":"fees","name":{"en":"Fee structure / schedule of expenses","hi":"शुल्क संरचना / ख़र्च का विवरण","kn":"ಶುಲ್ಕ ರಚನೆ / ವೆಚ್ಚದ ವಿವರ"},"instructions":{"en":"From the college or university.","hi":"कॉलेज या विश्वविद्यालय से।","kn":"ಕಾಲೇಜು ಅಥವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಿಂದ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5},{"id":"marks","name":{"en":"Marksheet of last qualifying exam","hi":"अंतिम योग्यता परीक्षा की अंकतालिका","kn":"ಕೊನೆಯ ಅರ್ಹತಾ ಪರೀಕ್ಷೆಯ ಅಂಕಪಟ್ಟಿ"},"instructions":{"en":"Plus entrance exam result, if any.","hi":"साथ में प्रवेश परीक्षा का परिणाम, यदि हो।","kn":"ಜೊತೆಗೆ ಪ್ರವೇಶ ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶ, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"marksheet","mode":"advisory"}},{"id":"cob-pan","name":{"en":"Co-borrower (parent) PAN card","hi":"सह-उधारकर्ता (अभिभावक) पैन कार्ड","kn":"ಸಹ-ಸಾಲಗಾರ (ಪೋಷಕ) ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"PAN of the parent or guardian.","hi":"माता-पिता या अभिभावक का पैन।","kn":"ಪೋಷಕರು ಅಥವಾ ರಕ್ಷಕರ ಪ್ಯಾನ್."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict","checkName":false}},{"id":"cob-income","name":{"en":"Co-borrower income proof","hi":"सह-उधारकर्ता आय प्रमाण","kn":"ಸಹ-ಸಾಲಗಾರರ ಆದಾಯ ಪುರಾವೆ"},"instructions":{"en":"Salary slips, ITR or income certificate.","hi":"वेतन पर्ची, आईटीआर या आय प्रमाणपत्र।","kn":"ಸಂಬಳ ಚೀಟಿ, ಐಟಿಆರ್ ಅಥವಾ ಆದಾಯ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('icici-gold', 'icici', 'G', '{"en":"Gold loan","hi":"स्वर्ण ऋण (गोल्ड लोन)","kn":"ಚಿನ್ನದ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan against your gold ornaments or bank-sold coins. List your gold online; the branch tests and values it in front of you on your visit.","hi":"आपके सोने के गहनों या बैंक से ख़रीदे सिक्कों पर ऋण। ऑनलाइन अपने सोने की सूची दें; आपके आने पर शाखा आपके सामने उसकी जाँच और मूल्यांकन करेगी।","kn":"ನಿಮ್ಮ ಚಿನ್ನದ ಆಭರಣಗಳು ಅಥವಾ ಬ್ಯಾಂಕ್‌ನಿಂದ ಖರೀದಿಸಿದ ನಾಣ್ಯಗಳ ಮೇಲೆ ಸಾಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಚಿನ್ನದ ಪಟ್ಟಿ ನೀಡಿ; ನೀವು ಬಂದಾಗ ಶಾಖೆ ನಿಮ್ಮ ಎದುರೇ ಅದನ್ನು ಪರೀಕ್ಷಿಸಿ ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತದೆ."}'::jsonb, 0, 1, 30, true, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"gold-bill","name":{"en":"Purchase bill of the gold","hi":"सोने का ख़रीद बिल","kn":"ಚಿನ್ನದ ಖರೀದಿ ಬಿಲ್"},"instructions":{"en":"Jeweller''s invoice for the ornaments or coins, if you have it.","hi":"गहनों या सिक्कों का जौहरी का बिल, यदि आपके पास है।","kn":"ಆಭರಣ ಅಥವಾ ನಾಣ್ಯಗಳ ಆಭರಣ ವ್ಯಾಪಾರಿಯ ಬಿಲ್, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"gold_bill","mode":"advisory"},"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-decl","name":{"en":"Ownership declaration","hi":"स्वामित्व घोषणा","kn":"ಮಾಲೀಕತ್ವ ಘೋಷಣೆ"},"instructions":{"en":"If you have no bill: a signed letter saying the gold is yours and how you got it (bought, gift, inherited).","hi":"बिल न हो तो: हस्ताक्षरित पत्र कि सोना आपका है और कैसे मिला (ख़रीदा, उपहार, विरासत)।","kn":"ಬಿಲ್ ಇಲ್ಲದಿದ್ದರೆ: ಚಿನ್ನ ನಿಮ್ಮದು ಮತ್ತು ಹೇಗೆ ಬಂತು (ಖರೀದಿ, ಉಡುಗೊರೆ, ಪಿತ್ರಾರ್ಜಿತ) ಎಂದು ಸಹಿ ಮಾಡಿದ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-income","name":{"en":"Income proof (loans above ₹2.5 lakh)","hi":"आय प्रमाण (₹2.5 लाख से अधिक ऋण)","kn":"ಆದಾಯ ಪುರಾವೆ (₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಸಾಲ)"},"instructions":{"en":"Salary slips or ITR. Only needed if you want more than ₹2.5 lakh.","hi":"वेतन पर्ची या आईटीआर। केवल ₹2.5 लाख से अधिक के लिए।","kn":"ಸಂಬಳ ಚೀಟಿ ಅಥವಾ ಐಟಿಆರ್. ₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇಕಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('axis-savings', 'axis', 'S', '{"en":"Savings account opening","hi":"बचत खाता खोलना","kn":"ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯುವುದು"}'::jsonb, '{"en":"Accounts","hi":"खाते","kn":"ಖಾತೆಗಳು"}'::jsonb, '{"en":"Open a regular savings account with full KYC.","hi":"पूरे केवाईसी के साथ सामान्य बचत खाता खोलें।","kn":"ಪೂರ್ಣ ಕೆವೈಸಿಯೊಂದಿಗೆ ಸಾಮಾನ್ಯ ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯಿರಿ."}'::jsonb, 0, 1, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"utility","name":{"en":"Utility bill (under 2 months old)","hi":"उपयोगिता बिल (2 महीने से कम पुराना)","kn":"ಯುಟಿಲಿಟಿ ಬಿಲ್ (2 ತಿಂಗಳೊಳಗಿನ)"},"instructions":{"en":"Only if your ID shows an old address. Electricity, water, gas or phone bill.","hi":"केवल यदि पहचान पत्र पर पुराना पता है। बिजली, पानी, गैस या फ़ोन बिल।","kn":"ನಿಮ್ಮ ಗುರುತಿನ ಚೀಟಿಯಲ್ಲಿ ಹಳೆಯ ವಿಳಾಸವಿದ್ದರೆ ಮಾತ್ರ. ವಿದ್ಯುತ್, ನೀರು, ಅನಿಲ ಅಥವಾ ಫೋನ್ ಬಿಲ್."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"utility_bill","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('axis-rekyc', 'axis', 'K', '{"en":"KYC update (Re-KYC)","hi":"केवाईसी अपडेट (री-केवाईसी)","kn":"ಕೆವೈಸಿ ನವೀಕರಣ (ರೀ-ಕೆವೈಸಿ)"}'::jsonb, '{"en":"KYC & updates","hi":"केवाईसी और अपडेट","kn":"ಕೆವೈಸಿ ಮತ್ತು ನವೀಕರಣ"}'::jsonb, '{"en":"Periodic KYC update for an existing account, or change of address.","hi":"मौजूदा खाते का आवधिक केवाईसी अपडेट या पते में बदलाव।","kn":"ಈಗಿನ ಖಾತೆಯ ಆವರ್ತಕ ಕೆವೈಸಿ ನವೀಕರಣ ಅಥವಾ ವಿಳಾಸ ಬದಲಾವಣೆ."}'::jsonb, 0, 2, 10, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('axis-personal', 'axis', 'P', '{"en":"Personal loan (salaried)","hi":"व्यक्तिगत ऋण (वेतनभोगी)","kn":"ವೈಯಕ್ತಿಕ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Unsecured loan for salaried employees.","hi":"वेतनभोगी कर्मचारियों के लिए बिना ज़मानत ऋण।","kn":"ಸಂಬಳದಾರ ಉದ್ಯೋಗಿಗಳಿಗೆ ಭದ್ರತೆ ರಹಿತ ಸಾಲ."}'::jsonb, 0, 3, 20, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('axis-home', 'axis', 'H', '{"en":"Home loan (salaried)","hi":"गृह ऋण (वेतनभोगी)","kn":"ಗೃಹ ಸಾಲ (ಸಂಬಳದಾರರು)"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan to buy or build a home.","hi":"घर ख़रीदने या बनाने के लिए ऋण।","kn":"ಮನೆ ಖರೀದಿಸಲು ಅಥವಾ ಕಟ್ಟಲು ಸಾಲ."}'::jsonb, 0, 10, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"salary","name":{"en":"Salary slips (latest 3)","hi":"वेतन पर्ची (नवीनतम 3)","kn":"ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ 3)"},"instructions":{"en":"All in one PDF if possible.","hi":"हो सके तो सब एक PDF में।","kn":"ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10,"ai":{"kind":"salary_slip","mode":"advisory"}},{"id":"form16","name":{"en":"Form 16 (latest)","hi":"फ़ॉर्म 16 (नवीनतम)","kn":"ಫಾರ್ಮ್ 16 (ಇತ್ತೀಚಿನ)"},"instructions":{"en":"From your employer.","hi":"आपके नियोक्ता से।","kn":"ನಿಮ್ಮ ಉದ್ಯೋಗದಾತರಿಂದ."},"mandatory":true,"types":["pdf"],"maxMb":5,"ai":{"kind":"form16","mode":"advisory"}},{"id":"itr","name":{"en":"Income tax returns (last 2 years)","hi":"आयकर रिटर्न (पिछले 2 वर्ष)","kn":"ಆದಾಯ ತೆರಿಗೆ ರಿಟರ್ನ್ (ಕಳೆದ 2 ವರ್ಷ)"},"instructions":{"en":"ITR-V acknowledgements.","hi":"ITR-V पावती।","kn":"ITR-V ಸ್ವೀಕೃತಿಗಳು."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"itr","mode":"advisory"}},{"id":"statement","name":{"en":"Bank statement (last 6 months)","hi":"बैंक स्टेटमेंट (पिछले 6 महीने)","kn":"ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ 6 ತಿಂಗಳು)"},"instructions":{"en":"Salary account statement as a PDF.","hi":"वेतन खाते का स्टेटमेंट PDF में।","kn":"ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."},"mandatory":true,"types":["pdf"],"maxMb":10,"ai":{"kind":"bank_statement","mode":"advisory"}},{"id":"sale","name":{"en":"Sale agreement or allotment letter","hi":"बिक्री अनुबंध या आवंटन पत्र","kn":"ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಹಂಚಿಕೆ ಪತ್ರ"},"instructions":{"en":"Stamped agreement of sale, or builder''s allotment letter.","hi":"मुहरबंद बिक्री अनुबंध या बिल्डर का आवंटन पत्र।","kn":"ಮುದ್ರಾಂಕಿತ ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಬಿಲ್ಡರ್ ಹಂಚಿಕೆ ಪತ್ರ."},"mandatory":true,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"plan","name":{"en":"Approved building plan","hi":"स्वीकृत भवन नक्शा","kn":"ಅನುಮೋದಿತ ಕಟ್ಟಡ ನಕ್ಷೆ"},"instructions":{"en":"Copy of the sanctioned plan.","hi":"स्वीकृत नक्शे की प्रति।","kn":"ಮಂಜೂರಾದ ನಕ್ಷೆಯ ಪ್ರತಿ."},"mandatory":false,"types":["pdf"],"maxMb":20,"ai":{"kind":"property","mode":"advisory"}},{"id":"noc","name":{"en":"NOC from builder or society","hi":"बिल्डर या सोसाइटी से एनओसी","kn":"ಬಿಲ್ಡರ್ ಅಥವಾ ಸೊಸೈಟಿಯಿಂದ ಎನ್‌ಒಸಿ"},"instructions":{"en":"No-objection certificate, if applicable.","hi":"अनापत्ति प्रमाणपत्र, यदि लागू हो।","kn":"ಅನ್ವಯಿಸಿದರೆ ಆಕ್ಷೇಪಣೆ ರಹಿತ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":false,"types":["pdf"],"maxMb":5,"ai":{"kind":"property","mode":"advisory"}}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('axis-education', 'axis', 'E', '{"en":"Education loan","hi":"शिक्षा ऋण","kn":"ಶಿಕ್ಷಣ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan for higher studies in India or abroad, with a parent as co-borrower.","hi":"भारत या विदेश में उच्च शिक्षा के लिए ऋण, अभिभावक सह-उधारकर्ता।","kn":"ಭಾರತ ಅಥವಾ ವಿದೇಶದಲ್ಲಿ ಉನ್ನತ ಶಿಕ್ಷಣಕ್ಕೆ ಸಾಲ, ಪೋಷಕರು ಸಹ-ಸಾಲಗಾರರು."}'::jsonb, 0, 7, 30, false, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"admission","name":{"en":"Admission letter","hi":"प्रवेश पत्र","kn":"ಪ್ರವೇಶ ಪತ್ರ"},"instructions":{"en":"Proof of admission to the course.","hi":"पाठ्यक्रम में प्रवेश का प्रमाण।","kn":"ಕೋರ್ಸ್‌ಗೆ ಪ್ರವೇಶದ ಪುರಾವೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"admission","mode":"advisory"}},{"id":"fees","name":{"en":"Fee structure / schedule of expenses","hi":"शुल्क संरचना / ख़र्च का विवरण","kn":"ಶುಲ್ಕ ರಚನೆ / ವೆಚ್ಚದ ವಿವರ"},"instructions":{"en":"From the college or university.","hi":"कॉलेज या विश्वविद्यालय से।","kn":"ಕಾಲೇಜು ಅಥವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಿಂದ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5},{"id":"marks","name":{"en":"Marksheet of last qualifying exam","hi":"अंतिम योग्यता परीक्षा की अंकतालिका","kn":"ಕೊನೆಯ ಅರ್ಹತಾ ಪರೀಕ್ಷೆಯ ಅಂಕಪಟ್ಟಿ"},"instructions":{"en":"Plus entrance exam result, if any.","hi":"साथ में प्रवेश परीक्षा का परिणाम, यदि हो।","kn":"ಜೊತೆಗೆ ಪ್ರವೇಶ ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶ, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"marksheet","mode":"advisory"}},{"id":"cob-pan","name":{"en":"Co-borrower (parent) PAN card","hi":"सह-उधारकर्ता (अभिभावक) पैन कार्ड","kn":"ಸಹ-ಸಾಲಗಾರ (ಪೋಷಕ) ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"PAN of the parent or guardian.","hi":"माता-पिता या अभिभावक का पैन।","kn":"ಪೋಷಕರು ಅಥವಾ ರಕ್ಷಕರ ಪ್ಯಾನ್."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict","checkName":false}},{"id":"cob-income","name":{"en":"Co-borrower income proof","hi":"सह-उधारकर्ता आय प्रमाण","kn":"ಸಹ-ಸಾಲಗಾರರ ಆದಾಯ ಪುರಾವೆ"},"instructions":{"en":"Salary slips, ITR or income certificate.","hi":"वेतन पर्ची, आईटीआर या आय प्रमाणपत्र।","kn":"ಸಂಬಳ ಚೀಟಿ, ಐಟಿಆರ್ ಅಥವಾ ಆದಾಯ ಪ್ರಮಾಣಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;
insert into qt.services(id, bank_id, prefix, name, department, description, fee, processing_days, avg_minutes, gold, active, documents, doc_version, updated_at, updated_by) values ('axis-gold', 'axis', 'G', '{"en":"Gold loan","hi":"स्वर्ण ऋण (गोल्ड लोन)","kn":"ಚಿನ್ನದ ಸಾಲ"}'::jsonb, '{"en":"Loans","hi":"ऋण","kn":"ಸಾಲಗಳು"}'::jsonb, '{"en":"Loan against your gold ornaments or bank-sold coins. List your gold online; the branch tests and values it in front of you on your visit.","hi":"आपके सोने के गहनों या बैंक से ख़रीदे सिक्कों पर ऋण। ऑनलाइन अपने सोने की सूची दें; आपके आने पर शाखा आपके सामने उसकी जाँच और मूल्यांकन करेगी।","kn":"ನಿಮ್ಮ ಚಿನ್ನದ ಆಭರಣಗಳು ಅಥವಾ ಬ್ಯಾಂಕ್‌ನಿಂದ ಖರೀದಿಸಿದ ನಾಣ್ಯಗಳ ಮೇಲೆ ಸಾಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಚಿನ್ನದ ಪಟ್ಟಿ ನೀಡಿ; ನೀವು ಬಂದಾಗ ಶಾಖೆ ನಿಮ್ಮ ಎದುರೇ ಅದನ್ನು ಪರೀಕ್ಷಿಸಿ ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತದೆ."}'::jsonb, 0, 1, 30, true, true, '[{"id":"ovd-aadhaar","name":{"en":"Aadhaar card","hi":"आधार कार्ड","kn":"ಆಧಾರ್ ಕಾರ್ಡ್"},"instructions":{"en":"Front and back. You may mask the first 8 digits.","hi":"आगे और पीछे। पहले 8 अंक छिपा सकते हैं।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"aadhaar","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-passport","name":{"en":"Passport","hi":"पासपोर्ट","kn":"ಪಾಸ್‌ಪೋರ್ಟ್"},"instructions":{"en":"First and last pages.","hi":"पहला और अंतिम पृष्ठ।","kn":"ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"passport","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-dl","name":{"en":"Driving licence","hi":"ड्राइविंग लाइसेंस","kn":"ಚಾಲನಾ ಪರವಾನಗಿ"},"instructions":{"en":"Front and back, valid on today''s date.","hi":"आगे और पीछे, आज की तारीख़ में मान्य।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"dl","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-voter","name":{"en":"Voter ID (EPIC)","hi":"मतदाता पहचान पत्र (EPIC)","kn":"ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"},"instructions":{"en":"Front and back.","hi":"आगे और पीछे।","kn":"ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"voter","mode":"strict"},"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-nrega","name":{"en":"NREGA job card","hi":"नरेगा जॉब कार्ड","kn":"ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"},"instructions":{"en":"Signed by a State Government officer.","hi":"राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।","kn":"ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"ovd-npr","name":{"en":"NPR letter","hi":"एनपीआर पत्र","kn":"ಎನ್‌ಪಿಆರ್ ಪತ್ರ"},"instructions":{"en":"Letter from the National Population Register with name and address.","hi":"राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।","kn":"ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"ovd","label":{"en":"Identity & address proof (OVD)","hi":"पहचान और पते का प्रमाण (OVD)","kn":"ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)"}}},{"id":"pan","name":{"en":"PAN card","hi":"पैन कार्ड","kn":"ಪ್ಯಾನ್ ಕಾರ್ಡ್"},"instructions":{"en":"Clear copy or the e-PAN PDF.","hi":"साफ़ प्रति या ई-पैन PDF।","kn":"ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"pan","mode":"strict"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"form60","name":{"en":"Form 60","hi":"फ़ॉर्म 60","kn":"ಫಾರ್ಮ್ 60"},"instructions":{"en":"Signed Form 60, only if you do not have a PAN.","hi":"हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।","kn":"ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"form60","mode":"advisory"},"group":{"id":"pan60","label":{"en":"PAN or Form 60","hi":"पैन या फ़ॉर्म 60","kn":"ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60"}}},{"id":"photo","name":{"en":"Passport-size photo","hi":"पासपोर्ट साइज़ फ़ोटो","kn":"ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"},"instructions":{"en":"Recent colour photo, plain background, face clearly visible.","hi":"हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।","kn":"ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."},"mandatory":true,"types":["jpg","png"],"maxMb":1,"ai":{"kind":"photo","mode":"strict"}},{"id":"gold-bill","name":{"en":"Purchase bill of the gold","hi":"सोने का ख़रीद बिल","kn":"ಚಿನ್ನದ ಖರೀದಿ ಬಿಲ್"},"instructions":{"en":"Jeweller''s invoice for the ornaments or coins, if you have it.","hi":"गहनों या सिक्कों का जौहरी का बिल, यदि आपके पास है।","kn":"ಆಭರಣ ಅಥವಾ ನಾಣ್ಯಗಳ ಆಭರಣ ವ್ಯಾಪಾರಿಯ ಬಿಲ್, ಇದ್ದರೆ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"ai":{"kind":"gold_bill","mode":"advisory"},"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-decl","name":{"en":"Ownership declaration","hi":"स्वामित्व घोषणा","kn":"ಮಾಲೀಕತ್ವ ಘೋಷಣೆ"},"instructions":{"en":"If you have no bill: a signed letter saying the gold is yours and how you got it (bought, gift, inherited).","hi":"बिल न हो तो: हस्ताक्षरित पत्र कि सोना आपका है और कैसे मिला (ख़रीदा, उपहार, विरासत)।","kn":"ಬಿಲ್ ಇಲ್ಲದಿದ್ದರೆ: ಚಿನ್ನ ನಿಮ್ಮದು ಮತ್ತು ಹೇಗೆ ಬಂತು (ಖರೀದಿ, ಉಡುಗೊರೆ, ಪಿತ್ರಾರ್ಜಿತ) ಎಂದು ಸಹಿ ಮಾಡಿದ ಪತ್ರ."},"mandatory":true,"types":["pdf","jpg","png"],"maxMb":5,"group":{"id":"goldown","label":{"en":"Proof that the gold is yours","hi":"सोना आपका होने का प्रमाण","kn":"ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ"}}},{"id":"gold-income","name":{"en":"Income proof (loans above ₹2.5 lakh)","hi":"आय प्रमाण (₹2.5 लाख से अधिक ऋण)","kn":"ಆದಾಯ ಪುರಾವೆ (₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಸಾಲ)"},"instructions":{"en":"Salary slips or ITR. Only needed if you want more than ₹2.5 lakh.","hi":"वेतन पर्ची या आईटीआर। केवल ₹2.5 लाख से अधिक के लिए।","kn":"ಸಂಬಳ ಚೀಟಿ ಅಥವಾ ಐಟಿಆರ್. ₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇಕಿದ್ದರೆ ಮಾತ್ರ."},"mandatory":false,"types":["pdf","jpg","png"],"maxMb":10}]'::jsonb, 1, 0, 'Starter data') on conflict (id) do nothing;

insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-demo-customer', 'Demo Customer', 'customer@demo.com', '9876543210', 'customer', null, null, extensions.crypt('Demo@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-super', 'Platform Administrator', 'super@qtech.in', '9000000000', 'superadmin', null, null, extensions.crypt('Super@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-admin-sbi', 'SBI Bank Admin', 'admin.sbi@qtech.in', '9000000101', 'admin', 'sbi', null, extensions.crypt('Admin@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-admin-pnb', 'PNB Bank Admin', 'admin.pnb@qtech.in', '9000000102', 'admin', 'pnb', null, extensions.crypt('Admin@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-admin-canara', 'Canara Bank Admin', 'admin.canara@qtech.in', '9000000103', 'admin', 'canara', null, extensions.crypt('Admin@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-admin-hdfc', 'HDFC Bank Admin', 'admin.hdfc@qtech.in', '9000000104', 'admin', 'hdfc', null, extensions.crypt('Admin@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-admin-icici', 'ICICI Bank Admin', 'admin.icici@qtech.in', '9000000105', 'admin', 'icici', null, extensions.crypt('Admin@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-admin-axis', 'Axis Bank Admin', 'admin.axis@qtech.in', '9000000106', 'admin', 'axis', null, extensions.crypt('Admin@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-sbi-vjn', 'Suresh M (Manager, SBI Vijayanagar)', 'manager.sbi-vjn@qtech.in', '9000000200', 'manager', 'sbi', 'sbi-vjn', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-sbi-vjn', 'Kavya R (Clerk, SBI Vijayanagar)', 'clerk.sbi-vjn@qtech.in', '9000000300', 'clerk', 'sbi', 'sbi-vjn', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-sbi-jng', 'Priya S (Manager, SBI Jayanagar)', 'manager.sbi-jng@qtech.in', '9000000201', 'manager', 'sbi', 'sbi-jng', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-sbi-jng', 'Imran S (Clerk, SBI Jayanagar)', 'clerk.sbi-jng@qtech.in', '9000000301', 'clerk', 'sbi', 'sbi-jng', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-pnb-vjn', 'Ganesh H (Manager, PNB Vijayanagar)', 'manager.pnb-vjn@qtech.in', '9000000202', 'manager', 'pnb', 'pnb-vjn', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-pnb-vjn', 'Divya N (Clerk, PNB Vijayanagar)', 'clerk.pnb-vjn@qtech.in', '9000000302', 'clerk', 'pnb', 'pnb-vjn', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-pnb-jng', 'Fatima Z (Manager, PNB Jayanagar)', 'manager.pnb-jng@qtech.in', '9000000203', 'manager', 'pnb', 'pnb-jng', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-pnb-jng', 'Arjun P (Clerk, PNB Jayanagar)', 'clerk.pnb-jng@qtech.in', '9000000303', 'clerk', 'pnb', 'pnb-jng', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-canara-vjn', 'Naveen C (Manager, Canara Vijayanagar)', 'manager.canara-vjn@qtech.in', '9000000204', 'manager', 'canara', 'canara-vjn', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-canara-vjn', 'Meena K (Clerk, Canara Vijayanagar)', 'clerk.canara-vjn@qtech.in', '9000000304', 'clerk', 'canara', 'canara-vjn', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-canara-jng', 'Rekha L (Manager, Canara Jayanagar)', 'manager.canara-jng@qtech.in', '9000000205', 'manager', 'canara', 'canara-jng', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-canara-jng', 'Rahul B (Clerk, Canara Jayanagar)', 'clerk.canara-jng@qtech.in', '9000000305', 'clerk', 'canara', 'canara-jng', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-hdfc-vjn', 'Mohan R (Manager, HDFC Vijayanagar)', 'manager.hdfc-vjn@qtech.in', '9000000206', 'manager', 'hdfc', 'hdfc-vjn', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-hdfc-vjn', 'Sneha G (Clerk, HDFC Vijayanagar)', 'clerk.hdfc-vjn@qtech.in', '9000000306', 'clerk', 'hdfc', 'hdfc-vjn', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-hdfc-jng', 'Shalini P (Manager, HDFC Jayanagar)', 'manager.hdfc-jng@qtech.in', '9000000207', 'manager', 'hdfc', 'hdfc-jng', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-hdfc-jng', 'Vikram T (Clerk, HDFC Jayanagar)', 'clerk.hdfc-jng@qtech.in', '9000000307', 'clerk', 'hdfc', 'hdfc-jng', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-icici-vjn', 'Kiran U (Manager, ICICI Vijayanagar)', 'manager.icici-vjn@qtech.in', '9000000208', 'manager', 'icici', 'icici-vjn', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-icici-vjn', 'Anita D (Clerk, ICICI Vijayanagar)', 'clerk.icici-vjn@qtech.in', '9000000308', 'clerk', 'icici', 'icici-vjn', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-icici-jng', 'Deepa A (Manager, ICICI Jayanagar)', 'manager.icici-jng@qtech.in', '9000000209', 'manager', 'icici', 'icici-jng', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-icici-jng', 'Farhan A (Clerk, ICICI Jayanagar)', 'clerk.icici-jng@qtech.in', '9000000309', 'clerk', 'icici', 'icici-jng', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-axis-vjn', 'Ajay K (Manager, Axis Vijayanagar)', 'manager.axis-vjn@qtech.in', '9000000210', 'manager', 'axis', 'axis-vjn', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-axis-vjn', 'Lakshmi V (Clerk, Axis Vijayanagar)', 'clerk.axis-vjn@qtech.in', '9000000310', 'clerk', 'axis', 'axis-vjn', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-mgr-axis-jng', 'Usha N (Manager, Axis Jayanagar)', 'manager.axis-jng@qtech.in', '9000000211', 'manager', 'axis', 'axis-jng', extensions.crypt('Manager@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk-axis-jng', 'Rohit J (Clerk, Axis Jayanagar)', 'clerk.axis-jng@qtech.in', '9000000311', 'clerk', 'axis', 'axis-jng', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;
insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at) values ('u-clerk2-sbi-vjn', 'Imran S (Clerk, SBI Vijayanagar)', 'clerk2.sbi-vjn@qtech.in', '9000000400', 'clerk', 'sbi', 'sbi-vjn', extensions.crypt('Clerk@1234', extensions.gen_salt('bf', 8)), true, 0) on conflict (id) do nothing;

-- ======================== 008_mail.sql
-- Q-Tech backend, part 8: real email (codes and notices go to the person's inbox, e.g. Gmail).
--
-- Mail is sent by Brevo (free plan: 300 emails a day) straight from the database with Supabase's pg_net
-- extension, so there is no extra server. The Brevo key is kept in qt.settings, which the public API
-- cannot read. Set it up once in the SQL Editor:
--
--   select qt.setup_mail('xkeysib-...your Brevo API key...', 'you@gmail.com');
--
-- The second value is the sender (verified in Brevo). Codes for the made-up demo addresses
-- (@qtech.in, @demo.com) cannot be delivered, so they are sent to that same address instead.
-- Until mail is set up, nobody can receive a code: sign-up, password reset and staff sign-in are refused
-- with a clear message (codes are never shown on screen with the real backend).

do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net is not available here (fine on a test database): %', sqlerrm;
end $$;

-- Every email asked for, to limit abuse (someone filling a stranger's inbox with codes).
create table if not exists qt.mail_log (
  id       bigserial primary key,
  at       bigint not null,
  client   text,
  to_email text not null,
  kind     text not null      -- 'code' or 'notice'
);
create index if not exists mail_log_to on qt.mail_log(to_email, at);
create index if not exists mail_log_client on qt.mail_log(client, at);
alter table qt.mail_log enable row level security;

-- Run in the SQL Editor (not reachable from the website).
create or replace function qt.setup_mail(p_api_key text, p_from text, p_redirect_to text default null) returns text language plpgsql as $$
begin
  if coalesce(btrim(p_api_key), '') = '' then raise exception 'Paste your Brevo API key as the first value.'; end if;
  if coalesce(p_from, '') !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'The second value must be your sender email (the one verified in Brevo).'; end if;
  insert into qt.settings(key, value) values ('mail', jsonb_build_object(
    'apiKey', btrim(p_api_key), 'from', lower(btrim(p_from)), 'fromName', 'Q-Tech',
    'redirectTo', lower(btrim(coalesce(p_redirect_to, p_from))), 'redirectDomains', '["qtech.in","demo.com"]'::jsonb))
  on conflict (key) do update set value = excluded.value;
  return 'Mail is set up. Send a test with: select qt.mail_test(''you@gmail.com'');';
end $$;

create or replace function qt.mail_config() returns jsonb language sql stable as $$
  select value from qt.settings where key = 'mail'
$$;

-- Test databases only: put codes in the demo inbox instead of sending mail.
create or replace function qt.mail_demo() returns boolean language sql stable as $$
  select coalesce((select (value #>> '{}')::boolean from qt.settings where key = 'mail_demo'), false)
$$;

create or replace function qt.html_escape(t text) returns text language sql immutable as $$
  select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$$;

-- Send one email. Returns false when mail is not set up. The request leaves only if the call succeeds
-- (pg_net sends after the database change is saved).
create or replace function qt.send_mail(p_to text, p_subject text, p_lines text[]) returns boolean language plpgsql as $$
declare
  cfg jsonb := qt.mail_config(); dest text := lower(btrim(p_to)); dom text; lines text[] := p_lines; html text;
begin
  if cfg is null or coalesce(cfg->>'apiKey', '') = '' then return false; end if;
  dom := split_part(dest, '@', 2);
  -- Made-up demo addresses: deliver to the owner's inbox and say which account it was for.
  if (cfg->'redirectDomains') ? dom then
    lines := array['(For the account ' || dest || ')'] || lines;
    dest := cfg->>'redirectTo';
  end if;
  html := '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1b1b1b">'
       || '<p style="font-size:20px;font-weight:bold;color:#0b3d91;margin:0 0 12px">Q-Tech</p>'
       || (select string_agg('<p style="margin:0 0 10px">' || qt.html_escape(l) || '</p>', '') from unnest(lines) l)
       || '<p style="margin:18px 0 0;font-size:12px;color:#666">Q-Tech is a student project and is not run by any bank.</p></div>';
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise exception 'pg_net is missing: in Supabase open Database > Extensions and enable pg_net';
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    using 'https://api.brevo.com/v3/smtp/email',
          jsonb_build_object(
            'sender', jsonb_build_object('name', coalesce(cfg->>'fromName', 'Q-Tech'), 'email', cfg->>'from'),
            'to', jsonb_build_array(jsonb_build_object('email', dest)),
            'subject', p_subject,
            'htmlContent', html,
            'textContent', array_to_string(lines, E'\n\n')),
          jsonb_build_object('api-key', cfg->>'apiKey', 'Content-Type', 'application/json', 'Accept', 'application/json');
  return true;
end $$;

-- Check the setup from the SQL Editor. Then look at the answer with:
--   select status_code, content from net._http_response order by id desc limit 1;
-- 201 = sent. 401 = wrong key. 400 = sender not verified in Brevo.
create or replace function qt.mail_test(p_to text) returns text language plpgsql as $$
begin
  if not qt.send_mail(p_to, 'Q-Tech test email', array['This is a test from your Q-Tech project. Email is working.']) then
    return 'Mail is not set up yet: run select qt.setup_mail(''your-brevo-key'', ''you@gmail.com'');';
  end if;
  return 'Sent. Check the inbox (and the spam folder) of ' || p_to;
end $$;

-- ---------------------------------------------------------------- codes by email (replaces the demo-inbox delivery)
create or replace function qt.code_purpose_text(p text) returns text language sql immutable as $$
  select case p when 'register' then 'to finish creating your account'
                when 'reset' then 'to reset your password'
                when 'admin-login' then 'to sign in to the admin console'
                when 'staff-login' then 'to sign in to the staff console'
                else 'to continue' end
$$;

create or replace function qt.create_otp(p_email text, p_purpose text) returns jsonb language plpgsql as $$
declare
  b bytea := extensions.gen_random_bytes(4);
  code text := lpad(((get_byte(b,0)*16777216::bigint + get_byte(b,1)*65536 + get_byte(b,2)*256 + get_byte(b,3)) % 900000 + 100000)::text, 6, '0');
  t bigint := qt.now_ms();
  cl text := nullif(current_setting('qt.client', true), '');
begin
  -- Limits: 5 codes an hour to one address, 15 an hour from one browser.
  if not qt.mail_demo() and ((select count(*) from qt.mail_log where to_email = p_email and kind = 'code' and at > t - 3600000) >= 5
     or (cl is not null and (select count(*) from qt.mail_log where client = cl and kind = 'code' and at > t - 3600000) >= 15)) then
    perform qt.fail(429, 'err.mail_limit');
  end if;
  delete from qt.otps where email = p_email and purpose = p_purpose;
  insert into qt.otps(email, purpose, code_hash, expires_at, sent_at, attempts)
  values (p_email, p_purpose, qt.sha(code || ':' || p_email), t + 300000, t, 0);
  insert into qt.mail_log(at, client, to_email, kind) values (t, cl, p_email, 'code');
  if qt.mail_demo() then
    -- Test databases only.
    insert into qt.inbox(client, to_email, code, purpose, sent_at) values (cl, p_email, code, p_purpose, t);
  elsif not qt.send_mail(p_email, 'Your Q-Tech code: ' || code, array[
      'Your Q-Tech code is ' || code || ' ' || qt.code_purpose_text(p_purpose) || '. It expires in 5 minutes.',
      'आपका Q-Tech कोड ' || code || ' है। यह 5 मिनट में समाप्त हो जाएगा।',
      'ನಿಮ್ಮ Q-Tech ಕೋಡ್ ' || code || '. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಮುಗಿಯುತ್ತದೆ.',
      'Do not share this code with anyone. Q-Tech staff will never ask for it. If you did not ask for it, ignore this email.']) then
    perform qt.fail(503, 'err.mail_not_setup');
  end if;
  return jsonb_build_object('resendAfterSeconds', 30, 'expiresInSeconds', 300, 'by', 'email');
end $$;

-- Notices ("your turn", "approved" ...) go by email too, and stay in the account's message list.
create or replace function qt.notify(p_user text, p_text jsonb) returns void language plpgsql as $$
declare u qt.users;
begin
  select * into u from qt.users where id = p_user;
  if not found then return; end if;
  insert into qt.inbox(user_id, to_email, text, purpose, sent_at) values (u.id, u.email, p_text, 'notice', qt.now_ms());
  delete from qt.inbox where user_id = u.id and id not in (select id from qt.inbox where user_id = u.id order by id desc limit 20);
  if not qt.mail_demo() and qt.mail_config() is not null then
    insert into qt.mail_log(at, client, to_email, kind) values (qt.now_ms(), null, u.email, 'notice');
    perform qt.send_mail(u.email, 'Q-Tech: ' || left(p_text->>'en', 60),
      array_remove(array[p_text->>'en', nullif(p_text->>'hi', ''), nullif(p_text->>'kn', '')], null));
  end if;
end $$;

-- With real email, the website never sees a code: the old "demo inbox" call returns nothing.
create or replace function qt.m_get_demo_inbox(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare cl text := nullif(current_setting('qt.client', true), '');
begin
  if not qt.mail_demo() then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', i.id::text, 'to', i.to_email, 'code', i.code, 'text', i.text, 'purpose', i.purpose, 'sentAt', i.sent_at)) order by i.id desc)
    from (
      select * from qt.inbox
      where (cl is not null and client = cl) or (me is not null and user_id = me->>'id')
      order by id desc limit 20
    ) i), '[]'::jsonb);
end $$;

-- Remove codes that an older version left in the demo inbox.
delete from qt.inbox where code is not null and not qt.mail_demo();

-- ======================== 009_secure.sql
-- Q-Tech backend, part 9: keeping documents and records safe.
--   * Every uploaded file is encrypted with AES-256 (pgcrypto). The key is created inside the database
--     and kept in Supabase Vault, never in the code or in the files table.
--   * Customers agree to a privacy notice before their first upload.
--   * Every time staff open a document it is recorded, and the customer can see who looked.
--   * The audit log is a hash chain: each entry carries a SHA-256 fingerprint of the one before it,
--     so a changed or deleted entry is detected (verify_audit). Entries cannot be edited or deleted.

do $$ begin
  create extension if not exists supabase_vault;
exception when others then
  raise notice 'Q-Tech: Supabase Vault is not available here (%). Turn it on under Database > Extensions.', sqlerrm;
end $$;

alter table qt.files add column if not exists enc boolean not null default false;
alter table qt.users add column if not exists consent jsonb;
alter table qt.audit add column if not exists prev_hash text;
alter table qt.audit add column if not exists hash text;

-- ---------------------------------------------------------------- encryption
-- The document key: 32 random bytes, made once, kept in Vault.
create or replace function qt.file_key() returns text language plpgsql as $$
declare k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'qtech_file_key';
  if k is null then
    perform pg_advisory_xact_lock(hashtext('qtech_file_key'));
    select decrypted_secret into k from vault.decrypted_secrets where name = 'qtech_file_key';
    if k is null then
      perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'qtech_file_key', 'Q-Tech: encrypts uploaded documents');
      select decrypted_secret into k from vault.decrypted_secrets where name = 'qtech_file_key';
    end if;
  end if;
  return k;
end $$;

create or replace function qt.seal(b bytea) returns bytea language sql as $$
  select extensions.pgp_sym_encrypt_bytea(b, qt.file_key(), 'cipher-algo=aes256, compress-algo=0')
$$;
create or replace function qt.unseal(b bytea) returns bytea language sql as $$
  select extensions.pgp_sym_decrypt_bytea(b, qt.file_key())
$$;

-- Encrypt files uploaded before this part existed.
do $$ begin
  update qt.files set data = qt.seal(data), enc = true where not enc;
exception when others then
  raise notice 'Q-Tech: could not encrypt the stored files yet (%). Turn on Vault and run this file again.', sqlerrm;
end $$;

-- ---------------------------------------------------------------- privacy notice
create or replace function qt.consent_version() returns int language sql immutable as 'select 1';

create or replace function qt.has_consent(me jsonb) returns boolean language sql stable as $$
  select coalesce((select (consent->>'version')::int from qt.users where id = me->>'id'), 0) >= qt.consent_version()
$$;

create or replace function qt.m_get_consent(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce((select consent from qt.users where id = me->>'id' and (consent->>'version')::int >= qt.consent_version()), 'null'::jsonb)
$$;

create or replace function qt.m_give_consent(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare c jsonb := jsonb_build_object('version', qt.consent_version(), 'at', qt.now_ms());
begin
  if qt.has_consent(me) then return (select consent from qt.users where id = me->>'id'); end if;
  update qt.users set consent = c where id = me->>'id';
  perform qt.log(me, 'privacy.consent', jsonb_build_object('detail', jsonb_build_object('version', qt.consent_version())));
  return c;
end $$;

-- ---------------------------------------------------------------- who viewed my documents
-- One entry per person per document per 10 minutes (opening the same file again is not a new event).
create or replace function qt.log_view(me jsonb, d jsonb, p_doc text) returns void language plpgsql as $$
declare dn jsonb;
begin
  if exists (select 1 from qt.audit where action = 'doc.view' and actor_id = me->>'id' and target_id = d->>'id'
               and detail->>'docId' = p_doc and at > qt.now_ms() - 600000) then return; end if;
  select x->'name' into dn from jsonb_array_elements(d->'documents') x where x->>'id' = p_doc;
  perform qt.log(me, 'doc.view', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'bankId', d->>'bankId', 'branchId', d->>'branchId',
    'detail', jsonb_build_object('docId', p_doc, 'doc', coalesce(dn->>'en', p_doc), 'number', coalesce(d->>'number', ''))));
end $$;

create or replace function qt.m_list_document_views(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me);
begin
  -- Role and time only: customers never see staff names (the bank sees the full entry in its log).
  return coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'role', e.actor_role,
                                                        'docId', e.detail->>'docId') order by e.at desc)
                   from qt.audit e where e.action = 'doc.view' and e.target_id = d->>'id'), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- tamper-evident audit log
create or replace function qt.audit_text(e qt.audit) returns text language sql immutable as $$
  select concat_ws('|', e.id, e.at, e.actor_id, e.actor_name, e.actor_email, e.actor_role, e.action,
    coalesce(e.bank_id, ''), coalesce(e.branch_id, ''), coalesce(e.target_id, ''),
    coalesce(e.target_name::text, ''), coalesce(e.detail::text, ''))
$$;
create or replace function qt.chain_hash(prev text, e qt.audit) returns text language sql immutable as $$
  select encode(extensions.digest(prev || '|' || qt.audit_text(e), 'sha256'), 'hex')
$$;

-- New entries: numbered and linked one at a time, so the chain always follows the id order.
create or replace function qt.audit_chain() returns trigger language plpgsql as $$
declare prev text;
begin
  perform pg_advisory_xact_lock(hashtext('qt.audit.chain'));
  new.id := nextval(pg_get_serial_sequence('qt.audit', 'id'));
  select hash into prev from qt.audit where hash is not null order by id desc limit 1;
  new.prev_hash := coalesce(prev, repeat('0', 64));
  new.hash := qt.chain_hash(new.prev_hash, new);
  return new;
end $$;
drop trigger if exists audit_chain on qt.audit;
create trigger audit_chain before insert on qt.audit for each row execute function qt.audit_chain();

-- Entries cannot be changed or removed (only the one-time linking of old entries below is allowed).
create or replace function qt.audit_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.hash is null and new.hash is not null
     and qt.audit_text(old) = qt.audit_text(new) then return new; end if;
  raise exception 'QT|409|err.audit_locked|{}';
end $$;
drop trigger if exists audit_guard on qt.audit;
create trigger audit_guard before update or delete on qt.audit for each row execute function qt.audit_guard();

-- Link entries written before this part existed, oldest first.
do $$
declare r qt.audit; prev text := repeat('0', 64);
begin
  for r in select * from qt.audit order by id loop
    if r.hash is null then
      update qt.audit set prev_hash = prev, hash = qt.chain_hash(prev, r) where id = r.id;
      prev := qt.chain_hash(prev, r);
    else
      prev := r.hash;
    end if;
  end loop;
end $$;

-- Super-admin: walk the whole chain and report the first entry that does not fit.
create or replace function qt.m_verify_audit(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare r qt.audit; prev text := repeat('0', 64); n int := 0;
begin
  for r in select * from qt.audit order by id loop
    if r.prev_hash is distinct from prev or r.hash is distinct from qt.chain_hash(prev, r) then
      return jsonb_build_object('ok', false, 'checked', n, 'brokenAt', jsonb_build_object('id', r.id::text, 'at', r.at, 'action', r.action));
    end if;
    prev := r.hash;
    n := n + 1;
  end loop;
  perform qt.log(me, 'audit.verify', jsonb_build_object('detail', jsonb_build_object('entries', n)));
  return jsonb_build_object('ok', true, 'checked', n, 'lastHash', prev, 'at', qt.now_ms());
end $$;

do $$ begin perform qt.reg('get_consent', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('give_consent', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('list_document_views', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('verify_audit', 'admin', array['superadmin']); end $$;

-- ======================== 010_stage16.sql
-- Q-Tech backend, part 10 (Stage 16): SMS alerts, walk-in tokens and arrival check-in.
--
-- SMS: sent by Brevo (the same account and key as email) from the database with pg_net. Turn it on once:
--   select qt.setup_sms('QTECH');      -- the sender name (3-11 letters; Brevo may need it approved for India)
-- SMS goes out for: "it is your turn", "your turn is close (2 or fewer ahead)", and the walk-in token slip.
-- Until it is set up, these messages still go by email and stay in the account's message list.
--
-- Walk-in: a clerk makes a token for someone at the counter (no account needed; phone optional, for SMS).
-- Check-in: each branch's screen shows a QR with today's code; the customer scans it at the door.
-- Inside each queue group (priority / regular / missed turn), people who are here are called first.

alter table qt.bookings alter column user_id drop not null;
alter table qt.bookings add column if not exists walkin          jsonb;   -- {name, phone?}
alter table qt.bookings add column if not exists arrived_at      bigint;
alter table qt.bookings add column if not exists near_alerted_at bigint;
-- Walk-ins get the current time, which may match a booked slot: leave them out of the one-booking-per-slot rule.
drop index if exists qt.bookings_slot_live;
create unique index if not exists bookings_slot_live2
  on qt.bookings(service_id, branch_id, date, time) where status = 'booked' and walkin is null;
alter table qt.inbox add column if not exists sms text;           -- the (masked) phone it was also sent to

-- A secret for the daily check-in codes, made once.
insert into qt.settings(key, value)
  values ('checkin_secret', to_jsonb(encode(extensions.gen_random_bytes(16), 'hex')))
  on conflict (key) do nothing;

create or replace function qt.checkin_code(p_branch text, p_date text) returns text language sql stable as $$
  select left(qt.sha((select value #>> '{}' from qt.settings where key = 'checkin_secret') || '|' || p_branch || '|' || p_date), 8)
$$;

create or replace function qt.mask_phone(p text) returns text language sql immutable as $$
  select '+91 XXXXXX' || right(p, 4)
$$;

-- ---------------------------------------------------------------- SMS
create or replace function qt.setup_sms(p_sender text) returns text language plpgsql as $$
begin
  if coalesce(p_sender, '') !~ '^[A-Za-z0-9]{3,11}$' then raise exception 'The sender name must be 3 to 11 letters or digits, e.g. QTECH.'; end if;
  if qt.mail_config() is null then raise exception 'Set up email first (select qt.setup_mail(...)): SMS uses the same Brevo key.'; end if;
  insert into qt.settings(key, value) values ('sms', jsonb_build_object('sender', p_sender))
  on conflict (key) do update set value = excluded.value;
  return 'SMS is on. Test it with: select qt.sms_test(''9876543210'');';
end $$;

create or replace function qt.sms_config() returns jsonb language sql stable as $$
  select value from qt.settings where key = 'sms'
$$;

-- Send one SMS (10-digit Indian mobile). False when SMS is not set up or the number has had too many today.
create or replace function qt.send_sms(p_phone text, p_text text) returns boolean language plpgsql as $$
declare cfg jsonb := qt.sms_config(); mail jsonb := qt.mail_config(); t bigint := qt.now_ms();
begin
  if cfg is null or mail is null or coalesce(p_phone, '') !~ '^\d{10}$' or qt.mail_demo() then return false; end if;
  -- At most 10 SMS an hour to one number.
  if (select count(*) from qt.mail_log where to_email = 'sms:' || p_phone and at > t - 3600000) >= 10 then return false; end if;
  insert into qt.mail_log(at, client, to_email, kind) values (t, null, 'sms:' || p_phone, 'sms');
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then return false; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    using 'https://api.brevo.com/v3/transactionalSMS/sms',
          jsonb_build_object('sender', cfg->>'sender', 'recipient', '91' || p_phone, 'content', left(p_text, 300), 'type', 'transactional'),
          jsonb_build_object('api-key', mail->>'apiKey', 'Content-Type', 'application/json', 'Accept', 'application/json');
  return true;
end $$;

create or replace function qt.sms_test(p_phone text) returns text language plpgsql as $$
begin
  if not qt.send_sms(p_phone, 'Q-Tech test SMS. SMS alerts are working.') then
    return 'Not sent: check select qt.setup_sms(''QTECH''); and that the number has 10 digits.';
  end if;
  return 'Sent. Look at the answer with: select status_code, content from net._http_response order by id desc limit 1;';
end $$;

-- Tell the person a token belongs to: the account (message list + email, and SMS when asked),
-- or a walk-in's phone by SMS. In test databases the SMS lands in the demo inbox instead.
create or replace function qt.tell(b qt.bookings, p_text jsonb, p_sms boolean default false) returns void language plpgsql as $$
declare ph text; cl text := nullif(current_setting('qt.client', true), '');
begin
  if b.user_id is not null then
    perform qt.notify(b.user_id, p_text);
    if not p_sms then return; end if;
    select phone into ph from qt.users where id = b.user_id;
    if qt.mail_demo() then
      update qt.inbox set sms = qt.mask_phone(ph) where id = (select max(id) from qt.inbox where user_id = b.user_id);
    else
      perform qt.send_sms(ph, p_text->>'en');
    end if;
    return;
  end if;
  ph := b.walkin->>'phone';
  if ph is null then return; end if;
  if qt.mail_demo() then
    insert into qt.inbox(client, to_email, text, purpose, sent_at, sms) values (cl, qt.mask_phone(ph), p_text, 'notice', qt.now_ms(), qt.mask_phone(ph));
  else
    perform qt.send_sms(ph, p_text->>'en');
  end if;
end $$;

create or replace function qt.m_get_demo_inbox(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare cl text := nullif(current_setting('qt.client', true), '');
begin
  if not qt.mail_demo() then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', i.id::text, 'to', i.to_email, 'code', i.code, 'text', i.text, 'purpose', i.purpose, 'sentAt', i.sent_at, 'sms', i.sms)) order by i.id desc)
    from (
      select * from qt.inbox
      where (cl is not null and client = cl) or (me is not null and user_id = me->>'id')
      order by id desc limit 20
    ) i), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- queue order (now with "here first")
create or replace function qt.token_json(b qt.bookings) returns jsonb language plpgsql stable as $$
declare s qt.services; ahead int;
begin
  select * into s from qt.services where id = b.service_id;
  select count(*) into ahead from qt.bookings x
    where x.id <> b.id and x.status = 'booked' and x.service_id = b.service_id and x.branch_id = b.branch_id
      and x.date = b.date
      and (qt.q_rank(x), (x.arrived_at is null)::int, coalesce(x.skipped_at, 0), x.time, x.created_at)
        < (qt.q_rank(b), (b.arrived_at is null)::int, coalesce(b.skipped_at, 0), b.time, b.created_at);
  return jsonb_build_object(
    'id', b.id, 'number', b.number, 'serviceId', b.service_id, 'service', qt.lname(s.name),
    'bank', qt.lname((select name from qt.banks where id = s.bank_id)),
    'branch', qt.lname((select name from qt.branches where id = b.branch_id)),
    'bankId', coalesce(s.bank_id, ''), 'branchId', b.branch_id, 'date', b.date, 'time', b.time,
    'peopleAhead', ahead, 'estWaitMinutes', ahead * coalesce(s.avg_minutes, 10),
    'qr', format('QTECH|%s|%s|%s|%s', b.number, b.id, b.date, b.time))
    || case when b.called_counter is null then '{}'::jsonb
            else jsonb_build_object('called', jsonb_build_object('counter', b.called_counter, 'at', b.called_at)) end
    || case when b.priority is null then '{}'::jsonb else jsonb_build_object('priority', b.priority->>'kind') end
    || case when b.skipped_at is not null and b.called_counter is null then '{"skipped":true}'::jsonb else '{}'::jsonb end
    || case when b.arrived_at is not null then '{"arrived":true}'::jsonb else '{}'::jsonb end;
end $$;

create or replace function qt.entry_json(b qt.bookings) returns jsonb language plpgsql stable as $$
declare ap qt.applications;
begin
  if b.user_id is not null then
    select * into ap from qt.applications
      where user_id = b.user_id and service_id = b.service_id and status <> 'draft'
      order by updated_at desc limit 1;
  end if;
  return jsonb_build_object(
    'id', b.id, 'number', b.number, 'branchId', b.branch_id, 'date', b.date, 'time', b.time, 'serviceId', b.service_id,
    'service', qt.lname((select name from qt.services where id = b.service_id)),
    'citizenName', coalesce(b.walkin->>'name', (select name from qt.users where id = b.user_id), '—'),
    'state', case when b.status = 'served' then 'served' when b.status = 'no_show' then 'no_show'
                  when b.called_counter is not null then 'called' else 'waiting' end,
    'appId', ap.id, 'appNumber', ap.number, 'appStatus', ap.status)
    || case when b.called_counter is null then '{}'::jsonb
            else jsonb_build_object('counter', b.called_counter, 'calledAt', b.called_at) end
    || case when b.priority is null then '{}'::jsonb
            else jsonb_build_object('priority', b.priority->>'kind', 'priorityBy', b.priority->>'by') end
    || case when b.skipped_at is not null and b.status = 'booked' and b.called_counter is null then '{"skipped":true}'::jsonb else '{}'::jsonb end
    || case when b.recalls > 0 then jsonb_build_object('recalls', b.recalls) else '{}'::jsonb end
    || case when b.walkin is not null then '{"walkIn":true}'::jsonb else '{}'::jsonb end
    || case when b.arrived_at is not null then '{"arrived":true}'::jsonb else '{}'::jsonb end;
end $$;

-- After a call: everyone now 2 or fewer places from the counter (same branch, day, service) gets one alert.
create or replace function qt.near_alerts(c qt.bookings) returns void language plpgsql as $$
declare r record;
begin
  for r in
    select q.*, (row_number() over (order by qt.q_rank(q), (q.arrived_at is null)::int, coalesce(q.skipped_at, 0), q.time, q.created_at)) - 1 as ahead
    from qt.bookings q
    where q.branch_id = c.branch_id and q.date = c.date and q.service_id = c.service_id and q.status = 'booked'
      and q.called_counter is null and q.skipped_at is null
    order by qt.q_rank(q), (q.arrived_at is null)::int, coalesce(q.skipped_at, 0), q.time, q.created_at
    limit 3
  loop
    if r.near_alerted_at is null then
      update qt.bookings set near_alerted_at = qt.now_ms() where id = r.id;
      perform qt.tell((select x from qt.bookings x where x.id = r.id), jsonb_build_object(
        'en', format('Token %s: your turn is close (%s ahead of you). Please come to the branch now.', r.number, r.ahead),
        'hi', format('टोकन %s: आपकी बारी पास है (आपसे पहले %s)। कृपया अभी शाखा आएँ।', r.number, r.ahead),
        'kn', format('ಟೋಕನ್ %s: ನಿಮ್ಮ ಸರದಿ ಹತ್ತಿರದಲ್ಲಿದೆ (ನಿಮಗಿಂತ ಮುಂದೆ %s). ದಯವಿಟ್ಟು ಈಗ ಶಾಖೆಗೆ ಬನ್ನಿ.', r.number, r.ahead)), true);
    end if;
  end loop;
end $$;

create or replace function qt.call_to(nx qt.bookings, ctr int, me jsonb) returns jsonb language plpgsql as $$
begin
  update qt.bookings set called_counter = ctr, called_at = qt.now_ms(), called_by = me->>'id' where id = nx.id returning * into nx;
  perform qt.near_alerts(nx);
  perform qt.tell(nx, qt.turn_text(nx.number, ctr), true);
  perform qt.log(qt.actor(me), 'queue.call', jsonb_build_object('targetId', nx.id, 'detail',
    jsonb_build_object('number', nx.number, 'counter', ctr)
      || case when nx.priority is null then '{}'::jsonb else jsonb_build_object('priority', nx.priority->>'kind') end));
  return qt.entry_json(nx);
end $$;

create or replace function qt.m_call_next(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare ctr numeric := qt.num(a->>'counter'); nx qt.bookings;
begin
  perform qt.expire_old();
  -- One clerk calls at a time per branch, so two counters never get the same token.
  perform pg_advisory_xact_lock(hashtext('queue|' || (me->>'branchId')));
  perform qt.counter_free(me->>'branchId', ctr);
  select * into nx from qt.bookings b
    where branch_id = me->>'branchId' and status = 'booked' and date = qt.today() and called_counter is null
      and (coalesce(a->>'serviceId', '') = '' or service_id = a->>'serviceId')
    order by qt.q_rank(b), (arrived_at is null)::int, coalesce(skipped_at, 0), time, created_at limit 1 for update;
  if not found then perform qt.fail(404, 'err.queue_empty'); end if;
  return qt.call_to(nx, ctr::int, me);
end $$;

create or replace function qt.m_skip_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings := qt.called_token(a->>'bookingId', me); ctr int;
begin
  ctr := b.called_counter;
  -- They were not there: they check in again when they come back.
  update qt.bookings set called_counter = null, called_at = null, called_by = null, skipped_at = qt.now_ms(), arrived_at = null
    where id = b.id returning * into b;
  perform qt.tell(b, jsonb_build_object(
    'en', format('Token %s: you were called but did not come. Tell the staff at the branch when you are there and they will call you again.', b.number),
    'hi', format('टोकन %s: आपको बुलाया गया पर आप नहीं आए। शाखा पहुँचकर कर्मचारियों को बताएँ, वे आपको फिर बुलाएँगे।', b.number),
    'kn', format('ಟೋಕನ್ %s: ನಿಮ್ಮನ್ನು ಕರೆಯಲಾಯಿತು ಆದರೆ ನೀವು ಬರಲಿಲ್ಲ. ಶಾಖೆಗೆ ಬಂದಾಗ ಸಿಬ್ಬಂದಿಗೆ ತಿಳಿಸಿ, ಅವರು ಮತ್ತೆ ಕರೆಯುತ್ತಾರೆ.', b.number)));
  perform qt.log(qt.actor(me), 'queue.skip', jsonb_build_object('targetId', b.id, 'detail', jsonb_build_object('number', b.number, 'counter', ctr)));
  return qt.entry_json(b);
end $$;

create or replace function qt.m_recall_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings := qt.called_token(a->>'bookingId', me);
begin
  if b.recalls >= 5 then perform qt.fail(409, 'err.recall_limit'); end if;
  update qt.bookings set recalls = recalls + 1, called_at = qt.now_ms() where id = b.id returning * into b;
  perform qt.tell(b, qt.turn_text(b.number, b.called_counter), true);
  perform qt.log(qt.actor(me), 'queue.recall', jsonb_build_object('targetId', b.id, 'detail',
    jsonb_build_object('number', b.number, 'counter', b.called_counter, 'times', b.recalls)));
  return qt.entry_json(b);
end $$;

create or replace function qt.m_transfer_token(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings := qt.called_token(a->>'bookingId', me); dest numeric := qt.num(a->>'counter'); src int;
begin
  src := b.called_counter;
  if dest = src then perform qt.fail(422, 'err.transfer_same'); end if;
  perform qt.counter_free(me->>'branchId', dest);
  update qt.bookings set called_counter = dest::int, called_at = qt.now_ms(), called_by = null where id = b.id returning * into b;
  perform qt.tell(b, jsonb_build_object(
    'en', format('Token %s: please go to Counter %s.', b.number, dest::int),
    'hi', format('टोकन %s: कृपया काउंटर %s पर जाएँ।', b.number, dest::int),
    'kn', format('ಟೋಕನ್ %s: ದಯವಿಟ್ಟು ಕೌಂಟರ್ %s ಗೆ ಹೋಗಿ.', b.number, dest::int)));
  perform qt.log(qt.actor(me), 'queue.transfer', jsonb_build_object('targetId', b.id, 'detail', jsonb_build_object('number', b.number, 'from', src, 'to', dest::int)));
  return qt.entry_json(b);
end $$;

-- Walk-ins are already here, so the slot check ignores them.
create or replace function qt.slot_state(p_svc text, p_branch text, p_date text, p_time text, p_me text) returns text language plpgsql stable as $$
declare holder text;
begin
  select user_id into holder from qt.bookings
    where status = 'booked' and walkin is null and service_id = p_svc and branch_id = p_branch and date = p_date and time = p_time;
  if found then return case when holder = p_me then 'mine' else 'taken' end; end if;
  if p_date = qt.today() and p_time <= qt.hm_now() then return 'past'; end if;
  return 'free';
end $$;

create or replace function qt.m_get_board(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare br qt.branches; bk qt.banks; today text := qt.today();
begin
  select * into br from qt.branches where id = a->>'branchId' and active;
  if found then select * into bk from qt.banks where id = br.bank_id and active; end if;
  if br.id is null or bk.id is null then perform qt.fail(404, 'err.branch_invalid'); end if;
  return jsonb_build_object('bankName', bk.name, 'branchName', br.name, 'date', today,
    'serving', coalesce((select jsonb_agg(jsonb_build_object('number', number, 'counter', called_counter, 'priority', priority is not null,
        'calledAt', called_at, 'recalls', recalls) order by called_counter)
      from qt.bookings where branch_id = br.id and date = today and status = 'booked' and called_counter is not null), '[]'::jsonb),
    'next', coalesce((select jsonb_agg(jsonb_build_object('number', q.number, 'priority', q.priority is not null) order by q.rn) from (
        select b.number, b.priority,
               row_number() over (order by qt.q_rank(b), (b.arrived_at is null)::int, coalesce(b.skipped_at, 0), b.time, b.created_at) rn
        from qt.bookings b where branch_id = br.id and date = today and status = 'booked' and called_counter is null and skipped_at is null) q
      where q.rn <= 8), '[]'::jsonb),
    'waiting', (select count(*) from qt.bookings where branch_id = br.id and date = today and status = 'booked' and called_counter is null),
    'paused', coalesce((select jsonb_agg(counter order by counter) from qt.counter_pauses where branch_id = br.id and date = today), '[]'::jsonb),
    'checkinCode', qt.checkin_code(br.id, today));
end $$;

-- ---------------------------------------------------------------- check-in and walk-in
create or replace function qt.m_check_in(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings;
begin
  perform qt.expire_old();
  select * into b from qt.bookings where user_id = me->>'id' and status = 'booked' for update;
  if not found then perform qt.fail(404, 'err.no_booking'); end if;
  if b.branch_id <> coalesce(a->>'branchId', '') then perform qt.fail(409, 'err.checkin_branch'); end if;
  if b.date <> qt.today() then perform qt.fail(409, 'err.checkin_day'); end if;
  if lower(btrim(coalesce(a->>'code', ''))) <> qt.checkin_code(b.branch_id, b.date) then perform qt.fail(422, 'err.checkin_code'); end if;
  if b.arrived_at is null then
    update qt.bookings set arrived_at = qt.now_ms() where id = b.id returning * into b;
    perform qt.log(qt.actor(me), 'queue.checkin', jsonb_build_object('targetId', b.id, 'detail', jsonb_build_object('number', b.number),
      'bankId', (select bank_id from qt.services where id = b.service_id), 'branchId', b.branch_id));
  end if;
  return qt.token_json(b);
end $$;

create or replace function qt.m_create_walk_in(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  s qt.services; br qt.branches; b qt.bookings; tok jsonb;
  nm text := left(btrim(coalesce(a->>'name', '')), 60);
  ph text := regexp_replace(coalesce(a->>'phone', ''), '\s+', '', 'g');
  k text := nullif(a->>'priority', '');
begin
  perform qt.validate_name(nm);
  if ph <> '' and ph !~ '^\d{10}$' then perform qt.fail(422, 'err.phone_invalid', jsonb_build_object('field', 'phone')); end if;
  if k is not null and k not in ('senior', 'disability', 'urgent') then perform qt.fail(422, 'err.priority_kind'); end if;
  select * into s from qt.services where id = a->>'serviceId';
  if not found or not s.active or s.bank_id <> me->>'bankId' then perform qt.fail(404, 'err.service_not_found'); end if;
  select * into br from qt.branches where id = me->>'branchId' and active;
  if not found then perform qt.fail(422, 'err.branch_invalid'); end if;
  insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at, priority, walkin, arrived_at)
  values (qt.uid(), null, s.id, br.id, qt.today(), qt.hm_now(), qt.next_number(s, br.id, qt.today()), 'booked', qt.now_ms(),
          case when k is not null then jsonb_build_object('kind', k, 'by', 'staff', 'at', qt.now_ms()) end,
          jsonb_strip_nulls(jsonb_build_object('name', nm, 'phone', nullif(ph, ''))), qt.now_ms())
  returning * into b;
  tok := qt.token_json(b);
  perform qt.tell(b, jsonb_build_object(
    'en', format('Q-Tech token %s at %s. %s ahead of you. We will send an SMS when it is your turn.', b.number, br.name->>'en', tok->>'peopleAhead'),
    'hi', format('Q-Tech टोकन %s, %s। आपसे पहले %s। आपकी बारी आने पर SMS आएगा।', b.number, coalesce(nullif(br.name->>'hi', ''), br.name->>'en'), tok->>'peopleAhead'),
    'kn', format('Q-Tech ಟೋಕನ್ %s, %s. ನಿಮಗಿಂತ ಮುಂದೆ %s. ನಿಮ್ಮ ಸರದಿ ಬಂದಾಗ SMS ಬರುತ್ತದೆ.', b.number, coalesce(nullif(br.name->>'kn', ''), br.name->>'en'), tok->>'peopleAhead')), true);
  perform qt.log(qt.actor(me), 'queue.walkin', jsonb_build_object('targetId', b.id, 'detail',
    jsonb_build_object('number', b.number) || case when k is null then '{}'::jsonb else jsonb_build_object('priority', k) end));
  return jsonb_build_object('entry', qt.entry_json(b), 'peopleAhead', (tok->>'peopleAhead')::int, 'estWaitMinutes', (tok->>'estWaitMinutes')::int);
end $$;

do $$ begin perform qt.reg('check_in', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('create_walk_in', 'staff', array['clerk']); end $$;

-- ======================== 011_stage18.sql
-- Q-Tech backend, part 11 (Stage 18): book for a family member, learned wait times, a second Aadhaar check,
-- and rescheduling that resets check-in and alerts.

alter table qt.bookings add column if not exists for_person jsonb;   -- {name, relation, phone?}

-- ---------------------------------------------------------------- family booking
create or replace function qt.clean_for_person(p jsonb) returns jsonb language plpgsql as $$
declare nm text; ph text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return null; end if;
  nm := left(btrim(coalesce(p->>'name', '')), 60);
  perform qt.validate_name(nm);
  if coalesce(p->>'relation', '') not in ('parent', 'spouse', 'child', 'grandparent', 'sibling', 'other') then
    perform qt.fail(422, 'err.relation', jsonb_build_object('field', 'relation'));
  end if;
  ph := regexp_replace(coalesce(p->>'phone', ''), '\s+', '', 'g');
  if ph <> '' and ph !~ '^\d{10}$' then perform qt.fail(422, 'err.phone_invalid', jsonb_build_object('field', 'phone')); end if;
  return jsonb_strip_nulls(jsonb_build_object('name', nm, 'relation', p->>'relation', 'phone', nullif(ph, '')));
end $$;

-- An SMS to the family member's own phone. In test databases it lands in the account holder's demo inbox.
create or replace function qt.tell_family(b qt.bookings, p_text jsonb) returns void language plpgsql as $$
declare ph text := b.for_person->>'phone';
begin
  if ph is null then return; end if;
  if qt.mail_demo() then
    insert into qt.inbox(client, user_id, to_email, text, purpose, sent_at, sms)
    values (nullif(current_setting('qt.client', true), ''), b.user_id, qt.mask_phone(ph), p_text, 'notice', qt.now_ms(), qt.mask_phone(ph));
  else
    perform qt.send_sms(ph, p_text->>'en');
  end if;
end $$;

create or replace function qt.tell(b qt.bookings, p_text jsonb, p_sms boolean default false) returns void language plpgsql as $$
declare ph text; cl text := nullif(current_setting('qt.client', true), '');
begin
  if b.user_id is not null then
    perform qt.notify(b.user_id, p_text);
    if not p_sms then return; end if;
    select phone into ph from qt.users where id = b.user_id;
    if qt.mail_demo() then
      update qt.inbox set sms = qt.mask_phone(ph) where id = (select max(id) from qt.inbox where user_id = b.user_id);
    else
      perform qt.send_sms(ph, p_text->>'en');
    end if;
    -- Booked for a family member: they get the SMS on their own phone too.
    perform qt.tell_family(b, p_text);
    return;
  end if;
  ph := b.walkin->>'phone';
  if ph is null then return; end if;
  if qt.mail_demo() then
    insert into qt.inbox(client, to_email, text, purpose, sent_at, sms) values (cl, qt.mask_phone(ph), p_text, 'notice', qt.now_ms(), qt.mask_phone(ph));
  else
    perform qt.send_sms(ph, p_text->>'en');
  end if;
end $$;

create or replace function qt.m_book_slot(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services; br qt.branches; st text; b qt.bookings; fp jsonb;
begin
  perform qt.expire_old();
  s := qt.find_service(a->>'serviceId');
  if not s.active or not qt.bank_active(s.bank_id) then perform qt.fail(409, 'err.service_inactive'); end if;
  perform qt.need_feature(s.bank_id, 'booking');
  br := qt.branch_for(s, a->>'branchId');
  perform qt.check_slot_input(a->>'date', a->>'time', br);
  if exists (select 1 from qt.bookings where user_id = me->>'id' and status = 'booked') then perform qt.fail(409, 'err.already_booked'); end if;
  st := qt.slot_state(s.id, br.id, a->>'date', a->>'time', me->>'id');
  if st = 'past' then perform qt.fail(409, 'err.slot_past'); end if;
  if st = 'taken' then perform qt.fail(409, 'err.slot_taken'); end if;
  if a ? 'priority' and a->'priority' <> 'null'::jsonb then
    if coalesce(a->>'priority', '') not in ('senior', 'disability', 'urgent') then perform qt.fail(422, 'err.priority_kind'); end if;
    perform qt.need_feature(s.bank_id, 'priority');
  end if;
  fp := qt.clean_for_person(a->'forPerson');
  begin
    insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at, priority, for_person)
    values (qt.uid(), me->>'id', s.id, br.id, a->>'date', a->>'time', qt.next_number(s, br.id, a->>'date'), 'booked', qt.now_ms(),
            case when coalesce(a->>'priority', '') <> '' then jsonb_build_object('kind', a->>'priority', 'by', 'customer', 'at', qt.now_ms()) end, fp)
    returning * into b;
  exception when unique_violation then
    if exists (select 1 from qt.bookings where user_id = me->>'id' and status = 'booked') then perform qt.fail(409, 'err.already_booked'); end if;
    perform qt.fail(409, 'err.slot_taken');
  end;
  if fp ? 'phone' then
    perform qt.tell_family(b, jsonb_build_object(
      'en', format('%s booked Q-Tech token %s for you on %s at %s. We will SMS you when it is your turn.', me->>'name', b.number, b.date, b.time),
      'hi', format('%s ने आपके लिए %s को %s बजे का Q-Tech टोकन %s बुक किया है। आपकी बारी आने पर SMS आएगा।', me->>'name', b.date, b.time, b.number),
      'kn', format('%s ಅವರು ನಿಮಗಾಗಿ %s ರಂದು %s ಕ್ಕೆ Q-Tech ಟೋಕನ್ %s ಬುಕ್ ಮಾಡಿದ್ದಾರೆ. ನಿಮ್ಮ ಸರದಿ ಬಂದಾಗ SMS ಬರುತ್ತದೆ.', me->>'name', b.date, b.time, b.number)));
  end if;
  return qt.token_json(b);
end $$;

-- Move the active token. A new time means: check in again on the day, and the "close" alert can come again.
create or replace function qt.m_reschedule_booking(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; s qt.services; st text;
begin
  perform qt.expire_old();
  select * into b from qt.bookings where user_id = me->>'id' and status = 'booked' for update;
  if not found then perform qt.fail(404, 'err.no_booking'); end if;
  if b.called_counter is not null then perform qt.fail(409, 'err.already_called'); end if;
  s := qt.find_service(b.service_id);
  perform qt.need_feature(s.bank_id, 'booking');
  perform qt.check_slot_input(a->>'date', a->>'time', qt.branch_for(s, b.branch_id));
  st := qt.slot_state(s.id, b.branch_id, a->>'date', a->>'time', me->>'id');
  if st = 'past' then perform qt.fail(409, 'err.slot_past'); end if;
  if st = 'taken' then perform qt.fail(409, 'err.slot_taken'); end if;
  if st <> 'mine' then
    begin
      update qt.bookings set
        number = case when a->>'date' <> b.date then qt.next_number(s, b.branch_id, a->>'date') else number end,
        date = a->>'date', time = a->>'time', arrived_at = null, near_alerted_at = null, skipped_at = null
      where id = b.id returning * into b;
    exception when unique_violation then
      perform qt.fail(409, 'err.slot_taken');
    end;
    perform qt.tell(b, jsonb_build_object(
      'en', format('Token %s moved to %s at %s.', b.number, b.date, b.time),
      'hi', format('टोकन %s अब %s को %s बजे है।', b.number, b.date, b.time),
      'kn', format('ಟೋಕನ್ %s ಅನ್ನು %s ರಂದು %s ಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ.', b.number, b.date, b.time)), true);
  end if;
  return qt.token_json(b);
end $$;

-- ---------------------------------------------------------------- learned wait time
-- Minutes per person = the median of this branch's last 50 visits for the service (called -> finished),
-- pulled toward the bank's own figure when there are few visits (shrinkage, k = 5),
-- divided across the counters that served this service in the last hour.
create or replace function qt.wait_of(b qt.bookings, ahead int, avg_min int) returns jsonb language plpgsql stable as $$
declare n int; med numeric; per numeric; ctr int;
begin
  select count(*), percentile_cont(0.5) within group (order by m) into n, med from (
    select (finished_at - called_at) / 60000.0 as m from qt.bookings
    where status = 'served' and service_id = b.service_id and branch_id = b.branch_id
      and called_at is not null and finished_at is not null and finished_at - called_at between 30000 and 7200000
    order by finished_at desc limit 50) x;
  per := round(((n * coalesce(med, avg_min) + 5 * avg_min) / (n + 5))::numeric, 1);
  select greatest(1, count(distinct called_counter)) into ctr from qt.bookings
    where service_id = b.service_id and branch_id = b.branch_id and called_counter is not null and called_at > qt.now_ms() - 3600000;
  return jsonb_build_object('estWaitMinutes', round(ahead * per / ctr)::int,
    'waitModel', jsonb_build_object('perPerson', per, 'counters', ctr, 'samples', n));
end $$;

create or replace function qt.token_json(b qt.bookings) returns jsonb language plpgsql stable as $$
declare s qt.services; ahead int;
begin
  select * into s from qt.services where id = b.service_id;
  select count(*) into ahead from qt.bookings x
    where x.id <> b.id and x.status = 'booked' and x.service_id = b.service_id and x.branch_id = b.branch_id
      and x.date = b.date
      and (qt.q_rank(x), (x.arrived_at is null)::int, coalesce(x.skipped_at, 0), x.time, x.created_at)
        < (qt.q_rank(b), (b.arrived_at is null)::int, coalesce(b.skipped_at, 0), b.time, b.created_at);
  return jsonb_build_object(
    'id', b.id, 'number', b.number, 'serviceId', b.service_id, 'service', qt.lname(s.name),
    'bank', qt.lname((select name from qt.banks where id = s.bank_id)),
    'branch', qt.lname((select name from qt.branches where id = b.branch_id)),
    'bankId', coalesce(s.bank_id, ''), 'branchId', b.branch_id, 'date', b.date, 'time', b.time,
    'peopleAhead', ahead,
    'qr', format('QTECH|%s|%s|%s|%s', b.number, b.id, b.date, b.time))
    || qt.wait_of(b, ahead, coalesce(s.avg_minutes, 10))
    || case when b.called_counter is null then '{}'::jsonb
            else jsonb_build_object('called', jsonb_build_object('counter', b.called_counter, 'at', b.called_at)) end
    || case when b.priority is null then '{}'::jsonb else jsonb_build_object('priority', b.priority->>'kind') end
    || case when b.skipped_at is not null and b.called_counter is null then '{"skipped":true}'::jsonb else '{}'::jsonb end
    || case when b.arrived_at is not null then '{"arrived":true}'::jsonb else '{}'::jsonb end
    || case when b.for_person is null then '{}'::jsonb
            else jsonb_build_object('forPerson', (b.for_person - 'phone')
                 || case when b.for_person ? 'phone' then jsonb_build_object('phone', qt.mask_phone(b.for_person->>'phone')) else '{}'::jsonb end) end;
end $$;

create or replace function qt.entry_json(b qt.bookings) returns jsonb language plpgsql stable as $$
declare ap qt.applications; holder text;
begin
  if b.user_id is not null then
    select * into ap from qt.applications
      where user_id = b.user_id and service_id = b.service_id and status <> 'draft'
      order by updated_at desc limit 1;
    select name into holder from qt.users where id = b.user_id;
  end if;
  return jsonb_build_object(
    'id', b.id, 'number', b.number, 'branchId', b.branch_id, 'date', b.date, 'time', b.time, 'serviceId', b.service_id,
    'service', qt.lname((select name from qt.services where id = b.service_id)),
    'citizenName', coalesce(b.walkin->>'name', b.for_person->>'name', holder, '—'),
    'state', case when b.status = 'served' then 'served' when b.status = 'no_show' then 'no_show'
                  when b.called_counter is not null then 'called' else 'waiting' end,
    'appId', ap.id, 'appNumber', ap.number, 'appStatus', ap.status)
    || case when b.called_counter is null then '{}'::jsonb
            else jsonb_build_object('counter', b.called_counter, 'calledAt', b.called_at) end
    || case when b.priority is null then '{}'::jsonb
            else jsonb_build_object('priority', b.priority->>'kind', 'priorityBy', b.priority->>'by') end
    || case when b.skipped_at is not null and b.status = 'booked' and b.called_counter is null then '{"skipped":true}'::jsonb else '{}'::jsonb end
    || case when b.recalls > 0 then jsonb_build_object('recalls', b.recalls) else '{}'::jsonb end
    || case when b.walkin is not null then '{"walkIn":true}'::jsonb else '{}'::jsonb end
    || case when b.arrived_at is not null then '{"arrived":true}'::jsonb else '{}'::jsonb end
    || case when b.for_person is null then '{}'::jsonb
            else jsonb_build_object('bookedBy', coalesce(holder, '—'), 'relation', b.for_person->>'relation') end;
end $$;

-- ---------------------------------------------------------------- second Aadhaar check
-- The bank's computer (the clerk or manager opening the file) reads the stored Aadhaar image again.
-- full_numbers = how many full, valid 12-digit Aadhaar numbers it found. Any at all: the file is deleted,
-- marked "upload again", and the customer is told. None: the file is marked as checked.
create or replace function qt.m_report_mask_check(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); v_doc text := a->>'docId'; n int; t bigint := qt.now_ms(); doc_name text;
begin
  if not ((d->'files') ? v_doc) then perform qt.fail(404, 'err.doc_not_found'); end if;
  if (d->'files'->v_doc->>'blocked') = 'true' then return qt.to_staff_app(d); end if;
  n := greatest(0, floor(coalesce(qt.num(a->>'fullNumbers'), 0)))::int;
  d := jsonb_set(d, array['files', v_doc, 'maskCheck'], jsonb_build_object('ok', n = 0, 'by', me->>'name', 'at', t));
  if n > 0 then
    delete from qt.files where app_id = d->>'id' and doc_id = v_doc;
    d := jsonb_set(d, array['files', v_doc, 'blocked'], 'true');
    if d->>'status' in ('submitted', 'under_review') then
      d := jsonb_set(d, array['checks', v_doc], jsonb_build_object('status', 'rejected',
        'reason', 'The full Aadhaar number was visible, so the file was deleted. Upload it again: Q-Tech hides the first 8 digits for you.',
        'by', me->>'name', 'at', t));
    end if;
    perform qt.notify(d->>'userId', jsonb_build_object(
      'en', format('Application %s: your Aadhaar file showed the full number, so we deleted it. Please upload it again: Q-Tech hides the first 8 digits for you.', d->>'number'),
      'hi', format('आवेदन %s: आपकी आधार फ़ाइल में पूरा नंबर दिख रहा था, इसलिए हमने उसे हटा दिया। कृपया फिर से अपलोड करें: Q-Tech पहले 8 अंक आपके लिए छिपा देता है।', d->>'number'),
      'kn', format('ಅರ್ಜಿ %s: ನಿಮ್ಮ ಆಧಾರ್ ಫೈಲ್‌ನಲ್ಲಿ ಪೂರ್ಣ ಸಂಖ್ಯೆ ಕಾಣುತ್ತಿತ್ತು, ಆದ್ದರಿಂದ ಅದನ್ನು ಅಳಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ: Q-Tech ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ನಿಮಗಾಗಿ ಮರೆಮಾಡುತ್ತದೆ.', d->>'number')));
    select x->'name'->>'en' into doc_name from jsonb_array_elements(d->'documents') x where x->>'id' = v_doc;
    perform qt.log(qt.actor(me), 'app.aadhaar_blocked', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
      'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'doc', coalesce(doc_name, v_doc))));
  end if;
  return qt.save_staff_app(d);
end $$;

do $$ begin perform qt.reg('report_mask_check', 'staff', array['clerk', 'manager']); end $$;

-- ======================== 012_stage19.sql
-- Q-Tech backend, part 12 (Stage 19): feedback and complaints, branch insights, best time to visit.
--
-- After a served visit the customer can rate it (1-5 stars). 1-2 stars, or ticking "complaint", opens a complaint
-- for the branch manager. An open complaint older than 3 days is "escalated": the bank's admin sees it too.
-- Insights (manager) and best times (customers) are worked out from the branch's own bookings.
-- For a presentation on a fresh database:  select qt.demo_history('sbi-vjn');  (4 weeks of sample visits)

create table if not exists qt.feedback (
  id          text primary key,
  booking_id  text not null unique references qt.bookings(id) on delete cascade,
  user_id     text,
  branch_id   text not null,
  bank_id     text not null,
  stars       int  not null check (stars between 1 and 5),
  comment     text not null default '',
  complaint   boolean not null default false,
  status      text not null check (status in ('none', 'open', 'resolved')),
  reply       text,
  replied_by  text,
  replied_at  bigint,
  resolved_at bigint,
  created_at  bigint not null
);
create index if not exists feedback_branch on qt.feedback(branch_id, status);
alter table qt.feedback enable row level security;

create or replace function qt.slot_ms(p_date text, p_time text) returns bigint language sql immutable as $$
  select (extract(epoch from ((p_date || ' ' || p_time)::timestamp at time zone 'Asia/Kolkata')) * 1000)::bigint
$$;
create or replace function qt.weekday(p_date text) returns int language sql immutable as $$
  select (extract(isodow from p_date::date)::int - 1)   -- Monday = 0
$$;

create or replace function qt.feedback_json(f qt.feedback, staff boolean) returns jsonb language plpgsql stable as $$
declare b qt.bookings;
begin
  select * into b from qt.bookings where id = f.booking_id;
  return jsonb_build_object(
    'id', f.id, 'bookingId', f.booking_id, 'number', coalesce(b.number, ''),
    'service', qt.lname((select name from qt.services where id = b.service_id)),
    'branch', qt.lname((select name from qt.branches where id = f.branch_id)),
    'branchId', f.branch_id, 'date', coalesce(b.date, ''), 'counter', b.called_counter,
    'stars', f.stars, 'comment', f.comment, 'complaint', f.complaint, 'status', f.status, 'createdAt', f.created_at)
    || case when f.reply is null then '{}'::jsonb
            else jsonb_build_object('reply', f.reply, 'repliedBy', f.replied_by, 'repliedAt', f.replied_at) end
    || case when f.resolved_at is null then '{}'::jsonb else jsonb_build_object('resolvedAt', f.resolved_at) end
    || case when f.status = 'open' and qt.now_ms() - f.created_at > 3 * 86400000 then '{"escalated":true}'::jsonb else '{}'::jsonb end
    || case when not staff then '{}'::jsonb else jsonb_build_object(
         'clerkName', coalesce((select name from qt.users where id = b.called_by), ''),
         'citizenName', coalesce(b.walkin->>'name', b.for_person->>'name', (select name from qt.users where id = f.user_id), '—')) end;
end $$;

-- ---------------------------------------------------------------- customer
create or replace function qt.m_get_pending_feedback(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings;
begin
  select * into b from qt.bookings x
    where x.user_id = me->>'id' and x.status = 'served' and coalesce(x.finished_at, 0) > qt.now_ms() - 7 * 86400000
      and not exists (select 1 from qt.feedback f where f.booking_id = x.id)
    order by x.finished_at desc limit 1;
  if not found then return 'null'::jsonb; end if;
  return jsonb_build_object('bookingId', b.id, 'number', b.number,
    'service', qt.lname((select name from qt.services where id = b.service_id)),
    'branch', qt.lname((select name from qt.branches where id = b.branch_id)),
    'date', b.date, 'counter', b.called_counter);
end $$;

create or replace function qt.m_give_feedback(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; st numeric := qt.num(a->>'stars'); cm text := btrim(coalesce(a->>'comment', '')); cp boolean; f qt.feedback;
begin
  select * into b from qt.bookings where id = a->>'bookingId' and user_id = me->>'id';
  if not found then perform qt.fail(404, 'err.no_booking'); end if;
  if b.status <> 'served' then perform qt.fail(409, 'err.feedback_not_served'); end if;
  if st is null or st <> floor(st) or st < 1 or st > 5 then perform qt.fail(422, 'err.feedback_stars', jsonb_build_object('field', 'stars')); end if;
  if length(cm) > 500 then perform qt.fail(422, 'err.feedback_long', jsonb_build_object('field', 'comment')); end if;
  cp := coalesce((a->>'complaint')::boolean, false) or st <= 2;
  if cp and length(cm) < 5 then perform qt.fail(422, 'err.feedback_say_more', jsonb_build_object('field', 'comment')); end if;
  if exists (select 1 from qt.feedback where booking_id = b.id) then perform qt.fail(409, 'err.feedback_done'); end if;
  insert into qt.feedback(id, booking_id, user_id, branch_id, bank_id, stars, comment, complaint, status, created_at)
  values (qt.uid(), b.id, me->>'id', b.branch_id, (select bank_id from qt.services where id = b.service_id), st::int, cm, cp,
          case when cp then 'open' else 'none' end, qt.now_ms())
  returning * into f;
  if cp then
    perform qt.log(qt.actor(me), 'feedback.complaint', jsonb_build_object('targetId', f.id,
      'detail', jsonb_build_object('number', b.number, 'stars', f.stars), 'bankId', f.bank_id, 'branchId', f.branch_id));
  end if;
  return qt.feedback_json(f, false);
end $$;

create or replace function qt.m_list_my_feedback(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(qt.feedback_json(f, false) order by f.created_at desc), '[]'::jsonb)
  from qt.feedback f where f.user_id = me->>'id'
$$;

-- ---------------------------------------------------------------- manager / bank admin
create or replace function qt.m_list_feedback(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare st text := coalesce(nullif(a->>'status', ''), 'open');
begin
  return coalesce((select jsonb_agg(j order by (j->>'escalated') is null, (j->>'createdAt')::bigint desc) from (
    select qt.feedback_json(f, true) j from qt.feedback f
    where qt.in_scope(me, f.bank_id, f.branch_id) and (st = 'all' or f.status = st)
    order by f.created_at desc limit 200) z), '[]'::jsonb);
end $$;

create or replace function qt.m_reply_feedback(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare f qt.feedback; rp text := btrim(coalesce(a->>'reply', '')); res boolean := coalesce((a->>'resolve')::boolean, false); num text;
begin
  select * into f from qt.feedback where id = a->>'id' and qt.in_scope(me, bank_id, branch_id) for update;
  if not found or not f.complaint then perform qt.fail(404, 'err.feedback_not_found'); end if;
  if f.status = 'resolved' then perform qt.fail(409, 'err.feedback_closed'); end if;
  if length(rp) < 5 or length(rp) > 500 then perform qt.fail(422, 'err.feedback_reply', jsonb_build_object('field', 'reply')); end if;
  update qt.feedback set reply = rp, replied_by = me->>'name', replied_at = qt.now_ms(),
         status = case when res then 'resolved' else status end, resolved_at = case when res then qt.now_ms() else resolved_at end
    where id = f.id returning * into f;
  select number into num from qt.bookings where id = f.booking_id;
  if f.user_id is not null then
    perform qt.notify(f.user_id, jsonb_build_object(
      'en', format('About your visit with token %s: %s', num, rp),
      'hi', format('टोकन %s वाली आपकी विज़िट के बारे में: %s', num, rp),
      'kn', format('ಟೋಕನ್ %s ಭೇಟಿಯ ಬಗ್ಗೆ: %s', num, rp)));
  end if;
  perform qt.log(qt.actor(me), 'feedback.reply', jsonb_build_object('targetId', f.id,
    'detail', jsonb_build_object('number', num, 'resolved', case when res then 'yes' else 'no' end), 'bankId', f.bank_id, 'branchId', f.branch_id));
  return qt.feedback_json(f, true);
end $$;

-- Visits per weekday x hour over the last p_days days, averaged per occurrence of that weekday.
create or replace function qt.heat_of(p_branch text, p_days int) returns jsonb language plpgsql stable as $$
declare first_day date := qt.today()::date - p_days; hrs int[]; heat jsonb; visits int;
begin
  select array_agg(distinct h order by h) into hrs from (
    select generate_series(10, 16) h
    union select substr(time, 1, 2)::int from qt.bookings
      where branch_id = p_branch and status <> 'cancelled' and date::date >= first_day and date::date < qt.today()::date) z;
  select count(*) into visits from qt.bookings
    where branch_id = p_branch and status <> 'cancelled' and date::date >= first_day and date::date < qt.today()::date;
  select jsonb_agg(row_j order by w) into heat from (
    select w, jsonb_agg(round(coalesce(c, 0)::numeric / greatest(1, nw), 1) order by h) row_j from (
      select w, h,
        (select count(*) from qt.bookings b where b.branch_id = p_branch and b.status <> 'cancelled'
           and b.date::date >= first_day and b.date::date < qt.today()::date
           and qt.weekday(b.date) = w and substr(b.time, 1, 2)::int = h) c,
        (select count(*) from generate_series(first_day, qt.today()::date - 1, interval '1 day') d where extract(isodow from d)::int - 1 = w) nw
      from generate_series(0, 5) w, unnest(hrs) h) q
    group by w) r;
  return jsonb_build_object('visits', visits, 'hours', to_jsonb(hrs), 'heat', heat);
end $$;

create or replace function qt.median(xs numeric[]) returns numeric language sql immutable as $$
  select round(percentile_cont(0.5) within group (order by x)::numeric, 1) from unnest(xs) x
$$;

create or replace function qt.m_get_insights(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  nd int := case when qt.num(a->>'days') = 56 then 56 else 28 end;
  br text := me->>'branchId'; first_day date := qt.today()::date - nd; ht jsonb; hrs int[];
  counters jsonb; services jsonb; waits jsonb; rating jsonb; peak jsonb; tips jsonb; all_med numeric; open_now int;
  wd int := extract(isodow from qt.local_ts(qt.now_ms()))::int - 1; hr_now int := extract(hour from qt.local_ts(qt.now_ms()))::int;
begin
  perform qt.expire_old();
  ht := qt.heat_of(br, nd);
  select array_agg(x::int) into hrs from jsonb_array_elements_text(ht->'hours') x;
  create temp table if not exists _ib(id text, service_id text, status text, date text, time text, counter int, called_at bigint, finished_at bigint) on commit drop;
  truncate _ib;
  insert into _ib select id, service_id, status, date, time, called_counter, called_at, finished_at from qt.bookings
    where branch_id = br and date::date >= first_day and date::date < qt.today()::date and status in ('served', 'no_show', 'expired');

  select coalesce(jsonb_agg(jsonb_build_object('counter', counter, 'served', n, 'medianMinutes', med, 'stars', st, 'ratings', nr) order by counter), '[]'::jsonb)
    into counters from (
    select s.counter, count(*) n,
      qt.median(array_agg((s.finished_at - s.called_at) / 60000.0) filter (where s.finished_at - s.called_at between 30000 and 7200000)) med,
      round(avg(f.stars)::numeric, 1) st, count(f.id) nr
    from _ib s left join qt.feedback f on f.booking_id = s.id
    where s.status = 'served' and s.called_at is not null and s.finished_at is not null
    group by s.counter) c;

  select coalesce(jsonb_agg(jsonb_build_object('id', service_id, 'name', qt.lname((select name from qt.services where id = service_id)),
      'served', sv, 'noShowRate', round(100.0 * (n - sv) / greatest(n, 1))::int, 'medianMinutes', med) order by sv desc), '[]'::jsonb)
    into services from (
    select service_id, count(*) n,
      count(*) filter (where status = 'served' and called_at is not null and finished_at is not null) sv,
      qt.median(array_agg((finished_at - called_at) / 60000.0) filter (where status = 'served' and finished_at - called_at between 30000 and 7200000)) med
    from _ib group by service_id) s;

  select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'minutes', m, 'n', c) order by h), '[]'::jsonb) into waits from (
    select h, round(avg(w)::numeric, 1) m, count(*) c from (
      select substr(time, 1, 2)::int h, (called_at - qt.slot_ms(date, time)) / 60000.0 w from _ib
      where status = 'served' and called_at is not null and called_at - qt.slot_ms(date, time) between 0 and 240 * 60000) z
    group by h) y;

  select jsonb_build_object(
      'average', (select round(avg(f.stars)::numeric, 1) from qt.feedback f join qt.bookings b on b.id = f.booking_id
                   where f.branch_id = br and b.date::date >= first_day and b.date::date < qt.today()::date),
      'count', (select count(*) from qt.feedback f join qt.bookings b on b.id = f.booking_id
                   where f.branch_id = br and b.date::date >= first_day and b.date::date < qt.today()::date),
      'open', (select count(*) from qt.feedback where branch_id = br and status = 'open'),
      'escalated', (select count(*) from qt.feedback where branch_id = br and status = 'open' and qt.now_ms() - created_at > 3 * 86400000))
    into rating;

  select jsonb_build_object('weekday', w - 1, 'hour', hrs[i]) into peak from (
    select w, i, (ht->'heat'->(w - 1)->>(i - 1))::numeric v
    from generate_series(1, 6) w, generate_series(1, coalesce(array_length(hrs, 1), 0)) i) z
    where v > 0 order by v desc, w, i limit 1;

  all_med := coalesce((select qt.median(array_agg((finished_at - called_at) / 60000.0)) from _ib
                        where status = 'served' and finished_at - called_at between 30000 and 7200000), 10);
  select greatest(1, count(distinct called_counter)) into open_now from qt.bookings
    where branch_id = br and called_counter is not null and called_at > qt.now_ms() - 3600000;
  if wd <= 5 then
    select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'expected', e, 'needed', nd2, 'open', open_now) order by h), '[]'::jsonb) into tips from (
      select hrs[i] h, (ht->'heat'->wd->>(i - 1))::numeric e,
             greatest(1, ceil((ht->'heat'->wd->>(i - 1))::numeric * all_med / 60))::int nd2
      from generate_series(1, coalesce(array_length(hrs, 1), 0)) i where hrs[i] > hr_now) z
    where nd2 > open_now;
  end if;

  return jsonb_build_object('days', nd, 'visits', (ht->>'visits')::int, 'hours', ht->'hours', 'heat', ht->'heat',
    'waitByHour', waits, 'counters', counters, 'services', services, 'rating', rating, 'peak', peak, 'tips', coalesce(tips, '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- customers: best time to visit
create or replace function qt.m_get_best_times(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare ht jsonb := qt.heat_of(coalesce(a->>'branchId', ''), 56); lo numeric; hi numeric; flat numeric[];
begin
  if (ht->>'visits')::int < 30 then return 'null'::jsonb; end if;
  select array_agg(v order by v) into flat from (
    select x::numeric v from jsonb_array_elements(ht->'heat') r, jsonb_array_elements_text(r) x) z where v > 0;
  lo := flat[floor(array_length(flat, 1) / 3.0)::int + 1];
  hi := flat[floor(array_length(flat, 1) * 2 / 3.0)::int + 1];
  return jsonb_build_object('hours', ht->'hours', 'levels', (
    select jsonb_agg((select jsonb_agg(case when x::numeric = 0 then -1 when x::numeric <= lo then 0 when x::numeric >= hi then 2 else 1 end order by o)
                      from jsonb_array_elements_text(r) with ordinality y(x, o)) order by ro)
    from jsonb_array_elements(ht->'heat') with ordinality q(r, ro)));
end $$;

-- ---------------------------------------------------------------- sample history (SQL Editor only)
-- Adds 4 weeks of sample visits ("Sample visitor" walk-ins) and ratings at one branch, for a presentation.
-- Not reachable from the app. Run once:  select qt.demo_history('sbi-vjn');
create or replace function qt.demo_history(p_branch text) returns text language plpgsql as $$
declare
  br qt.branches; d date; h int; base int; n int; i int; s qt.services; t text; st bigint; called bigint; mins int;
  noshow boolean; made int := 0; svcs qt.services[]; b_id text; stars int; shape int[] := array[10,3, 11,6, 12,5, 14,3, 15,5, 16,2];
begin
  select * into br from qt.branches where id = p_branch;
  if not found then raise exception 'No branch %', p_branch; end if;
  select array_agg(x order by x.id) into svcs from (select * from qt.services where bank_id = br.bank_id and active order by id limit 4) x;
  perform setseed(0.42);
  for d in select generate_series(qt.today()::date - 28, qt.today()::date - 1, interval '1 day')::date loop
    continue when extract(isodow from d) = 7;
    for k in 0..5 loop
      h := shape[k * 2 + 1]; base := shape[k * 2 + 2];
      n := round(base * case extract(isodow from d) when 1 then 1.4 when 6 then 0.7 else 1 end * (0.7 + random() * 0.6));
      for i in 1..n loop
        s := svcs[1 + floor(random() * array_length(svcs, 1))::int];
        t := lpad(h::text, 2, '0') || ':' || lpad((floor(random() * 4) * 15)::int::text, 2, '0');
        st := qt.slot_ms(d::text, t);
        noshow := random() < 0.08;
        called := st + round((base * 2 + random() * 8) * 60000);
        mins := greatest(2, round(coalesce(s.avg_minutes, 10) * (0.6 + random() * 0.8)));
        b_id := qt.uid();
        insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at, walkin,
                                called_counter, called_at, finished_at)
        values (b_id, null, s.id, br.id, d::text, t, s.prefix || '-S' || lpad((made % 100)::text, 2, '0'),
                case when noshow then 'no_show' else 'served' end, st - 86400000, '{"name":"Sample visitor"}',
                case when noshow then null else 1 + floor(random() * 3)::int end,
                case when noshow then null else called end,
                case when noshow then null else called + mins * 60000 end);
        made := made + 1;
        if not noshow and random() < 0.5 then
          stars := case when random() < 0.1 then 2 when random() < 0.3 then 3 when random() < 0.6 then 4 else 5 end;
          insert into qt.feedback(id, booking_id, user_id, branch_id, bank_id, stars, comment, complaint, status, created_at)
          values (qt.uid(), b_id, null, br.id, br.bank_id, stars, case when stars <= 2 then 'Sample: waited long at the counter.' else '' end,
                  false, 'none', called + mins * 60000);
        end if;
      end loop;
    end loop;
  end loop;
  return made || ' sample visits added at ' || p_branch || '.';
end $$;

do $$ begin perform qt.reg('get_pending_feedback', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('give_feedback', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('list_my_feedback', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('list_feedback', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('reply_feedback', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('get_insights', 'staff', array['manager']); end $$;
do $$ begin perform qt.reg('get_best_times', 'public'); end $$;

-- ======================== 013_stage20.sql
-- Q-Tech backend, part 13 (Stage 20): move a token to another branch of the same bank, and the wait right now at
-- every branch (for the "shorter wait nearby" suggestion).

create or replace function qt.m_reschedule_booking(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; s qt.services; st text; to_branch text;
begin
  perform qt.expire_old();
  select * into b from qt.bookings where user_id = me->>'id' and status = 'booked' for update;
  if not found then perform qt.fail(404, 'err.no_booking'); end if;
  if b.called_counter is not null then perform qt.fail(409, 'err.already_called'); end if;
  s := qt.find_service(b.service_id);
  perform qt.need_feature(s.bank_id, 'booking');
  -- Stage 20: may also move to another branch of the same bank (the service is offered at all of them).
  to_branch := coalesce(nullif(a->>'branchId', ''), b.branch_id);
  perform qt.check_slot_input(a->>'date', a->>'time', qt.branch_for(s, to_branch));
  st := qt.slot_state(s.id, to_branch, a->>'date', a->>'time', me->>'id');
  if st = 'past' then perform qt.fail(409, 'err.slot_past'); end if;
  if st = 'taken' then perform qt.fail(409, 'err.slot_taken'); end if;
  if st <> 'mine' then
    begin
      update qt.bookings set
        number = case when a->>'date' <> b.date or to_branch <> b.branch_id then qt.next_number(s, to_branch, a->>'date') else number end,
        branch_id = to_branch, date = a->>'date', time = a->>'time', arrived_at = null, near_alerted_at = null, skipped_at = null
      where id = b.id returning * into b;
    exception when unique_violation then
      perform qt.fail(409, 'err.slot_taken');
    end;
    perform qt.tell(b, jsonb_build_object(
      'en', format('Token %s moved to %s at %s.', b.number, b.date, b.time),
      'hi', format('टोकन %s अब %s को %s बजे है।', b.number, b.date, b.time),
      'kn', format('ಟೋಕನ್ %s ಅನ್ನು %s ರಂದು %s ಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ.', b.number, b.date, b.time)), true);
  end if;
  return qt.token_json(b);
end $$;

create or replace function qt.m_get_branch_waits(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare s qt.services := qt.find_service(a->>'serviceId'); r record; out jsonb := '[]'::jsonb; probe qt.bookings; n int; w jsonb;
begin
  if not s.active or not qt.bank_active(s.bank_id) then perform qt.fail(409, 'err.service_inactive'); end if;
  for r in select * from qt.branches where bank_id = s.bank_id and active order by id loop
    select count(*) into n from qt.bookings
      where branch_id = r.id and service_id = s.id and date = qt.today() and status = 'booked' and called_counter is null;
    probe.service_id := s.id;
    probe.branch_id := r.id;
    w := qt.wait_of(probe, n, coalesce(s.avg_minutes, 10));
    out := out || jsonb_build_array(jsonb_build_object('branchId', r.id, 'name', r.name, 'city', r.city, 'waiting', n,
      'estWaitMinutes', (w->>'estWaitMinutes')::int, 'counters', (w->'waitModel'->>'counters')::int));
  end loop;
  return out;
end $$;

do $$ begin perform qt.reg('get_branch_waits', 'public'); end $$;

-- ======================== 014_stage21.sql
-- Stage 21: no-show prediction data and reminders; patterned sample history.

alter table qt.bookings add column if not exists reminded_at bigint;

create or replace function qt.noshow_facts(b qt.bookings) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'hour', split_part(b.time, ':', 1)::int,
    'weekday', qt.weekday(b.date),
    'leadDays', greatest(0, floor((qt.slot_ms(b.date, b.time) - b.created_at) / 86400000.0))::int,
    'priority', b.priority is not null,
    'family', b.for_person is not null,
    'pastVisits', coalesce(p.n, 0),
    'pastMissed', coalesce(p.k, 0))
  from (select count(*) n, count(*) filter (where x.status <> 'served') k from qt.bookings x
        where b.user_id is not null and b.user_id <> '' and x.user_id = b.user_id and x.id <> b.id
          and x.status in ('served', 'no_show', 'expired') and x.date < b.date) p
$$;

create or replace function qt.m_get_noshow_data(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare br text := me->>'branchId'; d0 text := (qt.today()::date - 56)::text; td text := qt.today(); hist jsonb; live jsonb;
begin
  perform qt.expire_old();
  select coalesce(jsonb_agg(qt.noshow_facts(b) || jsonb_build_object('noShow', b.status <> 'served', 'at', qt.slot_ms(b.date, b.time))), '[]'::jsonb)
    into hist from qt.bookings b
   where b.branch_id = br and b.status in ('served', 'no_show', 'expired') and b.date >= d0 and b.date < td
     and (b.walkin is null or b.walkin->>'name' = 'Sample visitor');
  select coalesce(jsonb_agg(qt.noshow_facts(b) || jsonb_build_object('bookingId', b.id, 'number', b.number, 'time', b.time,
           'name', coalesce(b.for_person->>'name', u.name, '—'), 'service', qt.lname(s.name), 'reminded', b.reminded_at is not null) order by b.time), '[]'::jsonb)
    into live from qt.bookings b left join qt.users u on u.id = b.user_id join qt.services s on s.id = b.service_id
   where b.branch_id = br and b.status = 'booked' and b.date = td and b.called_at is null and b.walkin is null;
  return jsonb_build_object('history', hist, 'today', live);
end $$;

create or replace function qt.m_remind_bookings(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare b qt.bookings; sent int := 0; ids text[];
begin
  if jsonb_typeof(a->'ids') <> 'array' or jsonb_array_length(a->'ids') = 0 or jsonb_array_length(a->'ids') > 50 then
    perform qt.fail(422, 'err.remind_none');
  end if;
  select array_agg(x) into ids from jsonb_array_elements_text(a->'ids') x;
  for b in select * from qt.bookings where id = any(ids) and branch_id = me->>'branchId' and status = 'booked'
             and date = qt.today() and called_at is null and walkin is null and reminded_at is null for update loop
    update qt.bookings set reminded_at = qt.now_ms() where id = b.id;
    perform qt.tell(b, jsonb_build_object(
      'en', format('Reminder: your token %s is today at %s. If you cannot come, please cancel or move it in Q-Tech so someone else can use the slot.', b.number, b.time),
      'hi', format('याद दिलाना: आपका टोकन %s आज %s बजे है। न आ सकें तो कृपया Q-Tech में रद्द करें या बदलें, ताकि कोई और यह समय ले सके।', b.number, b.time),
      'kn', format('ನೆನಪು: ನಿಮ್ಮ ಟೋಕನ್ %s ಇಂದು %s ಕ್ಕೆ. ಬರಲು ಆಗದಿದ್ದರೆ ದಯವಿಟ್ಟು Q-Tech ನಲ್ಲಿ ರದ್ದು ಮಾಡಿ ಅಥವಾ ಬದಲಿಸಿ, ಬೇರೆಯವರು ಆ ಸಮಯ ಬಳಸಲಿ.', b.number, b.time)), true);
    perform qt.log(qt.actor(me), 'queue.remind', jsonb_build_object('targetId', b.id, 'detail', jsonb_build_object('number', b.number),
      'bankId', me->>'bankId', 'branchId', b.branch_id));
    sent := sent + 1;
  end loop;
  return to_jsonb(sent);
end $$;

create or replace function qt.demo_history(p_branch text) returns text language plpgsql as $$
declare
  br qt.branches; d date; h int; base int; n int; i int; s qt.services; t text; st bigint; called bigint; mins int;
  noshow boolean; lead int; made int := 0; svcs qt.services[]; b_id text; stars int; shape int[] := array[10,3, 11,6, 12,5, 14,3, 15,5, 16,2];
begin
  select * into br from qt.branches where id = p_branch;
  if not found then raise exception 'No branch %', p_branch; end if;
  select array_agg(x order by x.id) into svcs from (select * from qt.services where bank_id = br.bank_id and active order by id limit 4) x;
  perform setseed(0.42);
  for d in select generate_series(qt.today()::date - 28, qt.today()::date - 1, interval '1 day')::date loop
    continue when extract(isodow from d) = 7;
    for k in 0..5 loop
      h := shape[k * 2 + 1]; base := shape[k * 2 + 2];
      n := round(base * case extract(isodow from d) when 1 then 1.4 when 6 then 0.7 else 1 end * (0.7 + random() * 0.6));
      for i in 1..n loop
        s := svcs[1 + floor(random() * array_length(svcs, 1))::int];
        t := lpad(h::text, 2, '0') || ':' || lpad((floor(random() * 4) * 15)::int::text, 2, '0');
        st := qt.slot_ms(d::text, t);
        -- Stage 21: misses follow a pattern the no-show model can learn.
        lead := floor(random() * 6)::int;
        noshow := random() < 0.04 + case when h >= 15 then 0.12 else 0 end + case when lead >= 3 then 0.1 else 0 end;
        called := st + round((base * 2 + random() * 8) * 60000);
        mins := greatest(2, round(coalesce(s.avg_minutes, 10) * (0.6 + random() * 0.8)));
        b_id := qt.uid();
        insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at, walkin,
                                called_counter, called_at, finished_at)
        values (b_id, null, s.id, br.id, d::text, t, s.prefix || '-S' || lpad((made % 100)::text, 2, '0'),
                case when noshow then 'no_show' else 'served' end, st - lead * 86400000 - 3600000, '{"name":"Sample visitor"}',
                case when noshow then null else 1 + floor(random() * 3)::int end,
                case when noshow then null else called end,
                case when noshow then null else called + mins * 60000 end);
        made := made + 1;
        if not noshow and random() < 0.5 then
          stars := case when random() < 0.1 then 2 when random() < 0.3 then 3 when random() < 0.6 then 4 else 5 end;
          insert into qt.feedback(id, booking_id, user_id, branch_id, bank_id, stars, comment, complaint, status, created_at)
          values (qt.uid(), b_id, null, br.id, br.bank_id, stars, case when stars <= 2 then 'Sample: waited long at the counter.' else '' end,
                  false, 'none', called + mins * 60000);
        end if;
      end loop;
    end loop;
  end loop;
  return made || ' sample visits added at ' || p_branch || '.';
end $$;

do $$ begin perform qt.reg('get_noshow_data', 'staff', array['manager']); end $$;
do $$ begin perform qt.reg('remind_bookings', 'staff', array['manager', 'clerk']); end $$;

-- ======================== 015_n8n_mail.sql
-- Q-Tech backend, part 15 (Stage 22): send email through n8n instead of Brevo.
--
-- The database posts each email (to, subject, html, text) to an n8n webhook with a shared secret header.
-- The n8n workflow "Q-Tech - Send Email" checks the secret and sends the email from the connected Gmail.
-- Set it up once in the SQL Editor (your webhook URL, the secret in the workflow, the inbox for demo accounts):
--
--   select qt.setup_mail_n8n('https://<you>.app.n8n.cloud/webhook/qtech-send-email', '<secret>', 'you@gmail.com');
--   select qt.mail_test('you@gmail.com');
--
-- Brevo still works: running qt.setup_mail(...) again switches back.

create or replace function qt.setup_mail_n8n(p_url text, p_secret text, p_redirect_to text) returns text language plpgsql as $$
begin
  if coalesce(p_url, '') !~ '^https://' then raise exception 'The first value must be the n8n webhook URL (https://...).'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'The second value must be the secret from the n8n workflow (16+ characters).'; end if;
  if coalesce(p_redirect_to, '') !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'The third value must be the email that receives codes for the demo accounts.'; end if;
  insert into qt.settings(key, value) values ('mail', jsonb_build_object(
    'provider', 'n8n', 'url', btrim(p_url), 'secret', p_secret, 'from', lower(btrim(p_redirect_to)), 'fromName', 'Q-Tech',
    'redirectTo', lower(btrim(p_redirect_to)), 'redirectDomains', '["qtech.in","demo.com"]'::jsonb))
  on conflict (key) do update set value = excluded.value;
  return 'Mail goes through n8n now. Send a test with: select qt.mail_test(''you@gmail.com'');';
end $$;

create or replace function qt.send_mail(p_to text, p_subject text, p_lines text[]) returns boolean language plpgsql as $$
declare
  cfg jsonb := qt.mail_config(); dest text := lower(btrim(p_to)); dom text; lines text[] := p_lines; html text;
begin
  if cfg is null then return false; end if;
  if coalesce(cfg->>'provider', 'brevo') = 'n8n' then
    if coalesce(cfg->>'url', '') = '' then return false; end if;
  elsif coalesce(cfg->>'apiKey', '') = '' then return false; end if;
  dom := split_part(dest, '@', 2);
  -- Made-up demo addresses: deliver to the owner's inbox and say which account it was for.
  if (cfg->'redirectDomains') ? dom then
    lines := array['(For the account ' || dest || ')'] || lines;
    dest := cfg->>'redirectTo';
  end if;
  html := '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1b1b1b">'
       || '<p style="font-size:20px;font-weight:bold;color:#0b3d91;margin:0 0 12px">Q-Tech</p>'
       || (select string_agg('<p style="margin:0 0 10px">' || qt.html_escape(l) || '</p>', '') from unnest(lines) l)
       || '<p style="margin:18px 0 0;font-size:12px;color:#666">Q-Tech is a student project and is not run by any bank.</p></div>';
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise exception 'pg_net is missing: in Supabase open Database > Extensions and enable pg_net';
  end if;
  if coalesce(cfg->>'provider', 'brevo') = 'n8n' then
    -- Stage 22: hand the email to the n8n workflow "Q-Tech - Send Email", which sends it from Gmail.
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      using cfg->>'url',
            jsonb_build_object('to', dest, 'subject', p_subject, 'html', html, 'text', array_to_string(lines, E'\n\n'),
                               'fromName', coalesce(cfg->>'fromName', 'Q-Tech')),
            jsonb_build_object('X-QTech-Secret', cfg->>'secret', 'Content-Type', 'application/json');
    return true;
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    using 'https://api.brevo.com/v3/smtp/email',
          jsonb_build_object(
            'sender', jsonb_build_object('name', coalesce(cfg->>'fromName', 'Q-Tech'), 'email', cfg->>'from'),
            'to', jsonb_build_array(jsonb_build_object('email', dest)),
            'subject', p_subject,
            'htmlContent', html,
            'textContent', array_to_string(lines, E'\n\n')),
          jsonb_build_object('api-key', cfg->>'apiKey', 'Content-Type', 'application/json', 'Accept', 'application/json');
  return true;
end $$;

-- Tell Supabase's API to pick up the new function straight away.
notify pgrst, 'reload schema';
