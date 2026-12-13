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
