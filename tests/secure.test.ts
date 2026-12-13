// Run with: npx tsx tests/secure.test.ts   (real backend: QT_BACKEND=pg, see tests/run-pg.mjs)
// Stage 12, keeping documents safe: privacy notice, Aadhaar masking, encryption at rest,
// "who opened my documents", and the tamper-evident (hash-chained) audit log.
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
const { aadhaarBoxes, looksMasked } = await import("../src/lib/aadhaarMask.ts");
const PG = bd.mode === "pg";

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
async function rejects(name: string, fn: () => Promise<unknown>, key: string, code?: number) {
  try { await fn(); ok(name + " (should have thrown)", false); }
  catch (e) { ok(name + (e instanceof ApiError && e.key !== key ? ` [got ${e.key}]` : e instanceof ApiError ? "" : ` [got ${e}]`), e instanceof ApiError && e.key === key && (code === undefined || e.code === code)); }
}
const lastCode = async () => (await api.getDemoInbox()).find((m) => m.code)!.code!;
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const file = (b: Uint8Array, n: string) => new File([b], n);
const ai = (expected: string) => ({ expected, verdict: "match", detected: expected, findings: [], engine: "ocr", ms: 1, checkedAt: Date.now(), ...(expected === "aadhaar" ? { masked: true } : {}) }) as any;
const FORM = { fullName: "Demo Customer", guardianName: "Ramesh Kumar", dob: "1999-05-14", gender: "male" as const, address: "12, 4th Cross, Vijayanagar", district: "Bengaluru Urban", pincode: "560040", purpose: "Salary account" };
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

console.log("Finding the Aadhaar number to hide (on the device)");
const w = (text: string, x: number, y = 100) => ({ text, bbox: { x0: x, y0: y, x1: x + 40, y1: y + 20 } });
const r1 = aadhaarBoxes([w("DOB:", 0), w("1999", 50), w("2345", 100), w("6789", 150), w("0124", 200)]);
ok("'2345 6789 0124' after a year: first 8 digits covered, last 4 left", r1.numbers === 1 && r1.boxes.length === 2 && r1.boxes[0].x0 === 100 && r1.boxes[1].x1 === 190);
const r2 = aadhaarBoxes([w("234567890124", 0)]);
ok("written without spaces: two thirds of the word covered", r2.numbers === 1 && Math.round(r2.boxes[0].x1) === 27);
ok("OCR look-alikes (O for 0) still found", aadhaarBoxes([w("2345", 0), w("6789", 50), w("O124", 100)]).numbers === 1);
ok("a number that fails the checksum is not touched", aadhaarBoxes([w("2345", 0), w("6789", 50), w("0125", 100)]).numbers === 0);
ok("digits on different lines are not joined", aadhaarBoxes([w("2345", 0), w("6789", 50, 300), w("0124", 100, 300)]).numbers === 0);
ok("an already masked Aadhaar is recognised", looksMasked("Aadhaar No. XXXX XXXX 0124") && !looksMasked("2345 6789 0124"));

console.log("Customer applies");
await api.login("customer@demo.com", "Demo@1234");
await api.giveConsent();
const d = await api.startApplication("sbi-savings", "sbi-vjn");
await rejects("Aadhaar sent without hiding the number: refused", () => api.uploadDocument(d.id, "ovd-aadhaar", file(JPG, "a.jpg"), undefined, { ...ai("aadhaar"), masked: undefined }), "err.aadhaar_unmasked", 422);
await api.uploadDocument(d.id, "ovd-aadhaar", file(JPG, "aadhaar-masked.jpg"), undefined, ai("aadhaar"));
await api.uploadDocument(d.id, "pan", file(PNG, "pan.png"), undefined, ai("pan"));
await api.uploadDocument(d.id, "photo", file(JPG, "photo.jpg"), undefined, ai("photo"));
const sub = await api.submitApplication(d.id, FORM, true);
ok("submitted " + sub.number, sub.status === "submitted");
ok("customer gets the exact file back", same(await bytes(await api.getDocumentFile(d.id, "pan")), PNG));

if (PG) {
  console.log("Encryption at rest (real backend)");
  const rows = await bd.sql!("select doc_id, enc, data from qt.files where app_id = $1 order by doc_id", [d.id]);
  ok("all 3 files stored encrypted", rows.length === 3 && rows.every((r: any) => r.enc === true));
  const pan = rows.find((r: any) => r.doc_id === "pan");
  ok("the stored bytes are not the PNG (no PNG header, different length)", pan.data[0] !== 0x89 && pan.data.length !== PNG.length);
  const plain = await bd.sql!("select qt.unseal(data) p from qt.files where app_id = $1 and doc_id = 'pan'", [d.id]);
  ok("only the key in Vault turns them back into the original", same(new Uint8Array(plain[0].p), PNG));
  let wrong = "";
  try { await bd.sql!("select extensions.pgp_sym_decrypt_bytea(data, 'guessed-key') from qt.files where app_id = $1 and doc_id = 'pan'", [d.id]); } catch (e: any) { wrong = e.message; }
  ok("a wrong key cannot open them", /wrong key|corrupt/i.test(wrong));
  const key = await bd.sql!("select count(*)::int n from vault.secrets where name = 'qtech_file_key'");
  ok("the key lives in Vault (one key, made by the database)", key[0].n === 1);
  // A file stored before this stage (not encrypted) still opens.
  await bd.sql!("update qt.files set data = qt.unseal(data), enc = false where app_id = $1 and doc_id = 'photo'", [d.id]);
  ok("older, unencrypted files still open", same(await bytes(await api.getDocumentFile(d.id, "photo")), JPG));
  await bd.sql!("update qt.files set data = qt.seal(data), enc = true where not enc");
}

console.log("Who opened my documents");
ok("nobody yet", (await api.listDocumentViews(d.id)).length === 0);
await api.logout();
api.selectConsole("staff");
await api.staffLogin("clerk.sbi-vjn@qtech.in", "Clerk@1234");
const first = await api.staffVerifyOtp("clerk.sbi-vjn@qtech.in", await lastCode());
ok("first sign-in: no earlier one to show", first.lastLoginAt == null);
await api.staffLogout();
await api.staffLogin("clerk.sbi-vjn@qtech.in", "Clerk@1234");
const again = await api.staffVerifyOtp("clerk.sbi-vjn@qtech.in", await lastCode());
ok("next sign-in: tells when the last one was", typeof again.lastLoginAt === "number" && again.lastLoginAt > 0 && again.lastLoginAt <= Date.now());
ok("clerk sees the same file", same(await bytes(await api.getStaffDocumentFile(d.id, "pan")), PNG));
await api.getStaffDocumentFile(d.id, "pan");
await api.getStaffDocumentFile(d.id, "ovd-aadhaar");
await api.staffLogout();
await api.login("customer@demo.com", "Demo@1234");
const views = await api.listDocumentViews(d.id);
ok("2 entries: opening the same file again within 10 minutes is not a new one", views.length === 2);
ok("each says which role, which document and when", views.every((v) => v.role === "clerk" && v.at > 0) && new Set(views.map((v) => v.docId)).size === 2);
ok("...but never the staff member's name", views.every((v) => !("name" in v)));
await api.logout();
await api.register({ name: "Other Person", email: "other@demo.com", phone: "9123456781", password: "Other123x" });
await api.verifyRegisterOtp("other@demo.com", await lastCode());
await rejects("another customer cannot see this list", () => api.listDocumentViews(d.id), "err.app_not_found", 404);
await api.logout();

console.log("Tamper-evident log");
api.selectConsole("admin");
await api.adminLogin("admin.sbi@qtech.in", "Admin@1234");
await api.adminVerifyOtp("admin.sbi@qtech.in", await lastCode());
await rejects("a bank admin cannot run the whole-log check", () => api.verifyAuditLog(), "err.forbidden", 403);
const bankLog = await api.listAuditLog({ action: "doc." });
ok("bank admin sees the document views in the log", bankLog.length === 2 && bankLog.every((e) => e.action === "doc.view" && e.detail?.number === sub.number));
ok("every entry carries a 64-character fingerprint", bankLog.every((e) => /^[0-9a-f]{64}$/.test(e.hash ?? "")));
await api.adminLogout();
await api.adminLogin("super@qtech.in", "Super@1234");
await api.adminVerifyOtp("super@qtech.in", await lastCode());
const good = await api.verifyAuditLog();
ok(`intact log: all ${good.checked} entries check out`, good.ok && good.checked >= 5 && /^[0-9a-f]{64}$/.test(good.lastHash ?? ""));
const last = (await api.listAuditLog({}))[0];
ok("the check itself is logged, and the chain grows", last.action === "audit.verify");

if (PG) {
  let msg = "";
  try { await bd.sql!("update qt.audit set actor_name = 'Someone else' where action = 'doc.view'"); } catch (e: any) { msg = e.message; }
  ok("changing an entry is refused by the database", msg.includes("err.audit_locked"));
  msg = "";
  try { await bd.sql!("delete from qt.audit where action = 'doc.view'"); } catch (e: any) { msg = e.message; }
  ok("deleting an entry is refused by the database", msg.includes("err.audit_locked"));
  // Someone with full control of the database switches the guard off and edits an entry anyway.
  await bd.sql!("alter table qt.audit disable trigger audit_guard");
  await bd.sql!("update qt.audit set actor_name = 'Someone else' where id = (select min(id) from qt.audit where action = 'doc.view')");
  await bd.sql!("alter table qt.audit enable trigger audit_guard");
} else {
  // Offline demo: someone edits the saved log in the browser.
  const log = JSON.parse(store.get("qtech.audit")!);
  const i = log.findIndex((e: any) => e.action === "doc.view");
  log[i].actorName = "Someone else";
  store.set("qtech.audit", JSON.stringify(log));
}
const bad = await api.verifyAuditLog();
ok("an edited entry is caught: the chain breaks exactly there", !bad.ok && bad.brokenAt?.action === "doc.view" && bad.checked < good.checked);

console.log(`\n${pass} passed, ${fail} failed`);
await bd.close?.();
process.exit(fail ? 1 : 0);
