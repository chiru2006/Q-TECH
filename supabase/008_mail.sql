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
