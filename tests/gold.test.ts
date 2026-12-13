// Run with: npx tsx tests/gold.test.ts
// Gold loan: the RBI arithmetic, then the whole flow at the data layer.
import "fake-indexeddb/auto";
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as any).location = { search: "", hash: "" };

const bd = await (await import("./backend.ts")).setup(store);
const api = await import("../src/lib/api.ts");
const { ApiError } = await import("../src/lib/types.ts");
const { checkItems, estimate, goldValue, maxLoan } = await import("../src/lib/gold.ts");

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string, code?: number) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : e instanceof ApiError ? "" : ` [got ${e}]`), e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const lastCode = async () => (await api.getDemoInbox()).find((m) => m.code)!.code!;
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const file = (b: Uint8Array, n: string) => new File([b], n);
const ai = (expected: string) => ({ expected, verdict: "match", detected: expected, findings: [], engine: "ocr", ms: 400, checkedAt: Date.now(), ...(expected === "aadhaar" ? { masked: true } : {}) }) as any;
const FORM = { fullName: "Demo Customer", guardianName: "Ramesh Kumar", dob: "1999-05-14", gender: "male" as const, address: "12, 4th Cross, Vijayanagar", district: "Bengaluru Urban", pincode: "560040", purpose: "Business need" };
const item = (p: Partial<{ type: "ornament" | "coin"; description: string; pieces: number; grams: number; karat: number }> = {}) =>
  ({ id: "i" + Math.random().toString(36).slice(2, 8), type: "ornament", description: "Chain", pieces: 1, grams: 20, karat: 22, ...p }) as any;

console.log("RBI loan-to-value slabs");
ok("₹2,00,000 of gold → 85% = ₹1,70,000", maxLoan(200000).amount === 170000 && maxLoan(200000).ltv === 0.85);
ok("₹3,20,000 of gold → 80% = ₹2,56,000 (85% would cross ₹2.5 lakh)", maxLoan(320000).amount === 256000 && maxLoan(320000).ltv === 0.8);
ok("₹2,94,118 of gold → capped at ₹2,50,000 at 85%", maxLoan(294118).amount === 250000);
ok("₹10,00,000 of gold → 75% = ₹7,50,000", maxLoan(1000000).amount === 750000 && maxLoan(1000000).ltv === 0.75);
ok("₹6,50,000 of gold → 80% capped at ₹5,00,000 (75% is less)", maxLoan(650000).amount === 500000);
ok("18 carat is valued at 18/22 of the 22 carat rate", goldValue(22, 18, 10000) === 180000);
const e = estimate([item({ grams: 20 }), item({ type: "coin", description: "Coin", grams: 10, karat: 24 })], 13000);
ok("estimate adds ornaments and coins", e.ornamentGrams === 20 && e.coinGrams === 10 && e.value === 260000 + Math.floor(10 * (24 / 22) * 13000));

console.log("What the customer may declare");
ok("a normal list is fine", checkItems([item()]).length === 0);
ok("empty list refused", checkItems([])[0].key === "err.gold_items_required");
ok("over 1 kg of ornaments refused (RBI)", checkItems([item({ grams: 600 }), item({ grams: 500 })]).some((p) => p.key === "err.gold_ornament_limit"));
ok("over 50 g of coins refused (RBI)", checkItems([item({ type: "coin", karat: 24, grams: 51 })]).some((p) => p.key === "err.gold_coin_limit"));
ok("24 carat ornament refused (bars/biscuits and 24K ornaments not taken)", checkItems([item({ karat: 24 })])[0].key === "err.gold_karat");
ok("weight required", checkItems([item({ grams: 0 })])[0].key === "err.gold_grams");

console.log("Customer flow");
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
const svc = await api.getService("sbi-gold");
ok("every bank has a gold loan service", (await api.listServices({ bankId: "hdfc" })).some((s) => s.gold));
ok("gold loan asks for KYC + proof of ownership (bill or declaration)", ["ovd-aadhaar", "pan", "photo", "gold-bill", "gold-decl"].every((id) => svc.documents.some((d) => d.id === id)) && svc.documents.find((d) => d.id === "gold-bill")!.group?.id === "goldown");
ok("the bank's gold rate is public for estimates", (await api.getGoldRate("sbi"))!.perGram === 13000);
const d = await api.startApplication("sbi-gold", "sbi-vjn");
ok("a gold application starts with an empty gold list", Array.isArray(d.gold) && d.gold.length === 0);
const other = await api.startApplication("sbi-savings", "sbi-vjn");
await rejects("gold list refused on a non-gold application", () => api.saveGoldItems(other.id, [item()]), "err.not_gold");
await rejects("1.2 kg of ornaments refused by the server", () => api.saveGoldItems(d.id, [item({ grams: 700 }), item({ grams: 500 })]), "err.gold_ornament_limit");
await rejects("24K ornament refused by the server", () => api.saveGoldItems(d.id, [item({ karat: 24 })]), "err.gold_karat");
await api.saveApplicationForm(d.id, FORM);
await api.uploadDocument(d.id, "ovd-aadhaar", file(PDF, "aadhaar.pdf"), undefined, ai("aadhaar"));
await api.uploadDocument(d.id, "pan", file(PNG, "pan.png"), undefined, ai("pan"));
await api.uploadDocument(d.id, "photo", file(PNG, "photo.png"), undefined, ai("photo"));
await api.uploadDocument(d.id, "gold-decl", file(PDF, "declaration.pdf"));
await rejects("cannot submit without listing the gold", () => api.submitApplication(d.id, FORM, true), "err.gold_items_required");
let a = await api.saveGoldItems(d.id, [item({ description: "Chain", grams: 25.5 }), item({ description: "Bangles", pieces: 2, grams: 30, karat: 20 })]);
ok("gold list saved", a.gold!.length === 2 && a.gold![0].grams === 25.5);
a = await api.submitApplication(d.id, FORM, true);
ok("submitted with gold", a.status === "submitted" && !!a.number);
await rejects("gold list locked after submit", () => api.saveGoldItems(d.id, [item()]), "err.app_locked", 409);

console.log("Branch: test the gold, then decide");
api.selectConsole("staff");
await api.staffLogin("clerk.sbi-vjn@qtech.in", "Clerk@1234");
await api.staffVerifyOtp("clerk.sbi-vjn@qtech.in", await lastCode());
await rejects("appraisal only once the review has started", () => api.recordAppraisal(d.id, { grossGrams: 55, netGrams: 55, karat: 22, deductions: "" }), "err.app_wrong_state");
await api.startReview(d.id);
for (const docId of ["ovd-aadhaar", "pan", "photo", "gold-decl"]) await api.setDocCheck(d.id, docId, "verified");
await rejects("cannot recommend approval before the gold is tested", () => api.forwardToManager(d.id, "approve", ""), "err.gold_appraisal_required");
await rejects("net weight cannot exceed gross", () => api.recordAppraisal(d.id, { grossGrams: 55, netGrams: 56, karat: 22, deductions: "" }), "err.appr_net");
await rejects("a deduction must be explained to the customer (RBI)", () => api.recordAppraisal(d.id, { grossGrams: 55.5, netGrams: 52, karat: 22, deductions: "" }), "err.appr_deductions");
let s = await api.recordAppraisal(d.id, { grossGrams: 55.5, netGrams: 52, karat: 22, deductions: "3.5 g of stones in the bangles not counted" });
ok("appraisal: value = 52 g × ₹13,000 = ₹6,76,000", s.appraisal!.value === 676000);
ok("appraisal: loan = 75% slab beats 80% capped at ₹5 lakh → ₹5,07,000", s.appraisal!.loan === 507000 && s.appraisal!.ltv === 0.75);
ok("appraisal records the clerk", s.appraisal!.by?.name.includes("Kavya"));
s = await api.forwardToManager(d.id, "approve", "Gold tested, KYC fine");
ok("forwarded after the test", s.status === "forwarded");
await api.staffLogout();
await api.staffLogin("manager.sbi-vjn@qtech.in", "Manager@1234");
await api.staffVerifyOtp("manager.sbi-vjn@qtech.in", await lastCode());
s = await api.decideApplication(d.id, "approve", "");
ok("manager approves", s.status === "approved");

console.log("What the customer sees");
const mine = await api.getApplication(d.id);
ok("customer sees the appraisal and the explained deduction", mine.appraisal?.loan === 507000 && mine.appraisal.deductions.includes("stones"));
ok("customer does not see who tested it", mine.appraisal?.by === undefined);

console.log("Gold rate");
await rejects("manager cannot change the gold rate", () => api.setGoldRate("sbi", 12000), "err.forbidden", 403);
api.selectConsole("admin");
await api.adminLogin("admin.sbi@qtech.in", "Admin@1234");
await api.adminVerifyOtp("admin.sbi@qtech.in", await lastCode());
await rejects("SBI admin cannot change HDFC's rate", () => api.setGoldRate("hdfc", 12000), "err.bank_not_found", 404);
await rejects("silly rate refused", () => api.setGoldRate("sbi", 5), "err.gold_rate_invalid");
const b = await api.setGoldRate("sbi", 12500);
ok("SBI admin sets SBI's rate", b.goldRate?.perGram === 12500 && (await api.getGoldRate("sbi"))!.perGram === 12500);
ok("rate change is in the audit log", (await api.listAuditLog()).some((x) => x.action === "bank.gold_rate" && x.detail?.to === 12500));
ok("the earlier appraisal keeps the rate of its day", (await api.getApplication(d.id)).appraisal?.rate === 13000);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
