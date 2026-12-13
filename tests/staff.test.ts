// Run with: npx tsx tests/staff.test.ts
// Staff console (clerks + managers), checked at the data layer.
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
const inbox = () => api.getDemoInbox();
const lastCode = async () => (await inbox()).find((m) => m.code)!.code!;
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const file = (b: Uint8Array, n: string) => new File([b], n);
const FORM = { fullName: "Demo Customer", guardianName: "Ramesh Kumar", dob: "1999-05-14", gender: "male" as const, address: "12, 4th Cross, Vijayanagar", district: "Bengaluru Urban", pincode: "560040", purpose: "Scholarship application" };

async function staffIn(email: string, pw: string) {
  api.selectConsole("staff");
  await api.staffLogin(email, pw);
  return api.staffVerifyOtp(email, await lastCode());
}
async function adminIn() {
  api.selectConsole("admin");
  await api.adminLogin("admin.sbi@qtech.in", "Admin@1234");
  return api.adminVerifyOtp("admin.sbi@qtech.in", await lastCode());
}

console.log("Separate consoles");
api.selectConsole("staff");
await rejects("no session: staff function refused", () => api.getQueue(), "err.not_logged_in", 401);
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
await rejects("customer session does not open the staff console", () => api.listApplicationsForStaff(), "err.not_logged_in", 401);
await rejects("customer account cannot sign in as staff", () => api.staffLogin("customer@demo.com", "Demo@1234"), "err.invalid_credentials", 401);
await rejects("admin cannot sign in on the staff page", () => api.staffLogin("admin.sbi@qtech.in", "Admin@1234"), "err.invalid_credentials", 401);
await rejects("clerk cannot sign in on the admin page", () => api.adminLogin("clerk.sbi-vjn@qtech.in", "Clerk@1234"), "err.invalid_credentials", 401);
await rejects("staff OTP cannot be minted by the customer resend", () => api.resendOtp("clerk.sbi-vjn@qtech.in", "staff-login"), "err.forbidden");
await adminIn();
api.selectConsole("staff");
await rejects("an admin session does not count in the staff console", () => api.getQueue(), "err.not_logged_in", 401);
const clerk = await staffIn("clerk.sbi-vjn@qtech.in", "Clerk@1234");
ok("clerk signed in with password + OTP", clerk.user.role === "clerk" && clerk.realm === "staff");
ok("admin session untouched by the staff sign-in", api.getAdminSession()?.user.role === "admin");

console.log("Who may do what");
await rejects("clerk cannot edit services", () => api.updateServiceDetails("sbi-savings", {} as any), "err.forbidden", 403);
await rejects("clerk cannot read the audit log", () => api.listAuditLog(), "err.forbidden", 403);
await rejects("clerk cannot manage staff", () => api.listStaff(), "err.forbidden", 403);
await rejects("clerk cannot give final decisions", () => api.decideApplication("x", "approve", ""), "err.forbidden", 403);
await rejects("clerk cannot see the manager overview", () => api.getStaffOverview(), "err.forbidden", 403);

console.log("Staff accounts");
await api.staffLogout();
await staffIn("manager.sbi-vjn@qtech.in", "Manager@1234");
const staffList = await api.listStaff();
ok("branch manager sees only their branch staff (no passwords)", staffList.length === 3 && staffList.every((u) => u.branchId === "sbi-vjn") && !JSON.stringify(staffList).includes("passwordHash"));
await rejects("manager cannot create a manager", () => api.createStaff({ name: "New Mgr", email: "m2@qtech.in", phone: "9000000010", role: "manager", password: "Strong123" }), "err.forbidden", 403);
await rejects("weak password refused", () => api.createStaff({ name: "New Clerk", email: "c3@qtech.in", phone: "9000000011", role: "clerk", password: "short" }), "err.staff_password", 422);
await rejects("duplicate email refused", () => api.createStaff({ name: "Dup", email: "clerk.sbi-vjn@qtech.in", phone: "9000000012", role: "clerk", password: "Strong123" }), "err.staff_exists", 409);
const c3 = await api.createStaff({ name: "Neha P (Clerk)", email: "c3@qtech.in", phone: "9000000011", role: "clerk", password: "Strong123" });
ok("manager creates a clerk, always in their own branch", c3.role === "clerk" && !c3.disabled && c3.branchId === "sbi-vjn");
await rejects("manager cannot disable another manager", () => api.setStaffActive("u-admin-sbi", false), "err.forbidden", 403);
await rejects("nobody disables themselves", () => api.setStaffActive("u-mgr-sbi-vjn", false), "err.self_change", 409);
await api.resetStaffPassword(c3.id, "Newpass123");
ok("password reset", true);
await api.staffLogout();
await staffIn("c3@qtech.in", "Newpass123");
ok("new clerk signs in with the reset password", api.getStaffSession()?.user.email === "c3@qtech.in");
// manager disables the new clerk: her open session ends at once
const deskSess = store.get(bd.sessionKey("staff"))!;
store.delete(bd.sessionKey("staff")); // the clerk's tab stays open; the manager signs in on another computer
await staffIn("manager.sbi-vjn@qtech.in", "Manager@1234");
await api.setStaffActive(c3.id, false);
const mgrSess = store.get(bd.sessionKey("staff"))!;
store.set(bd.sessionKey("staff"), deskSess); // pretend the clerk's tab is still open
await rejects("disabled clerk's open session ends", () => api.getQueue(), "err.account_disabled", 401);
await rejects("disabled clerk cannot sign in", () => api.staffLogin("c3@qtech.in", "Newpass123"), "err.account_disabled", 403);
store.set(bd.sessionKey("staff"), mgrSess);
api.selectConsole("admin");
await rejects("bank admin must pick a branch for a manager", () => api.createStaff({ name: "Asha K (Manager)", email: "m2@qtech.in", phone: "9000000010", role: "manager", password: "Strong123" }), "err.branch_required", 422);
await rejects("...of their own bank", () => api.createStaff({ name: "Asha K (Manager)", email: "m2@qtech.in", phone: "9000000010", role: "manager", password: "Strong123", branchId: "hdfc-vjn" }), "err.branch_required", 422);
const m2 = await api.createStaff({ name: "Asha K (Manager)", email: "m2@qtech.in", phone: "9000000010", role: "manager", password: "Strong123", branchId: "sbi-jng" });
await rejects("bank admin cannot touch another bank's staff", () => api.setStaffActive("u-clerk-hdfc-vjn", false), "err.forbidden", 403);
ok("bank admin sees only their bank's staff", (await api.listStaff()).every((u) => u.bankId === "sbi"));
ok("bank admin creates a manager for one of their branches", m2.role === "manager" && m2.branchId === "sbi-jng");
await rejects("nobody changes their own account", () => api.setStaffActive("u-admin-sbi", false), "err.self_change", 409);

console.log("Counter queue");
const ymd = await bd.today();
const custId = await bd.userIdByEmail("customer@demo.com");
await bd.addBookings([
  { id: "b1", userId: custId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-001", createdAt: 1 },
  { id: "b2", userId: "someone", serviceId: "sbi-rekyc", branchId: "sbi-vjn", date: ymd, time: "10:15", number: "K-001", createdAt: 2 },
  { id: "b3", userId: "other", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:30", number: "S-002", createdAt: 3 },
  { id: "bx", userId: "other", serviceId: "hdfc-savings", branchId: "hdfc-vjn", date: ymd, time: "10:00", number: "S-001", createdAt: 4 },
]);
api.selectConsole("staff");
await api.staffLogout();
await staffIn("clerk.sbi-vjn@qtech.in", "Clerk@1234");
let q = await api.getQueue();
ok("only this branch's tokens (HDFC's token not shown)", !q.some((e) => e.id === "bx"));
ok("today's queue in time order", q.map((e) => e.number).join() === "S-001,K-001,S-002" && q.every((e) => e.state === "waiting"));
const e1 = await api.callNext({ counter: 2 });
ok("Call next takes the earliest token", e1.number === "S-001" && e1.state === "called" && e1.counter === 2);
ok("citizen is told which counter", (await inbox()).some((m) => m.text?.en.includes("Counter 2") && m.to === "customer@demo.com"));
await rejects("one token per counter at a time", () => api.callNext({ counter: 2 }), "err.counter_busy", 409);
const e2 = await api.callNext({ counter: 3, serviceId: "sbi-savings" });
ok("service filter respected", e2.number === "S-002");
await api.logout();
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
ok("citizen's token shows 'go to counter 2'", (await api.getMyToken())?.called?.counter === 2);
await api.staffLogout();
await staffIn("clerk2.sbi-vjn@qtech.in", "Clerk@1234");
await rejects("another clerk cannot close my token", () => api.finishToken("b1", "served"), "err.not_your_token", 403);
await api.staffLogout();
await staffIn("clerk.sbi-vjn@qtech.in", "Clerk@1234");
const s1 = await api.finishToken("b1", "served");
ok("served", s1.state === "served");
await api.finishToken("b3", "no_show");
q = await api.getQueue();
ok("no-show recorded", q.find((e) => e.id === "b3")?.state === "no_show");
ok("citizen's token is closed after being served", (await api.getMyToken()) === null);
await rejects("cannot close a token that was not called", () => api.finishToken("b2", "served"), "err.not_called", 409);
await api.callNext({ counter: 1 });
await api.finishToken("b2", "served");
await rejects("queue empty", () => api.callNext({ counter: 1 }), "err.queue_empty", 404);

console.log("Citizen applies");
const ai = (expected: string) => ({ expected, verdict: "match", detected: expected, findings: [], engine: "ocr", ms: 1, checkedAt: Date.now(), ...(expected === "aadhaar" ? { masked: true } : {}) }) as any;
const draft = await api.startApplication("sbi-savings", "sbi-vjn");
const addr = "form60";
await api.uploadDocument(draft.id, "ovd-nrega", file(PDF, "job-card.pdf"));
await api.uploadDocument(draft.id, "photo", file(PNG, "photo.png"), undefined, ai("photo"));
await api.uploadDocument(draft.id, addr, file(PDF, "form60.pdf"), undefined, ai("form60"));
const sub = await api.submitApplication(draft.id, FORM, true);

console.log("Clerk reviews");
const list = await api.listApplicationsForStaff({ status: "submitted" });
ok("new application in the clerk's inbox, with applicant contact", list.length === 1 && list[0].applicant.phone === "9876543210");
const blob = await api.getStaffDocumentFile(sub.id, "ovd-nrega");
ok("clerk can open the uploaded file", blob.size === PDF.length);
await rejects("checks only after starting the review", () => api.setDocCheck(sub.id, "ovd-nrega", "verified"), "err.app_wrong_state", 409);
let sa = await api.startReview(sub.id);
ok("review started, reviewer recorded", sa.status === "under_review" && sa.reviewer?.name === "Kavya R (Clerk, SBI Vijayanagar)");
await api.staffLogout();
await staffIn("clerk2.sbi-vjn@qtech.in", "Clerk@1234");
await rejects("second clerk cannot take it over", () => api.startReview(sub.id), "err.review_taken", 409);
await rejects("second clerk cannot change checks", () => api.setDocCheck(sub.id, "ovd-nrega", "verified"), "err.not_reviewer", 409);
await api.staffLogout();
await staffIn("clerk.sbi-vjn@qtech.in", "Clerk@1234");
await rejects("rejecting needs a reason", () => api.setDocCheck(sub.id, "photo", "rejected", "bad"), "err.reason_required", 422);
await rejects("cannot forward with unchecked documents", () => api.forwardToManager(sub.id, "approve", ""), "err.checks_pending", 422);
await api.setDocCheck(sub.id, "ovd-nrega", "verified");
await api.setDocCheck(sub.id, addr, "verified");
sa = await api.setDocCheck(sub.id, "photo", "rejected", "Photo is blurry, face not visible");
ok("per-document results stored with who and when", sa.checks["photo"].status === "rejected" && sa.checks["photo"].by === "Kavya R (Clerk, SBI Vijayanagar)");
await rejects("cannot recommend approval with a rejected document", () => api.forwardToManager(sub.id, "approve", ""), "err.cannot_recommend_approve", 422);
sa = await api.sendBackToCitizen(sub.id, "Please upload a clear recent photo.");
ok("sent back: action needed", sa.status === "action_required");
ok("citizen notified", (await inbox()).some((m) => m.text?.en.includes("need to be uploaded again")));

console.log("Citizen fixes only what was rejected");
let mine = await api.getApplication(sub.id);
ok("citizen sees the reason and the clerk's message", mine.checks["photo"].reason === "Photo is blurry, face not visible" && mine.citizenMessage === "Please upload a clear recent photo.");
ok("citizen does NOT see who reviewed it", !mine.reviewer && !mine.checks["photo"].by);
await rejects("verified documents stay locked", () => api.uploadDocument(sub.id, "ovd-nrega", file(PDF, "x.pdf")), "err.app_locked", 409);
await rejects("cannot resubmit before fixing", () => api.resubmitApplication(sub.id), "err.rejected_left", 422);
await api.uploadDocument(sub.id, "photo", file(PNG, "clear-photo.png"), undefined, ai("photo"));
mine = await api.resubmitApplication(sub.id);
ok("resubmitted: back in the office queue", mine.status === "submitted" && mine.history.at(-1)?.resubmitted === true);
ok("verified documents stay verified, new photo pending", mine.checks["ovd-nrega"].status === "verified" && mine.checks["photo"].status === "pending");

console.log("Forward, manager decides (four-eyes)");
sa = await api.startReview(sub.id);
await api.setDocCheck(sub.id, "photo", "verified");
await rejects("recommending rejection needs a reason", () => api.forwardToManager(sub.id, "reject", ""), "err.reason_required", 422);
sa = await api.forwardToManager(sub.id, "approve", "All documents match.");
ok("forwarded with recommendation", sa.status === "forwarded" && sa.recommendation?.decision === "approve");
await api.staffLogout();
await staffIn("manager.sbi-vjn@qtech.in", "Manager@1234");
ok("manager overview counts it", (await api.getStaffOverview()).awaitingDecision === 1);
// a manager who reviewed it themselves may not decide it
let saved: any;
await bd.patchApp(sub.id, (a) => { saved = a.reviewer; a.reviewer = { id: "u-mgr-sbi-vjn", name: "Suresh M (Manager, SBI Vijayanagar)" }; });
await rejects("nobody approves their own review", () => api.decideApplication(sub.id, "approve", ""), "err.own_work", 403);
await bd.patchApp(sub.id, (a) => { a.reviewer = saved; });
await rejects("returning to the clerk needs a note", () => api.returnToClerk(sub.id, ""), "err.reason_required", 422);
sa = await api.returnToClerk(sub.id, "Check the PIN code against the ration card.");
ok("returned to the same clerk", sa.status === "under_review" && sa.reviewer?.name === "Kavya R (Clerk, SBI Vijayanagar)");
await api.logout();
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
mine = await api.getApplication(sub.id);
ok("internal office note is hidden from the citizen", !JSON.stringify(mine).includes("PIN code against"));
const tr = await api.trackApplication(sub.number!, "9876543210");
ok("...and from public tracking", !JSON.stringify(tr).includes("PIN code against"));
await api.staffLogout();
await staffIn("clerk.sbi-vjn@qtech.in", "Clerk@1234");
await api.forwardToManager(sub.id, "approve", "PIN checked, matches.");
await api.staffLogout();
await staffIn("manager.sbi-vjn@qtech.in", "Manager@1234");
await rejects("rejecting needs a reason", () => api.decideApplication(sub.id, "reject", ""), "err.reason_required", 422);
sa = await api.decideApplication(sub.id, "approve", "Certificate can be collected at the counter.");
ok("approved by the manager", sa.status === "approved" && sa.decision?.by.name === "Suresh M (Manager, SBI Vijayanagar)");
await rejects("cannot decide twice", () => api.decideApplication(sub.id, "reject", "Changed my mind"), "err.app_wrong_state", 409);
ok("citizen notified of approval", (await inbox()).some((m) => m.text?.en.includes("APPROVED")));
mine = await api.getApplication(sub.id);
ok("citizen sees the decision note, not the manager's identity", mine.status === "approved" && mine.decision?.note.includes("collected") && mine.decision?.by.name === "");
ok("overview: approved today", (await api.getStaffOverview()).approvedToday === 1);

console.log("Branch manager: own branch only; services belong to the bank admin");
await rejects("branch manager cannot edit the bank's services", () => api.adminGetService("sbi-savings"), "err.forbidden", 403);
const log = await api.listAuditLog();
ok("branch audit log holds only this branch's entries", log.length > 0 && log.every((e) => e.branchId === "sbi-vjn"));
const has = (a: string) => log.some((e) => e.action === a);
ok("audit: queue actions", ["queue.call", "queue.serve", "queue.no_show"].every(has));
ok("audit: review actions", ["app.review_start", "app.doc_verify", "app.doc_reject", "app.send_back", "app.forward", "app.return", "app.approve"].every(has));
ok("audit: citizen submit + resubmit", has("app.submit") && has("app.resubmit"));
ok("audit: staff accounts", ["staff.create", "staff.disable", "staff.reset"].every(has));
ok("audit: rejection reason recorded", log.some((e) => e.action === "app.doc_reject" && e.detail?.reason === "Photo is blurry, face not visible"));
ok("audit: no passwords or codes", !JSON.stringify(log).includes("Newpass123") && !JSON.stringify(log).includes("Strong123"));

console.log("Another bank's staff see nothing of it");
await api.staffLogout();
await staffIn("clerk.hdfc-vjn@qtech.in", "Clerk@1234");
ok("HDFC clerk's inbox does not contain SBI's application", (await api.listApplicationsForStaff()).length === 0);
await rejects("HDFC clerk cannot open SBI's application", () => api.getApplicationForStaff(sub.id), "err.app_not_found", 404);
await rejects("HDFC clerk cannot read SBI's files", () => api.getStaffDocumentFile(sub.id, "ovd-nrega"), "err.app_not_found", 404);
ok("HDFC clerk's counter shows only HDFC's token", (await api.getQueue()).map((e) => e.id).join() === "bx");
await rejects("HDFC clerk cannot close SBI's token", () => api.finishToken("b2", "served"), "err.not_called", 409);
await api.staffLogout();
await staffIn("clerk.sbi-jng@qtech.in", "Clerk@1234");
ok("even another SBI branch does not see Vijayanagar's application", (await api.listApplicationsForStaff()).length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
