// Stage 19: feedback and complaints, branch insights, best time to visit.
// Run with: npx tsx tests/stage19.test.ts   (QT_BACKEND=pg for the real backend)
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

await api.listBanks();
const ymd = await bd.today();
const [y, m, d] = ymd.split("-").map(Number);
const dt = new Date(Date.UTC(y, m - 1, d - 1));
const yday = dt.toISOString().slice(0, 10);
const custId = await bd.userIdByEmail("customer@demo.com");
const now = Date.now();
await bd.addBookings([
  { id: "fb1", userId: custId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-401", createdAt: 1,
    status: "served", called: { counter: 2, at: now - 30 * 60000 }, finishedAt: now - 20 * 60000 },
  { id: "fb2", userId: custId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "16:45", number: "S-402", createdAt: 2, status: "no_show" },
]);

console.log("Customer rates a visit");
await api.login("customer@demo.com", "Demo@1234");
const p = await api.getPendingFeedback();
ok("the served visit asks for a rating", p?.bookingId === "fb1" && p.number === "S-401" && p.counter === 2);
await rejects("stars must be 1 to 5", () => api.giveFeedback({ bookingId: "fb1", stars: 0 }), "err.feedback_stars", 422);
await rejects("only after being served", () => api.giveFeedback({ bookingId: "fb2", stars: 5 }), "err.feedback_not_served", 409);
await rejects("a low rating needs a few words", () => api.giveFeedback({ bookingId: "fb1", stars: 2 }), "err.feedback_say_more", 422);
const f = await api.giveFeedback({ bookingId: "fb1", stars: 2, comment: "Waited 40 minutes after my slot time." });
ok("1-2 stars opens a complaint", f.complaint === true && f.status === "open" && f.stars === 2);
await rejects("one rating per visit", () => api.giveFeedback({ bookingId: "fb1", stars: 5 }), "err.feedback_done", 409);
ok("nothing left to rate", (await api.getPendingFeedback()) === null);
ok("the customer sees their complaint", (await api.listMyFeedback()).some((x) => x.id === f.id && x.status === "open"));
await api.logout();

console.log("Branch manager answers");
await seat(MGR, "Manager@1234");
let list = await api.listFeedback();
let item = list.find((x) => x.id === f.id);
ok("open complaints for the branch, with who and which counter", !!item && item.citizenName === "Demo Customer" && item.counter === 2 && item.number === "S-401");
ok("a new complaint is not escalated yet", !item!.escalated);
await rejects("a reply needs a few words", () => api.replyFeedback({ id: f.id, reply: "ok", resolve: false }), "err.feedback_reply", 422);
item = await api.replyFeedback({ id: f.id, reply: "Sorry. We now open a third counter at 11 am.", resolve: false });
ok("reply saved, complaint still open", item.reply?.includes("third counter") === true && item.status === "open" && !!item.repliedBy);
item = await api.replyFeedback({ id: f.id, reply: "Spoke to the customer on the phone. Closed.", resolve: true });
ok("resolved", item.status === "resolved" && !!item.resolvedAt);
await rejects("a closed complaint cannot be answered again", () => api.replyFeedback({ id: f.id, reply: "Another note here.", resolve: false }), "err.feedback_closed", 409);
ok("it has left the open list", !(await api.listFeedback()).some((x) => x.id === f.id));
ok("and shows under all", (await api.listFeedback({ status: "all" })).some((x) => x.id === f.id && x.status === "resolved"));
ok("complaint and replies are in the audit log",
  (await api.listAuditLog({ action: "feedback." })).length >= 3);

console.log("Insights from the branch's history");
await bd.addBookings([
  ...[10, 12, 30].map((mins, i) => ({ id: "in" + i, userId: "hist" + i, serviceId: "sbi-savings", branchId: "sbi-vjn", date: yday, time: "11:00", number: "S-50" + i,
    createdAt: i, status: "served" as const, called: { counter: 1, at: now - 26 * 3600000 }, finishedAt: now - 26 * 3600000 + mins * 60000 })),
  { id: "in9", userId: "hist9", serviceId: "sbi-savings", branchId: "sbi-vjn", date: yday, time: "11:15", number: "S-509", createdAt: 9, status: "no_show" as const },
]);
const ins = await api.getInsights();
ok("counts the visits in the period (today not included)", ins.visits === 4 && ins.days === 28);
const c1 = ins.counters.find((c) => c.counter === 1);
ok("per counter: served and median minutes", c1?.served === 3 && c1.medianMinutes === 12);
const sv = ins.services.find((s) => s.id === "sbi-savings");
ok("per service: no-show rate", sv?.served === 3 && sv.noShowRate === 25);
ok("busiest hour found", ins.peak?.hour === 11);
ok("ratings summary", ins.rating.open === 0 && typeof ins.rating.count === "number");
ok("best times stay hidden until there is enough history", (await api.getBestTimes("sbi-vjn")) === null);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
