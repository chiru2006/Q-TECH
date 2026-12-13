// Staff side in a real browser: citizen, clerk, manager and admin in separate tabs.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { makeSpecimens } from "./specimens.mjs";
const BASE = "http://localhost:4173/";
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log(c ? "  PASS" : "  FAIL", n); };
mkdirSync("tests/shots", { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const errors = [];
const watch = (p, who) => {
  p.on("pageerror", (e) => errors.push(who + " pageerror: " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push(who + " console: " + m.text()); });
};
const cit = await ctx.newPage(); watch(cit, "citizen");
const clerk = await ctx.newPage(); watch(clerk, "clerk");
const mgr = await ctx.newPage(); watch(mgr, "manager");
const adm = await ctx.newPage(); watch(adm, "admin");
const shot = (p, n, full = true) => p.screenshot({ path: `tests/shots/${n}.png`, fullPage: full });
const main = (p) => p.locator("main").innerText();

const S = await makeSpecimens(ctx);

async function code(p, purposeNot = "") {
  return p.evaluate(() => JSON.parse(localStorage.getItem("qtech.inbox")).find((m) => m.code).code);
}
async function consoleLogin(p, path, email, pw, heading) {
  await p.goto(BASE + "#/" + path);
  await p.getByRole("heading", { name: heading }).waitFor();
  await p.getByLabel("Official email").fill(email);
  await p.getByLabel("Password", { exact: true }).fill(pw);
  await p.getByRole("button", { name: "Continue" }).click();
  await p.getByLabel("Verification code").waitFor();
  await p.getByLabel("Verification code").fill(await code(p));
  await p.getByRole("button", { name: "Verify and sign in" }).click();
}
async function pick(card, button, file) {
  const [ch] = await Promise.all([card.page().waitForEvent("filechooser"), card.getByRole("button", { name: button }).click()]);
  await ch.setFiles(file);
  await agreeIfAsked(card.page());
}
/** The privacy notice is asked once, before the first upload. */
async function agreeIfAsked(p) {
  const yes = p.getByTestId("consent-yes");
  if (await yes.waitFor({ timeout: 2500 }).then(() => true, () => false)) await yes.click();
}

console.log("Citizen applies (and has a token for today)");
await cit.goto(BASE + "#/login");
await cit.getByLabel("Email").fill("customer@demo.com");
await cit.getByLabel("Password", { exact: true }).fill("Demo@1234");
await cit.getByRole("button", { name: "Log in" }).click();
await cit.locator("header nav").getByRole("button", { name: "Home" }).waitFor();
ok("laptop top menu has Home (after sign-in)", true);
await cit.waitForFunction(() => location.hash === "#/");
await cit.locator("header nav").getByRole("button", { name: "Services" }).click();
await cit.locator("header nav").getByRole("button", { name: "Home" }).click();
await cit.waitForFunction(() => location.hash === "#/");
ok("Home link goes home", true);
// today's tokens (booking for later today may not exist when this runs late, so place them directly)
await cit.evaluate(() => {
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const me = JSON.parse(localStorage.getItem("qtech.users")).find((u) => u.email === "customer@demo.com").id;
  localStorage.setItem("qtech.bookings", JSON.stringify([
    { id: "b1", userId: me, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-001", status: "booked", createdAt: 1 },
    { id: "b2", userId: "walk-in", serviceId: "sbi-rekyc", branchId: "sbi-vjn", date: ymd, time: "10:15", number: "K-001", status: "booked", createdAt: 2 },
    { id: "b3", userId: "walk-in-2", serviceId: "hdfc-savings", branchId: "hdfc-vjn", date: ymd, time: "10:00", number: "S-001", status: "booked", createdAt: 3 },
    { id: "b4", userId: "walk-in-3", serviceId: "sbi-savings", branchId: "sbi-jng", date: ymd, time: "10:00", number: "S-001", status: "booked", createdAt: 4 },
  ]));
});
await cit.goto(BASE + "#/apply?service=sbi-savings&branch=sbi-vjn");
await cit.getByRole("heading", { name: "Applicant details" }).waitFor();
await cit.getByLabel("Father / mother / guardian name").fill("Ramesh Kumar");
await cit.getByLabel("Date of birth").fill("1999-05-14");
await cit.getByLabel("Gender").selectOption("male");
await cit.getByLabel("Full address").fill("12, 4th Cross, Vijayanagar");
await cit.getByLabel("District").fill("Bengaluru Urban");
await cit.getByLabel("PIN code").fill("560040");
await cit.getByLabel("Purpose of application").fill("Salary account");
await cit.getByTestId("wiz-next").click();
await cit.getByRole("heading", { name: "Upload documents" }).waitFor();
const card = (p, id) => p.locator(`[data-testid="upload-card"][data-doc="${id}"]`);
await pick(card(cit, "ovd-aadhaar"), "Upload", { name: "aadhaar.pdf", mimeType: "application/pdf", buffer: S.AADHAAR_PDF });
await card(cit, "ovd-aadhaar").getByTestId("uploaded").waitFor({ timeout: 30000 });
await pick(card(cit, "pan"), "Upload", { name: "pan.png", mimeType: "image/png", buffer: S.PAN_PNG });
await card(cit, "pan").getByTestId("uploaded").waitFor({ timeout: 30000 });
await pick(card(cit, "photo"), "Upload", { name: "photo.jpg", mimeType: "image/jpeg", buffer: S.PHOTO_JPG });
await card(cit, "photo").getByTestId("uploaded").waitFor({ timeout: 30000 });
await cit.getByTestId("wiz-next").click();
await cit.getByRole("heading", { name: "Review and submit" }).waitFor();
await cit.getByLabel(/I declare that the information/).check();
await cit.getByTestId("submit-app").click();
await cit.getByTestId("submitted-banner").waitFor();
const number = (await cit.getByTestId("app-number").innerText()).trim();
ok("submitted " + number, /^QT-\d{4}-\d{6}$/.test(number));
const appUrl = cit.url();

console.log("Clerk: separate sign-in, counter");
await clerk.goto(BASE + "#/staff");
await clerk.getByRole("heading", { name: "Staff sign-in" }).waitFor();
ok("staff page has its own header (no customer menu)", !(await clerk.locator("body").innerText()).includes("How it works"));
await clerk.getByLabel("Official email").fill("admin.sbi@qtech.in");
await clerk.getByLabel("Password", { exact: true }).fill("Admin@1234");
await clerk.getByRole("button", { name: "Continue" }).click();
await clerk.getByRole("alert").waitFor();
ok("admin account refused on the staff page", (await clerk.getByRole("alert").innerText()).includes("Wrong email or password"));
await consoleLogin(clerk, "staff", "clerk.sbi-vjn@qtech.in", "Clerk@1234", "Staff sign-in");
await clerk.getByRole("heading", { name: "Counter", exact: true }).waitFor();
await clerk.getByTestId("queue-row").first().waitFor();
ok("clerk lands on the counter with today's queue for their branch only (not Jayanagar, not HDFC)", (await clerk.getByTestId("queue-row").count()) === 2);
await clerk.getByTestId("admin-who").getByText("SBI · Vijayanagar").waitFor();
ok("header shows the clerk's bank and branch", true);
ok("office console: side menu with the branch it works for", (await clerk.getByTestId("console-side").innerText()).includes("Working for") && (await clerk.getByTestId("console-side").innerText()).includes("SBI · Vijayanagar"));
ok("first ever sign-in says so", (await clerk.getByTestId("last-login").innerText()).includes("this is your first"));
ok("auto sign-out countdown shown", /Auto sign-out in 1[45]:\d\d/.test(await clerk.getByTestId("session-left").innerText()));
ok("queue row links to the citizen's application", (await clerk.getByTestId("queue-row").first().innerText()).includes(number));
await clerk.getByTestId("counter-select").selectOption("2");
await clerk.getByTestId("call-next").click();
await clerk.getByTestId("serving-number").waitFor();
ok("Call next: S-001 now serving at counter 2", (await clerk.getByTestId("serving-number").innerText()) === "S-001");
await shot(clerk, "50-clerk-counter");

await cit.goto(BASE + "#/dashboard");
await cit.getByTestId("your-turn").waitFor();
ok("citizen sees 'It's your turn! Counter 2'", (await cit.getByTestId("your-turn").innerText()).includes("Counter 2"));
await shot(cit, "51-citizen-your-turn", false);

await clerk.getByRole("button", { name: "Served" }).click();
await clerk.getByTestId("call-next").waitFor();
ok("served", (await clerk.locator('[data-testid="queue-row"][data-state="served"]').count()) === 1);
await clerk.getByTestId("call-next").click();
await clerk.getByTestId("serving-number").getByText("K-001").waitFor();
await clerk.getByRole("button", { name: "No-show" }).click();
await clerk.locator('[data-testid="queue-row"][data-state="no_show"]').waitFor();
ok("no-show recorded", true);
await cit.reload();
await cit.getByText("No active token").waitFor();
ok("citizen's token closed after being served", true);

console.log("Clerk reviews documents");
await clerk.getByRole("button", { name: /To review/ }).click();
await clerk.getByTestId("staff-app-row").first().waitFor();
await clerk.getByTestId("staff-app-row").filter({ hasText: number }).click();
await clerk.getByRole("button", { name: "Start review" }).click();
await clerk.getByText("Review started").waitFor();
const rdoc = (id) => clerk.locator(`[data-testid="review-doc"][data-doc="${id}"]`);
ok("auto-check result shown per document", (await rdoc("ovd-aadhaar").getByTestId("ai-panel").getAttribute("data-verdict")) === "match" && (await rdoc("pan").getByTestId("ai-panel").innerText()).includes("XXXXXX234F"));
ok("name check shown to the clerk", (await rdoc("pan").getByTestId("ai-panel").innerText()).includes("Applicant's name found on the document."));
await rdoc("photo").getByRole("button", { name: "Preview" }).click();
await clerk.getByTestId("preview-image").waitFor();
ok("clerk previews the uploaded photo", true);
const wm = await clerk.getByTestId("watermark").getAttribute("data-text");
ok("staff preview is watermarked with who is looking (name, email, time)", wm.includes("clerk.sbi-vjn@qtech.in") && wm.includes("Q-Tech"));
await shot(clerk, "52a-clerk-watermark", false);
await clerk.keyboard.press("Escape");
await rdoc("photo").getByRole("button", { name: "Reject" }).click();
await rdoc("photo").getByRole("button", { name: "Blurry or unreadable" }).click();
await rdoc("photo").getByRole("button", { name: "Reject document" }).click();
await rdoc("photo").getByTestId("check-status").getByText("Rejected").waitFor();
ok("'Verify all auto-confirmed' offers the 2 confirmed IDs", (await clerk.getByTestId("verify-ai").isVisible()) && (await main(clerk)).includes("2 document(s) were confirmed"));
await clerk.getByTestId("verify-ai").click();
await clerk.getByText("2 document(s) verified.").waitFor();
await rdoc("pan").getByTestId("check-status").getByText("Verified").waitFor();
ok("per-document verify / reject with a reason", (await rdoc("photo").innerText()).includes("Reason: Blurry or unreadable"));
ok("summary counts", (await clerk.getByTestId("check-summary").innerText()) === "2 verified · 1 rejected · 0 not checked");
ok("cannot recommend approval with a rejected document", await clerk.getByLabel("Recommend approval").isDisabled());
await shot(clerk, "52-clerk-review");
await clerk.getByLabel("Send back to the customer").fill("Please upload a clear recent photo.");
await clerk.getByRole("button", { name: "Send back for corrections" }).click();
await clerk.getByText("Sent back. The customer has been notified.").waitFor();
ok("sent back", (await clerk.getByTestId("app-status").innerText()) === "Action needed");

console.log("Citizen fixes only the rejected document");
await cit.goto(appUrl);
await cit.reload();
await cit.getByTestId("action-banner").waitFor();
const banner = await cit.getByTestId("action-banner").innerText();
ok("citizen sees which document and why, plus the clerk's message", banner.includes("Passport-size photo") && banner.includes("Blurry or unreadable") && banner.includes("clear recent photo"));
ok("citizen does not see the clerk's name", !(await cit.locator("main").innerText()).includes("Kavya"));
const dv = cit.getByTestId("doc-views");
await dv.getByTestId("doc-view").first().waitFor();
const dvt = await dv.innerText();
ok("citizen sees that a bank clerk opened their photo (role and time, no name)", dvt.includes("Passport-size photo") && dvt.includes("Bank clerk") && !dvt.includes("Kavya"));
ok("Resubmit locked until the photo is replaced", await cit.getByTestId("resubmit").isDisabled());
ok("verified documents cannot be replaced", (await card(cit, "ovd-aadhaar").getByRole("button", { name: "Replace" }).count()) === 0);
ok("verified documents say 'Verified by the bank'", await card(cit, "ovd-aadhaar").getByTestId("verified-badge").isVisible());
ok("rejected document shown in red, no green tick", (await card(cit, "photo").getAttribute("class")).includes("border-red") && (await card(cit, "photo").locator("svg.lucide-circle-x, svg.lucide-x-circle").count()) >= 1);
await shot(cit, "53-citizen-action-needed");
await pick(card(cit, "photo"), "Replace", { name: "clear-photo.png", mimeType: "image/png", buffer: S.PHOTO_PNG });
await card(cit, "photo").getByText("clear-photo.png").waitFor({ timeout: 30000 });
await cit.getByTestId("resubmit").click();
await cit.getByText("Resubmitted.").waitFor();
ok("resubmitted", (await cit.getByTestId("app-status").innerText()) === "Submitted");
await cit.getByRole("button", { name: /Demo inbox/ }).click();
ok("citizen got the 'upload again' message", (await cit.getByTestId("inbox-notice").allInnerTexts()).some((x) => x.includes("need to be uploaded again")));
await cit.getByRole("button", { name: /Demo inbox/ }).click();

console.log("Clerk re-checks and forwards");
await clerk.goto(BASE + "#/staff/applications?status=submitted");
await clerk.getByTestId("staff-app-row").filter({ hasText: number }).click();
await clerk.getByRole("button", { name: "Start review" }).click();
await clerk.getByText("Review started").waitFor();
ok("verified documents stay verified; only the new photo to check", (await clerk.getByTestId("check-summary").innerText()) === "2 verified · 0 rejected · 1 not checked");
await rdoc("photo").getByRole("button", { name: "Verify" }).click();
await rdoc("photo").getByTestId("check-status").getByText("Verified").waitFor();
await clerk.getByLabel("Forward to the manager").fill("All documents match the application.");
await clerk.getByRole("button", { name: "Forward to manager" }).click();
await clerk.getByText("Forwarded to the manager.").waitFor();
ok("forwarded", (await clerk.getByTestId("app-status").innerText()) === "With the manager");

console.log("Manager decides (in another tab, at the same time)");
await consoleLogin(mgr, "staff", "manager.sbi-vjn@qtech.in", "Manager@1234", "Staff sign-in");
await mgr.getByRole("heading", { name: "Overview", exact: true }).waitFor();
await mgr.getByTestId("stat").first().waitFor();
ok("overview: 1 awaiting decision", (await mgr.getByTestId("stat").first().innerText()).includes("1"));
ok("managers no longer edit services (bank admins do)", (await mgr.locator("header nav").getByRole("button", { name: "Services" }).count()) === 0);
await shot(mgr, "54-manager-overview");
await clerk.reload();
await clerk.getByTestId("admin-who").getByText("(Clerk, SBI Vijayanagar)").waitFor();
ok("clerk tab still signed in as the clerk (each tab has its own staff session)", true);
await mgr.getByTestId("stat").first().click();
await mgr.getByTestId("staff-app-row").filter({ hasText: number }).click();
await mgr.getByTestId("recommendation").waitFor();
ok("manager sees the clerk's recommendation", (await mgr.getByTestId("recommendation").innerText()).includes("All documents match"));
ok("manager sees office-only history", (await mgr.getByTestId("office-history").innerText()).includes("Resubmitted"));
await mgr.getByLabel("Final decision").fill("Certificate can be collected at the counter.");
await mgr.getByRole("button", { name: "Approve" }).click();
await mgr.getByText("Approved. The customer has been notified.").waitFor();
ok("approved", (await mgr.getByTestId("app-status").innerText()) === "Approved");

console.log("Citizen sees the decision");
await cit.goto(appUrl);
await cit.reload();
await cit.getByTestId("decision-banner").waitFor();
ok("approved banner with the manager's note", (await cit.getByTestId("decision-banner").innerText()).includes("collected at the counter"));
await cit.goto(BASE + "#/track");
await cit.getByLabel("Application number").fill(number);
await cit.getByLabel("Registered mobile number").fill("9876543210");
await cit.getByRole("button", { name: "Check status" }).click();
await cit.getByTestId("track-result").waitFor();
ok("public tracking shows Approved", (await cit.getByTestId("track-result").innerText()).includes("Approved"));

console.log("Manager: clerks + audit");
await mgr.getByRole("button", { name: "Clerks" }).click();
await mgr.getByTestId("staff-row").first().waitFor();
await mgr.getByRole("button", { name: "Add staff" }).click();
const form = mgr.getByTestId("add-staff");
ok("manager can only add clerks", (await form.locator("#staff-role option").count()) === 1);
await form.getByLabel("Full name").fill("Neha P");
await form.getByLabel("Official email").fill("neha.sbi-vjn@qtech.in");
await form.getByLabel("Mobile number").fill("9000000044");
await form.getByLabel("Temporary password").fill("Strong123");
await form.getByRole("button", { name: "Create account" }).click();
await mgr.getByText("Account created for Neha P.").waitFor();
const neha = mgr.getByTestId("staff-row").filter({ hasText: "neha.sbi-vjn@qtech.in" });
await neha.getByRole("button", { name: "Disable" }).click();
await neha.getByRole("alertdialog").getByRole("button", { name: "Disable" }).click();
await neha.getByText("Disabled").waitFor();
ok("manager adds and disables a clerk", true);
ok("manager sees only their own branch's staff", (await mgr.getByTestId("staff-scope").allInnerTexts()).every((x) => x.includes("Vijayanagar")) && !(await main(mgr)).includes("jng"));
ok("manager cannot change their own account", (await mgr.getByTestId("staff-row").filter({ hasText: "manager.sbi-vjn@qtech.in" }).getByRole("button").count()) === 0);
ok("new clerk placed in the manager's branch", (await neha.getByTestId("staff-scope").innerText()).includes("SBI · Vijayanagar"));
await shot(mgr, "55-manager-clerks");
await mgr.getByRole("button", { name: "Audit log" }).click();
await mgr.getByTestId("audit-row").first().waitFor();
const log = await main(mgr);
ok("audit: counter, review and decision steps", ["Called S-001 to Counter 2", "Rejected a document in " + number, "Reason: Blurry or unreadable", "Approved " + number, "Resubmitted application " + number].every((x) => log.includes(x)));

console.log("Admin manages managers too");
await consoleLogin(adm, "admin", "admin.sbi@qtech.in", "Admin@1234", "Administrator sign-in");
await adm.getByTestId("admin-service-row").first().waitFor();
await adm.getByRole("button", { name: "Staff accounts" }).click();
await adm.getByTestId("staff-row").first().waitFor();
await adm.getByRole("button", { name: "Add staff" }).click();
ok("bank admin can add clerks and managers", (await adm.getByTestId("add-staff").locator("#staff-role option").count()) === 2);
await adm.waitForFunction(() => document.querySelectorAll("#staff-branch option").length > 1);
ok("bank admin picks a branch of their own bank, not a bank", (await adm.locator("#staff-bank").count()) === 0 && (await adm.locator("#staff-branch option").count()) === 3);

console.log("Another bank's clerk sees none of this");
const hd = await ctx.newPage(); watch(hd, "hdfc clerk");
await consoleLogin(hd, "staff", "clerk.hdfc-vjn@qtech.in", "Clerk@1234", "Staff sign-in");
await hd.getByTestId("queue-row").first().waitFor();
ok("HDFC clerk's queue has only the HDFC token", (await hd.getByTestId("queue-row").count()) === 1);
await hd.goto(BASE + "#/staff/applications");
await hd.getByText(/No applications/).first().waitFor();
ok("HDFC clerk sees no SBI applications", (await hd.getByTestId("staff-app-row").count()) === 0);
await hd.goto(BASE + "#/staff/application?id=" + new URL(appUrl.replace("#/", "")).searchParams.get("id"));
await hd.getByRole("alert").waitFor();
ok("opening the SBI application by link is refused", (await hd.getByRole("alert").innerText()).length > 0 && !(await main(hd)).includes("Demo Customer"));
await hd.close();

console.log("Platform super-admin: all banks");
const sup = await ctx.newPage(); watch(sup, "super");
// the admin console keeps one session per browser, so sign the bank admin out first
await adm.getByRole("button", { name: "Sign out" }).click();
await consoleLogin(sup, "admin", "super@qtech.in", "Super@1234", "Administrator sign-in");
await sup.getByTestId("admin-service-row").first().waitFor();
ok("super-admin sees all 36 services, with bank names", (await sup.getByTestId("admin-service-row").count()) === 36 && (await sup.getByTestId("row-bank").count()) === 36);
await sup.getByRole("button", { name: "Banks & branches" }).click();
await sup.getByTestId("bank-row").first().waitFor();
ok("super-admin sees 6 banks", (await sup.getByTestId("bank-row").count()) === 6);
const pnb = sup.getByTestId("bank-row").filter({ hasText: "Punjab National Bank" });
await pnb.getByRole("button", { name: "Turn off" }).first().click();
await sup.getByText("Punjab National Bank turned off.").waitFor();
await cit.goto(BASE + "#/services");
await cit.getByTestId("service-card").first().waitFor();
ok("a switched-off bank disappears for customers", (await cit.getByTestId("service-card").count()) === 30 && !(await cit.locator("main").innerText()).includes("Punjab National Bank"));
await pnb.getByRole("button", { name: "Turn on" }).first().click();
await sup.getByText("Punjab National Bank turned on.").waitFor();
await sup.getByRole("button", { name: "Staff accounts" }).click();
await sup.getByTestId("staff-row").first().waitFor();
await sup.getByRole("button", { name: "Add staff" }).click();
ok("super-admin can add bank admins, managers and clerks, for any bank", (await sup.locator("#staff-role option").count()) === 3 && (await sup.locator("#staff-bank option").count()) === 7);
await shot(sup, "56-super-banks");
await sup.getByRole("button", { name: "Audit log" }).click();
await sup.getByTestId("audit-row").first().waitFor();
ok("super-admin's audit log includes the bank switch", (await main(sup)).includes("Turned bank off"));
ok("each log entry shows its fingerprint", (await sup.getByTestId("audit-hash").count()) > 0);
await sup.getByTestId("chain-run").click();
await sup.getByTestId("chain-ok").waitFor();
ok("log integrity check: nothing changed or removed", (await sup.getByTestId("chain-ok").innerText()).includes("Nothing has been changed or removed"));
// Someone edits the saved log directly (offline demo: it lives in this browser).
await sup.evaluate(() => {
  const log = JSON.parse(localStorage.getItem("qtech.audit"));
  const i = log.findIndex((e) => e.action === "doc.view");
  log[i].actorName = "Someone else";
  localStorage.setItem("qtech.audit", JSON.stringify(log));
});
await sup.getByTestId("chain-run").click();
await sup.getByTestId("chain-broken").waitFor();
ok("after an entry is edited behind the app's back, the check catches it", (await sup.getByTestId("chain-broken").innerText()).includes("The log has been changed"));
await shot(sup, "57-chain-broken");

console.log("Office sign-in rules: last sign-in, auto sign-out");
{
  const c2 = await ctx.newPage(); watch(c2, "clerk-2");
  await c2.goto(BASE + "#/login");
  await c2.evaluate(() => localStorage.setItem("qtech.idleMs", "8000")); // a test may only shorten the 15 minutes
  await consoleLogin(c2, "staff", "clerk.sbi-vjn@qtech.in", "Clerk@1234", "Staff sign-in");
  await c2.getByTestId("last-login").waitFor();
  const ll = await c2.getByTestId("last-login").innerText();
  ok("second sign-in shows when the last one was", !ll.includes("first") && /\d/.test(ll));
  await c2.evaluate(() => localStorage.removeItem("qtech.idleMs"));
  await c2.getByTestId("idle-warning").waitFor({ timeout: 10000 });
  ok("idle: 'Are you still there?' with a countdown", (await c2.getByTestId("idle-warning").innerText()).includes("Are you still there?"));
  await c2.getByTestId("idle-stay").click();
  ok("'Stay signed in' keeps the session", (await c2.getByTestId("idle-warning").count()) === 0 && (await c2.getByTestId("console").count()) === 1);
  await c2.getByRole("heading", { name: "Staff sign-in" }).waitFor({ timeout: 15000 });
  ok("left alone: signed out automatically", (await c2.locator("body").innerText()).includes("Signed out after"));
  await c2.close();
}

console.log("Language + phone");
await clerk.locator("header select").first().selectOption("kn");
await clerk.getByText("ಕೌಂಟರ್").first().waitFor();
ok("staff console in Kannada", true);
await clerk.locator("header select").first().selectOption("en");
await clerk.setViewportSize({ width: 390, height: 844 });
await clerk.goto(BASE + "#/staff/counter");
await clerk.getByTestId("now-serving").waitFor();
ok("counter screen fits a phone", await clerk.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

ok("no JS/console errors", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
