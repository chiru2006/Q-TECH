// Stage 19 in a real browser: Insights with sample history, best-time hints, rating and complaint, manager reply.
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
  for (const [n, p] of [["cit", cit], ["desk", desk], ["tv", tv], ...(globalThis.__adm ? [["adm", globalThis.__adm]] : [])]) await p.screenshot({ path: `tests/shots/e11-fail-${n}.png` }).catch(() => {});
  console.log(errors.join("\n"));
  process.exit(1);
});


console.log("Manager: Insights");
await consoleLogin(desk, "manager.sbi-vjn@qtech.in", "Manager@1234");
await desk.getByRole("button", { name: "Insights" }).first().waitFor();
await desk.goto(BASE + "#/staff/insights");
await desk.getByTestId("ins-empty").waitFor();
ok("no history yet: says so, offers sample visits in the demo", (await desk.getByTestId("ins-sample").count()) === 1);
await desk.getByTestId("ins-sample").click();
await desk.getByTestId("ins-heat").waitFor();
ok("heat map of visits by weekday and hour", (await desk.getByTestId("ins-heat").locator("td").count()) >= 36);
ok("counters and services tables", (await desk.getByTestId("ins-counters").locator("tbody tr").count()) >= 1 && (await desk.getByTestId("ins-services").locator("tbody tr").count()) >= 1);
await desk.screenshot({ path: "tests/shots/90-insights.png", fullPage: true });

console.log("Customer: best time, rating, complaint");
await cit.goto(BASE + "#/login");
await cit.getByLabel("Email").fill("customer@demo.com");
await cit.getByLabel("Password", { exact: true }).fill("Demo@1234");
await cit.getByRole("button", { name: "Log in" }).click();
await cit.waitForFunction(() => location.hash === "#/");
await cit.goto(BASE + "#/book?service=sbi-savings&branch=sbi-vjn");
await cit.locator("#book-service").waitFor();
await cit.getByTestId("date-chip").first().click();
await cit.getByTestId("best-times").waitFor();
ok("booking page shows when the branch is usually quiet", /Usually quiet|How busy/.test(await cit.getByTestId("best-times").innerText()));
await cit.screenshot({ path: "tests/shots/91-best-times.png" });
await cit.evaluate(() => {
  const users = JSON.parse(localStorage.getItem("qtech.users"));
  const me = users.find((u) => u.email === "customer@demo.com");
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const all = JSON.parse(localStorage.getItem("qtech.bookings") || "[]");
  all.push({ id: "e11", userId: me.id, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-077", status: "served",
    createdAt: Date.now() - 7200000, called: { counter: 2, at: Date.now() - 3600000, by: "" }, finishedAt: Date.now() - 3000000 });
  localStorage.setItem("qtech.bookings", JSON.stringify(all));
});
await cit.goto(BASE + "#/dashboard");
await cit.getByTestId("fb-ask").waitFor();
ok("after being served: 'How was your visit?'", (await cit.getByTestId("fb-ask").innerText()).includes("S-077"));
await cit.getByTestId("fb-star-2").click();
await cit.getByTestId("fb-comment").fill("Waited 40 minutes after my slot time.");
await cit.getByTestId("fb-send").click();
await cit.getByTestId("fb-mine").waitFor();
ok("a 2-star rating becomes a complaint waiting for a reply", (await cit.getByTestId("fb-mine").innerText()).includes("Waiting for reply"));

console.log("Manager answers");
await desk.goto(BASE + "#/staff/feedback");
await desk.getByTestId("fb-item").first().waitFor();
const it = desk.getByTestId("fb-item").filter({ hasText: "S-077" });
ok("the complaint is listed with the customer and counter", (await it.innerText()).includes("Demo Customer") && (await it.innerText()).includes("Counter 2"));
await it.getByTestId("fb-reply").fill("Sorry. From Monday a third counter opens at 11 am.");
await it.getByTestId("fb-close").click();
await desk.getByTestId("fb-none").waitFor();
ok("closed: no open complaints left", true);
await desk.screenshot({ path: "tests/shots/92-feedback.png" });
await cit.reload();
await cit.getByTestId("fb-mine").waitFor();
const mine = await cit.getByTestId("fb-mine").innerText();
ok("the customer sees the reply and 'Resolved'", mine.includes("third counter") && mine.includes("Resolved"));

ok("no errors in any page", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
