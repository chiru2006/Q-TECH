// Run with: npx tsx tests/api.test.ts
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
  catch (e) { ok(name, e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const lastCode = async () => (await api.getDemoInbox())[0].code;

console.log("Registration + OTP");
await rejects("weak password rejected", () => api.register({ name: "Asha", email: "asha@x.com", phone: "9000000001", password: "abc" }), "err.password_weak", 422);
await rejects("bad phone rejected", () => api.register({ name: "Asha", email: "asha@x.com", phone: "123", password: "Abcdef12" }), "err.phone_invalid", 422);
await rejects("bad email rejected", () => api.register({ name: "Asha", email: "nope", phone: "9000000001", password: "Abcdef12" }), "err.email_invalid", 422);
await api.register({ name: "Asha", email: "asha@x.com", phone: "9000000001", password: "Abcdef12" });
await rejects("login blocked before verification", () => api.login("asha@x.com", "Abcdef12"), "err.not_verified", 403);
const real = await lastCode();
const wrong = real === "111111" ? "222222" : "111111";
await rejects("random wrong OTP rejected", () => api.verifyRegisterOtp("asha@x.com", wrong), "err.otp_wrong", 400);
await rejects("non-6-digit OTP rejected", () => api.verifyRegisterOtp("asha@x.com", "12"), "err.otp_format", 422);
await rejects("resend blocked inside 30s", () => api.resendOtp("asha@x.com", "register"), "err.otp_wait", 429);
await rejects("2nd wrong attempt", () => api.verifyRegisterOtp("asha@x.com", wrong), "err.otp_wrong");
await rejects("3rd wrong attempt locks OTP", () => api.verifyRegisterOtp("asha@x.com", wrong), "err.otp_locked", 429);
await rejects("correct code still refused once locked", () => api.verifyRegisterOtp("asha@x.com", real), "err.otp_locked", 429);

// Expiry: move the stored OTP into the past, then request a fresh one
await bd.expireOtp("asha@x.com", "register");
await rejects("expired OTP rejected", () => api.verifyRegisterOtp("asha@x.com", real), "err.otp_expired", 400);
await api.resendOtp("asha@x.com", "register");
const sess = await api.verifyRegisterOtp("asha@x.com", await lastCode());
ok("correct OTP verifies and logs in", sess.user.email === "asha@x.com");
ok("registered user is always a customer", sess.user.role === "customer");

console.log("Login, lockout, session");
await api.logout();
ok("session cleared after logout", api.getSession() === null);
await rejects("wrong password rejected", () => api.login("asha@x.com", "Wrong1234"), "err.invalid_credentials", 401);
for (let i = 0; i < 3; i++) await rejects("failed attempt " + (i + 2), () => api.login("asha@x.com", "Wrong1234"), "err.invalid_credentials");
await rejects("5th failure locks the account", () => api.login("asha@x.com", "Wrong1234"), "err.locked", 429);
await rejects("correct password refused while locked", () => api.login("asha@x.com", "Abcdef12"), "err.locked", 429);
const demo = await api.login("customer@demo.com", "Demo@1234");
ok("seeded demo customer can log in", demo.user.role === "customer");

console.log("Roles and tokens");
const tok = await api.getMyToken();
ok("new/demo customer has NO token before booking", tok === null);
await api.logout();
await rejects("getMyToken needs login (401)", () => api.getMyToken(), "err.not_logged_in", 401);
// Plant a staff account directly in storage: it must never sign in on the customer site
await bd.addUser({ id: "u-admin", email: "admin@demo.com", role: "admin", password: "Demo@1234", name: "A" });
await rejects("admin account cannot log in on customer site", () => api.login("admin@demo.com", "Demo@1234"), "err.invalid_credentials", 401);
await api.login("customer@demo.com", "Demo@1234");
await bd.fakeCustomerSessionAs("u-admin");
await rejects("admin session gets 403 on customer-only call", () => api.getMyToken(), "err.forbidden", 403);

console.log("Password reset + profile");
await api.logout();
await api.requestPasswordReset("customer@demo.com");
const resetReal = await lastCode();
const resetWrong = resetReal === "000000" ? "999999" : "000000";
await rejects("reset with wrong code rejected", () => api.resetPassword("customer@demo.com", resetWrong, "NewPass123"), "err.otp_wrong");
await api.resetPassword("customer@demo.com", resetReal, "NewPass123");
await rejects("old password no longer works", () => api.login("customer@demo.com", "Demo@1234"), "err.invalid_credentials");
await api.login("customer@demo.com", "NewPass123");
const u = await api.updateProfile({ name: "Chiranth K", phone: "9111111111" });
ok("profile update saved", u.name === "Chiranth K" && api.getSession()!.user.phone === "9111111111");
await rejects("profile rejects bad phone", () => api.updateProfile({ name: "X Y", phone: "12" }), "err.phone_invalid", 422);

console.log("Banks, branches, services");
await bd.wipe();
const banks = await api.listBanks();
ok("6 banks: SBI, PNB, Canara, HDFC, ICICI, Axis", banks.map((b) => b.short).join() === "SBI,PNB,Canara,HDFC,ICICI,Axis");
ok("every bank has 2 branches", (await Promise.all(banks.map((b) => api.listBranches(b.id)))).every((x) => x.length === 2));
const all3 = await api.listServices();
ok("6 services per bank (36)", all3.length === 36);
ok("filter by bank", (await api.listServices({ bankId: "hdfc" })).length === 6);
ok("search by bank name", (await api.listServices({ q: "ICICI" })).every((x) => x.bankId === "icici") && (await api.listServices({ q: "ICICI" })).length === 6);
ok("search by Hindi name", (await api.listServices({ q: "शिक्षा ऋण" })).length === 6);
ok("search by Kannada name", (await api.listServices({ q: "ಗೃಹ ಸಾಲ" })).length === 6);
ok("filter by category", (await api.listServices({ department: "Loans" })).length === 24);
ok("no-match search is empty", (await api.listServices({ q: "zzzz" })).length === 0);
await rejects("unknown service is 404", () => api.getService("nope"), "err.service_not_found", 404);
const inc = await api.getService("sbi-savings");
ok("savings account: RBI officially valid documents as one 'any one of' group", inc.documents.filter((d) => d.group?.id === "ovd").length === 6);
ok("savings account: PAN or Form 60", inc.documents.filter((d) => d.group?.id === "pan60").map((d) => d.id).join() === "pan,form60");
ok("PAN is AI-checked strictly, photo too", inc.documents.find((d) => d.id === "pan")?.ai?.mode === "strict" && inc.documents.find((d) => d.id === "photo")?.ai?.kind === "photo");
ok("HDFC personal loan: 2 salary slips + 3 months statement (from HDFC's page)", (await api.getService("hdfc-personal")).documents.some((d) => d.name.en === "Salary slips (latest 2)") && (await api.getService("hdfc-personal")).documents.some((d) => d.name.en === "Bank statement (last 3 months)"));
ok("every doc has all 3 languages", all3.every((x) => x.documents.every((d) => d.name.en && d.name.hi && d.name.kn && d.instructions.en && d.instructions.hi && d.instructions.kn)));

console.log("Booking (per branch)");
const regLogin = async (email: string) => {
  await api.logout();
  await api.register({ name: "User " + email[0], email, phone: "9000000002", password: "Abcdef12" });
  return api.verifyRegisterOtp(email, await lastCode());
};
const SV = "sbi-savings", BR = "sbi-vjn", BR2 = "sbi-jng";
await rejects("booking needs login (401)", () => api.bookSlot({ serviceId: SV, branchId: BR, date: "2030-01-01", time: "10:00" }), "err.not_logged_in", 401);
await api.login("customer@demo.com", "Demo@1234");
const dates = await api.getBookableDates();
ok("7 bookable dates, no Sundays", dates.length === 7 && dates.every((d) => new Date(d + "T00:00:00").getDay() !== 0));
const day = dates[dates.length - 1];
const slots = await api.getAvailableSlots(SV, day, BR);
ok("24 slots, all free on a fresh day", slots.length === 24 && slots.every((x) => x.state === "free"));
ok("no slot during lunch (13:00-14:00)", !slots.some((x) => x.time >= "13:00" && x.time < "14:00"));
ok("new customer has no token", (await api.getMyToken()) === null);
await rejects("branch of another bank refused", () => api.bookSlot({ serviceId: SV, branchId: "hdfc-vjn", date: day, time: "10:00" }), "err.branch_invalid", 422);
await rejects("bad time rejected", () => api.bookSlot({ serviceId: SV, branchId: BR, date: day, time: "10:07" }), "err.slot_invalid", 422);
await rejects("bad date rejected", () => api.bookSlot({ serviceId: SV, branchId: BR, date: "2020-01-01", time: "10:00" }), "err.date_invalid", 422);
await rejects("unknown service rejected", () => api.bookSlot({ serviceId: "nope", branchId: BR, date: day, time: "10:00" }), "err.service_not_found", 404);
const tA = await api.bookSlot({ serviceId: SV, branchId: BR, date: day, time: "10:00" });
ok("token number is S-001", tA.number === "S-001");
ok("token shows bank and branch", tA.bank.en === "State Bank of India" && tA.branch.en === "Vijayanagar");
ok("token has QR payload and 0 people ahead", tA.qr.startsWith("QTECH|S-001|") && tA.peopleAhead === 0 && tA.estWaitMinutes === 0);
ok("getMyToken returns it", (await api.getMyToken())?.number === "S-001");
await rejects("2nd active booking refused", () => api.bookSlot({ serviceId: "sbi-rekyc", branchId: BR, date: day, time: "11:00" }), "err.already_booked", 409);
ok("own slot is shown as mine", (await api.getAvailableSlots(SV, day, BR)).find((x) => x.time === "10:00")!.state === "mine");

const uB = await regLogin("bee@x.com");
ok("customer B sees NO token (not A's)", (await api.getMyToken()) === null);
ok("A's slot is taken for B", (await api.getAvailableSlots(SV, day, BR)).find((x) => x.time === "10:00")!.state === "taken");
await rejects("B cannot take A's slot", () => api.bookSlot({ serviceId: SV, branchId: BR, date: day, time: "10:00" }), "err.slot_taken", 409);
ok("same time is free at ANOTHER branch", (await api.getAvailableSlots(SV, day, BR2)).find((x) => x.time === "10:00")!.state === "free");
ok("same time is free for ANOTHER service", (await api.getAvailableSlots("sbi-rekyc", day, BR)).find((x) => x.time === "10:00")!.state === "free");
const tB = await api.bookSlot({ serviceId: SV, branchId: BR, date: day, time: "10:30" });
ok("B gets S-002 with 1 person ahead and 20 min wait", tB.number === "S-002" && tB.peopleAhead === 1 && tB.estWaitMinutes === 20);

console.log("Reschedule and cancel");
await rejects("reschedule into a taken slot refused", () => api.rescheduleBooking({ date: day, time: "10:00" }), "err.slot_taken", 409);
const tB2 = await api.rescheduleBooking({ date: day, time: "09:00" }).catch((e) => e);
ok("reschedule to an invalid time refused", tB2 instanceof ApiError && tB2.key === "err.slot_invalid");
const tB3 = await api.rescheduleBooking({ date: day, time: "11:00" });
ok("reschedule keeps the token number on the same day", tB3.number === "S-002" && tB3.time === "11:00" && tB3.peopleAhead === 1);
const otherDay = dates[dates.length - 2];
const tB4 = await api.rescheduleBooking({ date: otherDay, time: "10:00" });
ok("reschedule to a new day issues a new number", tB4.date === otherDay && tB4.number === "S-001" && tB4.peopleAhead === 0);
await api.cancelBooking();
ok("cancel removes the token", (await api.getMyToken()) === null);
await rejects("cancel with no booking is 404", () => api.cancelBooking(), "err.no_booking", 404);
ok("cancelled slot is free again", (await api.getAvailableSlots(SV, otherDay, BR)).find((x) => x.time === "10:00")!.state === "free");
const tB5 = await api.bookSlot({ serviceId: SV, branchId: BR, date: otherDay, time: "10:00" });
ok("numbers never repeat after cancel (S-002)", tB5.number === "S-002");
await api.cancelBooking();

await api.logout();
await api.login("customer@demo.com", "Demo@1234");
ok("A still has own token after B's changes", (await api.getMyToken())?.number === "S-001");

console.log("Booking: roles, inactive service/bank, expiry");
await bd.fakeCustomerSessionAs("u-admin");
await rejects("admin session cannot book (403)", () => api.bookSlot({ serviceId: SV, branchId: BR, date: day, time: "12:00" }), "err.forbidden", 403);
await rejects("admin session cannot list slots (403)", () => api.getAvailableSlots(SV, day, BR), "err.forbidden", 403);
await rejects("admin session cannot cancel (403)", () => api.cancelBooking(), "err.forbidden", 403);
await api.logout();
await api.login("customer@demo.com", "Demo@1234");
await api.cancelBooking();
await bd.setServiceActive(SV, false);
ok("inactive service is hidden from the list", (await api.listServices({ bankId: "sbi" })).length === 5);
await rejects("inactive service cannot be booked", () => api.bookSlot({ serviceId: SV, branchId: BR, date: day, time: "12:00" }), "err.service_inactive", 409);
await rejects("inactive service is 404 for public lookup", () => api.getService(SV), "err.service_not_found", 404);
await bd.setServiceActive(SV, true);
await bd.setBankActive("pnb", false);
ok("inactive bank and its services are hidden", !(await api.listBanks()).some((b) => b.id === "pnb") && (await api.listServices({ bankId: "pnb" })).length === 0);
await bd.setBankActive("pnb", true);
const me = api.getSession()!.user.id;
await bd.addBooking({ id: "old", userId: me, serviceId: SV, branchId: BR, date: "2020-01-01", time: "10:00", number: "S-099" });
ok("a booking from a past day expires (no token)", (await api.getMyToken()) === null);

console.log("Fresh browser (regression: demo account must exist without prior register/login)");
await bd.wipe();
await api.requestPasswordReset("customer@demo.com");
ok("forgot-password works for demo customer on a fresh browser", (await api.getDemoInbox()).length === 1);

console.log("Dev reset");
await rejects("resetDemoData blocked without dev=1", () => api.resetDemoData(), "err.forbidden", 403);
(globalThis as any).location.search = "?dev=1";
if (bd.mode === "mock") {
  await api.resetDemoData();
  ok("resetDemoData works with dev=1", store.size === 0 || [...store.keys()].every((k) => k === "qtech.dataVersion"));
} else await rejects("the shared database can never be wiped from a browser", () => api.resetDemoData(), "err.forbidden", 403);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
