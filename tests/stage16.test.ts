// Stage 16: arrival check-in (QR at the door), walk-in tokens made at the counter, and SMS alerts.
// Run with: npx tsx tests/stage16.test.ts   (QT_BACKEND=pg for the real backend)
const store = new Map<string, string>();
const mem = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as any).localStorage = mem;
(globalThis as any).sessionStorage = mem;
(globalThis as any).location = { search: "", hash: "" };
await import("fake-indexeddb/auto");

const bd = await (await import("./backend.ts")).setup(store);
const api = await import("../src/lib/api.ts");
const { ApiError } = await import("../src/lib/types.ts");

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string, code?: number) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : e instanceof ApiError ? "" : ` [got ${e}]`), e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const lastCode = async () => (await api.getDemoInbox()).find((m) => m.code)!.code!;
// Each "computer" keeps its own staff session, like separate tabs.
const SK = bd.sessionKey("staff");
const seats = new Map<string, string>();
async function seat(email: string, pw = "Clerk@1234") {
  api.selectConsole("staff");
  if (!seats.has(email)) {
    store.delete(SK);
    await api.staffLogin(email, pw);
    await api.staffVerifyOtp(email, await lastCode());
    seats.set(email, store.get(SK)!);
  }
  store.set(SK, seats.get(email)!);
}
const C1 = "clerk.sbi-vjn@qtech.in", C2 = "clerk2.sbi-vjn@qtech.in", MGR = "manager.sbi-vjn@qtech.in";

await api.listBanks(); // makes sure the starter data exists
const ymd = await bd.today();
const custId = await bd.userIdByEmail("customer@demo.com");
await bd.addBookings([
  { id: "w1", userId: "q1", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-001", createdAt: 1 },
  { id: "w2", userId: "q2", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:15", number: "S-002", createdAt: 2 },
  { id: "w3", userId: "q3", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:30", number: "S-003", createdAt: 3 },
  { id: "wc", userId: custId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:45", number: "S-004", createdAt: 4 },
]);

console.log("Check-in at the branch door");
const board0 = await api.getBoard("sbi-vjn");
const code = board0.checkinCode ?? "";
ok("the branch screen carries today's check-in code", /^[0-9a-f]{8}$/.test(code));
ok("each branch has its own code", (await api.getBoard("hdfc-vjn")).checkinCode !== code);
await api.login("customer@demo.com", "Demo@1234");
const phone = (await api.getProfile()).phone;
let tok = await api.getMyToken();
ok("before check-in: 3 people ahead", tok!.peopleAhead === 3 && !tok!.arrived);
await rejects("wrong code refused", () => api.checkIn({ branchId: "sbi-vjn", code: "00000000" }), "err.checkin_code", 422);
await rejects("another branch's QR refused", () => api.checkIn({ branchId: "hdfc-vjn", code }), "err.checkin_branch", 409);
tok = await api.checkIn({ branchId: "sbi-vjn", code: " " + code.toUpperCase() + " " });
ok("checked in: marked as here, and moves ahead of people who are not here yet", tok.arrived === true && tok.peopleAhead === 0);
tok = await api.checkIn({ branchId: "sbi-vjn", code });
ok("checking in twice is harmless", tok.arrived === true && tok.peopleAhead === 0);
ok("the board lists the checked-in token first", (await api.getBoard("sbi-vjn")).next[0].number === "S-004");
await api.logout();

console.log("The counter sees who is here");
await seat(C1);
let q = await api.getQueue();
ok("queue shows S-004 as arrived, the others not", q.find((x) => x.number === "S-004")!.arrived === true && !q.find((x) => x.number === "S-001")!.arrived);
let e = await api.callNext({ counter: 1 });
ok("Call next takes the person who is here first", e.number === "S-004");
await api.finishToken("wc", "served");

console.log("Walk-in tokens");
await rejects("walk-in needs a name", () => api.createWalkIn({ serviceId: "sbi-savings", name: " " }), "err.name_required", 422);
await rejects("phone must be 10 digits", () => api.createWalkIn({ serviceId: "sbi-savings", name: "Ramesh K", phone: "12345" }), "err.phone_invalid", 422);
await rejects("only this bank's services", () => api.createWalkIn({ serviceId: "hdfc-savings", name: "Ramesh K" }), "err.service_not_found", 404);
await rejects("unknown priority reason", () => api.createWalkIn({ serviceId: "sbi-savings", name: "Ramesh K", priority: "vip" as any }), "err.priority_kind", 422);
const w = await api.createWalkIn({ serviceId: "sbi-savings", name: "Ramesh K", phone: "99887 76655" });
ok("walk-in token made: here already, name on the counter screen", w.entry.walkIn === true && w.entry.arrived === true && w.entry.citizenName === "Ramesh K" && /^S-\d{3}$/.test(w.entry.number));
ok("walk-in goes ahead of booked people who have not arrived", w.peopleAhead === 0);
const inbox = await api.getDemoInbox();
ok("walk-in gets the token by SMS (number masked)", inbox.some((m) => m.sms === "+91 XXXXXX6655" && m.text?.en.includes(w.entry.number)));
ok("the full phone number is never shown", !JSON.stringify(inbox).includes("9988776655") && !JSON.stringify(await api.getQueue()).includes("9988776655"));
const wp = await api.createWalkIn({ serviceId: "sbi-savings", name: "Lakshmi Devi", priority: "senior" });
ok("priority walk-in, set by staff", wp.entry.priority === "senior" && wp.entry.priorityBy === "staff" && wp.peopleAhead === 0);
e = await api.callNext({ counter: 1 });
ok("priority walk-in is called first", e.number === wp.entry.number);
ok("the walk-in next in line got a 'your turn is close' SMS",
  (await api.getDemoInbox()).some((m) => m.sms === "+91 XXXXXX6655" && m.text?.en.includes(w.entry.number + ": your turn is close")));
await api.finishToken(wp.entry.id, "served");
e = await api.callNext({ counter: 1 });
ok("then the walk-in who is here, before booked people not here", e.number === w.entry.number);
e = await api.skipToken(w.entry.id);
ok("a missed turn clears 'here' (they check in again)", e.skipped === true && !e.arrived);
e = await api.callNext({ counter: 1 });
ok("then the normal order: S-001", e.number === "S-001");
await api.finishToken("w1", "served");

console.log("Alerts");
await api.login("customer@demo.com", "Demo@1234");
const mine = (await api.getDemoInbox()).filter((m) => m.text);
ok("customer's 'your turn' message is also sent by SMS to their masked number",
  mine.some((m) => m.text!.en.includes("it is your turn") && m.sms === "+91 XXXXXX" + phone.slice(-4)));
await api.logout();

console.log("Audit");
await seat(MGR, "Manager@1234");
const acts = (await api.listAuditLog({ action: "queue." })).map((x) => x.action);
ok("walk-ins and check-ins are in the audit log", acts.includes("queue.walkin" as any) && acts.includes("queue.checkin" as any));

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
