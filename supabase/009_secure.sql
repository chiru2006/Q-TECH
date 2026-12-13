-- Q-Tech backend, part 9: keeping documents and records safe.
--   * Every uploaded file is encrypted with AES-256 (pgcrypto). The key is created inside the database
--     and kept in Supabase Vault, never in the code or in the files table.
--   * Customers agree to a privacy notice before their first upload.
--   * Every time staff open a document it is recorded, and the customer can see who looked.
--   * The audit log is a hash chain: each entry carries a SHA-256 fingerprint of the one before it,
--     so a changed or deleted entry is detected (verify_audit). Entries cannot be edited or deleted.

do $$ begin
  create extension if not exists supabase_vault;
exception when others then
  raise notice 'Q-Tech: Supabase Vault is not available here (%). Turn it on under Database > Extensions.', sqlerrm;
end $$;

alter table qt.files add column if not exists enc boolean not null default false;
alter table qt.users add column if not exists consent jsonb;
alter table qt.audit add column if not exists prev_hash text;
alter table qt.audit add column if not exists hash text;

-- ---------------------------------------------------------------- encryption
-- The document key: 32 random bytes, made once, kept in Vault.
create or replace function qt.file_key() returns text language plpgsql as $$
declare k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'qtech_file_key';
  if k is null then
    perform pg_advisory_xact_lock(hashtext('qtech_file_key'));
    select decrypted_secret into k from vault.decrypted_secrets where name = 'qtech_file_key';
    if k is null then
      perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'qtech_file_key', 'Q-Tech: encrypts uploaded documents');
      select decrypted_secret into k from vault.decrypted_secrets where name = 'qtech_file_key';
    end if;
  end if;
  return k;
end $$;

create or replace function qt.seal(b bytea) returns bytea language sql as $$
  select extensions.pgp_sym_encrypt_bytea(b, qt.file_key(), 'cipher-algo=aes256, compress-algo=0')
$$;
create or replace function qt.unseal(b bytea) returns bytea language sql as $$
  select extensions.pgp_sym_decrypt_bytea(b, qt.file_key())
$$;

-- Encrypt files uploaded before this part existed.
do $$ begin
  update qt.files set data = qt.seal(data), enc = true where not enc;
exception when others then
  raise notice 'Q-Tech: could not encrypt the stored files yet (%). Turn on Vault and run this file again.', sqlerrm;
end $$;

-- ---------------------------------------------------------------- privacy notice
create or replace function qt.consent_version() returns int language sql immutable as 'select 1';

create or replace function qt.has_consent(me jsonb) returns boolean language sql stable as $$
  select coalesce((select (consent->>'version')::int from qt.users where id = me->>'id'), 0) >= qt.consent_version()
$$;

create or replace function qt.m_get_consent(me jsonb, a jsonb) returns jsonb language sql stable as $$
  select coalesce((select consent from qt.users where id = me->>'id' and (consent->>'version')::int >= qt.consent_version()), 'null'::jsonb)
$$;

create or replace function qt.m_give_consent(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare c jsonb := jsonb_build_object('version', qt.consent_version(), 'at', qt.now_ms());
begin
  if qt.has_consent(me) then return (select consent from qt.users where id = me->>'id'); end if;
  update qt.users set consent = c where id = me->>'id';
  perform qt.log(me, 'privacy.consent', jsonb_build_object('detail', jsonb_build_object('version', qt.consent_version())));
  return c;
end $$;

-- ---------------------------------------------------------------- who viewed my documents
-- One entry per person per document per 10 minutes (opening the same file again is not a new event).
create or replace function qt.log_view(me jsonb, d jsonb, p_doc text) returns void language plpgsql as $$
declare dn jsonb;
begin
  if exists (select 1 from qt.audit where action = 'doc.view' and actor_id = me->>'id' and target_id = d->>'id'
               and detail->>'docId' = p_doc and at > qt.now_ms() - 600000) then return; end if;
  select x->'name' into dn from jsonb_array_elements(d->'documents') x where x->>'id' = p_doc;
  perform qt.log(me, 'doc.view', jsonb_build_object('targetId', d->>'id', 'targetName', d->'serviceName',
    'bankId', d->>'bankId', 'branchId', d->>'branchId',
    'detail', jsonb_build_object('docId', p_doc, 'doc', coalesce(dn->>'en', p_doc), 'number', coalesce(d->>'number', ''))));
end $$;

create or replace function qt.m_list_document_views(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare d jsonb := qt.own_app(a->>'id', me);
begin
  -- Role and time only: customers never see staff names (the bank sees the full entry in its log).
  return coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'role', e.actor_role,
                                                        'docId', e.detail->>'docId') order by e.at desc)
                   from qt.audit e where e.action = 'doc.view' and e.target_id = d->>'id'), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- tamper-evident audit log
create or replace function qt.audit_text(e qt.audit) returns text language sql immutable as $$
  select concat_ws('|', e.id, e.at, e.actor_id, e.actor_name, e.actor_email, e.actor_role, e.action,
    coalesce(e.bank_id, ''), coalesce(e.branch_id, ''), coalesce(e.target_id, ''),
    coalesce(e.target_name::text, ''), coalesce(e.detail::text, ''))
$$;
create or replace function qt.chain_hash(prev text, e qt.audit) returns text language sql immutable as $$
  select encode(extensions.digest(prev || '|' || qt.audit_text(e), 'sha256'), 'hex')
$$;

-- New entries: numbered and linked one at a time, so the chain always follows the id order.
create or replace function qt.audit_chain() returns trigger language plpgsql as $$
declare prev text;
begin
  perform pg_advisory_xact_lock(hashtext('qt.audit.chain'));
  new.id := nextval(pg_get_serial_sequence('qt.audit', 'id'));
  select hash into prev from qt.audit where hash is not null order by id desc limit 1;
  new.prev_hash := coalesce(prev, repeat('0', 64));
  new.hash := qt.chain_hash(new.prev_hash, new);
  return new;
end $$;
drop trigger if exists audit_chain on qt.audit;
create trigger audit_chain before insert on qt.audit for each row execute function qt.audit_chain();

-- Entries cannot be changed or removed (only the one-time linking of old entries below is allowed).
create or replace function qt.audit_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.hash is null and new.hash is not null
     and qt.audit_text(old) = qt.audit_text(new) then return new; end if;
  raise exception 'QT|409|err.audit_locked|{}';
end $$;
drop trigger if exists audit_guard on qt.audit;
create trigger audit_guard before update or delete on qt.audit for each row execute function qt.audit_guard();

-- Link entries written before this part existed, oldest first.
do $$
declare r qt.audit; prev text := repeat('0', 64);
begin
  for r in select * from qt.audit order by id loop
    if r.hash is null then
      update qt.audit set prev_hash = prev, hash = qt.chain_hash(prev, r) where id = r.id;
      prev := qt.chain_hash(prev, r);
    else
      prev := r.hash;
    end if;
  end loop;
end $$;

-- Super-admin: walk the whole chain and report the first entry that does not fit.
create or replace function qt.m_verify_audit(me jsonb, a jsonb) returns jsonb language plpgsql as $$
declare r qt.audit; prev text := repeat('0', 64); n int := 0;
begin
  for r in select * from qt.audit order by id loop
    if r.prev_hash is distinct from prev or r.hash is distinct from qt.chain_hash(prev, r) then
      return jsonb_build_object('ok', false, 'checked', n, 'brokenAt', jsonb_build_object('id', r.id::text, 'at', r.at, 'action', r.action));
    end if;
    prev := r.hash;
    n := n + 1;
  end loop;
  perform qt.log(me, 'audit.verify', jsonb_build_object('detail', jsonb_build_object('entries', n)));
  return jsonb_build_object('ok', true, 'checked', n, 'lastHash', prev, 'at', qt.now_ms());
end $$;

do $$ begin perform qt.reg('get_consent', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('give_consent', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('list_document_views', 'customer', array['customer']); end $$;
do $$ begin perform qt.reg('verify_audit', 'admin', array['superadmin']); end $$;
