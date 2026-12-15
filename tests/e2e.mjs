import { chromium } from "playwright";
const BASE = "http://localhost:4173/";
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log(c ? "  PASS" : "  FAIL", n); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push("console: " + m.text()); });

const body = () => page.locator("body").innerText();
const shot = (n) => page.screenshot({ path: `tests/shots/${n}.png`, fullPage: true });

console.log("Signed out: only the sign-in page");
await page.goto(BASE);
await page.getByText("Sign in to Q-Tech").waitFor();
ok("the first page is sign-in", page.url().endsWith("#/login"));
ok("no menu, no banks, no services before signing in", (await page.locator("header nav").count()) === 0 && !(await body()).includes("Skip the Bank Queue."));
for (const p of ["#/services", "#/book", "#/documents", "#/track", "#/applications"]) {
  await page.goto(BASE + p);
  await page.getByText("Sign in to Q-Tech").waitFor();
}
ok("every customer page sends you to sign-in first", page.url().includes("#/login?next="));
await page.setViewportSize({ width: 390, height: 800 });
ok("no bottom tabs on the phone before signing in", (await page.getByTestId("bottom-tabs").count()) === 0);
await page.setViewportSize({ width: 1280, height: 850 });
await page.goto(BASE + "#/login");
await page.getByLabel("Email").fill("customer@demo.com");
await page.getByLabel("Password", { exact: true }).fill("Demo@1234");
await page.getByRole("button", { name: "Log in" }).click();
await page.waitForFunction(() => location.hash === "#/");

console.log("Home");
await page.getByText("Skip the Bank Queue.").waitFor();
await page.waitForFunction(() => document.querySelectorAll('[data-testid="bank-chip"]').length === 6);
let txt = await body();
ok("hero text shown", txt.includes("Skip the Bank Queue."));
ok("old hardcoded token A-042 is gone", !txt.includes("A-042"));
ok("no sample token on home (a token only appears after booking)", !/sample|S-000|people ahead/i.test(txt));
ok("Track application link is back (tracking is built now)", /track application/i.test(txt));
ok("customer site never links to admin/staff pages", (await page.locator('a[href*="admin"], a[href*="staff"]').count()) === 0);
ok("no admin/staff words on home", !/admin|staff|clerk|manager/i.test(txt));
await page.getByTestId("size-l").click();
ok("A+ in the top bar makes the text larger, and it is remembered", (await page.evaluate(() => document.documentElement.dataset.size + "|" + localStorage.getItem("qtech.textSize"))) === "l|l");
await page.getByTestId("size-m").click();
ok("the six 'I want to' links are there (with emergency / priority and loan check)", (await page.locator('[data-testid^="want-"]').count()) === 6);
ok("six banks to choose from on home", (await page.getByTestId("bank-chip").count()) === 6);
ok("bank names shown (SBI ... Axis)", ["SBI", "PNB", "Canara", "HDFC", "ICICI", "Axis"].every((b) => txt.includes(b)));
ok("says Q-Tech is not run by any bank", txt.includes("not run by any bank"));
await shot("01-home");
await page.getByTestId("bank-chip").filter({ hasText: "HDFC" }).click();
await page.getByTestId("service-card").first().waitFor();
ok("a bank on home opens that bank's services", page.url().includes("bank=hdfc") && (await page.getByTestId("service-bank").allInnerTexts()).every((x) => x.includes("HDFC")));
await page.goto(BASE);

console.log("Language switch");
const sel = page.locator("header select").first();
await sel.selectOption("hi");
await page.getByText("बैंक की कतार से बचें।").waitFor();
txt = await body();
ok("Hindi hero shown", txt.includes("बैंक की कतार से बचें।"));
ok("English hero hidden in Hindi", !txt.includes("Skip the Bank Queue."));
ok("html lang = hi", (await page.getAttribute("html", "lang")) === "hi");
await shot("02-home-hindi");
await sel.selectOption("kn");
await page.getByText("ಬ್ಯಾಂಕ್ ಸರದಿಯನ್ನು ತಪ್ಪಿಸಿ.").waitFor();
ok("Kannada hero shown", (await body()).includes("ಬ್ಯಾಂಕ್ ಸರದಿಯನ್ನು ತಪ್ಪಿಸಿ."));
await shot("03-home-kannada");
await page.reload();
await page.getByText("ಬ್ಯಾಂಕ್ ಸರದಿಯನ್ನು ತಪ್ಪಿಸಿ.").waitFor();
ok("language remembered after reload", (await page.getAttribute("html", "lang")) === "kn");
await page.locator("header select").first().selectOption("en");
await page.getByText("Skip the Bank Queue.").waitFor();

console.log("Dark mode");
await page.getByRole("button", { name: "Toggle dark mode" }).click();
ok("dark class applied", await page.evaluate(() => document.documentElement.classList.contains("dark")));
await page.reload();
ok("dark mode remembered", await page.evaluate(() => document.documentElement.classList.contains("dark")));
await page.getByRole("button", { name: "Toggle dark mode" }).click();

console.log("Buttons lead somewhere");
await page.getByRole("button", { name: "Book a Slot" }).first().click();
await page.locator("#book-service").waitFor();
ok("Book a Slot opens booking", page.url().includes("#/book"));
await page.goto(BASE);
await page.getByRole("button", { name: "Logout" }).first().click();
await page.getByText("Sign in to Q-Tech").waitFor();
ok("signing out goes back to the sign-in page", true);

console.log("Protected pages");
await page.goto(BASE + "#/dashboard");
await page.getByText("Sign in to Q-Tech").waitFor();
ok("dashboard redirects to login when logged out (and remembers where you were going)", page.url().includes("#/login") && page.url().includes("next=%2Fdashboard"));

console.log("Register validation");
await page.goto(BASE + "#/register");
await page.getByRole("button", { name: "Create account" }).click();
txt = await body();
ok("empty form shows validation errors", txt.includes("Enter your full name.") && txt.includes("Enter a valid email address."));
ok("no role field on register", (await page.locator("select").count()) === 1); // only the language select
txt = await body();
ok("no admin/staff words on register", !/admin|staff|clerk|manager/i.test(txt));
await shot("04-register-errors");

console.log("Register + OTP");
await page.getByLabel("Full name").fill("Test User");
await page.getByLabel("Email").fill("test.user@example.com");
await page.getByLabel("Mobile number (10 digits)").fill("9876501234");
await page.getByLabel("Password", { exact: true }).fill("Secret123");
await page.getByRole("button", { name: "Create account" }).click();
await page.getByText("Enter the 6-digit code").waitFor();
ok("moved to OTP page", page.url().includes("#/verify"));
await page.getByRole("button", { name: /Resend in/ }).waitFor();
ok("resend button is on a countdown", await page.getByRole("button", { name: /Resend in/ }).isDisabled());
await page.getByLabel("Verification code").fill("123456");
await page.getByRole("button", { name: "Verify" }).click();
await page.getByRole("alert").waitFor();
ok("wrong OTP rejected with message", /Wrong code/.test(await page.getByRole("alert").innerText()) );
await page.getByRole("button", { name: /Demo inbox/ }).click();
const code = (await page.locator(".font-mono").first().innerText()).trim();
ok("demo inbox shows a 6-digit code", /^\d{6}$/.test(code));
await shot("05-otp-inbox");
await page.getByLabel("Verification code").fill(code === "654321" ? "111111" : code);
await page.getByRole("button", { name: "Verify" }).click();
await page.waitForFunction(() => location.hash === "#/" || location.hash === "");
ok("after verify: lands on the home screen, not the dashboard", true);
await page.goto(BASE + "#/dashboard");
await page.getByText("No active token").waitFor();
ok("dashboard shows NO token", true);
txt = await body();
ok("dashboard has no hardcoded token/queue numbers", !/A-042|18 min/.test(txt));
await shot("06-dashboard-empty");

console.log("Session survives refresh");
await page.reload();
await page.getByText("No active token").waitFor();
ok("still logged in after refresh", true);

console.log("Profile");
await page.goto(BASE + "#/profile");
await page.getByLabel("Full name").waitFor();
await page.getByLabel("Mobile number (10 digits)").fill("12");
await page.getByRole("button", { name: "Save changes" }).click();
ok("profile validates phone", (await body()).includes("Enter a 10-digit mobile number."));
await page.getByLabel("Mobile number (10 digits)").fill("9000011111");
await page.getByRole("button", { name: "Save changes" }).click();
await page.getByText("Profile updated.").waitFor();
ok("profile saved toast", true);

console.log("Logout + login");
await page.getByRole("button", { name: "Logout" }).first().click();
await page.getByText("You have been logged out.").waitFor();
ok("logged out", true);
await page.goto(BASE + "#/login");
await page.getByLabel("Email").fill("test.user@example.com");
await page.getByLabel("Password", { exact: true }).fill("Wrong9999");
await page.getByRole("button", { name: "Log in" }).click();
await page.getByText("Wrong email or password.").waitFor();
ok("wrong password shows error", true);
await page.getByLabel("Password", { exact: true }).fill("Secret123");
await page.getByRole("button", { name: "Log in" }).click();
await page.waitForFunction(() => location.hash === "#/" || location.hash === "");
ok("correct password logs in and lands on the home screen", true);
await page.getByRole("button", { name: "Logout" }).first().click();
await page.getByText("Sign in to Q-Tech").waitFor();   // logout really finished

console.log("Forgot password");
await page.goto(BASE + "#/forgot");
await page.getByLabel("Email").fill("test.user@example.com");
await page.getByRole("button", { name: "Send code" }).click();
try { await page.getByLabel("Verification code").waitFor({ timeout: 5000 }); }
catch (e) { console.log("DEBUG url:", page.url()); console.log("DEBUG main:", (await page.locator("main").innerText()).replace(/\n+/g, " | ")); throw e; }
await page.getByRole("button", { name: /Demo inbox/ }).click();
let code2 = "";
for (let i = 0; i < 20 && (code2 === "" || code2 === code); i++) {   // wait for the NEW code, not the register one
  await page.waitForTimeout(250);
  code2 = (await page.locator(".font-mono").first().innerText()).trim();
}
await page.getByLabel("Verification code").fill(code2);
await page.getByLabel("New password").fill("Fresh12345");
await page.getByRole("button", { name: "Reset password" }).click();
try { await page.getByText("Sign in to Q-Tech").waitFor({ timeout: 5000 }); }
catch (e) { console.log("DEBUG code2:", code2, "url:", page.url()); console.log("DEBUG main:", (await page.locator("main").innerText()).replace(/\n+/g, " | ")); throw e; }
ok("password reset leads back to login", true);

console.log("Reset button only with ?dev=1");
await page.goto(BASE);
ok("no reset button on normal pages", (await page.getByText("Reset demo data").count()) === 0);
await page.goto(BASE + "?dev=1");
await page.getByText("Sign in to Q-Tech").waitFor();
ok("reset button visible with ?dev=1", (await page.getByText("Reset demo data").count()) === 1);

console.log("Mobile layout");
await page.setViewportSize({ width: 390, height: 800 });
await page.goto(BASE);
await page.getByText("Sign in to Q-Tech").waitFor();
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
ok("no horizontal scroll on phone width", !overflow);
await shot("07-home-mobile");

ok("no JS/console errors", errors.length === 0);
if (errors.length) console.log(errors.join("\n"));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
