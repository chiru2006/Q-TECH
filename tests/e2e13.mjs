// Stage 21 in a real browser: loan eligibility check, the manager's "what if" counters and no-show reminders.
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
const desk = watch(await ctx.newPage(), "manager");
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
  for (const [n, p] of [["cit", cit], ["desk", desk]]) await p.screenshot({ path: `tests/shots/e13-fail-${n}.png` }).catch(() => {});
  console.log(errors.join("\n"));
  process.exit(1);
});

console.log("Customer: loan check");
await cit.goto(BASE + "#/login");
await cit.getByLabel("Email").fill("customer@demo.com");
await cit.getByLabel("Password", { exact: true }).fill("Demo@1234");
await cit.getByRole("button", { name: "Log in" }).click();
await cit.waitForFunction(() => location.hash === "#/");
await cit.getByTestId("want-loan").click();
await cit.getByTestId("loan-result").waitFor();
ok("personal loan estimate shown", /₹/.test(await cit.getByTestId("loan-max").innerText()));
ok("explains the income limit", /50%/.test(await cit.getByTestId("loan-why").innerText()));
await cit.getByTestId("loan-home").click();
await cit.getByTestId("loan-property").fill("2000000");
await cit.waitForFunction(() => /18,00,000/.test(document.querySelector('[data-testid="loan-max"]')?.textContent || ""));
ok("home loan capped at 90% of a ₹20 lakh property", /18,00,000/.test(await cit.getByTestId("loan-max").innerText()));
ok("says the property price is the limit", /property price/.test(await cit.getByTestId("loan-why").innerText()));
await cit.getByTestId("loan-want").fill("2500000");
ok("too much is flagged", /more than the estimate/.test(await cit.getByTestId("loan-want-result").innerText()));
await cit.getByTestId("loan-existing").fill("40000");
await cit.getByTestId("loan-none").waitFor();
ok("existing EMIs too high: no loan", (await cit.getByTestId("loan-none").count()) === 1);
await cit.getByTestId("loan-existing").fill("0");
await cit.screenshot({ path: "tests/shots/110-loan-check.png", fullPage: true });
await cit.goto(BASE + "#/documents?service=sbi-education");
await cit.getByTestId("doc-loan-check").click();
await cit.waitForFunction(() => location.hash.includes("kind=education"));
ok("documents page links to the loan check", (await cit.getByTestId("loan-course").count()) === 1);

console.log("Manager: what if, and who may not come");
// Today's bookings that are late in the day and were booked days ago.
await cit.evaluate(() => {
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const me = JSON.parse(localStorage.getItem("qtech.users")).find((u) => u.email === "customer@demo.com").id;
  const all = JSON.parse(localStorage.getItem("qtech.bookings") || "[]");
  all.push({ id: "e13a", userId: me, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "16:30", number: "S-801", createdAt: Date.now() - 5 * 86400000, status: "booked" });
  all.push({ id: "e13b", userId: "someone", serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:15", number: "S-802", createdAt: Date.now() - 3600000, status: "booked" });
  localStorage.setItem("qtech.bookings", JSON.stringify(all));
});
await consoleLogin(desk, "manager.sbi-vjn@qtech.in", "Manager@1234");
await desk.getByRole("button", { name: "Insights" }).first().waitFor();
await desk.goto(BASE + "#/staff/insights");
await desk.getByTestId("ins-sample").click();
await desk.getByTestId("whatif").waitFor();
ok("what-if table has 1 to 5 counters", (await desk.getByTestId("wi-row").count()) === 5);
await desk.getByTestId("wi-people").fill("20");
await desk.getByTestId("wi-mins").fill("10");
const rows = await desk.getByTestId("wi-row").allInnerTexts();
ok("1 counter for 20 people an hour: the line keeps growing", /keeps growing/.test(rows[0]));
ok("4 counters are enough", /enough/.test(rows[3]) && !/enough/.test(rows[2]));
ok("day plan lists every hour", (await desk.getByTestId("wi-day-plan").locator("span").count()) >= 5);
await desk.getByTestId("ns-quality").waitFor();
ok("no-show model reports what it learned and its quality", /past visits/.test(await desk.getByTestId("ns-quality").innerText()) && /%/.test(await desk.getByTestId("ns-quality").innerText()));
ok("today's two bookings scored", (await desk.getByTestId("ns-row").count()) === 2);
const first = await desk.getByTestId("ns-row").first().innerText();
ok("the late, long-ahead booking is the riskiest", /S-801/.test(first) && /High/.test(first) && /late in the day|3\+ days/.test(first));
await desk.screenshot({ path: "tests/shots/111-whatif-noshow.png", fullPage: true });
await desk.getByTestId("ns-remind-high").click();
await desk.waitForFunction(() => /Reminder sent/.test(document.querySelector('[data-testid="ns-table"]')?.textContent || ""));
ok("reminder marked on the row", /Reminder sent/.test(await desk.getByTestId("ns-row").first().innerText()));
const sentMsg = await desk.evaluate(() => JSON.parse(localStorage.getItem("qtech.inbox")).some((m) => /Reminder: your token S-801/.test(m.text?.en || "")));
ok("customer got the reminder", sentMsg);
ok("no errors in the console", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
