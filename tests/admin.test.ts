// Run with: npx tsx tests/admin.test.ts
// Admin console rules, checked at the data layer (not the screen).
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
type RequiredDoc = import("../src/lib/types.ts").RequiredDoc;

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string, code?: number) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : ""), e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const lastCode = async () => (await api.getDemoInbox())[0].code;
const wrongOf = (c: string) => (c === "111111" ? "222222" : "111111");
const ADMIN = "admin.sbi@qtech.in", PW = "Admin@1234";
const L = (en: string) => ({ en, hi: "", kn: "" });
const input = (over: Record<string, unknown> = {}) => ({
  prefix: "R", name: L("Residence Certificate"), department: L("Revenue Department"),
  description: L("Proof of where you live, for official use."), fee: 25, processingDays: 7, avgMinutes: 10, ...over,
}) as any;

async function adminIn() {
  await api.adminLogin(ADMIN, PW);
  return api.adminVerifyOtp(ADMIN, await lastCode());
}

console.log("Separation from customers");
await rejects("no session: admin function refused", () => api.adminListServices(), "err.not_logged_in", 401);
await api.login("customer@demo.com", "Demo@1234");
await rejects("customer session cannot list admin services", () => api.adminListServices(), "err.not_logged_in", 401);
await rejects("customer session cannot create a service", () => api.createService(input()), "err.not_logged_in", 401);
await rejects("customer session cannot read the audit log", () => api.listAuditLog(), "err.not_logged_in", 401);
await rejects("customer cannot log in on the admin page", () => api.adminLogin("customer@demo.com", "Demo@1234"), "err.invalid_credentials", 401);
await api.logout();
await rejects("admin cannot log in on the customer page", () => api.login(ADMIN, PW), "err.invalid_credentials", 401);
await rejects("admin email has no customer password reset", () => api.requestPasswordReset(ADMIN), "err.no_account", 404);
await rejects("customer OTP resend cannot mint admin codes", () => api.resendOtp(ADMIN, "admin-login"), "err.forbidden", 400);

console.log("Admin login: password, then OTP");
await rejects("wrong password", () => api.adminLogin(ADMIN, "Wrong1234"), "err.invalid_credentials", 401);
await rejects("unknown email gets the same message", () => api.adminLogin("nobody@qtech.in", PW), "err.invalid_credentials", 401);
await rejects("resend refused before the password step", () => api.adminResendOtp(ADMIN), "err.login_again", 400);
await rejects("OTP refused before the password step", () => api.adminVerifyOtp(ADMIN, "123456"), "err.login_again", 400);
const ch = await api.adminLogin(ADMIN, PW);
ok("right password sends an OTP, no session yet", ch.email === ADMIN && api.getAdminSession() === null);
const code1 = await lastCode();
await rejects("resend blocked inside 30 s", () => api.adminResendOtp(ADMIN), "err.otp_wait", 429);
await rejects("wrong code 1", () => api.adminVerifyOtp(ADMIN, wrongOf(code1)), "err.otp_wrong", 400);
await rejects("wrong code 2", () => api.adminVerifyOtp(ADMIN, wrongOf(code1)), "err.otp_wrong", 400);
await rejects("3rd wrong code throws the login away", () => api.adminVerifyOtp(ADMIN, wrongOf(code1)), "err.admin_otp_locked", 429);
await rejects("even the right code is refused now", () => api.adminVerifyOtp(ADMIN, code1), "err.login_again", 400);
const sess = await adminIn();
ok("password + OTP gives an admin session", sess.user.role === "admin" && sess.realm === "admin");
ok("customer session is NOT created by admin login", api.getSession() === null);

console.log("Lockout");
await api.adminLogout();
for (let i = 0; i < 4; i++) await rejects("failed admin password " + (i + 1), () => api.adminLogin(ADMIN, "Wrong1234"), "err.invalid_credentials");
await rejects("5th failure locks the admin account", () => api.adminLogin(ADMIN, "Wrong1234"), "err.locked", 429);
await rejects("right password refused while locked", () => api.adminLogin(ADMIN, PW), "err.locked", 429);
await bd.unlockStaff(ADMIN); // 5 minutes pass
await adminIn();
ok("can log in again after the lock ends", api.getAdminSession() !== null);

console.log("Idle timeout");
await bd.expireConsoleSession("admin");
ok("expired session reads as logged out", api.getAdminSession() === null);
await rejects("expired session refused by the data layer", () => api.adminListServices(), "err.session_expired", 401);
await adminIn();
const before = bd.consoleExpiresAt("admin");
await new Promise((r) => setTimeout(r, 5));
await api.adminListServices();
ok("each admin call extends the idle timer", bd.consoleExpiresAt("admin") > before);

console.log("Services");
const rows = await api.adminListServices();
ok("SBI admin sees only SBI's 6 services", rows.length === 6 && rows.every((r) => r.bankId === "sbi"));
await rejects("SBI admin cannot open HDFC's service", () => api.adminGetService("hdfc-savings"), "err.service_not_found", 404);
await rejects("SBI admin cannot change HDFC's documents", () => api.updateServiceDocuments("hdfc-savings", [], 1), "err.service_not_found", 404);
await rejects("name required", () => api.createService(input({ name: L("") })), "err.svc_name_required", 422);
await rejects("duplicate name refused", () => api.createService(input({ name: L("savings account opening") })), "err.svc_name_taken", 409);
await rejects("bad prefix refused", () => api.createService(input({ prefix: "R1" })), "err.svc_prefix_invalid", 422);
await rejects("prefix already used refused", () => api.createService(input({ prefix: "s" })), "err.svc_prefix_taken", 409);
await rejects("negative fee refused", () => api.createService(input({ fee: -5 })), "err.svc_fee_invalid", 422);
await rejects("0 processing days refused", () => api.createService(input({ processingDays: 0 })), "err.svc_days_invalid", 422);
await rejects("short description refused", () => api.createService(input({ description: L("short") })), "err.svc_desc_required", 422);
const svc = await api.createService(input({ prefix: "r" }));
ok("new service is a draft (inactive), prefix upper-cased", svc.active === false && svc.prefix === "R" && svc.docVersion === 0);
ok("draft is hidden from customers", !(await api.listServices()).some((s) => s.id === svc.id));
await rejects("draft cannot be opened by customers", () => api.getService(svc.id), "err.service_not_found", 404);

await rejects("draft cannot be activated before a document list is published", () => api.setServiceActive(svc.id, true), "err.svc_no_docs", 409);

console.log("Required documents");
const doc = (name: string, over: Partial<RequiredDoc> = {}): RequiredDoc =>
  ({ id: "", name: L(name), instructions: L("Clear copy."), mandatory: true, types: ["pdf", "jpg"], maxMb: 5, ...over }) as RequiredDoc;
const grp = { id: "g-addr", label: { en: "Address proof", hi: "पते का प्रमाण", kn: "ವಿಳಾಸ ಪುರಾವೆ" } };
await rejects("document needs a name", () => api.updateServiceDocuments(svc.id, [doc("")], 0), "err.doc_name_required", 422);
await rejects("document needs a file type", () => api.updateServiceDocuments(svc.id, [doc("Aadhaar card", { types: [] })], 0), "err.doc_types_required", 422);
await rejects("odd size refused", () => api.updateServiceDocuments(svc.id, [doc("Aadhaar card", { maxMb: 7 })], 0), "err.doc_size_invalid", 422);
await rejects("duplicate document refused", () => api.updateServiceDocuments(svc.id, [doc("Aadhaar card"), doc("aadhaar card")], 0), "err.doc_duplicate", 422);
await rejects("'any one of' with one choice refused", () => api.updateServiceDocuments(svc.id, [doc("Ration card", { group: grp })], 0), "err.group_too_small", 422);
await rejects("'any one of' with mixed mandatory refused", () => api.updateServiceDocuments(svc.id, [doc("Ration card", { group: grp }), doc("Voter ID", { group: grp, mandatory: false })], 0), "err.group_mixed", 422);
const v1 = await api.updateServiceDocuments(svc.id, [
  doc("Aadhaar card"),
  doc("Ration card", { group: grp }),
  doc("Voter ID", { group: grp }),
  doc("PAN card", { mandatory: false }),
], 0);
ok("first publish = version 1, ids assigned", v1.docVersion === 1 && v1.documents.every((d) => d.id.length > 3));
ok("group kept with its translations", v1.documents[1].group?.label.hi === "पते का प्रमाण");
await rejects("stale version refused (someone else published)", () => api.updateServiceDocuments(svc.id, [doc("Aadhaar card")], 0), "err.version_conflict", 409);
const same = await api.updateServiceDocuments(svc.id, v1.documents, 1);
ok("publishing with no change keeps the version", same.docVersion === 1);
const v2 = await api.updateServiceDocuments(svc.id, [...v1.documents.slice(0, 3), doc("Passport")], 1);
ok("real change = version 2", v2.docVersion === 2);
ok("existing document ids kept across versions", v2.documents[0].id === v1.documents[0].id);

console.log("Activate, customers see exactly the admin's list");
await api.setServiceActive(svc.id, true);
const pub = await api.getService(svc.id);
ok("customer sees the active service", (await api.listServices()).some((s) => s.id === svc.id));
ok("customer sees exactly the admin's documents", pub.documents.map((d) => d.name.en).join("|") === "Aadhaar card|Ration card|Voter ID|Passport");
await api.updateServiceDetails(svc.id, input({ prefix: "R", fee: 40 }));
ok("details update shows to customers", (await api.getService(svc.id)).fee === 40);
await rejects("details update still validated", () => api.updateServiceDetails(svc.id, input({ prefix: "H" })), "err.svc_prefix_taken", 409);

console.log("Deactivate and delete");
await api.login("customer@demo.com", "Demo@1234");
const date = (await api.getBookableDates()).at(-1)!;
await api.bookSlot({ serviceId: svc.id, branchId: "sbi-vjn", date, time: "10:00" });
await api.setServiceActive(svc.id, false);
ok("deactivated service hidden from customers", !(await api.listServices()).some((s) => s.id === svc.id));
ok("existing booking is kept after deactivation", (await api.getMyToken())?.serviceId === svc.id);
await rejects("new bookings refused on an inactive service", () => api.getService(svc.id), "err.service_not_found", 404);
await rejects("used service cannot be deleted", () => api.deleteService(svc.id), "err.service_in_use", 409);
await api.cancelBooking();
await api.logout();
const temp = await api.createService(input({ prefix: "T", name: L("Temporary Test Service") }));
await api.updateServiceDocuments(temp.id, [], 0);
await api.setServiceActive(temp.id, true);
ok("an empty list can be published (service needs no documents)", (await api.getService(temp.id)).documents.length === 0);
await api.deleteService(temp.id);
ok("never-used service can be deleted", !(await api.adminListServices()).some((s) => s.id === temp.id));

console.log("Audit log");
const log = await api.listAuditLog();
const has = (a: string) => log.some((e) => e.action === a);
ok("logins recorded", has("auth.login"));
ok("failed logins on SBI's admin account recorded", log.some((e) => e.action === "auth.login_failed" && e.actorEmail === ADMIN));
ok("bank admin does NOT see attempts with unknown emails (not their bank)", !log.some((e) => e.actorEmail === "nobody@qtech.in"));
ok("lockout recorded", has("auth.locked"));
ok("too many wrong codes recorded", has("auth.otp_failed"));
ok("idle timeout recorded", has("auth.timeout"));
ok("create / update / docs / activate / deactivate / delete recorded",
  ["service.create", "service.update", "service.docs", "service.activate", "service.deactivate", "service.delete"].every(has));
const docsEntry = log.find((e) => e.action === "service.docs" && e.detail?.to === 2)!;
ok("document change says what changed", docsEntry.detail?.removed === "PAN card" && docsEntry.detail?.added === "Passport");
ok("audit entries are newest first", log[0].at >= log[log.length - 1].at);
ok("no password or OTP code stored in the log", !JSON.stringify(log).includes(PW) && !/"\d{6}"/.test(JSON.stringify(log)));
ok("search works", (await api.listAuditLog({ q: "residence" })).every((e) => e.targetName?.en === "Residence Certificate"));
await api.adminLogout();
await rejects("logged-out admin cannot read the log", () => api.listAuditLog(), "err.not_logged_in", 401);

console.log("Platform super-admin");
await api.adminLogin("super@qtech.in", "Super@1234");
await api.adminVerifyOtp("super@qtech.in", await lastCode());
ok("super-admin sees every bank's services", (await api.adminListServices()).length >= 30);
await rejects("super-admin must say which bank a new service is for", () => api.createService(input({ prefix: "Z", name: L("Locker rental") })), "err.bank_required", 422);
const locker = await api.createService(input({ prefix: "L", name: L("Locker rental") }), "hdfc");
ok("super-admin creates a service for HDFC", locker.bankId === "hdfc");
const slog = await api.listAuditLog();
ok("super-admin sees unknown-email attempts and every bank", slog.some((e) => e.actorEmail === "nobody@qtech.in") && slog.some((e) => e.bankId === "sbi") && slog.some((e) => e.bankId === "hdfc"));
await api.setBankActive("axis", false);
ok("super-admin can switch a bank off", !(await api.listBanks()).some((b) => b.id === "axis"));
await api.setBankActive("axis", true);
await api.adminLogout();
await api.adminLogin(ADMIN, PW);
await api.adminVerifyOtp(ADMIN, await lastCode());
await rejects("a bank admin cannot switch banks off", () => api.setBankActive("hdfc", false), "err.forbidden", 403);
const nb = await api.createBranch("hdfc", { name: L("Malleshwaram"), address: L("Demo address, Malleshwaram") });
ok("bank admin's new branch always goes to their own bank", nb.bankId === "sbi");

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
