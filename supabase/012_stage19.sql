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
