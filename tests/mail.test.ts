// Real-backend only: codes and notices go by email (Brevo through pg_net), never to the screen.
// Run: QT_BACKEND=pg npx tsx tests/mail.test.ts
if (process.env.QT_BACKEND !== "pg") {
  console.log("mail.test.ts runs against the real backend only (QT_BACKEND=pg). Skipped.");
  process.exit(0);
}
const store = new Map<string, string>();
const mem = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as any).localStorage = mem;
(globalThis as any).sessionStorage = mem;
(globalThis as any).location = { search: "", hash: "" };
const bd = await (await import("./backend.ts")).setup(store);
const api = await import("../src/lib/api.ts");
const { ApiError } = await import("../src/lib/types.ts");
const sql = bd.sql!;

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string, code?: number) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : ""), e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const sent = async () => (await sql("select body, headers from net.sent order by id")).map((r: any) => ({ ...r.body, key: r.headers["api-key"] }));
const codeIn = (m: any) => /code is (\d{6})/.exec(m.textContent)?.[1] ?? "";

console.log("Before mail is set up");
await sql("update qt.settings set value = 'false' where key = 'mail_demo'");
await rejects("sign-up refused with a clear message, no account left behind", () =>
  api.register({ name: "Ravi K", email: "ravi@gmail.com", phone: "9000000123", password: "Abcdef12" }), "err.mail_not_setup", 503);
ok("...and nothing half-created", (await sql("select count(*)::int n from qt.users where email = 'ravi@gmail.com'"))[0].n === 0);
let threw = "";
try { await sql("select qt.setup_mail('', 'x')"); } catch (e: any) { threw = e.message; }
ok("setup_mail explains a missing key", /Brevo API key/.test(threw));

console.log("Mail set up");
const msg = (await sql("select qt.setup_mail('xkeysib-test', 'Owner@Gmail.com') m"))[0].m;
ok("setup_mail confirms", msg.startsWith("Mail is set up"));
await api.register({ name: "Ravi K", email: "ravi@gmail.com", phone: "9000000123", password: "Abcdef12" });
let m = (await sent()).at(-1);
ok("one email to Brevo's API", (await sql("select url from net.sent order by id desc limit 1"))[0].url === "https://api.brevo.com/v3/smtp/email");
ok("to the person, from the owner's verified address", m.to[0].email === "ravi@gmail.com" && m.sender.email === "owner@gmail.com" && m.key === "xkeysib-test");
ok("the email holds a 6-digit code in 3 languages", /^\d{6}$/.test(codeIn(m)) && m.textContent.includes("आपका") && m.textContent.includes("ನಿಮ್ಮ"));
ok("the website never sees the code", (await api.getDemoInbox()).length === 0 && !(await sql("select count(*)::int n from qt.inbox where code is not null"))[0].n);
await rejects("a wrong code still fails", () => api.verifyRegisterOtp("ravi@gmail.com", "000000"), "err.otp_wrong");
const s = await api.verifyRegisterOtp("ravi@gmail.com", codeIn(m));
ok("the emailed code creates the account", s.user.email === "ravi@gmail.com");
await api.logout();

console.log("Demo accounts with made-up addresses");
api.selectConsole("staff");
await api.staffLogin("clerk.sbi-vjn@qtech.in", "Clerk@1234");
m = (await sent()).at(-1);
ok("the clerk's code goes to the owner's Gmail", m.to[0].email === "owner@gmail.com");
ok("...saying which account it is for", m.textContent.startsWith("(For the account clerk.sbi-vjn@qtech.in)"));
await api.staffVerifyOtp("clerk.sbi-vjn@qtech.in", codeIn(m));
ok("and it signs the clerk in", !!api.getStaffSession());

console.log("Password reset");
await api.requestPasswordReset("ravi@gmail.com");
m = (await sent()).at(-1);
ok("reset code by email", m.to[0].email === "ravi@gmail.com" && m.textContent.includes("reset your password"));
await api.resetPassword("ravi@gmail.com", codeIn(m), "Newpass99");
ok("reset with the emailed code works", (await api.login("ravi@gmail.com", "Newpass99")).user.email === "ravi@gmail.com");

console.log("Notices by email");
const ymd = (await sql("select qt.today() d"))[0].d;
const rid = (await sql("select id from qt.users where email = 'ravi@gmail.com'"))[0].id;
await sql("insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at) values ('m1', $1, 'sbi-savings', 'sbi-vjn', $2, '10:00', 'S-001', 'booked', 1)", [rid, ymd]);
await api.callNext({ counter: 2 });
m = (await sent()).at(-1);
ok("'your turn' is emailed to the customer", m.to[0].email === "ravi@gmail.com" && m.textContent.includes("Counter 2") && m.subject.startsWith("Q-Tech: Token S-001"));
ok("the customer's page still shows it (token card)", (await api.getMyToken())?.called?.counter === 2);

console.log("Limits");
for (let i = 0; i < 3; i++) { await sql("update qt.otps set sent_at = sent_at - 31000"); await api.resendOtp("ravi@gmail.com", "reset").catch(() => {}); }
await sql("update qt.otps set sent_at = sent_at - 31000");
await api.requestPasswordReset("ravi@gmail.com").catch(() => {});
await rejects("at most 5 codes an hour to one address", () => api.requestPasswordReset("ravi@gmail.com"), "err.mail_limit", 429);
ok("the key is not reachable from the website", (await sql("select has_table_privilege('anon', 'qt.settings', 'select') p"))[0].p === false);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
