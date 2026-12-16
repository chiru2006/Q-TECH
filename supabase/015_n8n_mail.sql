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
