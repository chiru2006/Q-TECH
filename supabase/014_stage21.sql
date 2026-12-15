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
