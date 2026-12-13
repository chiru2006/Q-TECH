// Run with: npx tsx tests/apps.test.ts
// Citizen applications + uploads, checked at the data layer.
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
const { uploadProgress } = await import("../src/lib/requirements.ts");

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string, code?: number) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : e instanceof ApiError ? "" : ` [got ${e}]`), e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const lastCode = async () => (await api.getDemoInbox())[0].code;

// Real file headers. Only the content decides the type, not the name.
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const file = (bytes: Uint8Array, name: string, type = "") => new File([bytes], name, { type });

const FORM = {
  fullName: "Demo Customer", guardianName: "Ramesh Kumar", dob: "1999-05-14", gender: "male" as const,
  address: "12, 4th Cross, Vijayanagar", district: "Bengaluru Urban", pincode: "560040", purpose: "Scholarship application",
};

const SV = "sbi-savings", BR = "sbi-vjn";
const N = "ovd-nrega"; // a document with no AI check, used for the plain file rules
/** What the on-device AI check (docAi.ts) hands to uploadDocument. */
const ai = (expected: string, verdict: "match" | "mismatch" | "unreadable" = "match", detected?: string) =>
  ({ expected, verdict, detected: detected ?? (verdict === "match" ? expected : "unknown"), findings: [], engine: "ocr", ms: 400, checkedAt: Date.now(), ...(expected === "aadhaar" ? { masked: true } : {}), ...(verdict === "match" && expected === "pan" ? { number: "XXXXXX234F", nameMatch: true } : {}) }) as any;

console.log("Who can apply");
await rejects("not logged in", () => api.startApplication(SV, BR), "err.not_logged_in", 401);
await api.login("customer@demo.com", "Demo@1234");
await rejects("unknown service", () => api.startApplication("s-nope", BR), "err.service_not_found", 404);
await rejects("branch of another bank", () => api.startApplication(SV, "hdfc-vjn"), "err.branch_invalid", 422);

console.log("Draft");
const d1 = await api.startApplication(SV, BR);
ok("draft created, no number yet, name pre-filled", d1.status === "draft" && d1.number === null && d1.form.fullName === "Demo Customer");
ok("draft knows its bank and branch", d1.bankName.en === "State Bank of India" && d1.branchName.en === "Vijayanagar");
ok("draft holds the bank's current list", d1.documents.length === 10 && d1.docVersion === 1);
ok("asking again returns the same draft", (await api.startApplication(SV, BR)).id === d1.id);
const saved = await api.saveApplicationForm(d1.id, { ...FORM, pincode: "56" });
ok("partial form can be saved as a draft", saved.form.pincode === "56");

console.log("Privacy notice before the first upload");
ok("not agreed yet", (await api.getConsent()) === null);
await rejects("upload before agreeing is refused", () => api.uploadDocument(d1.id, N, new File([PDF], "n.pdf")), "err.consent_needed", 428);
const c1 = await api.giveConsent();
ok("agreeing is recorded with the notice version and time", c1.version === 1 && c1.at > 0);
ok("agreeing twice keeps the first answer", (await api.giveConsent()).at === c1.at && (await api.getConsent())?.at === c1.at);

console.log("Uploads: checked by content, type and size");
await rejects("submit with nothing uploaded", () => api.submitApplication(d1.id, FORM, true), "err.docs_missing");
await rejects("wrong file type (.docx)", () => api.uploadDocument(d1.id, N, file(PDF, "card.docx")), "err.file_type", 422);
await rejects("PDF not allowed for the photo", () => api.uploadDocument(d1.id, "photo", file(PDF, "photo.pdf"), undefined, ai("photo")), "err.file_type", 422);
await rejects("renamed file (PNG pretending to be a PDF)", () => api.uploadDocument(d1.id, N, file(PNG, "card.pdf")), "err.file_corrupt", 422);
await rejects("empty file", () => api.uploadDocument(d1.id, N, file(new Uint8Array(0), "a.pdf")), "err.file_empty", 422);
const big = new Uint8Array(5 * 1024 * 1024 + 1); big.set(PDF.slice(0, 5));
await rejects("file over the size limit (5 MB)", () => api.uploadDocument(d1.id, N, file(big, "big.pdf")), "err.file_too_big", 422);
await rejects("document not on the list", () => api.uploadDocument(d1.id, "nope", file(PDF, "x.pdf")), "err.doc_not_found", 404);
await rejects("Aadhaar with the number not hidden = refused", () => api.uploadDocument(d1.id, "ovd-aadhaar", file(JPG, "aadhaar.jpg"), undefined, { ...ai("aadhaar"), masked: false }), "err.aadhaar_unmasked", 422);
const am = await api.uploadDocument(d1.id, "ovd-aadhaar", file(JPG, "aadhaar-masked.jpg"), undefined, ai("aadhaar"));
ok("Aadhaar hidden on the device: accepted, and marked as masked", am.files["ovd-aadhaar"]?.ai?.masked === true);
await api.removeDocument(d1.id, "ovd-aadhaar");
let pct: number[] = [];
let a = await api.uploadDocument(d1.id, N, file(PDF, "Job card.PDF"), (p) => pct.push(p));
ok("valid PDF stored", a.files[N]?.kind === "pdf" && a.files[N].size === PDF.length);
ok("progress reaches 100%", pct.at(-1) === 100);

console.log("AI check: strict documents");
await rejects("PAN slot: no AI result = refused", () => api.uploadDocument(d1.id, "pan", file(PNG, "pan.png")), "err.ai_missing", 422);
await rejects("PAN slot: Aadhaar card uploaded = refused", () => api.uploadDocument(d1.id, "pan", file(PNG, "pan.png"), undefined, ai("pan", "mismatch", "aadhaar")), "err.ai_mismatch", 422);
await rejects("PAN slot: no PAN could be read = refused", () => api.uploadDocument(d1.id, "pan", file(PNG, "pan.png"), undefined, ai("pan", "unreadable")), "err.ai_unreadable", 422);
await rejects("PAN slot: a result for another kind does not count", () => api.uploadDocument(d1.id, "pan", file(PNG, "pan.png"), undefined, ai("aadhaar")), "err.ai_missing", 422);
a = await api.uploadDocument(d1.id, "pan", file(PNG, "pan.png"), undefined, ai("pan"));
ok("PAN slot: real PAN accepted, AI result stored with masked number", a.files.pan?.ai?.verdict === "match" && a.files.pan.ai.number === "XXXXXX234F");
await rejects("photo slot: a document instead of a photo = refused", () => api.uploadDocument(d1.id, "photo", file(JPG, "me.jpg"), undefined, ai("photo", "mismatch", "pan")), "err.ai_mismatch", 422);
a = await api.uploadDocument(d1.id, "photo", file(JPG, "me.jpeg"), undefined, ai("photo"));
ok("valid JPG photo stored", a.files.photo?.mime === "image/jpeg");
a = await api.uploadDocument(d1.id, "photo", file(PNG, "me2.png"), undefined, ai("photo"));
ok("replace = upload again", a.files.photo?.name === "me2.png" && a.files.photo.kind === "png");
a = await api.setDocumentRotation(d1.id, "photo", 270);
ok("rotation saved for the clerk", a.files.photo.rotation === 270);
await rejects("PDFs are not rotated", () => api.setDocumentRotation(d1.id, N, 90), "err.doc_not_found");
const blob = await api.getDocumentFile(d1.id, N);
ok("file can be read back byte-for-byte", new Uint8Array(await blob.arrayBuffer()).every((b, i) => b === PDF[i]) && blob.type === "application/pdf");

console.log("AI check: advisory documents + 'any one of' groups");
await rejects("second document of the same group refused", () => api.uploadDocument(d1.id, "form60", file(PDF, "form60.pdf"), undefined, ai("form60")), "err.group_has_file", 409);
await api.removeDocument(d1.id, "pan");
a = await api.uploadDocument(d1.id, "form60", file(PDF, "form60.pdf"), undefined, ai("form60", "unreadable"));
ok("advisory: accepted even if the AI is not sure, and flagged for the clerk", !!a.files.form60 && a.files.form60.ai?.verdict === "unreadable" && !a.files.pan);
await rejects("removed file is really gone", () => api.getDocumentFile(d1.id, "pan"), "err.doc_not_found");
a = await api.uploadDocument(d1.id, "utility", file(PDF, "bill.pdf"));
ok("advisory without an AI result is still accepted", !!a.files.utility && !a.files.utility.ai);
await api.removeDocument(d1.id, "utility");
const p = uploadProgress(a.documents, a.files);
ok("progress: 3 of 3 required (ID, PAN/Form 60, photo), optional bill not needed", p.mandatory === 3 && p.mandatoryDone === 3 && p.ready);

console.log("Other people cannot see it");
await api.logout();
await api.register({ name: "Second Person", email: "second@demo.com", phone: "9123456780", password: "Second123" });
await api.verifyRegisterOtp("second@demo.com", await lastCode());
await rejects("other citizen cannot open it", () => api.getApplication(d1.id), "err.app_not_found", 404);
await rejects("other citizen cannot read its files", () => api.getDocumentFile(d1.id, N), "err.app_not_found", 404);
await rejects("other citizen cannot upload into it", () => api.uploadDocument(d1.id, "photo", file(PNG, "x.png"), undefined, ai("photo")), "err.app_not_found", 404);
ok("other citizen's list is empty", (await api.listMyApplications()).length === 0);
// second person starts a Re-KYC draft (used later for the list-change test)
await api.giveConsent();
const dl = await api.startApplication("sbi-rekyc", BR);
await api.uploadDocument(dl.id, "photo", file(PNG, "photo.png"), undefined, ai("photo"));
await api.uploadDocument(dl.id, N, file(PDF, "job-card.pdf"));
await api.logout();

console.log("Submit");
await api.login("customer@demo.com", "Demo@1234");
await rejects("invalid PIN code refused, field named", () => api.submitApplication(d1.id, { ...FORM, pincode: "012345" }, true), "err.app_pincode", 422);
await rejects("future date of birth refused", () => api.submitApplication(d1.id, { ...FORM, dob: "2099-01-01" }, true), "err.app_dob", 422);
await rejects("declaration must be ticked", () => api.submitApplication(d1.id, FORM, false), "err.declaration", 422);
a = await api.submitApplication(d1.id, FORM, true);
ok("submitted with an official number", a.status === "submitted" && /^QT-\d{4}-000001$/.test(a.number ?? ""));
ok("every uploaded document waits for the clerk", Object.values(a.checks).every((c) => c.status === "pending") && Object.keys(a.checks).length === 3);
ok("history records the submission", a.history.at(-1)?.status === "submitted");
await rejects("submitted: cannot upload", () => api.uploadDocument(d1.id, "utility", file(PDF, "s.pdf")), "err.app_locked", 409);
await rejects("submitted: cannot delete a file", () => api.removeDocument(d1.id, N), "err.app_locked", 409);
await rejects("submitted: cannot edit the form", () => api.saveApplicationForm(d1.id, FORM), "err.app_locked", 409);
await rejects("one open application per service", () => api.startApplication(SV, BR), "err.app_active", 409);

console.log("Bank changes the lists: drafts follow, submitted ones stay frozen");
await api.adminLogin("admin.sbi@qtech.in", "Admin@1234");
await api.adminVerifyOtp("admin.sbi@qtech.in", await lastCode());
const inc = await api.adminGetService(SV);
await api.updateServiceDocuments(SV, inc.documents.filter((d) => d.id !== "photo"), inc.docVersion);
const dlSvc = await api.adminGetService("sbi-rekyc");
await api.updateServiceDocuments("sbi-rekyc", dlSvc.documents.filter((d) => d.id !== "photo"), dlSvc.docVersion);
a = await api.getApplication(d1.id);
ok("submitted application keeps its original list (photo still there)", a.docVersion === 1 && a.documents.some((d) => d.id === "photo") && !!a.files.photo);
await rejects("admin cannot delete a service that has applications", () => api.deleteService(SV), "err.service_in_use", 409);
await api.adminLogout();
await api.logout();
await api.login("second@demo.com", "Second123");
await api.giveConsent();
const dl2 = await api.getApplication(dl.id);
ok("draft moved to the new list version", dl2.docVersion === 2 && !dl2.documents.some((d) => d.id === "photo"));
ok("upload for the removed document dropped, the other kept", !dl2.files.photo && !!dl2.files[N]);
ok("citizen is told what was removed", (dl2.listNotice?.removed ?? []).length === 1);
await api.discardDraft(dl.id);
ok("draft discarded", (await api.listMyApplications()).length === 0);
await rejects("its files are gone too", () => api.getDocumentFile(dl.id, N), "err.app_not_found");
await api.logout();

console.log("Public tracking: number + registered mobile");
const num = a.number!;
await rejects("bad number format", () => api.trackApplication("12345", "9876543210"), "err.track_format", 422);
await rejects("wrong mobile looks like 'not found'", () => api.trackApplication(num, "9123456780"), "err.track_not_found", 404);
await rejects("unknown number", () => api.trackApplication("QT-2026-999999", "9876543210"), "err.track_not_found", 404);
const tr = await api.trackApplication(num.toLowerCase(), "9876543210");
ok("right number + mobile shows the status, bank and branch", tr.status === "submitted" && tr.number === num && tr.bankName.en === "State Bank of India");
ok("tracking shows no personal details or files", !("form" in tr) && !("files" in tr) && !JSON.stringify(tr).includes("4th Cross"));

console.log("Withdraw, re-apply");
await api.login("customer@demo.com", "Demo@1234");
a = await api.withdrawApplication(d1.id);
ok("withdrawn while not yet reviewed", a.status === "withdrawn");
await rejects("cannot withdraw twice", () => api.withdrawApplication(d1.id), "err.app_cannot_withdraw", 409);
const again = await api.startApplication(SV, BR);
ok("can apply again after withdrawing (new draft, current list)", again.id !== d1.id && again.docVersion === 2);

console.log("Re-upload only what the clerk rejected");
await api.discardDraft(again.id); // one open application per service: put the old one back in play
await bd.patchApp(d1.id, (w) => {
  w.status = "action_required"; w.checks[N] = { status: "rejected", reason: "Blurry" }; w.checks.photo = { status: "verified" }; w.checks.form60 = { status: "verified" };
});
a = await api.uploadDocument(d1.id, N, file(PDF, "job-card-clear.pdf"));
ok("rejected document can be re-uploaded, goes back to pending", a.files[N].name === "job-card-clear.pdf" && a.checks[N].status === "pending");
await rejects("documents that were not rejected stay locked", () => api.uploadDocument(d1.id, "photo", file(PNG, "p.png"), undefined, ai("photo")), "err.app_locked", 409);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close();
process.exit(fail ? 1 : 0);
