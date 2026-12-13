// Lets the same data tests run against either backend:
//   npx tsx tests/api.test.ts                 -> the offline demo (api.mock.ts, browser storage)
//   QT_BACKEND=pg npx tsx tests/api.test.ts   -> the real backend: a fresh Postgres database built from
//                                              supabase/qtech.sql, called exactly like the app calls Supabase
// A few tests need to change data "behind the app's back" (a code that expired, 5 minutes passing ...).
// The backdoor below does that in whichever store is in use.
import { readFileSync } from "node:fs";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Backdoor {
  mode: "mock" | "pg";
  expireOtp(email: string, purpose: string): Promise<void>;
  addUser(u: { id: string; email: string; role: string; password: string; name?: string }): Promise<void>;
  setServiceActive(id: string, on: boolean): Promise<void>;
  setBankActive(id: string, on: boolean): Promise<void>;
  addBooking(b: { id: string; userId: string; serviceId: string; branchId: string; date: string; time: string; number: string }): Promise<void>;
  unlockStaff(email: string): Promise<void>;
  expireConsoleSession(r: "admin" | "staff"): Promise<void>;
  consoleExpiresAt(r: "admin" | "staff"): number;
  patchApp(id: string, fn: (a: Json) => void): Promise<void>;
  /** Where this backend keeps a console session in browser storage. */
  sessionKey(r: "admin" | "staff"): string;
  userIdByEmail(email: string): Promise<string>;
  /** Today's date as the backend sees it (India time for the real backend). */
  today(): Promise<string>;
  /** Insert tokens directly (people who are not in the database yet are created as customers). */
  addBookings(list: { id: string; userId: string; serviceId: string; branchId: string; date: string; time: string; number: string; createdAt: number;
    /** Stage 18: past visits (served, with when they were called and finished), for the learned wait time. */
    status?: "booked" | "served" | "no_show"; called?: { counter: number; at: number }; finishedAt?: number; forPerson?: { name: string; relation: string; phone?: string } }[]): Promise<void>;
  /** Make the customer site's session belong to someone who is not a customer. */
  fakeCustomerSessionAs(userId: string): Promise<void>;
  /** Real backend only: run SQL as the database owner (tests of email and setup). */
  sql?: (q: string, params?: unknown[]) => Promise<Json[]>;
  /** Start over: empty browser and (for the real backend) a freshly built database. */
  wipe(): Promise<void>;
  close(): Promise<void>;
}

export async function setup(store: Map<string, string>): Promise<Backdoor> {
  if (process.env.QT_BACKEND !== "pg") return mockBackdoor(store);
  return pgBackdoor(store);
}

function mockBackdoor(store: Map<string, string>): Backdoor {
  const get = (k: string) => JSON.parse(store.get(k) ?? "[]");
  const put = (k: string, v: unknown) => store.set(k, JSON.stringify(v));
  return {
    mode: "mock",
    async expireOtp(email, purpose) {
      const o = get("qtech.otps");
      for (const x of o) if (x.email === email && x.purpose === purpose) { x.sentAt -= 31_000; x.expiresAt = Date.now() - 1; }
      put("qtech.otps", o);
    },
    async addUser(u) {
      const users = get("qtech.users");
      users.push({ ...users[0], id: u.id, email: u.email, role: u.role, name: u.name ?? users[0].name });
      put("qtech.users", users);
    },
    async setServiceActive(id, on) {
      const s = get("qtech.services"); s.find((x: Json) => x.id === id).active = on; put("qtech.services", s);
    },
    async setBankActive(id, on) {
      const s = get("qtech.banks"); s.find((x: Json) => x.id === id).active = on; put("qtech.banks", s);
    },
    async addBooking(b) {
      const s = get("qtech.bookings"); s.push({ ...b, status: "booked", createdAt: 1 }); put("qtech.bookings", s);
    },
    async unlockStaff(email) {
      const s = get("qtech.staffUsers"); s.find((x: Json) => x.email === email).lockedUntil = 0; put("qtech.staffUsers", s);
    },
    async expireConsoleSession(r) {
      const k = r === "admin" ? "qtech.staffSession" : "qtech.deskSession";
      const s = JSON.parse(store.get(k)!); s.expiresAt = Date.now() - 1; put(k, s);
    },
    consoleExpiresAt(r) {
      return JSON.parse(store.get(r === "admin" ? "qtech.staffSession" : "qtech.deskSession")!).expiresAt;
    },
    async patchApp(id, fn) {
      const all = get("qtech.applications"); fn(all.find((x: Json) => x.id === id)); put("qtech.applications", all);
    },
    async fakeCustomerSessionAs(userId) {
      const u = get("qtech.users").find((x: Json) => x.id === userId) ?? { id: userId, name: "A", email: "admin@demo.com", phone: "1", role: "admin" };
      put("qtech.session", { token: "t", user: { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role } });
    },
    sessionKey: (r) => (r === "admin" ? "qtech.staffSession" : "qtech.deskSession"),
    async userIdByEmail(email) {
      return get("qtech.users").find((u: Json) => u.email === email).id;
    },
    async today() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    },
    async addBookings(list) {
      put("qtech.bookings", [...get("qtech.bookings"), ...list.map((b) => ({ ...b, status: b.status ?? "booked", ...(b.called ? { called: { ...b.called, by: "" } } : {}) }))]);
    },
    async wipe() {
      store.clear();
    },
    async close() {},
  };
}

/**
 * Test database setup: codes go to the demo inbox (the data tests read them there), and a stand-in for
 * Supabase's pg_net records the emails that would be sent (tests/mail.test.ts switches real mail on).
 */
async function prepare(admin: Json) {
  await admin.query("insert into qt.settings(key, value) values ('mail_demo', 'true') on conflict (key) do update set value = 'true'");
  await admin.query(`
    create schema if not exists net;
    create table if not exists net.sent (id bigserial primary key, url text, body jsonb, headers jsonb);
    create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as
      'insert into net.sent(url, body, headers) values (url, body, headers) returning id';
    grant usage on schema net to public;`);
}

async function pgBackdoor(store: Map<string, string>): Promise<Backdoor> {
  const pg = (await import("pg")).default;
  const conn = {
    host: process.env.QT_PG_HOST ?? "/tmp/pgsock",
    port: Number(process.env.QT_PG_PORT ?? 54329),
    user: process.env.QT_PG_USER ?? "postgres",
  };
  const db = "qt_t_" + Math.random().toString(36).slice(2, 10);
  const root = new pg.Client({ ...conn, database: "postgres" });
  await root.connect();
  await root.query(`create database ${db}`);
  await root.end();
  const admin = new pg.Client({ ...conn, database: db });
  await admin.connect();
  await admin.query("do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;");
  await admin.query("do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;");
  const SQL = readFileSync(new URL("../supabase/qtech.sql", import.meta.url), "utf8");
  // Stand-in for Supabase Vault, which keeps the document encryption key (supabase/009_secure.sql).
  await admin.query(readFileSync(new URL("./vault-stub.sql", import.meta.url), "utf8"));
  await admin.query(SQL);
  await prepare(admin);
  // The app's side: the anonymous role, like a browser calling Supabase with the public key.
  const app = new pg.Client({ ...conn, database: db });
  await app.connect();
  await app.query("set role anon");
  // One call at a time, in order, like separate HTTP requests each in its own transaction.
  let chain: Promise<unknown> = Promise.resolve();
  (globalThis as Json).__qtDbName = db;
  (globalThis as Json).__qtTransport = (method: string, token: string | null, args: unknown, client: string) => {
    const p = chain.then(() => app.query("select public.qt_api($1, $2, $3::jsonb, $4) as r", [method, token, JSON.stringify(args ?? {}), client]));
    chain = p.catch((e) => console.error("DATABASE ERROR in " + method + ": " + e.message + (e.where ? "\n" + e.where : "")));
    return p.then((r) => r.rows[0].r);
  };
  const sha = (t: string) => admin.query("select qt.sha($1) as h", [t]).then((r) => r.rows[0].h as string);
  const localKey = (r: "admin" | "staff") => (r === "admin" ? "qtech.r.adminSession" : "qtech.r.staffSession");
  return {
    mode: "pg",
    async expireOtp(email, purpose) {
      await admin.query("update qt.otps set sent_at = sent_at - 31000, expires_at = qt.now_ms() - 1 where email = $1 and purpose = $2", [email, purpose]);
    },
    async addUser(u) {
      await admin.query(
        "insert into qt.users(id, name, email, phone, role, password_hash, verified) values ($1, $2, $3, '9000000999', $4, extensions.crypt($5, extensions.gen_salt('bf', 4)), true)",
        [u.id, u.name ?? "Planted", u.email, u.role, u.password],
      );
    },
    async setServiceActive(id, on) {
      await admin.query("update qt.services set active = $2 where id = $1", [id, on]);
    },
    async setBankActive(id, on) {
      await admin.query("update qt.banks set active = $2 where id = $1", [id, on]);
    },
    async addBooking(b) {
      await admin.query(
        "insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at) values ($1,$2,$3,$4,$5,$6,$7,'booked',1)",
        [b.id, b.userId, b.serviceId, b.branchId, b.date, b.time, b.number],
      );
    },
    async unlockStaff(email) {
      await admin.query("update qt.users set locked_until = 0 where email = $1", [email]);
    },
    async expireConsoleSession(r) {
      const s = JSON.parse(store.get(localKey(r))!);
      await admin.query("update qt.sessions set expires_at = qt.now_ms() - 1 where token_hash = $1", [await sha(s.token)]);
      s.expiresAt = Date.now() - 1;
      store.set(localKey(r), JSON.stringify(s));
    },
    consoleExpiresAt(r) {
      return JSON.parse(store.get(localKey(r))!).expiresAt;
    },
    async patchApp(id, fn) {
      const r = await admin.query("select doc from qt.applications where id = $1", [id]);
      const a = r.rows[0].doc;
      fn(a);
      await admin.query("update qt.applications set doc = $2, status = $3 where id = $1", [id, a, a.status]);
    },
    async fakeCustomerSessionAs(userId) {
      const tok = "fake-" + userId;
      await admin.query(
        "insert into qt.users(id, name, email, phone, role, password_hash, verified) values ($1, 'A', $1 || '@planted.in', '9000000997', 'admin', 'x', true) on conflict do nothing",
        [userId],
      );
      await admin.query("insert into qt.sessions(token_hash, user_id, realm, created_at, expires_at) values ($1, $2, 'customer', 0, qt.now_ms() + 3600000) on conflict do nothing", [await sha(tok), userId]);
      const u = (await admin.query("select qt.user_json(u) j from qt.users u where id = $1", [userId])).rows[0].j;
      store.set("qtech.r.session", JSON.stringify({ token: tok, user: u }));
    },
    sessionKey: localKey,
    sql: async (q, params) => (await admin.query(q, params)).rows,
    async userIdByEmail(email) {
      return (await admin.query("select id from qt.users where email = $1", [email])).rows[0].id;
    },
    async today() {
      return (await admin.query("select qt.today() d")).rows[0].d;
    },
    async addBookings(list) {
      const used = new Set<string>();
      for (const b0 of list) {
        // The real database allows one live token per person; give a repeated test person a twin.
        const live = (b0.status ?? "booked") === "booked";
        const b = live && used.has(b0.userId) ? { ...b0, userId: b0.userId + "-" + b0.id } : b0;
        if (live) used.add(b.userId);
        await admin.query(
          "insert into qt.users(id, name, email, phone, role, password_hash, verified) values ($1, $1, $1 || '@test.in', '9000000998', 'customer', 'x', true) on conflict do nothing",
          [b.userId],
        );
        await admin.query(
          "insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at, called_counter, called_at, finished_at, for_person) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
          [b.id, b.userId, b.serviceId, b.branchId, b.date, b.time, b.number, b.status ?? "booked", b.createdAt, b.called?.counter ?? null, b.called?.at ?? null, b.finishedAt ?? null, b.forPerson ? JSON.stringify(b.forPerson) : null],
        );
      }
    },
    async wipe() {
      store.clear();
      await admin.query("drop schema qt cascade");
      await admin.query(SQL);
      await prepare(admin);
    },
    async close() {
      await app.end();
      await admin.end();
      const r2 = new pg.Client({ ...conn, database: "postgres" });
      await r2.connect();
      await r2.query(`drop database if exists ${db} with (force)`);
      await r2.end();
    },
  };
}
