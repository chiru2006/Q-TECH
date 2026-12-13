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
