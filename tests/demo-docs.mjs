// Run with: node tests/demo-docs.mjs   (after npm run demo-docs)
// Runs the app's own on-device checker (src/lib/docAi.ts) in a real browser on every demo document,
// in the slot it is meant for and in slots it is NOT meant for.
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";

const PORT = 5199;
const BASE = `http://localhost:${PORT}/`;
spawnSync("node", ["scripts/copy-ocr.mjs"], { stdio: "inherit" });
const server = spawn("npx", ["vite", "--port", String(PORT), "--strictPort"], { stdio: "ignore", shell: true });
const stop = () => { try { process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]) : server.kill("SIGTERM"); } catch {} };
process.on("exit", stop);
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 500));
}

const ID = "1-id-and-kyc", INC = "2-income", HOME = "3-home-loan", EDU = "4-education-loan", GOLD = "5-gold-loan", BAD = "9-wrong-on-purpose";
const ME = "Demo Customer", PARENT = "";
// [file, slot, expected verdict, expected detected kind (for mismatches), name to check]
const CASES = [
  [`${ID}/aadhaar-card.pdf`, "aadhaar", "match"],
  [`${ID}/aadhaar-card.png`, "aadhaar", "match"],
  [`${ID}/aadhaar-card-scanned.pdf`, "aadhaar", "match"],
  [`${ID}/pan-card.png`, "pan", "match"],
  [`${ID}/passport.png`, "passport", "match"],
  [`${ID}/driving-licence.png`, "dl", "match"],
  [`${ID}/voter-id.png`, "voter", "match"],
  [`${ID}/form-60.pdf`, "form60", "match"],
  [`${ID}/utility-bill.pdf`, "utility_bill", "match"],
  [`${ID}/passport-photo.jpg`, "photo", "match"],
  [`${INC}/salary-slips.pdf`, "salary_slip", "match"],
  [`${INC}/bank-statement.pdf`, "bank_statement", "match"],
  [`${INC}/income-tax-return-itr-v.pdf`, "itr", "match"],
  [`${INC}/form-16.pdf`, "form16", "match"],
  [`${HOME}/sale-agreement.pdf`, "property", "match"],
  [`${HOME}/building-plan.pdf`, "property", "match"],
  [`${HOME}/noc-from-builder.pdf`, "property", "match"],
  [`${EDU}/admission-letter.pdf`, "admission", "match"],
  [`${EDU}/marksheet.pdf`, "marksheet", "match"],
  [`${EDU}/parent-pan-card.png`, "pan", "match", null, PARENT],
  [`${GOLD}/gold-purchase-bill.pdf`, "gold_bill", "match"],
  // wrong on purpose
  [`${ID}/pan-card.png`, "aadhaar", "mismatch", "pan"],
  [`${ID}/aadhaar-card.png`, "pan", "mismatch", "aadhaar"],
  [`${ID}/voter-id.png`, "passport", "mismatch", "voter"],
  [`${ID}/pan-card.png`, "photo", "mismatch"],
  [`${INC}/salary-slips.pdf`, "bank_statement", "mismatch", "salary_slip"],
  [`${BAD}/random-letter.pdf`, "pan", "unreadable"],
  [`${BAD}/random-letter.pdf`, "gold_bill", "unreadable"],
  [`${BAD}/wide-landscape-photo.png`, "photo", "unreadable"],
  [`${BAD}/blank-page.png`, "pan", "unreadable"],
];

let pass = 0, fail = 0;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(BASE);
for (const [file, slot, want, detected, name = ME] of CASES) {
  const r = await page.evaluate(
    async ({ file, slot, name }) => {
      const { analyzeDocument } = await import("/src/lib/docAi.ts");
      const blob = await (await fetch("/demo-documents/" + file)).blob();
      const f = new File([blob], file.split("/")[1], { type: blob.type });
      return analyzeDocument(f, slot, { fullName: name });
    },
    { file, slot, name },
  );
  const good = r.verdict === want && (!detected || r.detected === detected) && (want !== "match" || !name || r.nameMatch !== false);
  if (good) pass++;
  else fail++;
  console.log(`  ${good ? "PASS" : "FAIL"} ${file} in the ${slot} slot → ${r.verdict}${r.verdict === "mismatch" ? " (" + r.detected + ")" : ""}${r.number ? " " + r.number : ""}${r.nameMatch === true ? " · name found" : r.nameMatch === false ? " · NAME MISSING" : ""} [${r.engine}, ${r.ms} ms]`);
}
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
stop();
process.exit(fail ? 1 : 0);
