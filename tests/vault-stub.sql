-- Test stand-in for Supabase Vault (vault.create_secret + vault.decrypted_secrets), for the local Postgres
-- the tests use. On Supabase the real Vault keeps the secret encrypted; here it is a plain table.
create schema if not exists vault;
create table if not exists vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text not null);
create or replace function vault.create_secret(new_secret text, new_name text default null, new_description text default '')
  returns uuid language sql as 'insert into vault.secrets(name, description, secret) values (new_name, new_description, new_secret) returning id';
create or replace view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
