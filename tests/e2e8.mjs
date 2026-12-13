// Stage 9 in a real browser: priority when booking, the clerk's queue controls, the public board, reassigning a review.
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
  for (const [n, p] of [["cit", cit], ["desk", desk], ["tv", tv], ...(globalThis.__adm ? [["adm", globalThis.__adm]] : [])]) await p.screenshot({ path: `tests/shots/e8-fail-${n}.png` }).catch(() => {});
  console.log(errors.join("\n"));
  process.exit(1);
});

console.log("Customer asks for priority while booking");
await cit.goto(BASE + "#/login");
await cit.getByLabel("Email").fill("customer@demo.com");
await cit.getByLabel("Password", { exact: true }).fill("Demo@1234");
await cit.getByRole("button", { name: "Log in" }).click();
await cit.waitForFunction(() => location.hash === "#/");
await cit.goto(BASE + "#/book?service=sbi-savings&branch=sbi-vjn");
await cit.locator("#book-service").waitFor();
await cit.getByTestId("priority-link").waitFor();
ok("booking page points seniors and urgent cases to the priority section", (await cit.getByTestId("priority-link").innerText()).includes("Senior citizen"));
await cit.getByRole("button", { name: "Go to Emergency / Priority" }).click();
await cit.waitForFunction(() => location.hash.startsWith("#/priority"));
await cit.getByRole("heading", { name: "Emergency & priority booking" }).waitFor();
ok("link carries the bank, branch and service", await cit.waitForFunction(() => document.querySelector("#em-service")?.value === "sbi-savings" && document.querySelector("#em-branch")?.value === "sbi-vjn", null, { timeout: 8000 }).then(() => true, () => false));
ok("112 reminder shown", (await cit.getByTestId("em-112").innerText()).includes("112"));
ok("every bank is listed", (await cit.getByTestId("em-bank").count()) === 6);
await cit.getByTestId("em-earliest").waitFor();
ok("earliest free time is picked for you", (await cit.locator('[data-testid="em-slot"][aria-pressed="true"]').count()) === 1);
ok("cannot confirm without a reason", await cit.getByTestId("em-confirm").isDisabled());
await cit.locator('[data-testid="em-kind"][data-kind="senior"]').click();
await cit.getByTestId("em-date").last().click();
await cit.getByTestId("em-slot").filter({ hasText: /10:00/ }).click();
ok("summary names the reason", (await cit.getByTestId("em-summary").innerText()).includes("Senior citizen"));
await cit.screenshot({ path: "tests/shots/60-book-priority.png", fullPage: true });
await cit.getByTestId("em-confirm").click();
await cit.getByTestId("token-card").waitFor();
ok("token says it is a priority token", (await cit.getByTestId("priority-note").innerText()).includes("Senior citizen"));
await cit.goto(BASE + "#/priority");
await cit.getByTestId("em-has-token").waitFor();
ok("with a token already, the priority section sends you to your dashboard", true);

// Today's queue (booking for later today may not exist when this runs late, so place tokens directly).
await cit.evaluate(() => {
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const me = JSON.parse(localStorage.getItem("qtech.users")).find((u) => u.email === "customer@demo.com").id;
  const mk = (id, userId, time, number, extra = {}) => ({ id, userId, serviceId: "sbi-savings", branchId: "sbi-vjn", date: ymd, time, number, status: "booked", createdAt: 1, ...extra });
  localStorage.setItem("qtech.bookings", JSON.stringify([
    mk("q1", "x1", "10:00", "S-001"),
    mk("q2", me, "10:15", "S-002"),
    mk("q3", "x3", "10:30", "S-003", { priority: { kind: "disability", by: "customer", at: 1 } }),
    mk("q4", "x4", "10:45", "S-004"),
  ]));
});

console.log("Board before anyone is called");
await tv.goto(BASE + "#/board?branch=sbi-vjn");
await tv.getByTestId("board-next").first().waitFor();
ok("board lists the priority token first", (await tv.getByTestId("board-next").allInnerTexts())[0].includes("S-003"));
ok("board has no menus or demo inbox", (await tv.locator("header nav").count()) === 0 && (await tv.getByRole("button", { name: /Demo inbox/ }).count()) === 0);
ok("board shows no customer names", !/Demo Customer/.test(await tv.locator("body").innerText()));

console.log("Clerk works the queue");
await consoleLogin(desk, "clerk.sbi-vjn@qtech.in", "Clerk@1234");
await desk.getByRole("heading", { name: "Counter", exact: true }).waitFor();
await desk.getByTestId("queue-row").first().waitFor();
const row = (n) => desk.locator(`[data-testid="queue-row"][data-number="${n}"]`);
ok("priority badge on S-003, asked when booking", (await row("S-003").innerText()).includes("Priority") && (await row("S-003").innerText()).includes("asked when booking"));
await row("S-004").getByTestId("priority-select").selectOption("urgent");
await desk.getByText("S-004 is now in the priority queue.").waitFor();
await row("S-004").getByTestId("priority-select").selectOption("");
await desk.getByText("S-004 is back in the regular queue.").waitFor();
await row("S-004").getByTestId("priority-badge").waitFor({ state: "detached" });
ok("clerk gives and removes priority", true);
await desk.getByTestId("call-next").click();
await desk.getByTestId("serving-number").waitFor();
ok("Call next takes the priority token S-003 first", (await desk.getByTestId("serving-number").innerText()) === "S-003");
await tv.locator('[data-testid="board-serving"]').first().waitFor();
ok("board shows S-003 at Counter 1, highlighted", (await tv.getByTestId("board-serving").first().innerText()).includes("S-003") && (await tv.getByTestId("board-serving").first().getAttribute("data-fresh")) === "1");
await tv.screenshot({ path: "tests/shots/61-board.png" });
await desk.getByRole("button", { name: "Served" }).click();
await row("S-003").and(desk.locator('[data-state="served"]')).waitFor();

await desk.getByTestId("call-next").click();
await desk.getByTestId("serving-number").getByText("S-001").waitFor();
await desk.getByTestId("recall").click();
await desk.getByText("S-001 announced again.").waitFor();
await desk.getByTestId("now-serving").getByText("called 2 times").waitFor();
ok("call again is counted", true);
await desk.screenshot({ path: "tests/shots/62-counter-controls.png", fullPage: true });
await desk.getByTestId("skip").click();
await desk.getByText("S-001 moved back to the queue.").waitFor();
await row("S-001").getByText("Missed turn").waitFor();
ok("skipped token shows as a missed turn", (await row("S-001").getAttribute("data-missed")) === "1");

await desk.getByTestId("call-next").click();
await desk.getByTestId("serving-number").getByText("S-002").waitFor();
ok("the missed turn waits; S-002 is next", true);
await cit.goto(BASE + "#/dashboard");
await cit.getByTestId("your-turn").waitFor();
await desk.getByTestId("transfer-select").selectOption("3");
await desk.getByTestId("transfer").click();
await desk.getByText("S-002 sent to counter 3.").waitFor();
await cit.reload();
await cit.getByTestId("your-turn").waitFor();
ok("customer's phone now says Counter 3", (await cit.getByTestId("your-turn").innerText()).includes("Counter 3"));
ok("counter 1 is free after the transfer", await desk.getByTestId("call-next").isVisible());

console.log("Pause, and call a returning customer");
await desk.getByTestId("pause-toggle").click();
await desk.getByTestId("paused-note").waitFor();
ok("paused: Call next is off", await desk.getByTestId("call-next").isDisabled());
await tv.getByTestId("board-paused").waitFor();
ok("board says counter 1 is closed for now", (await tv.getByTestId("board-paused").innerText()).includes("1"));
await desk.getByTestId("pause-toggle").click();
await desk.getByText("Counter 1 open.").waitFor();
await row("S-001").getByTestId("call-this").click();
await desk.getByTestId("serving-number").getByText("S-001").waitFor();
ok("clerk calls the returning customer directly", true);
await desk.getByRole("button", { name: "Served" }).click();
await desk.getByTestId("counter-select").selectOption("3");
await desk.getByTestId("serving-number").getByText("S-002").waitFor();
await desk.getByRole("button", { name: "Served" }).click();
await row("S-002").and(desk.locator('[data-state="served"]')).waitFor();
ok("the clerk at counter 3 finishes the transferred token", true);
ok("the display board link is on the counter page", (await desk.getByTestId("open-board").getAttribute("href")) === "#/board?branch=sbi-vjn");

console.log("Board in Kannada and a wrong link");
await tv.evaluate(() => localStorage.setItem("qtech.lang", "kn"));
await tv.reload();
await tv.getByTestId("board").waitFor();
ok("board follows the chosen language", (await tv.locator("h1").innerText()).includes("ಈಗ ಸೇವೆಯಲ್ಲಿ"));
await tv.evaluate(() => localStorage.setItem("qtech.lang", "en"));
await tv.goto(BASE + "#/board?branch=nope");
await tv.getByTestId("board-missing").waitFor();
ok("a wrong board link says so", true);

console.log("Admin switch for priority requests");
const adm = watch(await ctx.newPage(), "admin");
globalThis.__adm = adm;
await adm.goto(BASE + "#/admin");
await adm.getByRole("heading", { name: "Administrator sign-in" }).waitFor();
await adm.getByLabel("Official email").fill("admin.sbi@qtech.in");
await adm.getByLabel("Password", { exact: true }).fill("Admin@1234");
await adm.getByRole("button", { name: "Continue" }).click();
await adm.getByLabel("Verification code").waitFor();
await adm.getByLabel("Verification code").fill(await code(adm, "admin.sbi@qtech.in"));
await adm.getByRole("button", { name: "Verify and sign in" }).click();
await adm.getByTestId("admin-who").waitFor();
await adm.getByRole("button", { name: "Banks & branches" }).click();
await adm.getByTestId("features").waitFor();
ok("five switches now", (await adm.getByTestId("features").getByRole("switch").count()) === 5);
await adm.getByTestId("feat-priority").click();
await adm.getByText("Priority queue requests turned off.").waitFor();
await cit.goto(BASE + "?x=1#/book?service=sbi-savings&branch=sbi-vjn");
await cit.locator("#book-service").waitFor();
await cit.waitForTimeout(800);
ok("switched off: the booking page has no priority link", (await cit.getByTestId("priority-link").count()) === 0);
await cit.goto(BASE + "#/dashboard");
await cit.getByText(/No active token|Cancel booking/).first().waitFor();
if (await cit.getByRole("button", { name: "Cancel booking" }).count()) {
  await cit.getByRole("button", { name: "Cancel booking" }).click();
  await cit.getByRole("button", { name: "Yes, cancel" }).click();
  await cit.getByText("No active token").waitFor();
}
await cit.goto(BASE + "#/priority?bank=sbi");
await cit.locator('[data-testid="em-bank"][data-bank="sbi"]').waitFor();
const sbiRow = cit.locator('[data-testid="em-bank"][data-bank="sbi"]');
ok("bank with priority off: listed, marked 'Ask at the branch', not choosable", (await sbiRow.innerText()).includes("Ask at the branch") && (await sbiRow.isDisabled()));
ok("...and the page explains staff can still give priority", (await cit.getByTestId("em-bank-off").innerText()).includes("staff can still"));
ok("other banks still open", (await cit.locator('[data-testid="em-bank"][data-state="on"]').count()) === 5);
await cit.screenshot({ path: "tests/shots/61-priority-bank-off.png", fullPage: true });

ok("no errors in any page", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
