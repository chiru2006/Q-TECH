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
