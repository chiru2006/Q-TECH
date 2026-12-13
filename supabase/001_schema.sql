-- Q-Tech backend, part 1: tables.
--
-- Everything lives in the private schema "qt", which the Supabase API does NOT expose.
-- The only door in is one function, public.qt_api(...) (part 2), which checks the session
-- and the role before it runs anything. The browser never reads or writes a table directly.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists qt;

-- Remove old grants so nothing here is reachable by the public API roles.
revoke all on schema qt from public;

create table if not exists qt.settings (
  key   text primary key,
  value jsonb not null
);

create table if not exists qt.banks (
  id        text primary key,
  name      jsonb not null,            -- {en, hi, kn}
  short     text  not null,
  sector    text  not null check (sector in ('public','private')),
  active    boolean not null default true,
  gold_rate jsonb,                     -- {perGram, at, by}
  features  jsonb not null default '{}'::jsonb,  -- {booking:false, ...}; a missing key means on
  sort      integer not null default 100           -- order in lists
);
alter table qt.banks add column if not exists sort integer not null default 100;

create table if not exists qt.branches (
  id      text primary key,
  bank_id text not null references qt.banks(id),
  name    jsonb not null,
  city    jsonb not null,
  address jsonb not null,
  active  boolean not null default true,
  hours   jsonb                        -- null = default hours
);
create index if not exists branches_bank on qt.branches(bank_id);

create table if not exists qt.services (
  id            text primary key,
  bank_id       text not null references qt.banks(id),
  prefix        text not null,
  name          jsonb not null,
  department    jsonb not null,
  description   jsonb not null,
  fee           integer not null default 0,
  processing_days integer not null default 1,
  avg_minutes   integer not null default 10,
  gold          boolean not null default false,
  active        boolean not null default false,
  documents     jsonb not null default '[]'::jsonb,
  doc_version   integer not null default 0,
  updated_at    bigint not null default 0,
  updated_by    text not null default 'Starter data'
);
create index if not exists services_bank on qt.services(bank_id);

create table if not exists qt.users (
  id            text primary key,
  name          text not null,
  email         text not null unique,
  phone         text not null,
  role          text not null check (role in ('customer','clerk','manager','admin','superadmin')),
  bank_id       text references qt.banks(id),
  branch_id     text references qt.branches(id),
  password_hash text not null,
  verified      boolean not null default false,
  failed_logins integer not null default 0,
  locked_until  bigint  not null default 0,
  disabled      boolean not null default false,
  created_at    bigint  not null default 0
);
create index if not exists users_branch on qt.users(branch_id);
create index if not exists users_bank on qt.users(bank_id);

-- A session is a random token the browser keeps; only its hash is stored here.
create table if not exists qt.sessions (
  token_hash text primary key,
  user_id    text not null references qt.users(id) on delete cascade,
  realm      text not null check (realm in ('customer','admin','staff')),
  created_at bigint not null,
  expires_at bigint not null
);
create index if not exists sessions_user on qt.sessions(user_id);

create table if not exists qt.otps (
  email      text not null,
  purpose    text not null,
  code_hash  text not null,
  expires_at bigint not null,
  sent_at    bigint not null,
  attempts   integer not null default 0,
  primary key (email, purpose)
);

-- Demo delivery: codes and notices appear on screen instead of SMS / email.
-- A row belongs to the browser that asked for it (client) and/or to a customer (user_id).
create table if not exists qt.inbox (
  id       bigserial primary key,
  client   text,
  user_id  text,
  to_email text not null,
  code     text,
  text     jsonb,
  purpose  text not null,
  sent_at  bigint not null
);
create index if not exists inbox_client on qt.inbox(client);
create index if not exists inbox_user on qt.inbox(user_id);

create table if not exists qt.bookings (
  id         text primary key,
  user_id    text not null references qt.users(id),
  service_id text not null references qt.services(id),
  branch_id  text not null references qt.branches(id),
  date       text not null,            -- YYYY-MM-DD (India time)
  time       text not null,            -- HH:MM
  number     text not null,
  status     text not null check (status in ('booked','cancelled','expired','served','no_show')),
  created_at bigint not null,
  called_counter integer,
  called_at      bigint,
  called_by      text,
  finished_at    bigint
);
-- One live booking per slot, and one live booking per customer. The database enforces both,
-- so two people pressing "Book" at the same moment cannot both win.
-- (Stage 16 replaces this index with bookings_slot_live2, which leaves walk-in tokens out; see 010_stage16.sql.)
do $$ begin if to_regclass('qt.bookings_slot_live2') is null then
  create unique index if not exists bookings_slot_live
    on qt.bookings(service_id, branch_id, date, time) where status = 'booked';
end if; end $$;
create unique index if not exists bookings_one_live_per_user
  on qt.bookings(user_id) where status = 'booked';
create index if not exists bookings_branch_date on qt.bookings(branch_id, date);
-- Stage 9: priority (emergency) queue, missed turns, repeat announcements.
alter table qt.bookings add column if not exists priority   jsonb;      -- {kind, by, at}
alter table qt.bookings add column if not exists skipped_at bigint;
alter table qt.bookings add column if not exists recalls    integer not null default 0;

-- Counters the staff closed for now. A pause lasts for the day it was set.
create table if not exists qt.counter_pauses (
  branch_id text not null references qt.branches(id),
  date      text not null,
  counter   integer not null,
  at        bigint not null,
  by_name   text not null,
  primary key (branch_id, date, counter)
);

-- An application is one row; "doc" holds everything the screens show (form, files, checks, history ...).
-- The columns beside it exist so lists and scope checks are fast.
create table if not exists qt.applications (
  id           text primary key,
  user_id      text not null references qt.users(id),
  service_id   text not null references qt.services(id),
  bank_id      text not null references qt.banks(id),
  branch_id    text not null references qt.branches(id),
  status       text not null,
  number       text unique,
  created_at   bigint not null,
  updated_at   bigint not null,
  submitted_at bigint,
  doc          jsonb not null
);
create index if not exists apps_user on qt.applications(user_id);
create index if not exists apps_branch on qt.applications(branch_id, status);
-- One open (not finished) application per customer per service.
create unique index if not exists apps_one_open
  on qt.applications(user_id, service_id) where status not in ('approved','rejected','withdrawn');

create table if not exists qt.files (
  app_id text not null references qt.applications(id) on delete cascade,
  doc_id text not null,
  mime   text not null,
  data   bytea not null,
  primary key (app_id, doc_id)
);

create table if not exists qt.audit (
  id          bigserial primary key,
  at          bigint not null,
  actor_id    text not null,
  actor_name  text not null,
  actor_email text not null,
  actor_role  text not null,
  action      text not null,
  bank_id     text,
  branch_id   text,
  target_id   text,
  target_name jsonb,
  detail      jsonb
);
-- Hash chain (part 9): each entry carries a fingerprint of the one before it.
alter table qt.audit add column if not exists prev_hash text;
alter table qt.audit add column if not exists hash text;
create index if not exists audit_bank on qt.audit(bank_id, at desc);
create index if not exists audit_branch on qt.audit(branch_id, at desc);

create sequence if not exists qt.app_seq;

-- Which function each API method runs, who may call it, and how it is authenticated.
-- realm: public (nobody signed in), any (signed in or not), customer, admin (admin console), staff (staff console),
--        console (either console; the roles decide).
create table if not exists qt.methods (
  name  text primary key,
  realm text not null check (realm in ('public','any','customer','admin','staff','console')),
  roles text[]            -- allowed roles inside the realm; null = any role of that realm
);

-- Lock every table: only the SECURITY DEFINER functions (owned by the schema owner) can touch them.
alter table qt.settings     enable row level security;
alter table qt.banks        enable row level security;
alter table qt.branches     enable row level security;
alter table qt.services     enable row level security;
alter table qt.users        enable row level security;
alter table qt.sessions     enable row level security;
alter table qt.otps         enable row level security;
alter table qt.inbox        enable row level security;
alter table qt.bookings     enable row level security;
alter table qt.applications enable row level security;
alter table qt.files        enable row level security;
alter table qt.audit        enable row level security;
alter table qt.methods      enable row level security;
alter table qt.counter_pauses enable row level security;
