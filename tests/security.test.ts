// Real-backend only: checks that the database cannot be used around the rules.
// Run: QT_BACKEND=pg npx tsx tests/security.test.ts   (needs the local test Postgres, see README)
if (process.env.QT_BACKEND !== "pg") {
  console.log("security.test.ts runs against the real backend only (QT_BACKEND=pg). Skipped.");
  process.exit(0);
}
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as any).location = { search: "", hash: "" };
const bd = await (await import("./backend.ts")).setup(store);
const api = await import("../src/lib/api.ts");
const pg = (await import("pg")).default;

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
const T = (globalThis as any).__qtTransport as (m: string, t: string | null, a: unknown, c: string) => Promise<any>;
const errKey = (r: any) => r?.__err?.key;

console.log("Backend in use");
ok("the app picked the real backend", api.BACKEND === "supabase");

console.log("The public role cannot touch the tables or inner functions");
// open a second anonymous connection on the same test database
const dbName = await T("list_banks", null, {}, "x").then(() => (globalThis as any).__qtDbName);
const conn = { host: process.env.QT_PG_HOST ?? "/tmp/pgsock", port: Number(process.env.QT_PG_PORT ?? 54329), user: "postgres" };
const probe = new pg.Client({ ...conn, database: dbName });
await probe.connect();
await probe.query("set role anon");
const denied = async (sql: string) => probe.query(sql).then(() => false, (e) => /permission denied/.test(e.message));
ok("cannot read users (passwords)", await denied("select * from qt.users"));
ok("cannot read sessions", await denied("select * from qt.sessions"));
ok("cannot read uploaded files", await denied("select * from qt.files"));
ok("cannot change a booking directly", await denied("update qt.bookings set status = 'served'"));
ok("cannot call an inner function directly", await denied("select qt.m_list_staff('{\"role\":\"superadmin\"}'::jsonb, '{}'::jsonb)"));
ok("cannot rewrite who may call what", await denied("insert into qt.methods values ('x','public',null)"));
await probe.end();

console.log("The one door checks every call");
ok("unknown method is 404", errKey(await T("drop_everything", null, {}, "x")) === "err.not_found");
ok("odd method name is 404, not run", errKey(await T("list_banks; drop schema qt cascade", null, {}, "x")) === "err.not_found");
ok("made-up token is 401", errKey(await T("get_my_token", "abc123", {}, "x")) === "err.not_logged_in");
ok("no token on an office call is 401", errKey(await T("list_staff", null, {}, "x")) === "err.not_logged_in");
const cust = await api.login("customer@demo.com", "Demo@1234");
ok("customer token on an office call is 401", errKey(await T("list_staff", cust.token, {}, "x")) === "err.not_logged_in");
ok("customer token on the counter is 401", errKey(await T("call_next", cust.token, { counter: 1 }, "x")) === "err.not_logged_in");
const me = await T("get_profile", cust.token, { id: "u-super" }, "x");
ok("'who am I' comes from the session, never from the request", me.id === "u-demo-customer");

console.log("Demo codes are only shown to the browser that asked");
await api.register({ name: "Ravi K", email: "ravi@x.in", phone: "9000000123", password: "Abcdef12" });
const mine = await T("get_demo_inbox", null, {}, (await import("node:crypto")).randomUUID());
ok("another browser does not see the code", Array.isArray(mine) && mine.length === 0);

console.log("Two people, one slot, same moment");
const dates = await api.getBookableDates("sbi-vjn");
const day = dates[dates.length - 1];
await api.logout();
const s1 = await (async () => { await api.register({ name: "Asha K", email: "a1@x.in", phone: "9000000124", password: "Abcdef12" }); return api.verifyRegisterOtp("a1@x.in", (await api.getDemoInbox())[0].code!); })();
const s2 = await (async () => { await api.register({ name: "Bina K", email: "a2@x.in", phone: "9000000125", password: "Abcdef12" }); return api.verifyRegisterOtp("a2@x.in", (await api.getDemoInbox())[0].code!); })();
// two separate connections, like two phones
const mk = async () => { const c = new pg.Client({ ...conn, database: dbName }); await c.connect(); await c.query("set role anon"); return c; };
const [c1, c2] = await Promise.all([mk(), mk()]);
const args = JSON.stringify({ serviceId: "sbi-savings", branchId: "sbi-vjn", date: day, time: "11:00" });
const [r1, r2] = await Promise.all([
  c1.query("select public.qt_api('book_slot', $1, $2::jsonb, 'p1') r", [s1.token, args]),
  c2.query("select public.qt_api('book_slot', $1, $2::jsonb, 'p2') r", [s2.token, args]),
]);
const results = [r1.rows[0].r, r2.rows[0].r];
ok("exactly one of them gets the slot", results.filter((r) => r.number).length === 1);
ok("the other is told it is taken", results.some((r) => errKey(r) === "err.slot_taken"));
await c1.end(); await c2.end();

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
