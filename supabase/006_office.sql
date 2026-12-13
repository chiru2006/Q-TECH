-- Q-Tech backend, part 6: the office side. Application review (clerk -> manager, four-eyes rule),
-- staff accounts, audit log, reports, spreadsheet export and the overview numbers.

-- ---------------------------------------------------------------- review helpers
create or replace function qt.ref(me jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', me->>'id', 'name', me->>'name')
$$;

create or replace function qt.to_staff_app(d jsonb) returns jsonb language sql stable as $$
  select d || jsonb_build_object('applicant', coalesce(
    (select jsonb_build_object('name', u.name, 'email', u.email, 'phone', u.phone) from qt.users u where u.id = d->>'userId'),
    '{"name":"—","email":"—","phone":"—"}'::jsonb))
$$;

-- Staff only see submitted applications of their own branch; anything else looks missing.
create or replace function qt.staff_app(p_id text, me jsonb) returns jsonb language plpgsql as $$
declare d jsonb;
begin
  select doc into d from qt.applications where id = p_id and status <> 'draft' and branch_id = me->>'branchId' for update;
  if not found then perform qt.fail(404, 'err.app_not_found'); end if;
  return d;
end $$;

-- Only the clerk who started the review may change its checks or move it on.
create or replace function qt.as_reviewer(d jsonb, me jsonb) returns void language plpgsql as $$
begin
  if d->>'status' <> 'under_review' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  if d->'reviewer'->>'id' is distinct from me->>'id' then
    perform qt.fail(409, 'err.not_reviewer', jsonb_build_object('name', coalesce(d->'reviewer'->>'name', '')));
  end if;
end $$;

create or replace function qt.unchecked(d jsonb) returns int language sql immutable as $$
  select count(*)::int from jsonb_object_keys(d->'files') k where coalesce(d->'checks'->k->>'status', 'pending') = 'pending'
$$;

create or replace function qt.save_staff_app(d jsonb) returns jsonb language plpgsql as $$
begin
  return qt.to_staff_app(qt.save_app(d || jsonb_build_object('updatedAt', qt.now_ms())));
end $$;

create or replace function qt.push_history(d jsonb, ev jsonb) returns jsonb language sql immutable as $$
  select jsonb_set(d, '{history}', (d->'history') || jsonb_build_array(ev))
$$;

-- ---------------------------------------------------------------- review (clerk, manager)
create or replace function qt.m_list_applications_for_staff(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare q text := lower(btrim(coalesce(a->>'q', '')));
begin
  return coalesce((
    select jsonb_agg(x.s order by coalesce((x.s->>'submittedAt')::bigint, 0))   -- oldest first: first come, first served
    from (select qt.to_staff_app(doc) s from qt.applications
          where status <> 'draft' and branch_id = me->>'branchId'
            and (coalesce(a->>'status', '') = '' or status = a->>'status')) x
    where q = '' or exists (select 1 from unnest(array[coalesce(x.s->>'number', ''), x.s->'applicant'->>'name', x.s->'applicant'->>'email',
                                                      x.s->'applicant'->>'phone', x.s->'form'->>'fullName', x.s->'serviceName'->>'en']) v
                            where strpos(lower(v), q) > 0)
  ), '[]'::jsonb);
end $$;

create or replace function qt.m_get_application_for_staff(me jsonb, a jsonb) returns jsonb language plpgsql as $$
begin
  return qt.to_staff_app(qt.staff_app(a->>'id', me));
end $$;

create or replace function qt.m_get_staff_document_file(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me);
begin
  if not ((d->'files') ? (a->>'docId')) then perform qt.fail(404, 'err.doc_not_found'); end if;
  if (d->'files'->(a->>'docId')->>'blocked') = 'true' then perform qt.fail(410, 'err.file_blocked'); end if;
  perform qt.log_view(me, d, a->>'docId');   -- every staff view is recorded; the customer can see who looked
  return qt.file_out(d->>'id', a->>'docId');
end $$;

create or replace function qt.m_start_review(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me);
begin
  if d->>'status' = 'under_review' and d->'reviewer'->>'id' = me->>'id' then return qt.to_staff_app(d); end if;
  if d->>'status' = 'under_review' then perform qt.fail(409, 'err.review_taken', jsonb_build_object('name', coalesce(d->'reviewer'->>'name', ''))); end if;
  if d->>'status' <> 'submitted' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  d := qt.push_history(d || jsonb_build_object('status', 'under_review', 'reviewer', qt.ref(me)),
                       jsonb_build_object('at', qt.now_ms(), 'status', 'under_review', 'by', 'clerk'));
  perform qt.log(qt.actor(me), 'app.review_start', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''))));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_set_doc_check(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); v_doc text := a->>'docId'; st text := a->>'status';
        reason text := left(btrim(coalesce(a->>'reason', '')), 200); doc_name text;
begin
  perform qt.as_reviewer(d, me);
  if not ((d->'files') ? v_doc) then perform qt.fail(404, 'err.doc_not_found'); end if;
  if st is null or st not in ('verified', 'rejected') then perform qt.fail(422, 'err.forbidden'); end if;
  if st = 'rejected' and length(reason) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"reason"}'); end if;
  d := jsonb_set(d, array['checks', v_doc], jsonb_build_object('status', st, 'by', me->>'name', 'at', qt.now_ms())
         || case when st = 'rejected' then jsonb_build_object('reason', reason) else '{}'::jsonb end);
  doc_name := coalesce((select x->'name'->>'en' from jsonb_array_elements(d->'documents') x where x->>'id' = v_doc), v_doc);
  perform qt.log(qt.actor(me), case when st = 'verified' then 'app.doc_verify' else 'app.doc_reject' end,
    jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName', 'detail',
      jsonb_build_object('number', coalesce(d->>'number', ''), 'doc', doc_name)
        || case when st = 'rejected' then jsonb_build_object('reason', reason) else '{}'::jsonb end));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_send_back_to_citizen(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); pend int; rej int; msg text := left(btrim(coalesce(a->>'message', '')), 300);
begin
  perform qt.as_reviewer(d, me);
  pend := qt.unchecked(d);
  if pend > 0 then perform qt.fail(422, 'err.checks_pending', jsonb_build_object('n', pend)); end if;
  select count(*) into rej from jsonb_each(d->'checks') x(k, v) where v->>'status' = 'rejected';
  if rej = 0 then perform qt.fail(422, 'err.none_rejected'); end if;
  d := (d - 'citizenMessage') || jsonb_build_object('status', 'action_required')
       || case when msg <> '' then jsonb_build_object('citizenMessage', msg) else '{}'::jsonb end;
  d := qt.push_history(d, jsonb_build_object('at', qt.now_ms(), 'status', 'action_required', 'by', 'clerk')
                          || case when msg <> '' then jsonb_build_object('note', msg) else '{}'::jsonb end);
  perform qt.notify(d->>'userId', jsonb_build_object(
    'en', format('Application %s: %s document(s) need to be uploaded again. Open Q-Tech to see why.', d->>'number', rej),
    'hi', format('आवेदन %s: %s दस्तावेज़ फिर से अपलोड करने हैं। कारण देखने के लिए Q-Tech खोलें।', d->>'number', rej),
    'kn', format('ಅರ್ಜಿ %s: %s ದಾಖಲೆ(ಗಳನ್ನು) ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಬೇಕು. ಕಾರಣ ನೋಡಲು Q-Tech ತೆರೆಯಿರಿ.', d->>'number', rej)));
  perform qt.log(qt.actor(me), 'app.send_back', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'rejected', rej)));
  return qt.save_staff_app(d);
end $$;

-- Gold loans: the clerk records the test of the gold, done at the branch in front of the customer.
create or replace function qt.m_record_appraisal(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  d jsonb := qt.staff_app(a->>'id', me); i jsonb := coalesce(a->'input', '{}');
  gross numeric := round(qt.num(i->>'grossGrams') * 100) / 100; net numeric := round(qt.num(i->>'netGrams') * 100) / 100;
  k numeric := qt.num(i->>'karat'); ded text := left(btrim(coalesce(i->>'deductions', '')), 300); rate numeric; val bigint; ml jsonb;
begin
  perform qt.as_reviewer(d, me);
  if not (d ? 'gold') then perform qt.fail(422, 'err.not_gold'); end if;
  if gross is null or gross <= 0 or gross > 1050 then perform qt.fail(422, 'err.appr_gross', '{"field":"gross"}'); end if;
  if net is null or net <= 0 or net > gross then perform qt.fail(422, 'err.appr_net', '{"field":"net"}'); end if;
  if k is null or k not in (24, 22, 20, 18) then perform qt.fail(422, 'err.gold_karat', '{"field":"karat","n":1}'); end if;
  -- RBI: any deduction must be explained to the borrower.
  if net < gross and length(ded) < 5 then perform qt.fail(422, 'err.appr_deductions', '{"field":"deductions"}'); end if;
  select (gold_rate->>'perGram')::numeric into rate from qt.banks where id = d->>'bankId';
  if rate is null then perform qt.fail(409, 'err.gold_rate_missing'); end if;
  val := qt.gold_value(net, k::int, rate);
  ml := qt.max_loan(val);
  d := d || jsonb_build_object('appraisal', jsonb_build_object('grossGrams', gross, 'netGrams', net, 'karat', k::int, 'deductions', ded,
    'rate', rate, 'value', val, 'loan', ml->'amount', 'ltv', ml->'ltv', 'by', qt.ref(me), 'at', qt.now_ms()));
  perform qt.log(qt.actor(me), 'app.appraise', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'net', net, 'karat', k::int, 'value', val, 'loan', ml->'amount')));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_forward_to_manager(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); pend int; rec text := a->>'recommendation'; note text := left(btrim(coalesce(a->>'note', '')), 300);
begin
  perform qt.as_reviewer(d, me);
  pend := qt.unchecked(d);
  if pend > 0 then perform qt.fail(422, 'err.checks_pending', jsonb_build_object('n', pend)); end if;
  if rec is null or rec not in ('approve', 'reject') then perform qt.fail(422, 'err.forbidden'); end if;
  if rec = 'approve' and exists (select 1 from jsonb_each(d->'checks') x(k, v) where v->>'status' = 'rejected') then
    perform qt.fail(422, 'err.cannot_recommend_approve');
  end if;
  -- Gold loans: the gold must have been tested at the branch before anyone can recommend lending against it.
  if rec = 'approve' and d ? 'gold' and not (d ? 'appraisal') then perform qt.fail(422, 'err.gold_appraisal_required'); end if;
  if rec = 'reject' and length(note) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"note"}'); end if;
  d := qt.push_history(d || jsonb_build_object('status', 'forwarded',
         'recommendation', jsonb_build_object('decision', rec, 'note', note, 'by', qt.ref(me), 'at', qt.now_ms())),
       jsonb_build_object('at', qt.now_ms(), 'status', 'forwarded', 'by', 'clerk'));
  perform qt.log(qt.actor(me), 'app.forward', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'recommendation', rec)));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_decide_application(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); dec text := a->>'decision'; note text := left(btrim(coalesce(a->>'note', '')), 300); st text;
begin
  if d->>'status' <> 'forwarded' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  -- Four-eyes rule: whoever reviewed the documents cannot also give the final decision.
  if d->'reviewer'->>'id' = me->>'id' or d->'recommendation'->'by'->>'id' = me->>'id' then perform qt.fail(403, 'err.own_work'); end if;
  if dec is null or dec not in ('approve', 'reject') then perform qt.fail(422, 'err.forbidden'); end if;
  if dec = 'reject' and length(note) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"note"}'); end if;
  st := case when dec = 'approve' then 'approved' else 'rejected' end;
  d := qt.push_history(d || jsonb_build_object('status', st,
         'decision', jsonb_build_object('decision', dec, 'note', note, 'by', qt.ref(me), 'at', qt.now_ms())),
       jsonb_build_object('at', qt.now_ms(), 'status', st, 'by', 'manager') || case when note <> '' then jsonb_build_object('note', note) else '{}'::jsonb end);
  perform qt.notify(d->>'userId', case when dec = 'approve' then jsonb_build_object(
      'en', format('Application %s is APPROVED. Open Q-Tech for details.', d->>'number'),
      'hi', format('आवेदन %s स्वीकृत हो गया है। विवरण के लिए Q-Tech खोलें।', d->>'number'),
      'kn', format('ಅರ್ಜಿ %s ಅನುಮೋದನೆಯಾಗಿದೆ. ವಿವರಗಳಿಗೆ Q-Tech ತೆರೆಯಿರಿ.', d->>'number'))
    else jsonb_build_object(
      'en', format('Application %s was rejected. Open Q-Tech to see the reason.', d->>'number'),
      'hi', format('आवेदन %s अस्वीकृत हुआ। कारण देखने के लिए Q-Tech खोलें।', d->>'number'),
      'kn', format('ಅರ್ಜಿ %s ತಿರಸ್ಕೃತವಾಗಿದೆ. ಕಾರಣ ನೋಡಲು Q-Tech ತೆರೆಯಿರಿ.', d->>'number')) end);
  perform qt.log(qt.actor(me), case when dec = 'approve' then 'app.approve' else 'app.reject' end,
    jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
      'detail', jsonb_build_object('number', coalesce(d->>'number', '')) || case when note <> '' then jsonb_build_object('note', note) else '{}'::jsonb end));
  return qt.save_staff_app(d);
end $$;

create or replace function qt.m_return_to_clerk(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); note text := left(btrim(coalesce(a->>'note', '')), 300);
begin
  if d->>'status' <> 'forwarded' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  if length(note) < 5 then perform qt.fail(422, 'err.reason_required', '{"field":"note"}'); end if;
  d := qt.push_history((d - 'recommendation') || '{"status":"under_review"}'::jsonb,   -- same clerk continues
       jsonb_build_object('at', qt.now_ms(), 'status', 'under_review', 'by', 'manager', 'note', note, 'internal', true));
  perform qt.log(qt.actor(me), 'app.return', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'note', note)));
  return qt.save_staff_app(d);
end $$;

-- Manager: take an application away from the clerk reviewing it. clerkId = another active clerk of this branch,
-- or null to put it back in "to review" for anyone. The document checks done so far are kept.
create or replace function qt.m_reassign_review(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.staff_app(a->>'id', me); c qt.users; v_from text; v_to text := '';
begin
  if d->>'status' <> 'under_review' then perform qt.fail(409, 'err.app_wrong_state'); end if;
  v_from := coalesce(d->'reviewer'->>'name', '');
  if coalesce(a->>'clerkId', '') <> '' then
    select * into c from qt.users where id = a->>'clerkId';
    if not found or c.role <> 'clerk' or c.branch_id is distinct from me->>'branchId' or c.disabled then
      perform qt.fail(422, 'err.clerk_invalid', '{"field":"clerk"}');
    end if;
    if c.id = d->'reviewer'->>'id' then perform qt.fail(409, 'err.same_reviewer', '{"field":"clerk"}'); end if;
    d := d || jsonb_build_object('reviewer', jsonb_build_object('id', c.id, 'name', c.name));
    v_to := c.name;
  else
    d := (d - 'reviewer') || '{"status":"submitted"}'::jsonb;
  end if;
  d := qt.push_history(d, jsonb_build_object('at', qt.now_ms(), 'status', d->>'status', 'by', 'manager', 'internal', true,
    'note', case when v_to <> '' then 'Reassigned to ' || v_to else 'Returned to the review queue' end));
  perform qt.log(qt.actor(me), 'app.reassign', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'detail', jsonb_build_object('number', coalesce(d->>'number', ''), 'from', v_from, 'to', case when v_to <> '' then v_to else '-' end)));
  return qt.save_staff_app(d);
end $$;

-- ---------------------------------------------------------------- staff accounts
-- Who manages whom: super-admin -> bank admins, managers, clerks of every bank; bank admin -> managers and clerks
-- of their bank; branch manager -> clerks of their branch. Nobody manages a super-admin, nobody changes themselves.
create or replace function qt.can_manage(me jsonb, t_role text, t_bank text, t_branch text) returns boolean language sql immutable as $$
  select case
    when t_role in ('superadmin', 'customer') then false
    when me->>'role' = 'superadmin' then true
    when me->>'role' = 'admin' then t_role in ('clerk', 'manager') and t_bank is not distinct from me->>'bankId'
    else me->>'role' = 'manager' and t_role = 'clerk' and t_branch is not distinct from me->>'branchId' end
$$;

create or replace function qt.account_json(u qt.users) returns jsonb language sql stable as $$
  select qt.user_json(u) || jsonb_build_object('disabled', u.disabled, 'locked', u.locked_until > qt.now_ms(), 'createdAt', u.created_at)
$$;

create or replace function qt.m_list_staff(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(qt.account_json(u) order by coalesce(u.bank_id, ''), coalesce(u.branch_id, ''),
      array_position(array['superadmin','admin','manager','clerk'], u.role), u.name), '[]'::jsonb)
  from qt.users u
  where u.role <> 'customer'
    and (me->>'role' = 'superadmin' or (case when me->>'role' = 'admin' then u.bank_id = me->>'bankId' else u.branch_id = me->>'branchId' end))
$$;

create or replace function qt.m_create_staff(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare
  i jsonb := coalesce(a->'input', '{}'); r text := i->>'role'; bank text; branch text; nm text := btrim(coalesce(i->>'name', ''));
  em text; ph text := btrim(coalesce(i->>'phone', '')); pw text := coalesce(i->>'password', ''); u qt.users;
begin
  if r is null or r not in ('clerk', 'manager', 'admin', 'superadmin') then perform qt.fail(403, 'err.forbidden'); end if;
  -- Where the new account belongs: forced to your own bank / branch unless you are the super-admin.
  bank := case when me->>'role' = 'superadmin' then i->>'bankId' else me->>'bankId' end;
  branch := case when me->>'role' = 'manager' then me->>'branchId' when r = 'admin' then null else i->>'branchId' end;
  if bank is null or not exists (select 1 from qt.banks where id = bank) then perform qt.fail(422, 'err.bank_required', '{"field":"bank"}'); end if;
  if r <> 'admin' and not exists (select 1 from qt.branches where id = branch and bank_id = bank) then
    perform qt.fail(422, 'err.branch_required', '{"field":"branch"}');
  end if;
  if not qt.can_manage(me, r, bank, branch) then perform qt.fail(403, 'err.forbidden'); end if;
  if length(nm) < 2 then perform qt.fail(422, 'err.name_required', '{"field":"name"}'); end if;
  perform qt.validate_email(i->>'email');
  em := lower(btrim(i->>'email'));
  if ph !~ '^\d{10}$' then perform qt.fail(422, 'err.phone_invalid', '{"field":"phone"}'); end if;
  if length(pw) < 8 or pw !~ '\d' or pw !~ '[A-Za-z]' then perform qt.fail(422, 'err.staff_password', '{"field":"password"}'); end if;
  if exists (select 1 from qt.users where email = em) then perform qt.fail(409, 'err.staff_exists', '{"field":"email"}'); end if;
  insert into qt.users(id, name, email, phone, role, bank_id, branch_id, password_hash, verified, created_at)
  values ('u-' || left(replace(qt.uid(), '-', ''), 10), nm, em, ph, r, bank, case when r = 'admin' then null else branch end,
          extensions.crypt(pw, extensions.gen_salt('bf')), true, qt.now_ms())
  returning * into u;
  perform qt.log(qt.actor(me), 'staff.create', jsonb_strip_nulls(jsonb_build_object('targetId', u.id, 'bankId', u.bank_id, 'branchId', u.branch_id,
    'detail', jsonb_build_object('name', u.name, 'email', u.email, 'role', u.role))));
  return qt.account_json(u);
end $$;

create or replace function qt.manageable(me jsonb, p_id text) returns qt.users language plpgsql as $$
declare u qt.users;
begin
  select * into u from qt.users where id = p_id and role <> 'customer' for update;
  if not found then perform qt.fail(404, 'err.staff_not_found'); end if;
  if u.id = me->>'id' then perform qt.fail(409, 'err.self_change'); end if;
  if not qt.can_manage(me, u.role, u.bank_id, u.branch_id) then perform qt.fail(403, 'err.forbidden'); end if;
  return u;
end $$;

create or replace function qt.m_set_staff_active(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare u qt.users := qt.manageable(me, a->>'id'); on_ boolean := (a->>'active') = 'true';
begin
  if u.disabled = not on_ then return qt.account_json(u); end if;
  update qt.users set disabled = not on_ where id = u.id returning * into u;
  -- A disabled account's open session ends at its next call (qt.auth answers err.account_disabled).
  perform qt.log(qt.actor(me), case when on_ then 'staff.enable' else 'staff.disable' end,
    jsonb_strip_nulls(jsonb_build_object('targetId', u.id, 'bankId', u.bank_id, 'branchId', u.branch_id,
      'detail', jsonb_build_object('name', u.name, 'email', u.email))));
  return qt.account_json(u);
end $$;

create or replace function qt.m_reset_staff_password(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare u qt.users := qt.manageable(me, a->>'id'); pw text := coalesce(a->>'password', '');
begin
  if length(pw) < 8 or pw !~ '\d' or pw !~ '[A-Za-z]' then perform qt.fail(422, 'err.staff_password', '{"field":"password"}'); end if;
  update qt.users set password_hash = extensions.crypt(pw, extensions.gen_salt('bf')), failed_logins = 0, locked_until = 0 where id = u.id;
  perform qt.log(qt.actor(me), 'staff.reset', jsonb_strip_nulls(jsonb_build_object('targetId', u.id, 'bankId', u.bank_id, 'branchId', u.branch_id,
    'detail', jsonb_build_object('name', u.name, 'email', u.email))));
  return null;
end $$;

-- ---------------------------------------------------------------- audit log
create or replace function qt.audit_json(e qt.audit) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object('id', e.id::text, 'at', e.at, 'actorId', e.actor_id, 'actorName', e.actor_name,
    'actorEmail', e.actor_email, 'actorRole', e.actor_role, 'action', e.action, 'bankId', e.bank_id, 'branchId', e.branch_id,
    'targetId', e.target_id, 'targetName', e.target_name, 'detail', e.detail, 'hash', e.hash))
$$;

-- Super-admin: everything. Bank admin: their bank. Manager: their branch.
create or replace function qt.sees_audit(me jsonb, e qt.audit) returns boolean language sql immutable as $$
  select me->>'role' = 'superadmin'
      or (me->>'role' = 'admin' and e.bank_id = me->>'bankId')
      or (me->>'role' = 'manager' and e.branch_id = me->>'branchId')
$$;

create or replace function qt.m_list_audit_log(me jsonb, a jsonb) returns jsonb language plpgsql stable as $$
declare q text := lower(btrim(coalesce(a->>'q', ''))); act text := coalesce(a->>'action', '');
begin
  return coalesce((select jsonb_agg(qt.audit_json(e) order by e.id desc) from (
    select * from qt.audit e
    where qt.sees_audit(me, e)
      and (act = '' or e.action like act || '%')
      and (q = '' or strpos(lower(e.actor_name), q) > 0 or strpos(lower(e.actor_email), q) > 0
           or strpos(lower(coalesce(e.target_name->>'en', '')), q) > 0
           or exists (select 1 from jsonb_each_text(coalesce(e.detail, '{}')) x where strpos(lower(x.value), q) > 0))
    order by e.id desc limit 2000) e), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- reports, export, overview
-- Who may see a record: manager = own branch, bank admin = own bank, super-admin = everything.
create or replace function qt.in_scope(me jsonb, p_bank text, p_branch text) returns boolean language sql immutable as $$
  select case me->>'role' when 'superadmin' then true when 'admin' then p_bank = me->>'bankId' else p_branch = me->>'branchId' end
$$;

create or replace function qt.m_get_report(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare n int := case when qt.num(a->>'days') = 30 then 30 else 7 end; first_day date; days text[];
        tokens jsonb; apps jsonb; by_svc jsonb; by_hour jsonb;
begin
  perform qt.expire_old();
  first_day := qt.today()::date - (n - 1);
  select array_agg(to_char(first_day + i, 'YYYY-MM-DD') order by i) into days from generate_series(0, n - 1) i;

  create temp table if not exists _rb(date text, time text, status text, service_id text) on commit drop;
  create temp table if not exists _ra(service_id text, status text, sub_day text, dec_day text) on commit drop;
  truncate _rb; truncate _ra;
  insert into _rb select b.date, b.time, b.status, b.service_id from qt.bookings b join qt.branches br on br.id = b.branch_id
    where qt.in_scope(me, br.bank_id, b.branch_id) and b.date = any (days);
  insert into _ra select ap.service_id, ap.status,
      case when ap.submitted_at is not null then qt.ymd(ap.submitted_at) end,
      case when ap.status in ('approved', 'rejected') and ap.doc ? 'decision' then qt.ymd((ap.doc->'decision'->>'at')::bigint) end
    from qt.applications ap where qt.in_scope(me, ap.bank_id, ap.branch_id);

  select jsonb_agg(jsonb_build_object(
      'served', (select count(*) from _rb where date = d and status = 'served'),
      'noShow', (select count(*) from _rb where date = d and status in ('no_show', 'expired')),
      'cancelled', (select count(*) from _rb where date = d and status = 'cancelled'),
      'waiting', (select count(*) from _rb where date = d and status = 'booked')) order by o)
    into tokens from unnest(days) with ordinality x(d, o);
  select jsonb_agg(jsonb_build_object(
      'submitted', (select count(*) from _ra where sub_day = d),
      'approved', (select count(*) from _ra where dec_day = d and status = 'approved'),
      'rejected', (select count(*) from _ra where dec_day = d and status = 'rejected')) order by o)
    into apps from unnest(days) with ordinality x(d, o);
  select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'n', c) order by h), '[]'::jsonb) into by_hour from (
    select substr(time, 1, 2)::int h, count(*) c from _rb where status <> 'cancelled' group by 1) z;
  select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', coalesce(s.name, jsonb_build_object('en', z.id, 'hi', z.id, 'kn', z.id)),
      'bank', coalesce((select short from qt.banks where id = s.bank_id), ''), 'tokens', z.t, 'apps', z.ap, 'approved', z.ok)
      order by z.t + z.ap desc, coalesce(s.name->>'en', z.id)), '[]'::jsonb)
    into by_svc
    from (select id, sum(t)::int t, sum(ap)::int ap, sum(ok)::int ok from (
            select service_id id, 1 t, 0 ap, 0 ok from _rb where status <> 'cancelled'
            union all select service_id, 0, 1, 0 from _ra where sub_day = any (days)
            union all select service_id, 0, 0, 1 from _ra where dec_day = any (days) and status = 'approved') u group by id) z
    left join qt.services s on s.id = z.id;
  return jsonb_build_object('days', to_jsonb(days), 'tokens', tokens, 'apps', apps, 'byService', by_svc, 'byHour', by_hour,
    'totals', jsonb_build_object(
      'tokens', (select count(*) from _rb where status <> 'cancelled'),
      'served', (select count(*) from _rb where status = 'served'),
      'noShow', (select count(*) from _rb where status in ('no_show', 'expired')),
      'submitted', (select count(*) from _ra where sub_day = any (days)),
      'approved', (select count(*) from _ra where dec_day = any (days) and status = 'approved'),
      'rejected', (select count(*) from _ra where dec_day = any (days) and status = 'rejected')));
end $$;

create or replace function qt.stamp(ms bigint) returns text language sql immutable as $$
  select case when ms is null then '' else to_char(to_timestamp(ms / 1000.0) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') end
$$;

-- Rows for a spreadsheet (first row = column names). No phone numbers, addresses or files. Every export is logged.
create or replace function qt.m_export_rows(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare k text := a->>'kind'; rows jsonb;
begin
  perform qt.expire_old();
  if k = 'applications' then
    select jsonb_build_array(jsonb_build_array('Number', 'Bank', 'Branch', 'Service', 'Applicant', 'Status', 'Submitted (UTC)', 'Decided (UTC)', 'Decision note'))
      || coalesce(jsonb_agg(jsonb_build_array(ap.number, ap.doc->'bankName'->>'en', ap.doc->'branchName'->>'en', ap.doc->'serviceName'->>'en',
           ap.doc->'form'->>'fullName', ap.status, qt.stamp(ap.submitted_at), qt.stamp((ap.doc->'decision'->>'at')::bigint),
           coalesce(ap.doc->'decision'->>'note', '')) order by ap.submitted_at desc), '[]'::jsonb)
      into rows from qt.applications ap where ap.number is not null and qt.in_scope(me, ap.bank_id, ap.branch_id);
  elsif k = 'tokens' then
    select jsonb_build_array(jsonb_build_array('Date', 'Time', 'Token', 'Bank', 'Branch', 'Service', 'Status', 'Counter', 'Called (UTC)', 'Finished (UTC)'))
      || coalesce(jsonb_agg(jsonb_build_array(b.date, b.time, b.number, coalesce(bk.short, ''), coalesce(br.name->>'en', b.branch_id),
           coalesce(s.name->>'en', b.service_id), b.status, coalesce(b.called_counter::text, ''), qt.stamp(b.called_at), qt.stamp(b.finished_at))
           order by b.date || b.time desc), '[]'::jsonb)
      into rows from qt.bookings b join qt.branches br on br.id = b.branch_id left join qt.banks bk on bk.id = br.bank_id
      left join qt.services s on s.id = b.service_id
      where qt.in_scope(me, br.bank_id, b.branch_id);
  elsif k = 'audit' then
    select jsonb_build_array(jsonb_build_array('When (UTC)', 'Who', 'Role', 'Action', 'Target', 'Details'))
      || coalesce(jsonb_agg(jsonb_build_array(qt.stamp(e.at), e.actor_name, e.actor_role, e.action, coalesce(e.target_name->>'en', ''),
           coalesce((select string_agg(x.key || '=' || x.value, '; ') from jsonb_each_text(coalesce(e.detail, '{}')) x), ''))
           order by e.id desc), '[]'::jsonb)
      into rows from qt.audit e where qt.sees_audit(me, e);
  else
    perform qt.fail(422, 'err.export_kind');
  end if;
  perform qt.log(qt.actor(me), 'report.export', jsonb_build_object('detail', jsonb_build_object('kind', k, 'rows', jsonb_array_length(rows) - 1)));
  return rows;
end $$;

create or replace function qt.m_get_staff_overview(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare today text := qt.today();
begin
  perform qt.expire_old();
  return (
    with ap as (select status, case when doc ? 'decision' then qt.ymd((doc->'decision'->>'at')::bigint) end dec_day
                from qt.applications where qt.in_scope(me, bank_id, branch_id)),
         bk as (select b.status from qt.bookings b join qt.branches br on br.id = b.branch_id
                where b.date = today and qt.in_scope(me, br.bank_id, b.branch_id))
    select jsonb_build_object(
      'waitingReview', (select count(*) from ap where status = 'submitted'),
      'inReview', (select count(*) from ap where status = 'under_review'),
      'actionNeeded', (select count(*) from ap where status = 'action_required'),
      'awaitingDecision', (select count(*) from ap where status = 'forwarded'),
      'approvedToday', (select count(*) from ap where status = 'approved' and dec_day = today),
      'rejectedToday', (select count(*) from ap where status = 'rejected' and dec_day = today),
      'queueWaiting', (select count(*) from bk where status = 'booked'),
      'servedToday', (select count(*) from bk where status = 'served')));
end $$;

do $$ begin perform qt.reg('list_applications_for_staff', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('get_application_for_staff', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('get_staff_document_file', 'staff', array['clerk', 'manager']); end $$;
do $$ begin perform qt.reg('start_review', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('set_doc_check', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('send_back_to_citizen', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('record_appraisal', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('forward_to_manager', 'staff', array['clerk']); end $$;
do $$ begin perform qt.reg('decide_application', 'staff', array['manager']); end $$;
do $$ begin perform qt.reg('return_to_clerk', 'staff', array['manager']); end $$;
do $$ begin perform qt.reg('list_staff', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('create_staff', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('set_staff_active', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('reset_staff_password', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('list_audit_log', 'console', array['superadmin', 'admin', 'manager']); end $$;
do $$ begin perform qt.reg('get_report', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('export_rows', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('get_staff_overview', 'console', array['manager', 'admin', 'superadmin']); end $$;
do $$ begin perform qt.reg('reassign_review', 'staff', array['manager']); end $$;
