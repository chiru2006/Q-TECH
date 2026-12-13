// Browser test of the REAL backend without a Supabase account:
//  1. builds a fresh database "qt_e2e" from supabase/qtech.sql in the local test Postgres
//  2. starts tests/local-supabase.mjs (answers the app's one API call, as Supabase would)
//  3. builds the app pointed at it and serves it on port 4174
//  4. runs tests/e2e-remote.mjs, then stops everything
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";

const conn = { host: "/tmp/pgsock", port: 54329, user: "postgres" };
const root = new pg.Client({ ...conn, database: "postgres" });
await root.connect();
await root.query("drop database if exists qt_e2e with (force)");
await root.query("create database qt_e2e");
await root.end();
const db = new pg.Client({ ...conn, database: "qt_e2e" });
await db.connect();
await db.query("do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;");
await db.query("do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;");
await db.query(readFileSync("tests/vault-stub.sql", "utf8"));
await db.query(readFileSync("supabase/qtech.sql", "utf8"));
// Real email mode, with a stand-in for Supabase's pg_net that keeps the emails instead of sending them.
await db.query(`
  create schema if not exists net;
  create table if not exists net.sent (id bigserial primary key, url text, body jsonb, headers jsonb);
  create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
    headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as
    'insert into net.sent(url, body, headers) values (url, body, headers) returning id';`);
await db.query("select qt.setup_mail('xkeysib-local-test', 'owner@gmail.com')");
await db.end();

const env = { ...process.env, VITE_SUPABASE_URL: "http://localhost:54321", VITE_SUPABASE_KEY: "sb_publishable_local-test", QT_PG_DB: "qt_e2e" };
spawnSync("node", ["scripts/copy-ocr.mjs"], { stdio: "inherit" });
const build = spawnSync("npx", ["vite", "build", "--outDir", "dist-remote"], { stdio: "inherit", shell: true, env });
if (build.status !== 0) process.exit(1);
const api = spawn("node", ["tests/local-supabase.mjs"], { stdio: "inherit", env });
const web = spawn("npx", ["vite", "preview", "--outDir", "dist-remote", "--port", "4174", "--strictPort"], {
  stdio: "ignore", shell: true, env: { ...process.env, QT_EXTRA_CONNECT: "http://localhost:54321" },
});
const stop = () => { try { api.kill(); web.kill("SIGTERM"); } catch {} };
process.on("exit", stop);
let up = false;
for (let i = 0; i < 40 && !up; i++) {
  try { up = (await fetch("http://localhost:4174/")).ok; } catch { await new Promise((r) => setTimeout(r, 500)); }
}
if (!up) { console.error("preview did not start on 4174"); stop(); process.exit(1); }
if (process.env.QT_KEEP) { console.log("servers up on 4174 / 54321"); await new Promise(() => {}); }
const r = spawnSync("node", ["tests/e2e-remote.mjs"], { stdio: "inherit", env });
stop();
process.exit(r.status ?? 1);
