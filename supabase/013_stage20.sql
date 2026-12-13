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
