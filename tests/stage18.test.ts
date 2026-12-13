// Stage 18: book for a family member, rescheduling, the learned wait time, and the second Aadhaar check.
// Run with: npx tsx tests/stage18.test.ts   (QT_BACKEND=pg for the real backend)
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
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const file = (b: Uint8Array, n: string) => new File([b], n);
const FORM = { fullName: "Demo Customer", guardianName: "Ramesh Kumar", dob: "1999-05-14", gender: "male" as const, address: "12, 4th Cross, Vijayanagar", district: "Bengaluru Urban", pincode: "560040", purpose: "Scholarship application" };
const ai = (expected: string, extra: object = {}) => ({ expected, verdict: "match", detected: expected, findings: [], engine: "ocr", ms: 1, checkedAt: Date.now(), ...(expected === "aadhaar" ? { masked: true } : {}), ...extra }) as any;

await api.listBanks();
const ymd = await bd.today();
const custId = await bd.userIdByEmail("customer@demo.com");

console.log("Book for a family member");
await api.login("customer@demo.com", "Demo@1234");
const myPhone = (await api.getProfile()).phone;
const dates = await api.getBookableDates("sbi-vjn");
const day = dates.find((d) => d > ymd)!;
const free = (await api.getAvailableSlots("sbi-savings", day, "sbi-vjn")).filter((s) => s.state === "free");
const base = { serviceId: "sbi-savings", branchId: "sbi-vjn", date: day, time: free[0].time };
await rejects("relation must be one of the list", () => api.bookSlot({ ...base, forPerson: { name: "Savitri Devi", relation: "friend" as any } }), "err.relation", 422);
await rejects("their name is needed", () => api.bookSlot({ ...base, forPerson: { name: " ", relation: "parent" } }), "err.name_required", 422);
await rejects("their phone must be 10 digits", () => api.bookSlot({ ...base, forPerson: { name: "Savitri Devi", relation: "parent", phone: "123" } }), "err.phone_invalid", 422);
let tok = await api.bookSlot({ ...base, priority: "senior", forPerson: { name: "Savitri Devi", relation: "parent", phone: "91234 56780" } });
ok("token is for the family member, with priority", tok.forPerson?.name === "Savitri Devi" && tok.forPerson.relation === "parent" && tok.priority === "senior");
ok("their phone is shown masked only", tok.forPerson?.phone === "+91 XXXXXX6780" && !JSON.stringify(tok).includes("9123456780"));
let box = await api.getDemoInbox();
ok("the family member gets the token by SMS on their own phone", box.some((m) => m.sms === "+91 XXXXXX6780" && m.text?.en.includes("booked Q-Tech token " + tok.number + " for you")));

console.log("Reschedule in one tap");
const moved = await api.rescheduleBooking({ date: day, time: free[1].time });
ok("moved to the new time, same token", moved.time === free[1].time && moved.number === tok.number && moved.forPerson?.name === "Savitri Devi");
box = await api.getDemoInbox();
ok("the account holder is told by SMS", box.some((m) => m.sms === "+91 XXXXXX" + myPhone.slice(-4) && m.text?.en.includes(`Token ${tok.number} moved to ${day} at ${free[1].time}`)));
ok("...and so is the family member", box.some((m) => m.sms === "+91 XXXXXX6780" && m.text?.en.includes("moved to")));
await api.cancelBooking();
await api.logout();

console.log("Counter sees who the token is for");
await bd.addBookings([{ id: "f1", userId: custId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-301", createdAt: 1, forPerson: { name: "Savitri Devi", relation: "parent", phone: "9123456780" } }]);
await seat(C1);
const e = (await api.getQueue()).find((x) => x.number === "S-301")!;
ok("the counter shows the family member's name, and who booked it", e.citizenName === "Savitri Devi" && e.bookedBy === "Demo Customer" && e.relation === "parent");
ok("their phone is not on the counter screen", !JSON.stringify(await api.getQueue()).includes("9123456780"));

console.log("Learned wait time");
const svc = (await api.listServices()).find((s) => s.id === "sbi-savings")!;
const now = Date.now();
const durations = [4, 5, 6, 6, 8, 30];
await bd.addBookings([
  ...durations.map((m, i) => ({ id: "h" + i, userId: "hist" + i, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "09:0" + i, number: "S-20" + i, createdAt: i,
    status: "served" as const, called: { counter: (i % 2) + 1, at: now - 50 * 60000 }, finishedAt: now - 50 * 60000 + m * 60000 })),
  { id: "w1", userId: "wa1", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "09:30", number: "S-311", createdAt: 11 },
  { id: "w2", userId: "wa2", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "09:45", number: "S-312", createdAt: 12 },
]);
await api.login("customer@demo.com", "Demo@1234");
tok = (await api.getMyToken())!;
const per = Math.round(((6 * 6 + 5 * svc.avgMinutes) / 11) * 10) / 10; // median of 4,5,6,6,8,30 is 6
ok("learns from the 6 recent visits (median 6 min, blended with the bank's figure)", tok.waitModel?.samples === 6 && tok.waitModel.perPerson === per);
ok("two counters served this service in the last hour", tok.waitModel?.counters === 2);
ok("estimate = people ahead x minutes each / counters", tok.peopleAhead === 2 && tok.estWaitMinutes === Math.round((2 * per) / 2));
await api.logout();

console.log("Second Aadhaar check, on the bank's computer");
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
const draft = await api.startApplication("sbi-savings", "sbi-vjn");
await rejects("an Aadhaar card given in another slot must be masked too", () => api.uploadDocument(draft.id, "ovd-nrega", file(PDF, "f.pdf"), undefined, ai("nrega", { detected: "aadhaar" })), "err.aadhaar_unmasked", 422);
await api.uploadDocument(draft.id, "ovd-aadhaar", file(JPG, "aadhaar-masked.jpg"), undefined, ai("aadhaar"));
await api.uploadDocument(draft.id, "photo", file(PNG, "photo.png"), undefined, ai("photo"));
await api.uploadDocument(draft.id, "form60", file(PDF, "form60.pdf"), undefined, ai("form60"));
const sub = await api.submitApplication(draft.id, FORM, true);
await api.logout();
await seat(C1);
await api.startReview(sub.id);
let sa = await api.reportMaskCheck(sub.id, "ovd-aadhaar", 0);
ok("no full number found: marked as checked, by whom", sa.files["ovd-aadhaar"].maskCheck?.ok === true && !!sa.files["ovd-aadhaar"].maskCheck?.by);
ok("the file can still be opened", (await api.getStaffDocumentFile(sub.id, "ovd-aadhaar")).size > 0);
sa = await api.reportMaskCheck(sub.id, "ovd-aadhaar", 1);
ok("full number found: file blocked and marked 'upload again'", sa.files["ovd-aadhaar"].blocked === true && sa.checks["ovd-aadhaar"]?.status === "rejected" && /Aadhaar/.test(sa.checks["ovd-aadhaar"]?.reason ?? ""));
await rejects("nobody at the bank can open it any more", () => api.getStaffDocumentFile(sub.id, "ovd-aadhaar"), "err.file_blocked", 410);
await api.setDocCheck(sub.id, "photo", "verified");
await api.setDocCheck(sub.id, "form60", "verified");
await api.sendBackToCitizen(sub.id, "");
await seat(MGR, "Manager@1234");
ok("blocking is in the audit log", (await api.listAuditLog({ action: "app." })).some((x) => x.action === ("app.aadhaar_blocked" as any)));
await api.login("customer@demo.com", "Demo@1234");
ok("the customer was told to upload it again", (await api.getDemoInbox()).some((m) => m.text?.en.includes("your Aadhaar file showed the full number")));
await rejects("the customer cannot open the deleted file either", () => api.getDocumentFile(sub.id, "ovd-aadhaar"), "err.file_blocked", 410);
const again = await api.uploadDocument(sub.id, "ovd-aadhaar", file(JPG, "aadhaar-masked.jpg"), undefined, ai("aadhaar"));
ok("uploading a masked copy again clears the block", !again.files["ovd-aadhaar"].blocked && !again.files["ovd-aadhaar"].maskCheck);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
