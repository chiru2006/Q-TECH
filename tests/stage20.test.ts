// Stage 20: wait at each branch of the bank, and moving a token to another branch.
// Run with: npx tsx tests/stage20.test.ts   (QT_BACKEND=pg for the real backend)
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
async function rejects(name: string, fn: () => Promise<unknown>, key: string) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : e instanceof ApiError ? "" : ` [got ${e}]`), e instanceof ApiError && e.key === key); }
}

await api.listBanks();
const ymd = await bd.today();
// Eight other people waiting at Vijayanagar today, nobody at Jayanagar.
for (let i = 0; i < 8; i++) await bd.addUser({ id: "u-crowd" + i, email: `crowd${i}@demo.com`, role: "customer", password: "Demo@1234", name: "Crowd " + i });
const crowd = Array.from({ length: 8 }, (_, i) => ({
  id: "w" + i, userId: "u-crowd" + i, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: `${10 + Math.floor(i / 4)}:${String((i % 4) * 15).padStart(2, "0")}`,
  number: "S-5" + String(i).padStart(2, "0"), createdAt: 10 + i,
}));
await bd.addBookings(crowd);

console.log("Wait at each branch");
const waits = await api.getBranchWaits("sbi-savings");
const vjn = waits.find((w) => w.branchId === "sbi-vjn");
const jng = waits.find((w) => w.branchId === "sbi-jng");
ok("both SBI branches listed, no other bank", waits.length === 2 && !!vjn && !!jng);
ok("Vijayanagar counts 8 waiting", vjn?.waiting === 8);
ok("Jayanagar counts 0 waiting", jng?.waiting === 0);
ok("Vijayanagar wait is longer", !!vjn && !!jng && vjn.estWaitMinutes > jng.estWaitMinutes);
ok("names come in three languages", !!vjn?.name.en && !!vjn?.name.hi && !!vjn?.name.kn);
await rejects("unknown service", () => api.getBranchWaits("nope"), "err.service_not_found");

console.log("Move a token to the other branch");
await api.login("customer@demo.com", "Demo@1234");
// The customer books at Vijayanagar on the next open day, then moves to Jayanagar.
const days = await api.getBookableDates("sbi-vjn");
const day = days.find((d) => d !== ymd) ?? days[0];
const s1 = (await api.getAvailableSlots("sbi-savings", day, "sbi-vjn")).find((s) => s.state === "free")!;
const tk = await api.bookSlot({ serviceId: "sbi-savings", branchId: "sbi-vjn", date: day, time: s1.time });
ok("booked at Vijayanagar", tk.branchId === "sbi-vjn");
const s2 = (await api.getAvailableSlots("sbi-savings", day, "sbi-jng")).find((s) => s.state === "free")!;
const moved = await api.rescheduleBooking({ date: day, time: s2.time, branchId: "sbi-jng" });
ok("now at Jayanagar", moved.branchId === "sbi-jng" && moved.branch.en.length > 0);
ok("same service kept", moved.serviceId === "sbi-savings");
ok("a token number at the new branch", /^[A-Z]+-\d+$/.test(moved.number));
const mine = await api.getMyToken();
ok("getMyToken shows the new branch", mine?.branchId === "sbi-jng" && mine?.time === s2.time);
await rejects("cannot move to another bank's branch", () => api.rescheduleBooking({ date: day, time: s2.time, branchId: "hdfc-vjn" }), "err.branch_invalid");
const back = await api.rescheduleBooking({ date: day, time: s1.time });
ok("no branch given keeps the current branch", back.branchId === "sbi-jng");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
