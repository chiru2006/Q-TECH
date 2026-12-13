// Stage 18 in a real browser: booking for a family member, one-tap reschedule, the learned wait line.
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
  for (const [n, p] of [["cit", cit], ["desk", desk], ["tv", tv], ...(globalThis.__adm ? [["adm", globalThis.__adm]] : [])]) await p.screenshot({ path: `tests/shots/e10-fail-${n}.png` }).catch(() => {});
  console.log(errors.join("\n"));
  process.exit(1);
});


console.log("Book for a parent");
await cit.goto(BASE + "#/login");
await cit.getByLabel("Email").fill("customer@demo.com");
await cit.getByLabel("Password", { exact: true }).fill("Demo@1234");
await cit.getByRole("button", { name: "Log in" }).click();
await cit.waitForFunction(() => location.hash === "#/");
await cit.goto(BASE + "#/book?service=sbi-savings&branch=sbi-vjn");
await cit.locator("#book-service").waitFor();
await cit.getByTestId("date-chip").last().click();
await cit.getByTestId("slot").first().waitFor();
await cit.locator('[data-testid="slot"][data-state="free"]').first().click();
await cit.getByTestId("for-person-on").check();
await cit.getByTestId("for-person-name").fill("Savitri Devi");
await cit.getByTestId("for-person-relation").selectOption("parent");
await cit.getByTestId("for-person-phone").fill("9123456780");
await cit.getByRole("button", { name: "Confirm booking" }).click();
await cit.getByTestId("token-card").waitFor();
const forText = await cit.getByTestId("token-for").innerText();
ok("token card says who it is for, phone masked", forText.includes("Savitri Devi") && forText.includes("Parent") && forText.includes("+91 XXXXXX6780"));
ok("wait line explains where the estimate comes from", (await cit.getByTestId("wait-model").innerText()).includes("min each"));
const sms = await cit.evaluate(() => JSON.parse(localStorage.getItem("qtech.inbox")).filter((m) => m.sms === "+91 XXXXXX6780"));
ok("the parent got the token by SMS", sms.length >= 1);
await cit.screenshot({ path: "tests/shots/80-family-token.png", fullPage: true });

console.log("Reschedule in one tap");
const before = await cit.getByTestId("token-when").innerText();
await cit.getByTestId("move-open").click();
await cit.getByTestId("move-slot").first().waitFor();
await cit.screenshot({ path: "tests/shots/81-quick-move.png" });
await cit.getByTestId("move-slot").nth(1).click();
await cit.waitForFunction((b) => document.querySelector('[data-testid="token-when"]')?.textContent !== b, before);
ok("one tap moved the token", true);
ok("still for the parent", (await cit.getByTestId("token-for").innerText()).includes("Savitri Devi"));

ok("no errors in any page", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
