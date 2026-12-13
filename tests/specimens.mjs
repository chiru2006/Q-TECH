// Test documents, drawn by the browser itself. Plain black-on-white text cards marked SPECIMEN:
// they carry the words a real card has (so the on-device reader can recognise them) but look
// nothing like the real cards and use made-up numbers.
const card = (lines, w = 860, h = 540) =>
  `<div style="width:${w}px;height:${h}px;background:#fff;color:#111;font:600 30px Arial,sans-serif;padding:36px;box-sizing:border-box;border:3px solid #333">` +
  lines.map((l) => `<div style="margin:10px 0">${l}</div>`).join("") +
  `</div>`;

export const PAN_LINES = ["INCOME TAX DEPARTMENT", "GOVT. OF INDIA", "Permanent Account Number Card", "ABCPK1234F", "Name: DEMO CUSTOMER", "SPECIMEN"];
export const AADHAAR_LINES = ["Government of India", "Unique Identification Authority of India", "DEMO CUSTOMER", "DOB: 14/05/1999", "2345 6789 0124", "AADHAAR  SPECIMEN"];

export async function makeSpecimens(ctx) {
  const p = await ctx.newPage();
  const shot = async (html, type = "png") => {
    await p.setContent(`<body style="margin:0">${html}</body>`);
    return p.locator("body > div").first().screenshot({ type });
  };
  const PAN_PNG = await shot(card(PAN_LINES));
  const AADHAAR_PNG = await shot(card(AADHAAR_LINES));
  // A portrait "photo": shapes only, no writing.
  const face = (bg) =>
    `<div style="width:350px;height:450px;background:${bg};position:relative;overflow:hidden">` +
    `<div style="position:absolute;left:95px;top:70px;width:160px;height:200px;border-radius:50%;background:#e0b48a"></div>` +
    `<div style="position:absolute;left:35px;top:290px;width:280px;height:220px;border-radius:50% 50% 0 0;background:#1e3a8a"></div></div>`;
  const PHOTO_JPG = await shot(face("#cfe3f5"), "jpeg");
  const PHOTO_PNG = await shot(face("#f1f5f9"));
  // An Aadhaar specimen as a two-page PDF with a real text layer.
  await p.setContent(
    `<div style="font:28px Arial">${AADHAAR_LINES.map((l) => `<p>${l}</p>`).join("")}</div>` +
      `<div style="page-break-after:always"></div><p style="font:28px Arial">Address: 12, 4th Cross, Vijayanagar, Bengaluru 560040</p>`,
  );
  const AADHAAR_PDF = await p.pdf({ format: "A4" });
  // A two-page electricity bill (page 2: payment details), for the PDF preview's page buttons.
  await p.setContent(
    `<p style="font:24px Arial">Electricity bill. Consumer number 123456. Bill date 01/11/2026. Amount due Rs 840. Units consumed 120. SPECIMEN</p>` +
      `<div style="page-break-after:always"></div><p style="font:24px Arial">How to pay: online, at the counter, or by UPI. SPECIMEN</p>`,
  );
  const BILL_PDF = await p.pdf({ format: "A4" });
  await p.setContent(`<p style="font:24px Arial">Dear friend, here are my holiday notes about the trip to the hills last summer.</p>`);
  const LETTER_PDF = await p.pdf({ format: "A4" });
  await p.close();
  return { PAN_PNG, AADHAAR_PNG, PHOTO_JPG, PHOTO_PNG, AADHAAR_PDF, BILL_PDF, LETTER_PDF };
}
