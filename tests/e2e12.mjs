// Stage 20 in a real browser: Ask Q-Tech chat in three languages, what-to-bring checklist, shorter wait at another branch.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const BASE = "http://localhost:4173/";
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log(c ? "  PASS" : "  FAIL", n); };
mkdirSync("tests/shots", { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const errors = [];
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
p.on("console", (m) => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push("console: " + m.text()); });
process.on("uncaughtException", async (e) => {
  console.log("STOPPED:", e.message.split("\n").slice(0, 4).join(" | "));
  await p.screenshot({ path: "tests/shots/e12-fail.png" }).catch(() => {});
  console.log(errors.join("\n"));
  process.exit(1);
});
const lastBot = () => p.getByTestId("ai-bot").last();
async function ask(q) {
  await p.getByTestId("ai-bot").first().waitFor();
  const n = await p.getByTestId("ai-bot").count();
  await p.getByTestId("ai-input").fill(q);
  await p.getByTestId("ai-input").press("Enter");
  await p.waitForFunction((n) => document.querySelectorAll('[data-testid="ai-bot"]').length > n, n);
  return (await lastBot().innerText()).trim();
}

console.log("Ask Q-Tech, signed out");
await p.goto(BASE + "#/");
await p.getByTestId("ai-open").click();
await p.getByTestId("ai-panel").waitFor();
ok("greets with suggestion chips", (await p.getByTestId("ai-chip").count()) >= 4);
let a = await ask("What documents do I need for a home loan?");
ok("lists the home loan documents", /home loan/i.test(a) && (await lastBot().locator("li").count()) >= 2);
ok("offers to check documents and to book", (await lastBot().getByRole("button").count()) >= 2);
a = await ask("ಗೃಹ ಸಾಲಕ್ಕೆ ಯಾವ ದಾಖಲೆಗಳು ಬೇಕು");
ok("Kannada question gets a Kannada answer", /[ಀ-೿]/.test(a) && (await lastBot().locator("li").count()) >= 2);
a = await ask("मेरी बारी कब आएगी");
ok("Hindi token question asks to sign in, in Hindi", /साइन इन/.test(a));
a = await ask("is my aadhaar safe?");
ok("Aadhaar answer mentions last 4 digits", /last 4 digits/.test(a));
a = await ask("xyzzy qwerty");
ok("unknown question gets chips to try", (await lastBot().getByTestId("ai-chip").count()) >= 4);
await p.screenshot({ path: "tests/shots/100-ask-qtech.png" });
await p.getByRole("button", { name: "Close" }).first().click();

console.log("Signed in: token, checklist, shorter wait");
await p.goto(BASE + "#/login");
await p.getByLabel("Email").fill("customer@demo.com");
await p.getByLabel("Password", { exact: true }).fill("Demo@1234");
await p.getByRole("button", { name: "Log in" }).click();
await p.waitForFunction(() => location.hash === "#/");
// Plant today's queue: eight people at Vijayanagar, the customer behind them, nobody at Jayanagar.
await p.evaluate(() => {
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const me = JSON.parse(localStorage.getItem("qtech.users")).find((u) => u.email === "customer@demo.com").id;
  const all = JSON.parse(localStorage.getItem("qtech.bookings") || "[]");
  for (let i = 0; i < 8; i++)
    all.push({ id: "e12w" + i, userId: "crowd" + i, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "10:00", number: "S-6" + i, createdAt: 10 + i, status: "booked" });
  all.push({ id: "e12me", userId: me, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time: "16:45", number: "S-699", createdAt: Date.now(), status: "booked" });
  localStorage.setItem("qtech.bookings", JSON.stringify(all));
});
await p.goto(BASE + "#/dashboard");
await p.getByTestId("token-card").waitFor();
await p.getByTestId("bring-list").waitFor();
ok("what-to-bring list on the token", (await p.getByTestId("bring-item").count()) >= 2);
const before = await p.getByTestId("bring-progress").innerText();
await p.getByTestId("bring-item").first().click();
const after = await p.getByTestId("bring-progress").innerText();
ok("ticking an item updates the count", before !== after && /^1 of/.test(after));
await p.reload();
await p.getByTestId("bring-list").waitFor();
ok("ticks are remembered", (await p.getByTestId("bring-progress").innerText()) === after);

await p.getByTestId("branch-suggest").waitFor();
const sug = await p.getByTestId("branch-suggest").innerText();
ok("suggests Jayanagar with its shorter wait", /Jayanagar/.test(sug) && /Vijayanagar/.test(sug));
await p.screenshot({ path: "tests/shots/101-shorter-wait.png", fullPage: true });
await p.getByTestId("bw-move").click();
await p.waitForFunction(() => document.querySelector('[data-testid="bw-slot"]') || /No free slots/.test(document.querySelector('[data-testid="branch-suggest"]')?.textContent || ""));
if (await p.getByTestId("bw-slot").count()) {
  await p.getByTestId("bw-slot").first().click();
  await p.waitForFunction(() => /Jayanagar/.test(document.querySelector('[data-testid="token-branch"]')?.textContent || ""));
  ok("token moved to Jayanagar", /Jayanagar/.test(await p.getByTestId("token-branch").innerText()));
  ok("no suggestion once at the shorter branch", (await p.getByTestId("branch-suggest").count()) === 0);
} else {
  ok("branch closed today: says no free slots", /No free slots/.test(await p.getByTestId("branch-suggest").innerText()));
}

console.log("Ask Q-Tech, signed in");
await p.getByTestId("ai-open").click();
a = await ask("where is my token?");
ok("token answer shows the real number", /S-\d+/.test(a) && /people are ahead|has been called/.test(a));
ok("no errors in the console", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
