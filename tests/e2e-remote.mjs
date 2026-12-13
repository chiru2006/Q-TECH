// The real backend in a real browser. Each person uses a SEPARATE browser profile (like separate phones and
// computers), so everything they share has to go through the database. Started by tests/run-e2e-remote.mjs.
import { chromium } from "playwright";
import pg from "pg";
import { makeSpecimens } from "./specimens.mjs";

const BASE = "http://localhost:4174/";
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log(c ? "  PASS" : "  FAIL", n); };
const db = new pg.Client({ host: "/tmp/pgsock", port: 54329, user: "postgres", database: process.env.QT_PG_DB ?? "qt_e2e" });
await db.connect();
// Codes arrive by email: read the newest one sent to this account (made-up demo addresses go to the owner).
const lastCode = async (email) => {
  for (let i = 0; i < 40; i++) {
    const r = await db.query("select body from net.sent where body->>'textContent' like $1 order by id desc limit 1", ["%" + email + "%"]);
    const m = r.rows[0] && /code is (\d{6})/.exec(r.rows[0].body.textContent);
    if (m) return m[1];
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error("no email with a code for " + email);
};

const browser = await chromium.launch();
const errors = [];
async function device(who) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(who + " pageerror: " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(who + " console: " + m.text()); });
  return p;
}
const phone = await device("customer phone");
const desk = await device("clerk computer");
const cabin = await device("manager computer");
const S = await makeSpecimens(phone.context());
process.on("uncaughtException", async (e) => {
  console.log("STOPPED:", e.message.split("\n")[0]);
  for (const [n, p] of [["phone", phone], ["desk", desk], ["cabin", cabin]]) await p.screenshot({ path: `tests/shots/remote-fail-${n}.png` }).catch(() => {});
  console.log(errors.join("\n"));
  process.exit(1);
});

async function consoleLogin(p, path, email, pw, heading) {
  await p.goto(BASE + "#/" + path);
  await p.getByRole("heading", { name: heading }).waitFor();
  await p.getByLabel("Official email").fill(email);
  await p.getByLabel("Password", { exact: true }).fill(pw);
  await p.getByRole("button", { name: "Continue" }).click();
  await p.getByLabel("Verification code").waitFor();
  ok("the code page says to check the email inbox", (await p.getByTestId("check-mail").innerText()).includes("Spam"));
  await p.getByLabel("Verification code").fill(await lastCode(email));
  await p.getByRole("button", { name: "Verify and sign in" }).click();
}
async function pick(card, button, file) {
  const [ch] = await Promise.all([card.page().waitForEvent("filechooser"), card.getByRole("button", { name: button }).click()]);
  await ch.setFiles(file);
  // The privacy notice is asked once, before the first upload.
  const yes = card.page().getByTestId("consent-yes");
  if (await yes.waitFor({ timeout: 4000 }).then(() => true, () => false)) await yes.click();
}
const card = (p, id) => p.locator(`[data-testid="upload-card"][data-doc="${id}"]`);

console.log("Customer signs in on a phone; nothing but the session token is kept on it");
await phone.goto(BASE);
await phone.getByText("Sign in to Q-Tech").waitFor();
ok("a new visitor sees only the sign-in page", (await phone.locator("header nav").count()) === 0 && (await phone.getByRole("button", { name: /Demo inbox/ }).count()) === 0);
await phone.goto(BASE + "#/login");
await phone.getByLabel("Email").fill("customer@demo.com");
await phone.getByLabel("Password", { exact: true }).fill("Demo@1234");
await phone.getByRole("button", { name: "Log in" }).click();
await phone.waitForFunction(() => location.hash === "#/");
const keys = await phone.evaluate(() => Object.keys(localStorage).sort().join(","));
ok("phone keeps only the session, client id and text size: " + keys, !/qtech\.(users|bookings|applications|services)\b/.test(keys) && keys.includes("qtech.r.session"));

// A token for today (the counter only shows today's tokens; booking later today may not be possible when this runs late).
const today = (await db.query("select qt.today() d")).rows[0].d;
await db.query("insert into qt.bookings(id, user_id, service_id, branch_id, date, time, number, status, created_at) values ('e2e-b1', 'u-demo-customer', 'sbi-savings', 'sbi-vjn', $1, '10:00', 'S-001', 'booked', 1)", [today]);

console.log("Customer applies, with real uploads");
await phone.goto(BASE + "#/apply?service=sbi-savings&branch=sbi-vjn");
await phone.getByRole("heading", { name: "Applicant details" }).waitFor();
await phone.getByLabel("Father / mother / guardian name").fill("Ramesh Kumar");
await phone.getByLabel("Date of birth").fill("1999-05-14");
await phone.getByLabel("Gender").selectOption("male");
await phone.getByLabel("Full address").fill("12, 4th Cross, Vijayanagar");
await phone.getByLabel("District").fill("Bengaluru Urban");
await phone.getByLabel("PIN code").fill("560040");
await phone.getByLabel("Purpose of application").fill("Salary account");
await phone.getByTestId("wiz-next").click();
await phone.getByRole("heading", { name: "Upload documents" }).waitFor();
await pick(card(phone, "ovd-aadhaar"), "Upload", { name: "aadhaar.pdf", mimeType: "application/pdf", buffer: S.AADHAAR_PDF });
await card(phone, "ovd-aadhaar").getByTestId("uploaded").waitFor({ timeout: 40000 });
await pick(card(phone, "pan"), "Upload", { name: "pan.png", mimeType: "image/png", buffer: S.PAN_PNG });
await card(phone, "pan").getByTestId("uploaded").waitFor({ timeout: 40000 });
await pick(card(phone, "photo"), "Upload", { name: "photo.jpg", mimeType: "image/jpeg", buffer: S.PHOTO_JPG });
await card(phone, "photo").getByTestId("uploaded").waitFor({ timeout: 40000 });
const stored = (await db.query("select count(*)::int n, sum(octet_length(data))::int b from qt.files")).rows[0];
ok(`the 3 files are stored in the database (${stored.b} bytes)`, stored.n === 3 && stored.b > 1000);
const encd = (await db.query("select bool_and(enc) e, bool_or(substring(data from 1 for 3) = '\\xffd8ff'::bytea or substring(data from 1 for 4) = '\\x89504e47'::bytea or substring(data from 1 for 4) = '\\x25504446'::bytea) plain from qt.files")).rows[0];
ok("...all encrypted: none starts like a JPEG, PNG or PDF", encd.e === true && encd.plain === false);
const masked = (await db.query("select doc->'files'->'ovd-aadhaar'->'ai'->>'masked' m, doc->'files'->'ovd-aadhaar'->>'name' n from qt.applications order by created_at desc limit 1")).rows[0];
ok("Aadhaar was hidden on the phone before upload (" + masked.n + ")", masked.m === "true" && masked.n.endsWith("-masked.jpg"));
await phone.getByTestId("wiz-next").click();
await phone.getByRole("heading", { name: "Review and submit" }).waitFor();
await phone.getByLabel(/I declare that the information/).check();
await phone.getByTestId("submit-app").click();
await phone.getByTestId("submitted-banner").waitFor();
const number = (await phone.getByTestId("app-number").innerText()).trim();
ok("submitted " + number, /^QT-\d{4}-\d{6}$/.test(number));
const appUrl = phone.url();

console.log("Clerk, on another computer, calls the token");
await consoleLogin(desk, "staff", "clerk.sbi-vjn@qtech.in", "Clerk@1234", "Staff sign-in");
await desk.getByRole("heading", { name: "Counter", exact: true }).waitFor();
await desk.getByTestId("queue-row").first().waitFor();
ok("clerk sees the customer's token and application", (await desk.getByTestId("queue-row").first().innerText()).includes(number));
await desk.getByTestId("counter-select").selectOption("2");
await desk.getByTestId("call-next").click();
await desk.getByTestId("serving-number").waitFor();
ok("now serving S-001 at counter 2", (await desk.getByTestId("serving-number").innerText()) === "S-001");
await phone.goto(BASE + "#/dashboard");
await phone.getByTestId("your-turn").waitFor();
ok("the customer's PHONE shows 'your turn, Counter 2'", (await phone.getByTestId("your-turn").innerText()).includes("Counter 2"));
const tv = await device("branch TV");
await tv.goto(BASE + "#/board?branch=sbi-vjn");
await tv.getByTestId("board-serving").first().waitFor();
ok("the branch TV (another device) shows S-001 at Counter 2", (await tv.getByTestId("board-serving").first().innerText()).replace(/\s+/g, " ").includes("Counter 2"));
ok("...without the customer's name", !/Demo Customer/.test(await tv.locator("body").innerText()));
await desk.getByRole("button", { name: "Served" }).click();
await desk.locator('[data-testid="queue-row"][data-state="served"]').waitFor();
ok("served", true);
await tv.getByText("No token is being served right now.").waitFor({ timeout: 15000 });
ok("the TV updates by itself once it is served", true);

console.log("Clerk reviews the uploaded files");
await desk.goto(BASE + "#/staff/applications?status=submitted");
await desk.getByTestId("staff-app-row").filter({ hasText: number }).click();
await desk.getByRole("button", { name: "Start review" }).click();
await desk.getByText("Review started").waitFor();
const rdoc = (id) => desk.locator(`[data-testid="review-doc"][data-doc="${id}"]`);
ok("the phone's document check result reached the clerk", (await rdoc("pan").getByTestId("ai-panel").innerText()).includes("XXXXXX234F"));
await rdoc("photo").getByRole("button", { name: "Preview" }).click();
await desk.getByTestId("preview-image").waitFor();
ok("clerk opens the photo uploaded from the phone", true);
await desk.keyboard.press("Escape");
await desk.getByTestId("verify-ai").click();
await desk.getByText(/document\(s\) verified\./).waitFor();
await desk.getByTestId("check-summary").getByText("0 not checked").waitFor();
ok("every document checked", (await desk.getByTestId("check-summary").innerText()).startsWith("3 verified"));
await desk.getByLabel("Forward to the manager").fill("All documents match the application.");
await desk.getByRole("button", { name: "Forward to manager" }).click();
await desk.getByText("Forwarded to the manager.").waitFor();
ok("forwarded", (await desk.getByTestId("app-status").innerText()) === "With the manager");

console.log("Manager decides on a third computer");
await consoleLogin(cabin, "staff", "manager.sbi-vjn@qtech.in", "Manager@1234", "Staff sign-in");
await cabin.getByRole("heading", { name: "Overview", exact: true }).waitFor();
await cabin.getByTestId("stat").first().click();
await cabin.getByTestId("staff-app-row").filter({ hasText: number }).click();
await cabin.getByTestId("recommendation").waitFor();
await cabin.getByLabel("Final decision").fill("Account opened. Collect the kit at the counter.");
await cabin.getByRole("button", { name: "Approve" }).click();
await cabin.getByText("Approved. The customer has been notified.").waitFor();
ok("approved", (await cabin.getByTestId("app-status").innerText()) === "Approved");

console.log("Customer sees it on the phone, and on a new device after signing in");
await phone.goto(appUrl);
await phone.reload();
await phone.getByTestId("app-status").getByText("Approved").waitFor();
ok("phone shows Approved", true);
ok("the customer never sees the clerk's or manager's name", !/Kavya|Suresh/.test(await phone.locator("main").innerText()));
const laptop = await device("customer laptop");
await laptop.goto(BASE + "#/login");
await laptop.getByLabel("Email").fill("customer@demo.com");
await laptop.getByLabel("Password", { exact: true }).fill("Demo@1234");
await laptop.getByRole("button", { name: "Log in" }).click();
await laptop.waitForFunction(() => location.hash === "#/");
ok("no Demo inbox box anywhere with the real backend", (await laptop.getByRole("button", { name: /Demo inbox/ }).count()) === 0);
const mails = (await db.query("select body from net.sent order by id")).rows.map((r) => r.body);
ok("'your turn' and 'approved' were emailed (demo customer's mail goes to the owner)",
  mails.some((b) => b.subject.includes("Counter 2") && b.to[0].email === "owner@gmail.com") &&
  mails.some((b) => b.textContent.includes("APPROVED") && b.textContent.includes("customer@demo.com")));

await laptop.goto(BASE + "?dev=1#/");
await laptop.locator("footer").waitFor();
ok("no 'Reset demo data' button with the shared database", (await laptop.getByText("Reset demo data").count()) === 0);

console.log("Audit trail in the database");
const acts = (await db.query("select action from qt.audit order by id")).rows.map((r) => r.action);
ok("submit, review, forward and approve are all logged", ["app.submit", "app.review_start", "app.forward", "app.approve", "queue.call", "queue.serve"].every((a) => acts.includes(a)));

ok("no errors in any browser", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));
await browser.close();
await db.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
