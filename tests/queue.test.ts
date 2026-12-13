// Stage 9: priority queue, skip / recall / transfer / call a token, paused counters, public board, reassign a review.
// Run with: npx tsx tests/queue.test.ts   (QT_BACKEND=pg for the real backend)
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
  { id: "b1", userId: custId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-001", createdAt: 1 },
  { id: "b2", userId: "p2", serviceId: "sbi-rekyc", branchId: "sbi-vjn", date: ymd, time: "10:15", number: "K-001", createdAt: 2 },
  { id: "b3", userId: "p3", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:30", number: "S-002", createdAt: 3 },
  { id: "b4", userId: "p4", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:45", number: "S-003", createdAt: 4 },
  { id: "bh", userId: "p5", serviceId: "hdfc-savings", branchId: "hdfc-vjn", date: ymd, time: "10:00", number: "S-001", createdAt: 5 },
]);

console.log("Priority queue (staff decide at the branch)");
await seat(C1);
await rejects("unknown priority reason refused", () => api.setTokenPriority("b3", "vip" as any), "err.priority_kind", 422);
let e = await api.setTokenPriority("b3", "senior");
ok("clerk puts S-002 in the priority queue", e.priority === "senior" && e.priorityBy === "staff");
await rejects("another bank's token looks missing", () => api.setTokenPriority("bh", "senior"), "err.token_not_found", 404);
e = await api.callNext({ counter: 1 });
ok("Call next takes the priority token first (S-002, not the 10:00 one)", e.number === "S-002" && e.priority === "senior");
await rejects("priority cannot change once the token is at a counter", () => api.setTokenPriority("b3", null), "err.already_called", 409);
await api.finishToken("b3", "served");
e = await api.setTokenPriority("b4", "urgent");
e = await api.setTokenPriority("b4", null);
ok("priority can be removed again", e.priority === undefined);

console.log("Skip, recall, transfer");
e = await api.callNext({ counter: 1 });
ok("then the normal order: S-001", e.number === "S-001");
e = await api.recallToken("b1");
ok("recall announces it again and counts it", e.recalls === 1 && e.state === "called");
e = await api.skipToken("b1");
ok("skip: back to waiting, marked as missed, counter free", e.state === "waiting" && e.skipped === true && e.counter === undefined);
await rejects("a token that is not at a counter cannot be skipped", () => api.skipToken("b1"), "err.not_called", 409);
e = await api.callNext({ counter: 1 });
ok("a missed turn waits behind the others (K-001 is next)", e.number === "K-001");
await rejects("transfer needs a different counter", () => api.transferToken("b2", 1), "err.transfer_same", 422);
await rejects("transfer needs a real counter", () => api.transferToken("b2", 99), "err.counter_invalid", 422);
e = await api.transferToken("b2", 3);
ok("transferred to counter 3", e.counter === 3 && e.state === "called");
e = await api.callNext({ counter: 1 });
ok("counter 1 is free again: S-003", e.number === "S-003");
await rejects("cannot transfer to a counter that is serving someone", () => api.transferToken("b4", 3), "err.counter_busy", 409);
await seat(C2);
await rejects("another clerk cannot skip my token", () => api.skipToken("b4"), "err.not_your_token", 403);
await rejects("...or recall it", () => api.recallToken("b4"), "err.not_your_token", 403);
e = await api.finishToken("b2", "served");
ok("the clerk at counter 3 serves the transferred token", e.state === "served");
await rejects("call a token: counter must be free", () => api.callToken("b1", 1), "err.counter_busy", 409);
e = await api.callToken("b1", 2);
ok("the customer came back: clerk calls S-001 directly", e.number === "S-001" && e.counter === 2 && e.state === "called");
await rejects("already called tokens cannot be called again", () => api.callToken("b1", 4), "err.already_called", 409);
await rejects("unknown token", () => api.callToken("nope", 4), "err.token_not_found", 404);

console.log("Pausing a counter");
let p = await api.setCounterPaused(4, true);
ok("counter 4 paused", p.length === 1 && p[0].counter === 4 && p[0].by.includes("Imran"));
await rejects("nobody can be called to a paused counter", () => api.callNext({ counter: 4 }), "err.counter_paused", 409);
await rejects("a counter serving someone cannot be paused", () => api.setCounterPaused(2, true), "err.counter_busy", 409);
await rejects("bad counter number", () => api.setCounterPaused(0, true), "err.counter_invalid", 422);
await seat(C1);
ok("every clerk of the branch sees the pause", (await api.getCounterPauses()).length === 1);
await rejects("cannot transfer to a paused counter", () => api.transferToken("b4", 4), "err.counter_paused", 409);

console.log("Public board");
const board = await api.getBoard("sbi-vjn");
ok("board shows who is at which counter", board.serving.map((s) => `${s.number}@${s.counter}`).join() === "S-003@1,S-001@2");
ok("board shows the paused counter and nobody waiting", board.paused.join() === "4" && board.waiting === 0 && board.next.length === 0);
ok("board has no names or phone numbers", !/Demo Customer|9876543210|customer@demo/.test(JSON.stringify(board)));
ok("another branch's board is separate", (await api.getBoard("hdfc-vjn")).next.map((n) => n.number).join() === "S-001");
await rejects("unknown branch", () => api.getBoard("nope"), "err.branch_invalid", 404);
p = await api.setCounterPaused(4, false);
ok("counter 4 open again", p.length === 0);
await api.finishToken("b4", "served");
await seat(C2);
await api.finishToken("b1", "served");

console.log("Manager");
await seat(MGR, "Manager@1234");
await rejects("managers do not work the counter", () => api.skipToken("b1"), "err.forbidden", 403);
ok("manager can pause a counter", (await api.setCounterPaused(5, true)).length === 1);
await api.setCounterPaused(5, false);

console.log("Customer asks for priority when booking");
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
const dates = await api.getBookableDates("sbi-vjn");
const day = dates[dates.length - 1];
await rejects("made-up reason refused", () => api.bookSlot({ serviceId: "sbi-savings", branchId: "sbi-vjn", date: day, time: "11:00", priority: "vip" as any }), "err.priority_kind", 422);
let tok = await api.bookSlot({ serviceId: "sbi-savings", branchId: "sbi-vjn", date: day, time: "11:00", priority: "disability" });
ok("token carries the priority", tok.priority === "disability");
await api.cancelBooking();
api.selectConsole("admin");
await api.adminLogin("admin.sbi@qtech.in", "Admin@1234");
await api.adminVerifyOtp("admin.sbi@qtech.in", await lastCode());
const bank = await api.setBankFeature("sbi", "priority", false);
ok("bank admin can switch priority requests off", bank.features?.priority === false);
await rejects("off: customers cannot ask for priority", () => api.bookSlot({ serviceId: "sbi-savings", branchId: "sbi-vjn", date: day, time: "11:00", priority: "senior" }), "err.feature_off.priority", 409);
tok = await api.bookSlot({ serviceId: "sbi-savings", branchId: "sbi-vjn", date: day, time: "11:00" });
ok("...but normal booking still works", tok.priority === undefined);
await seat(C1);
e = await api.setTokenPriority(tok.id, "senior");
ok("...and staff can still give priority at the branch", e.priority === "senior");
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
ok("the customer's token shows it", (await api.getMyToken())?.priority === "senior");

console.log("Manager reassigns a review");
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const ai = (expected: string) => ({ expected, verdict: "match", detected: expected, findings: [], engine: "ocr", ms: 1, checkedAt: Date.now(), ...(expected === "aadhaar" ? { masked: true } : {}) }) as any;
const FORM = { fullName: "Demo Customer", guardianName: "Ramesh Kumar", dob: "1999-05-14", gender: "male" as const, address: "12, 4th Cross, Vijayanagar", district: "Bengaluru Urban", pincode: "560040", purpose: "Salary account" };
const d = await api.startApplication("sbi-savings", "sbi-vjn");
await api.uploadDocument(d.id, "ovd-nrega", new File([PDF], "job-card.pdf"));
await api.uploadDocument(d.id, "photo", new File([PNG], "photo.png"), undefined, ai("photo"));
await api.uploadDocument(d.id, "form60", new File([PDF], "form60.pdf"), undefined, ai("form60"));
const sub = await api.submitApplication(d.id, FORM, true);
await seat(C1);
await api.startReview(sub.id);
await api.setDocCheck(sub.id, "photo", "verified");
await rejects("clerks cannot reassign", () => api.reassignReview(sub.id, null), "err.forbidden", 403);
await seat(MGR, "Manager@1234");
await rejects("cannot give it to the clerk who already has it", () => api.reassignReview(sub.id, "u-clerk-sbi-vjn"), "err.same_reviewer", 409);
await rejects("cannot give it to another branch's clerk", () => api.reassignReview(sub.id, "u-clerk-sbi-jng"), "err.clerk_invalid", 422);
await rejects("cannot give it to a manager", () => api.reassignReview(sub.id, "u-mgr-sbi-vjn"), "err.clerk_invalid", 422);
let sa = await api.reassignReview(sub.id, "u-clerk2-sbi-vjn");
ok("reassigned to the second clerk, checks kept", sa.reviewer?.id === "u-clerk2-sbi-vjn" && sa.status === "under_review" && sa.checks.photo.status === "verified");
await seat(C1);
await rejects("the first clerk can no longer change it", () => api.setDocCheck(sub.id, "form60", "verified"), "err.not_reviewer", 409);
await seat(C2);
sa = await api.setDocCheck(sub.id, "form60", "verified");
ok("the second clerk continues the review", sa.checks.form60.status === "verified");
await seat(MGR, "Manager@1234");
sa = await api.reassignReview(sub.id, null);
ok("or back to the queue for anyone", sa.status === "submitted" && !sa.reviewer);
await rejects("only applications under review can be reassigned", () => api.reassignReview(sub.id, null), "err.app_wrong_state", 409);
const log = await api.listAuditLog({ action: "app.reassign" });
ok("reassignments are in the audit log", log.length === 2 && log[1].detail?.to === "Imran S (Clerk, SBI Vijayanagar)");
const qlog = (await api.listAuditLog({ action: "queue." })).map((x) => x.action);
ok("queue actions are in the audit log", ["queue.skip", "queue.recall", "queue.transfer", "queue.pause", "queue.resume", "queue.priority", "queue.priority_clear"].every((a) => qlog.includes(a as any)));
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
const mine = await api.getApplication(sub.id);
ok("the customer sees no reassignment notes or staff names", !/Reassigned|Imran|Kavya|review queue/.test(JSON.stringify(mine)));
const msgs = (await api.getDemoInbox()).filter((m) => m.text).map((m) => m.text!.en);
ok("the customer was told about the missed turn", msgs.some((m) => m.includes("did not come")));

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
