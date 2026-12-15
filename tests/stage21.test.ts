// Stage 21: what-if queue model, no-show prediction and reminders, loan eligibility.
// Run with: npx tsx tests/stage21.test.ts   (QT_BACKEND=pg for the real backend)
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

const { mmc, countersFor, erlangC } = await import("../src/lib/queueing.ts");
const NS = await import("../src/lib/noshow.ts");
const { emi, checkLoan, homeLtv } = await import("../src/lib/loan.ts");

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : e instanceof ApiError ? "" : ` [got ${e}]`), e instanceof ApiError && e.key === key); }
}
const near = (a: number, b: number, tol = 0.05) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

console.log("Queue model (M/M/c)");
const one = mmc(4, 10, 1);
ok("M/M/1: 4 an hour, 10 min each: busy 67%", near(one.utilisation, 2 / 3));
ok("M/M/1: average wait 20 min", near(one.waitMinutes, 20));
ok("Erlang C for 2 counters, load 4/3 = 0.533", near(erlangC(4 / 3, 2), 0.5333, 0.01));
ok("M/M/2: 8 an hour, 10 min each: wait 8 min", near(mmc(8, 10, 2).waitMinutes, 8));
ok("too few counters: the line keeps growing", mmc(12, 10, 1).stable === false);
ok("counters needed for a 10-minute wait", countersFor(8, 10, 10) === 2 && countersFor(0, 10) === 0);
ok("more counters never wait longer", mmc(8, 10, 3).waitMinutes < mmc(8, 10, 2).waitMinutes);

console.log("Loan check");
ok("EMI of ₹10 lakh at 8.5% for 20 years ≈ ₹8,678", Math.abs(emi(10_00_000, 8.5, 240) - 8678) < 2);
const pl = checkLoan({ kind: "personal", income: 60000, existingEmi: 5000, years: 5, rate: 11 });
ok("personal loan: room = 50% of pay minus EMIs", pl.room === 25000 && pl.limitedBy === "income");
ok("personal loan: new EMI fits the room", pl.emiAtMax <= 25000 && pl.emiAtMax > 24000);
ok("RBI LTV bands", homeLtv(25_00_000) === 0.9 && homeLtv(50_00_000) === 0.8 && homeLtv(1_00_00_000) === 0.75);
const hl = checkLoan({ kind: "home", income: 200000, existingEmi: 0, years: 20, rate: 8.5, propertyValue: 40_00_000 });
ok("home loan capped by the property value", hl.limitedBy === "ltv" && hl.maxLoan === 32_00_000);
ok("EMIs already too high: no loan", checkLoan({ kind: "personal", income: 20000, existingEmi: 12000, years: 3, rate: 11 }).ok === false);
const ed = checkLoan({ kind: "education", income: 80000, existingEmi: 0, years: 10, rate: 9.5, courseCost: 6_00_000 });
ok("education loan capped by the course cost", ed.limitedBy === "course" && ed.maxLoan === 6_00_000);

console.log("No-show model on its own");
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const rows = Array.from({ length: 400 }, (_, i) => {
  const hour = 10 + Math.floor(rnd() * 7), leadDays = Math.floor(rnd() * 6);
  const p = 0.04 + (hour >= 15 ? 0.25 : 0) + (leadDays >= 3 ? 0.15 : 0);
  return { hour, weekday: i % 6, leadDays, priority: false, family: false, pastVisits: 0, pastMissed: 0, noShow: rnd() < p, at: i };
});
const fit = NS.fitAndCheck(rows);
ok("learns: quality (AUC) better than guessing", fit.enough && (fit.quality ?? 0) > 0.65);
const risky = NS.score(fit.model, { hour: 16, weekday: 1, leadDays: 5, priority: false, family: false, pastVisits: 0, pastMissed: 0 });
const safe = NS.score(fit.model, { hour: 10, weekday: 1, leadDays: 0, priority: false, family: false, pastVisits: 0, pastMissed: 0 });
ok("late, long-ahead booking scores higher", risky.p > safe.p * 2 && risky.level === "high" && safe.level === "low");
ok("reasons name the late hour and long lead", risky.reasons.some((r) => r.feature === "hour") && risky.reasons.some((r) => r.feature === "lead"));
ok("too little history: says so", NS.fitAndCheck(rows.slice(0, 20)).enough === false);

console.log("No-show data from the branch");
await api.listBanks();
const ymd = await bd.today();
const [Y, M, D] = ymd.split("-").map(Number);
const dayBack = (k: number) => new Date(Date.UTC(Y, M - 1, D - k)).toISOString().slice(0, 10);
const slot = (date: string, time: string) => Date.parse(`${date}T${time}:00+05:30`);
const custId = await bd.userIdByEmail("customer@demo.com");
const past = Array.from({ length: 30 }, (_, i) => {
  const date = dayBack(1 + i), time = i % 3 === 0 ? "16:00" : "10:30", missed = i % 3 === 0;
  return { id: "h" + i, userId: i < 2 ? custId : "u-past" + i, serviceId: "sbi-savings", branchId: "sbi-vjn", date, time, number: "S-7" + String(i).padStart(2, "0"),
    createdAt: slot(date, time) - (missed ? 4 : 0) * 86400000 - 3600000, status: missed ? "no_show" : "served" };
});
await bd.addBookings(past);
await bd.addBookings([{ id: "live1", userId: custId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "16:30", number: "S-750",
  createdAt: slot(ymd, "16:30") - 5 * 86400000 }]);
const lastCode = async () => (await api.getDemoInbox()).find((m) => m.code)!.code!;
api.selectConsole("staff");
await api.staffLogin("manager.sbi-vjn@qtech.in", "Manager@1234");
await api.staffVerifyOtp("manager.sbi-vjn@qtech.in", await lastCode());
const data = await api.getNoShowData();
ok("history has the 30 past visits", data.history.length === 30);
ok("misses are marked", data.history.filter((r) => r.noShow).length === 10);
const late = data.history.find((r) => r.hour === 16)!;
ok("facts: hour, lead days", late.leadDays === 4 && late.weekday >= 0 && late.weekday <= 6);
const live = data.today.find((r) => r.bookingId === "live1");
ok("today's waiting booking listed with its facts", !!live && live.number === "S-750" && live.leadDays === 5 && live.name.length > 0);
ok("today's booking knows the person's own record", !!live && live.pastVisits === 2 && live.pastMissed === 1 && live.reminded === false);

console.log("Reminders");
await rejects("nothing chosen", () => api.remindBookings([]), "err.remind_none");
ok("reminder sent once", (await api.remindBookings(["live1", "nope"])) === 1);
ok("not sent twice", (await api.remindBookings(["live1"])) === 0);
ok("marked as reminded", (await api.getNoShowData()).today.find((r) => r.bookingId === "live1")?.reminded === true);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
