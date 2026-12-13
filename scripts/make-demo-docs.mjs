// Makes test documents for every Q-Tech service: npm run demo-docs
// Output: public/demo-documents/ (open http://localhost:5173/demo-documents/ on a laptop or phone).
//
// Every file is a plain black-on-white text card or page marked SPECIMEN with made-up numbers and
// the demo customer's name. They carry the words a real document has, so the on-device checker can
// recognise them, but they look nothing like the real cards and cannot be used as real documents.
import { chromium } from "playwright";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "public/demo-documents";
const NAME = "DEMO CUSTOMER";
const PARENT = "RAMESH KUMAR";
const MARK = "SPECIMEN - FOR TESTING Q-TECH ONLY - NOT A REAL DOCUMENT";

const css = `body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;background:#fff}
.card{width:860px;height:540px;box-sizing:border-box;border:3px solid #333;padding:34px;font-weight:600;font-size:30px;background:#fff}
.card div{margin:8px 0}.mark{font-size:18px!important;font-weight:400;color:#444;margin-top:18px!important}
.page{padding:48px 56px;font-size:17px;line-height:1.55}.page h1{font-size:26px;margin:0 0 6px}.page h2{font-size:19px;margin:22px 0 6px}
table{border-collapse:collapse;width:100%;margin:10px 0}td,th{border:1px solid #555;padding:6px 8px;text-align:left;font-size:15px}
.foot{margin-top:30px;font-size:13px;color:#444;border-top:1px solid #999;padding-top:8px}`;

const card = (lines) => `<div class="card">${lines.map((l) => `<div>${l}</div>`).join("")}<div class="mark">${MARK}</div></div>`;
const page = (body) => `<div class="page">${body}<div class="foot">${MARK}</div></div>`;
const rows = (r) => `<table>${r.map((c) => `<tr>${c.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</table>`;

// ---------------------------------------------------------------- what to make
const ID = "1-id-and-kyc", INC = "2-income", HOME = "3-home-loan", EDU = "4-education-loan", GOLD = "5-gold-loan", BAD = "9-wrong-on-purpose";

const CARDS = {
  [`${ID}/pan-card.png`]: ["INCOME TAX DEPARTMENT", "GOVT. OF INDIA", "Permanent Account Number Card", "ABCPK1234F", `Name: ${NAME}`, "Date of Birth: 14/05/1999"],
  [`${ID}/aadhaar-card.png`]: ["Government of India", "Unique Identification Authority of India", NAME, "DOB: 14/05/1999   Male", "2345 6789 0124", "AADHAAR"],
  [`${ID}/passport.png`]: ["REPUBLIC OF INDIA   PASSPORT", "Type P   Country Code IND", "Passport No. K1234567", `Surname: CUSTOMER   Given name: DEMO`, "Nationality: INDIAN   Place of issue: BENGALURU", "P&lt;INDCUSTOMER&lt;&lt;DEMO&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;"],
  [`${ID}/driving-licence.png`]: ["Union of India", "Driving Licence", "KA05 20190012345", `Name: ${NAME}`, "Valid Till: 13/05/2039", "COV: LMV   Transport Department"],
  [`${ID}/voter-id.png`]: ["ELECTION COMMISSION OF INDIA", "ELECTOR PHOTO IDENTITY CARD (EPIC)", "ABC1234567", `Elector's Name: ${NAME}`, `Father's Name: ${PARENT}`],
  [`${EDU}/parent-pan-card.png`]: ["INCOME TAX DEPARTMENT", "GOVT. OF INDIA", "Permanent Account Number Card", "BCDPK5678G", `Name: ${PARENT}`, "Date of Birth: 02/03/1970"],
};

const PAGES = {
  [`${ID}/aadhaar-card.pdf`]: page(`<h1>Aadhaar</h1><p>Government of India<br>Unique Identification Authority of India</p><p>${NAME}<br>DOB: 14/05/1999<br>Male</p><p style="font-size:26px;font-weight:bold">2345 6789 0124</p><h2>Address</h2><p>12, 4th Cross, Vijayanagar, Bengaluru 560040</p>`),
  [`${ID}/form-60.pdf`]: page(`<h1>FORM NO. 60</h1><p>[See second proviso to rule 114B]</p><p>Form for declaration to be filed by an individual who does not have a permanent account number and who enters into any transaction specified in rule 114B.</p>${rows([["Full name", NAME], ["Date of birth", "14/05/1999"], ["Address", "12, 4th Cross, Vijayanagar, Bengaluru 560040"], ["Transaction", "Opening of a bank account"], ["Estimated total income", "Rs 3,00,000"]])}<p>I, ${NAME}, do hereby declare that what is stated above is true to the best of my knowledge.</p>`),
  [`${ID}/nrega-job-card.pdf`]: page(`<h1>NREGA Job Card</h1><p>Mahatma Gandhi National Rural Employment Guarantee Act</p>${rows([["Job card no.", "KA-01-002-003-004/123"], ["Head of household", NAME], ["Address", "12, 4th Cross, Vijayanagar, Bengaluru 560040"]])}<p>Signed: State Government officer (specimen)</p>`),
  [`${ID}/npr-letter.pdf`]: page(`<h1>National Population Register</h1><p>Letter confirming name and address</p>${rows([["Name", NAME], ["Address", "12, 4th Cross, Vijayanagar, Bengaluru 560040"]])}`),
  [`${ID}/utility-bill.pdf`]: page(`<h1>Electricity Bill</h1><p>Bengaluru power supply (specimen)</p>${rows([["Consumer number", "1234567890"], ["Name", NAME], ["Address", "12, 4th Cross, Vijayanagar, Bengaluru 560040"], ["Bill date", "01/11/2026"], ["Units consumed", "120 kWh"], ["Amount due", "Rs 840"], ["Due date", "15/11/2026"]])}`),
  [`${INC}/salary-slips.pdf`]: page(`<h1>ACME PRIVATE LIMITED</h1><p>PAY SLIP FOR THE MONTHS OF AUGUST, SEPTEMBER, OCTOBER 2026</p><p>Employee: ${NAME} &nbsp; Employee ID: E1001</p>${rows([["Earnings", "Amount", "Deductions", "Amount"], ["Basic", "30,000", "Provident Fund", "1,800"], ["HRA", "12,000", "Professional Tax", "200"], ["Special allowance", "6,000", "Income tax (TDS)", "1,500"], ["Gross", "48,000", "Total deductions", "3,500"]])}<p><b>NET PAY: Rs 44,500</b> per month</p>`),
  [`${INC}/bank-statement.pdf`]: page(`<h1>STATEMENT OF ACCOUNT</h1><p>Account holder: ${NAME}<br>Account no.: XXXXXXXX4321 &nbsp; IFSC: DEMO0000001<br>Period: 01/05/2026 to 31/10/2026</p><p>Opening Balance: Rs 10,000.00</p>${rows([["Date", "Narration", "Withdrawal", "Deposit", "Balance"], ["01/10/2026", "SALARY ACME PVT LTD", "", "44,500.00", "54,500.00"], ["05/10/2026", "RENT", "15,000.00", "", "39,500.00"], ["20/10/2026", "UPI GROCERY", "2,300.00", "", "37,200.00"]])}<p>Closing Balance: Rs 37,200.00</p>`),
  [`${INC}/income-tax-return-itr-v.pdf`]: page(`<h1>INDIAN INCOME TAX RETURN ACKNOWLEDGEMENT (ITR-V)</h1><p>Assessment Year 2026-27</p>${rows([["Name", NAME], ["Form", "ITR-1"], ["Gross total income", "5,76,000"], ["Total tax paid", "18,000"]])}<p>Assessment Year 2025-26: filed (specimen)</p>`),
  [`${INC}/form-16.pdf`]: page(`<h1>FORM NO. 16</h1><p>[See rule 31(1)(a)] Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source on salary</p>${rows([["Employer", "ACME PRIVATE LIMITED"], ["Employee", NAME], ["Period", "01/04/2025 to 31/03/2026"], ["TDS deducted", "18,000"]])}`),
  [`${HOME}/sale-agreement.pdf`]: page(`<h1>AGREEMENT FOR SALE</h1><p>This agreement for sale of Flat No. 304, Demo Residency, Vijayanagar, Bengaluru, is made between DEMO BUILDERS (seller) and ${NAME} (buyer).</p>${rows([["Property", "Flat 304, Demo Residency"], ["Sale price", "Rs 45,00,000"], ["Registered at", "Sub-Registrar office (specimen)"]])}`),
  [`${HOME}/building-plan.pdf`]: page(`<h1>APPROVED BUILDING PLAN</h1><p>Sanctioned plan for Demo Residency, Vijayanagar. Plot no. 18. Occupancy certificate to follow.</p>${rows([["Property", "Demo Residency"], ["Floors", "G + 4"]])}`),
  [`${HOME}/noc-from-builder.pdf`]: page(`<h1>NO OBJECTION CERTIFICATE</h1><p>DEMO BUILDERS has no objection to ${NAME} mortgaging Flat No. 304, Demo Residency (property) to the bank.</p>`),
  [`${EDU}/admission-letter.pdf`]: page(`<h1>PROVISIONAL ADMISSION LETTER</h1><p>Demo Institute of Technology, Bengaluru (affiliated University)</p><p>Dear ${NAME}, we are pleased to offer you admission to M.Tech (Computer Science) for the academic year 2026-27.</p>`),
  [`${EDU}/fee-structure.pdf`]: page(`<h1>Fee structure and schedule of expenses</h1><p>Demo Institute of Technology, academic year 2026-27, for ${NAME}</p>${rows([["Tuition", "1,20,000"], ["Hostel", "60,000"], ["Books and equipment", "20,000"], ["Total", "2,00,000"]])}`),
  [`${EDU}/marksheet.pdf`]: page(`<h1>STATEMENT OF MARKS</h1><p>Visvesvaraya Technological University (specimen) - B.E. final semester</p><p>Name: ${NAME}</p>${rows([["Subject", "Marks", "Grade"], ["Algorithms", "86", "A"], ["Databases", "91", "S"]])}<p>RESULT: PASSED with first class</p>`),
  [`${EDU}/parent-income-proof.pdf`]: page(`<h1>PAY SLIP FOR THE MONTH OF OCTOBER 2026</h1><p>Employee: ${PARENT}</p>${rows([["Earnings", "Gross 60,000"], ["Deductions", "4,000"]])}<p>NET PAY: Rs 56,000</p>`),
  [`${GOLD}/gold-purchase-bill.pdf`]: page(`<h1>TAX INVOICE</h1><p>DEMO JEWELLERS, Jayanagar, Bengaluru (specimen)</p><p>Customer: ${NAME}</p>${rows([["Item", "Purity", "Gross Wt (g)", "Net Wt (g)", "HUID"], ["Gold chain", "22K", "25.50", "25.50", "AB12CD"], ["Gold bangles (2)", "20K", "33.50", "30.00", "EF34GH"]])}<p>BIS hallmarked gold ornaments.</p>`),
  [`${GOLD}/ownership-declaration.pdf`]: page(`<h1>Declaration of ownership of gold ornaments</h1><p>I, ${NAME}, residing at 12, 4th Cross, Vijayanagar, Bengaluru 560040, declare that the gold ornaments listed below belong to me. They were received as a gift at my wedding and I have no purchase bill.</p>${rows([["Gold chain", "1 piece", "about 25 g"], ["Gold bangles", "2 pieces", "about 30 g"]])}<p>Signature: ${NAME} &nbsp; Date: 11/11/2026</p>`),
  [`${BAD}/random-letter.pdf`]: page(`<p>Dear friend, here are my notes about the trip to the hills last summer. We walked a lot, ate well and took many pictures by the lake.</p>`),
};

// ---------------------------------------------------------------- render
rmSync(OUT, { recursive: true, force: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ deviceScaleFactor: 1 });
const p = await ctx.newPage();
const save = (rel, buf) => {
  const f = join(OUT, rel);
  mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(f, buf);
};
const set = (html) => p.setContent(`<style>${css}</style>${html}`);

for (const [rel, lines] of Object.entries(CARDS)) {
  await set(card(lines));
  save(rel, await p.locator(".card").screenshot({ type: "png" }));
}
for (const [rel, html] of Object.entries(PAGES)) {
  await set(html);
  save(rel, await p.pdf({ format: "A4" }));
}
// Passport-size photos: shapes only, no writing.
const face = (bg, w = 350, h = 450) =>
  `<div id="f" style="width:${w}px;height:${h}px;background:${bg};position:relative;overflow:hidden">` +
  `<div style="position:absolute;left:${w / 2 - 80}px;top:${h * 0.15}px;width:160px;height:200px;border-radius:50%;background:#e0b48a"></div>` +
  `<div style="position:absolute;left:${w / 2 - 140}px;top:${h * 0.64}px;width:280px;height:220px;border-radius:50% 50% 0 0;background:#1e3a8a"></div></div>`;
await set(face("#cfe3f5"));
save(`${ID}/passport-photo.jpg`, await p.locator("#f").screenshot({ type: "jpeg", quality: 85 }));
// A scanned Aadhaar: a PDF with only a picture in it (no text layer), read by OCR.
const aadhaarPng = (await import("node:fs")).readFileSync(join(OUT, ID, "aadhaar-card.png")).toString("base64");
await set(`<img src="data:image/png;base64,${aadhaarPng}" style="width:640px;margin:40px">`);
save(`${ID}/aadhaar-card-scanned.pdf`, await p.pdf({ format: "A4" }));
// Wrong on purpose.
await set(face("#f8fafc", 1200, 500));
save(`${BAD}/wide-landscape-photo.png`, await p.locator("#f").screenshot({ type: "png" }));
await set(`<div id="f" style="width:600px;height:400px;background:#fff"></div>`);
save(`${BAD}/blank-page.png`, await p.locator("#f").screenshot({ type: "png" }));
await browser.close();

// ---------------------------------------------------------------- index page
const files = [...Object.keys(CARDS), ...Object.keys(PAGES), `${ID}/passport-photo.jpg`, `${ID}/aadhaar-card-scanned.pdf`, `${BAD}/wide-landscape-photo.png`, `${BAD}/blank-page.png`].sort();
const GUIDE = [
  ["Every service", "Identity & address proof: aadhaar-card.pdf (or .png, -scanned.pdf, passport.png, driving-licence.png, voter-id.png). PAN: pan-card.png (or form-60.pdf). Photo: passport-photo.jpg."],
  ["Savings account", "Utility bill (optional): utility-bill.pdf"],
  ["Re-KYC", "PAN is optional"],
  ["Personal loan", "salary-slips.pdf, bank-statement.pdf"],
  ["Home loan", "salary-slips.pdf, form-16.pdf, income-tax-return-itr-v.pdf, bank-statement.pdf, sale-agreement.pdf, building-plan.pdf, noc-from-builder.pdf"],
  ["Education loan", "admission-letter.pdf, fee-structure.pdf, marksheet.pdf, parent-pan-card.png, parent-income-proof.pdf"],
  ["Gold loan", "gold-purchase-bill.pdf or ownership-declaration.pdf; income proof (optional): salary-slips.pdf. List: chain 25.5 g 22K, bangles x2 30 g 20K."],
  ["Wrong on purpose", "pan-card.png in the Aadhaar slot, aadhaar-card.png in the PAN slot, pan-card.png in the photo slot, wide-landscape-photo.png or blank-page.png as the photo, random-letter.pdf anywhere: should be refused or flagged."],
];
writeFileSync(
  join(OUT, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Q-Tech demo documents</title>
<style>body{font-family:system-ui,Arial,sans-serif;max-width:860px;margin:0 auto;padding:20px 16px;color:#0f172a;background:#fff}h1{font-size:22px}h2{font-size:16px;margin-top:22px}
li{margin:6px 0}a{color:#1d4ed8}table{border-collapse:collapse;width:100%}td{border:1px solid #cbd5e1;padding:6px;vertical-align:top;font-size:14px}.note{background:#fef3c7;padding:10px;border-radius:8px;font-size:14px}</style></head><body>
<h1>Q-Tech demo documents</h1><p class="note">Test files only. Each is marked SPECIMEN, uses made-up numbers and the demo customer's name (Demo Customer). They are not real documents.
Log in as <b>customer@demo.com</b> so the name check matches. Tap a file to download it, then upload it in the app.</p>
<h2>Which file goes where</h2><table>${GUIDE.map(([a, b]) => `<tr><td><b>${a}</b></td><td>${b}</td></tr>`).join("")}</table>
${[ID, INC, HOME, EDU, GOLD, BAD].map((dir) => `<h2>${dir.slice(2).replace(/-/g, " ")}</h2><ul>${files.filter((f) => f.startsWith(dir + "/")).map((f) => `<li><a href="${f}" download>${f.split("/")[1]}</a></li>`).join("")}</ul>`).join("")}
</body></html>`,
);
console.log(`Made ${files.length} demo documents in ${OUT}/ (index.html lists them).`);
