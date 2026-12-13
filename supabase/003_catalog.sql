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
