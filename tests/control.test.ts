// Run with: npx tsx tests/control.test.ts
// Admin control: feature switches, branch hours and holidays, reports and export.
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

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string, code?: number) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : e instanceof ApiError ? "" : ` [got ${e}]`), e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const lastCode = async () => (await api.getDemoInbox()).find((m) => m.code)!.code!;
const admin = async (email: string, pw = "Admin@1234") => { api.selectConsole("admin"); await api.adminLogin(email, pw); await api.adminVerifyOtp(email, await lastCode()); };
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
const BR = "sbi-vjn";

console.log("Default hours");
let dates = await api.getBookableDates(BR);
let slots = await api.getAvailableSlots("sbi-savings", dates[1], BR);
ok("default: 24 fifteen-minute slots, 10:00 to 16:45, none in the 13:00 break", slots.length === 24 && slots[0].time === "10:00" && slots.at(-1)!.time === "16:45" && !slots.some((s) => s.time.startsWith("13")));
ok("default: no Sundays", dates.every((d) => new Date(d + "T12:00").getDay() !== 0));

console.log("Branch hours (bank admin)");
await admin("admin.sbi@qtech.in");
const H = { open: "09:00", close: "12:00", breakFrom: "", breakTo: "", slotMinutes: 30, closedDays: [0, 6] };
await rejects("closing before opening refused", () => api.updateBranchHours(BR, { ...H, close: "09:30" }), "err.hours_range");
await rejects("break outside opening hours refused", () => api.updateBranchHours(BR, { ...H, breakFrom: "08:00", breakTo: "09:30" }), "err.hours_break");
await rejects("odd slot length refused", () => api.updateBranchHours(BR, { ...H, slotMinutes: 7 }), "err.hours_slot");
await rejects("closed all seven days refused", () => api.updateBranchHours(BR, { ...H, closedDays: [0, 1, 2, 3, 4, 5, 6] }), "err.hours_days");
await rejects("another bank's branch is not found", () => api.updateBranchHours("hdfc-vjn", H), "err.branch_invalid", 404);
const br = await api.updateBranchHours(BR, H);
ok("hours saved", br.hours?.open === "09:00" && br.hours.slotMinutes === 30);
dates = await api.getBookableDates(BR);
slots = await api.getAvailableSlots("sbi-savings", dates[0], BR);
ok("customers now see 6 half-hour slots from 09:00", slots.length === 6 && slots[0].time === "09:00" && slots[1].time === "09:30");
ok("Saturdays and Sundays are gone", dates.every((d) => ![0, 6].includes(new Date(d + "T12:00").getDay())));
ok("the other branch keeps its own hours", (await api.getAvailableSlots("sbi-savings", (await api.getBookableDates("sbi-jng"))[1], "sbi-jng")).length === 24);
await rejects("a time outside the new hours cannot be booked", () => api.bookSlot({ serviceId: "sbi-savings", branchId: BR, date: dates[1], time: "15:00" }), "err.slot_invalid");

console.log("Holidays");
const day = dates[2];
const tk = await api.bookSlot({ serviceId: "sbi-savings", branchId: BR, date: day, time: "09:30" });
await rejects("holiday in the past refused", () => api.addHoliday(BR, "2020-01-01", "Old"), "err.holiday_date");
await rejects("holiday needs a name", () => api.addHoliday(BR, day, ""), "err.holiday_name");
const r = await api.addHoliday(BR, day, "Local festival");
ok("holiday added; the one token on that day is cancelled", r.cancelled === 1 && r.branch.hours!.holidays[0].name === "Local festival");
ok("the customer's token is gone", (await api.getMyToken()) === null);
ok("the customer was told why", (await api.getDemoInbox()).some((m) => m.text?.en?.includes(tk.number) && m.text.en.includes("Local festival")));
ok("that day can no longer be booked", !(await api.getBookableDates(BR)).includes(day));
await rejects("same holiday twice refused", () => api.addHoliday(BR, day, "Again"), "err.holiday_exists", 409);
await api.removeHoliday(BR, day);
ok("removing the holiday opens the day again", (await api.getBookableDates(BR)).includes(day));

console.log("Feature switches");
await rejects("SBI admin cannot switch HDFC's features", () => api.setBankFeature("hdfc", "booking", false), "err.bank_not_found", 404);
await api.setBankFeature("sbi", "booking", false);
await rejects("booking off: slots refused", () => api.getAvailableSlots("sbi-savings", dates[0], BR), "err.feature_off.booking", 409);
await rejects("booking off: booking refused", () => api.bookSlot({ serviceId: "sbi-savings", branchId: BR, date: dates[0], time: "09:00" }), "err.feature_off.booking", 409);
ok("booking still works at another bank", (await api.getAvailableSlots("hdfc-savings", (await api.getBookableDates("hdfc-vjn"))[1], "hdfc-vjn")).length === 24);
await api.setBankFeature("sbi", "booking", true);
await api.setBankFeature("sbi", "apply", false);
await rejects("apply off: new applications refused", () => api.startApplication("sbi-savings", BR), "err.feature_off.apply", 409);
await api.setBankFeature("sbi", "apply", true);
await api.setBankFeature("sbi", "gold", false);
ok("gold off: gold loan hidden from customers", !(await api.listServices({ bankId: "sbi" })).some((s) => s.gold) && (await api.listServices({ bankId: "hdfc" })).some((s) => s.gold));
await rejects("gold off: the service cannot be opened", () => api.getService("sbi-gold"), "err.service_not_found", 404);
await api.setBankFeature("sbi", "gold", true);
const app = await api.startApplication("sbi-savings", BR);
await rejects("AI check on: a PAN upload without a check result is refused", () => api.uploadDocument(app.id, "pan", new File([PNG], "pan.png")), "err.ai_missing");
await api.setBankFeature("sbi", "aiCheck", false);
const up = await api.uploadDocument(app.id, "pan", new File([PNG], "pan.png"));
ok("AI check off: the file is accepted with no check result, for the clerk to check", !!up.files["pan"] && up.files["pan"].ai === undefined);
await api.setBankFeature("sbi", "aiCheck", true);
ok("switches are in the audit log", (await api.listAuditLog({ action: "bank.feature" })).length === 8);
ok("public bank list carries the switches", (await api.listBanks()).find((b) => b.id === "sbi")!.features?.aiCheck === true);

console.log("Reports and export");
const rep = await api.getReport(7);
ok("report covers 7 days ending today", rep.days.length === 7 && rep.tokens.length === 7 && rep.apps.length === 7);
ok("30-day report", (await api.getReport(30)).days.length === 30);
const rows = await api.exportRows("tokens");
ok("token export: header + the cancelled SBI token, no other bank", rows[0][0] === "Date" && rows.length === 2 && rows[1][2] === tk.number && rows[1][6] === "cancelled");
ok("audit export has rows and no emails", (await api.exportRows("audit")).length > 5 && !(await api.exportRows("audit")).flat().some((c) => c.includes("@")));
ok("exports are audit-logged", (await api.listAuditLog({ action: "report.export" })).length >= 2);
await api.adminLogout();
await admin("admin.hdfc@qtech.in");
ok("HDFC admin's export has no SBI tokens", (await api.exportRows("tokens")).length === 1);
api.selectConsole("staff");
await api.staffLogin("clerk.sbi-vjn@qtech.in", "Clerk@1234");
await api.staffVerifyOtp("clerk.sbi-vjn@qtech.in", await lastCode());
await rejects("clerks cannot see reports", () => api.getReport(7), "err.forbidden", 403);
await rejects("clerks cannot export", () => api.exportRows("tokens"), "err.forbidden", 403);
await rejects("clerks cannot change hours", () => api.updateBranchHours(BR, H), "err.forbidden", 403);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
