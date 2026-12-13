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
