// Run with: npx tsx tests/ai.test.ts
// The AI document rules (docRules.ts) on sample text, the way OCR returns it (with typical mistakes).
import { judge, maskNumber, verhoeffOk } from "../src/lib/docRules.ts";

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); }
}
const O = { engine: "ocr" as const, ms: 1, fullName: "Demo Customer" };

const PAN = `INCOME TAX DEPARTMENT  GOVT. OF INDIA\nPermanent Account Number Card\nABCPK1234F\nName\nDEMO CUSTOMER\nFather's Name\nRAMESH KUMAR`;
const PAN_OCR_NOISE = `lNCOME TAX DEPARTMENT GOVT. OF INDIA\nPermanent Account Number\nABCPKl234F\nDEMO CUSTOMER`; // l for I, l for 1
const AADHAAR = `Government of India\nDEMO CUSTOMER\nDOB: 14/05/1999\nMale\n2345 6789 0124\nAadhaar - Aam Aadmi ka Adhikar`;
const AADHAAR_MASKED = `Unique Identification Authority of India\nDEMO CUSTOMER\nXXXX XXXX 4321\nAADHAAR`;
const VOTER = `ELECTION COMMISSION OF INDIA\nIDENTITY CARD\nABC1234567\nElector's Name: Demo Customer`;
const PASSPORT = `REPUBLIC OF INDIA\nPASSPORT\nType P  Country Code IND  Passport No. K1234567\nP<INDCUSTOMER<<DEMO<<<<<<<<<<<<<<<<<<<<<`;
const DL = `Union of India\nDriving Licence\nKA05 20190012345\nName: DEMO CUSTOMER\nValid Till: 2039\nCOV: LMV`;
const SALARY = `ACME PVT LTD\nPAY SLIP FOR THE MONTH OF OCTOBER\nEarnings Basic 30000 HRA 12000\nDeductions PF 1800\nNET PAY 40200`;
const STATEMENT = `STATEMENT OF ACCOUNT\nIFSC SBIN0000001\nOpening Balance 10,000\nWithdrawal Deposit\nClosing Balance 12,000`;

console.log("Right document");
let r = judge("pan", PAN, O);
ok("PAN card recognised", r.verdict === "match" && r.detected === "pan");
ok("PAN number found and masked", r.number === "XXXXXX234F");
ok("applicant's name found on the PAN", r.nameMatch === true && r.findings.includes("ai.f.nameOk"));
r = judge("pan", PAN_OCR_NOISE, O);
ok("PAN still recognised when OCR misreads I as l and 1 as l", r.verdict === "match" && r.number === "XXXXXX234F");
r = judge("aadhaar", AADHAAR, O);
ok("Aadhaar recognised, number masked to last 4", r.verdict === "match" && r.number === "XXXX XXXX 0124");
r = judge("aadhaar", "Government of India DEMO CUSTOMER DOB: 14/05/1999 2345 6789 0124 AADHAAR", O);
ok("Aadhaar number found right after the date of birth on one line", r.number === "XXXX XXXX 0124");
r = judge("aadhaar", AADHAAR_MASKED, O);
ok("masked Aadhaar accepted", r.verdict === "match" && r.number === "XXXX XXXX 4321");
ok("Voter ID recognised", judge("voter", VOTER, O).verdict === "match");
ok("Passport recognised (MRZ line)", judge("passport", PASSPORT, O).verdict === "match");
ok("Driving licence recognised", judge("dl", DL, O).verdict === "match");
ok("Salary slip recognised", judge("salary_slip", SALARY, O).verdict === "match");
ok("Bank statement recognised", judge("bank_statement", STATEMENT, O).verdict === "match");

console.log("Wrong document in the slot");
r = judge("pan", AADHAAR, O);
ok("Aadhaar uploaded as PAN: refused, says it is an Aadhaar", r.verdict === "mismatch" && r.detected === "aadhaar");
r = judge("aadhaar", PAN, O);
ok("PAN uploaded as Aadhaar: refused, says it is a PAN", r.verdict === "mismatch" && r.detected === "pan");
ok("Voter ID uploaded as passport: refused", judge("passport", VOTER, O).verdict === "mismatch");
ok("Salary slip uploaded as bank statement: refused", judge("bank_statement", SALARY, O).detected === "salary_slip");
r = judge("pan", "Hello this is a random letter about nothing in particular, signed by me.", O);
ok("random text: not sure (unreadable), not accepted as PAN", r.verdict === "unreadable");
ok("blank or very blurry image: unreadable", judge("pan", "  ~ .. ", O).verdict === "unreadable");

console.log("Details the clerk sees");
ok("company PAN (4th letter not P) is flagged", judge("pan", PAN.replace("ABCPK1234F", "ABCCK1234F"), O).findings.includes("ai.f.panNotPerson"));
ok("name not on the card is flagged", judge("pan", PAN, { ...O, fullName: "Someone Else" }).findings.includes("ai.f.nameMissing"));
ok("Aadhaar checksum (Verhoeff) works", verhoeffOk("2363") && !verhoeffOk("2364"));
ok("number masking keeps only the last 4", maskNumber("voter", "ABC1234567") === "XXXXXX4567");

console.log("Passport-size photo");
ok("a picture with no text, portrait: accepted as a photo", judge("photo", "", { ...O, image: { w: 350, h: 450 } }).verdict === "match");
ok("a scanned document instead of a photo: refused", judge("photo", PAN, { ...O, image: { w: 860, h: 540 } }).verdict === "mismatch");
ok("a picture full of text: refused", judge("photo", "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", { ...O, image: { w: 400, h: 500 } }).verdict === "mismatch");
ok("a wide landscape picture: not sure", judge("photo", "", { ...O, image: { w: 1600, h: 600 } }).verdict === "unreadable");
ok("a PDF in the photo slot: refused", judge("photo", "", O).verdict === "mismatch");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
