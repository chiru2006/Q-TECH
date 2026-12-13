// Stage 16 in a real browser: walk-in token at the counter, check-in by the QR on the branch screen, SMS in the demo inbox.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const BASE = "http://localhost:4173/";
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log(c ? "  PASS" : "  FAIL", n); };
mkdirSync("tests/shots", { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const errors = [];
const watch = (p, who) => {
  p.on("pageerror", (e) => errors.push(who + " pageerror: " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push(who + " console: " + m.text()); });
  return p;
};
const cit = watch(await ctx.newPage(), "customer");
const desk = watch(await ctx.newPage(), "clerk");
const tv = watch(await ctx.newPage(), "board");
// The newest code sent to this address (several people share this browser's demo inbox).
const code = (p, to) => p.evaluate((to) => JSON.parse(localStorage.getItem("qtech.inbox")).filter((m) => m.code && m.to === to).sort((a, b) => b.sentAt - a.sentAt)[0].code, to);
async function consoleLogin(p, email, pw) {
  await p.goto(BASE + "#/staff");
  await p.getByRole("heading", { name: "Staff sign-in" }).waitFor();
  await p.getByLabel("Official email").fill(email);
  await p.getByLabel("Password", { exact: true }).fill(pw);
  await p.getByRole("button", { name: "Continue" }).click();
  await p.getByLabel("Verification code").waitFor();
  await p.getByLabel("Verification code").fill(await code(p, email));
  await p.getByRole("button", { name: "Verify and sign in" }).click();
}
process.on("uncaughtException", async (e) => {
  console.log("STOPPED:", e.message.split("\n").slice(0, 4).join(" | "));
  for (const [n, p] of [["cit", cit], ["desk", desk], ["tv", tv], ...(globalThis.__adm ? [["adm", globalThis.__adm]] : [])]) await p.screenshot({ path: `tests/shots/e9-fail-${n}.png` }).catch(() => {});
  console.log(errors.join("\n"));
  process.exit(1);
});


console.log("Walk-in token at the counter");
await consoleLogin(desk, "clerk.sbi-vjn@qtech.in", "Clerk@1234");
await desk.getByRole("heading", { name: "Counter", exact: true }).waitFor();
await desk.getByTestId("walkin-open").click();
await desk.getByTestId("walkin-panel").waitFor();
await desk.getByTestId("walkin-name").fill("Ramesh K");
await desk.getByTestId("walkin-phone").fill("9988776655");
await desk.getByTestId("walkin-create").click();
await desk.getByTestId("walkin-slip").waitFor();
const slipText = await desk.getByTestId("walkin-slip").innerText();
const wnum = (slipText.match(/[A-Z]-\d{3}/) ?? [""])[0];
ok("slip shows the new token number and people ahead", !!wnum && /ahead/.test(slipText));
ok("slip says the token went by SMS", (await desk.getByTestId("walkin-panel").innerText()).includes("sent by SMS"));
await desk.screenshot({ path: "tests/shots/70-walkin.png" });
const wrow = desk.locator(`[data-testid="queue-row"][data-number="${wnum}"]`);
await wrow.waitFor();
ok("walk-in row is marked Walk-in and Here", (await wrow.getByTestId("walkin-badge").count()) === 1 && (await wrow.getByTestId("here-badge").count()) === 1);
const sms = await desk.evaluate(() => JSON.parse(localStorage.getItem("qtech.inbox")).filter((m) => m.sms));
ok("demo inbox has the SMS, with the number masked", sms.some((m) => m.sms === "+91 XXXXXX6655") && !JSON.stringify(sms).includes("9988776655"));

console.log("Customer checks in with the QR on the branch screen");
await cit.goto(BASE + "#/login");
await cit.getByLabel("Email").fill("customer@demo.com");
await cit.getByLabel("Password", { exact: true }).fill("Demo@1234");
await cit.getByRole("button", { name: "Log in" }).click();
await cit.waitForFunction(() => location.hash === "#/");
await cit.evaluate(() => {
  const users = JSON.parse(localStorage.getItem("qtech.users"));
  const me = users.find((u) => u.email === "customer@demo.com");
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const all = JSON.parse(localStorage.getItem("qtech.bookings") || "[]");
  all.push({ id: "e9", userId: me.id, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-090", status: "booked", createdAt: Date.now() });
  localStorage.setItem("qtech.bookings", JSON.stringify(all));
});
await cit.goto(BASE + "#/dashboard");
await cit.getByTestId("checkin-hint").waitFor();
ok("before check-in, the token card tells the customer to scan the QR at the branch", (await cit.getByTestId("checkin-hint").innerText()).includes("Scan the QR"));
await tv.goto(BASE + "#/board?branch=sbi-vjn");
await tv.getByTestId("board-checkin").waitFor();
ok("branch screen shows the check-in QR", (await tv.getByTestId("board-checkin").locator("img").count()) === 1);
await tv.screenshot({ path: "tests/shots/71-board-checkin.png" });
const url = await tv.getByTestId("board-checkin").getAttribute("data-url");
await cit.goto(url);
await cit.getByTestId("checkin-done").waitFor();
ok("check-in page confirms and shows the token", (await cit.getByTestId("checkin-done").innerText()).includes("S-090"));
await cit.screenshot({ path: "tests/shots/72-checkin.png" });
await cit.goto(url.replace(/k=[^&]+/, "k=wrong123"));
await cit.getByTestId("checkin-error").waitFor();
ok("a wrong code is refused with a clear message", (await cit.getByTestId("checkin-error").innerText()).includes("not valid"));
await cit.goto(BASE + "#/dashboard");
await cit.getByTestId("checked-in").waitFor();
ok("token card shows 'Checked in at the branch'", true);
await desk.reload();
await desk.locator('[data-testid="queue-row"][data-number="S-090"]').waitFor();
ok("the counter sees S-090 as Here", (await desk.locator('[data-testid="queue-row"][data-number="S-090"]').getByTestId("here-badge").count()) === 1);

ok("no errors in any page", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
