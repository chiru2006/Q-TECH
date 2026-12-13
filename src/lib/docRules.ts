// What a document must look like, read from its text. Pure functions: no browser needed,
// so the same rules can run on a server later. The OCR that produces the text is in docAi.ts.
import type { AiKind, AiResult } from "./types";

export const AI_KINDS: AiKind[] = [
  "pan",
  "aadhaar",
  "voter",
  "passport",
  "dl",
  "photo",
  "salary_slip",
  "bank_statement",
  "utility_bill",
  "itr",
  "form16",
  "form60",
  "admission",
  "marksheet",
  "property",
  "gold_bill",
];

type Rule = { words: [RegExp, number][]; number?: (t: string) => string | null; numberScore?: number };

/** Verhoeff checksum, used by every real Aadhaar number. */
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export function verhoeffOk(num: string): boolean {
  let c = 0;
  const digits = num.split("").reverse().map(Number);
  digits.forEach((d, i) => (c = D[c][P[i % 8][d]]));
  return c === 0;
}

// OCR often swaps look-alike characters. Fix them only where the format says letter or digit.
const toLetter: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "8": "B", "6": "G" };
const toDigit: Record<string, string> = { O: "0", D: "0", Q: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6", T: "7" };
const shape = (tok: string, mask: string) =>
  tok
    .split("")
    .map((ch, i) => (mask[i] === "A" ? toLetter[ch] ?? ch : toDigit[ch] ?? ch))
    .join("");

function findPan(t: string): string | null {
  for (const tok of t.match(/\b[A-Z0-9]{10}\b/g) ?? []) {
    const s = shape(tok, "AAAAA9999A");
    if (/^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/.test(s)) return s;
  }
  return null;
}
function findAadhaar(t: string): string | null {
  const masked = t.match(/X{4}\s?X{4}\s?(\d{4})/);
  // Overlapping search on one line: "DOB 1999 2345 6789 0124" must still find 2345 6789 0124.
  for (const [, m] of t.matchAll(/(?=\b(\d{4}[ \t]?\d{4}[ \t]?\d{4})\b)/g)) {
    const n = m.replace(/\s/g, "");
    if (/^[2-9]/.test(n) && verhoeffOk(n)) return n;
  }
  return masked ? "XXXXXXXX" + masked[1] : null;
}
const findVoter = (t: string) => (t.match(/\b[A-Z]{3}\d{7}\b/) ?? [])[0] ?? null;
const findPassport = (t: string) => (t.match(/P<IND/) ? (t.match(/\b[A-Z]\d{7}\b/) ?? ["MRZ"])[0] : (t.match(/\b[A-Z]\d{7}\b/) ?? [])[0] ?? null);
const findDl = (t: string) => (t.match(/\b[A-Z]{2}[-\s]?\d{2}[-\s]?\d{4}[-\s]?\d{7}\b/) ?? [])[0]?.replace(/[-\s]/g, "") ?? null;

const RULES: Record<Exclude<AiKind, "photo">, Rule> = {
  pan: {
    words: [[/INCOME\s*TAX\s*DEPARTMENT/, 3], [/PERMANENT\s*ACCOUNT\s*NUMBER/, 3], [/\bPAN\b/, 1], [/GOVT\.?\s*OF\s*INDIA/, 1]],
    number: findPan,
    numberScore: 4,
  },
  aadhaar: {
    words: [[/AADHAAR|AADHAR/, 3], [/UNIQUE\s*IDENTIFICATION\s*AUTHORITY/, 3], [/MERA\s*AADHAAR|MERI\s*PEHCHAN/, 2], [/\bVID\b/, 1], [/GOVERNMENT\s*OF\s*INDIA/, 1]],
    number: findAadhaar,
    numberScore: 4,
  },
  voter: {
    words: [[/ELECTION\s*COMMISSION\s*OF\s*INDIA/, 4], [/ELECTOR/, 2], [/IDENTITY\s*CARD/, 1], [/\bEPIC\b/, 2]],
    number: findVoter,
    numberScore: 2,
  },
  passport: {
    words: [[/REPUBLIC\s*OF\s*INDIA/, 2], [/PASSPORT/, 3], [/P<IND/, 4], [/NATIONALITY/, 1], [/PLACE\s*OF\s*ISSUE/, 1]],
    number: findPassport,
    numberScore: 1,
  },
  dl: {
    words: [[/DRIVING\s*LICEN[CS]E/, 4], [/TRANSPORT/, 1], [/VALID\s*TILL|VALIDITY/, 1], [/\bCOV\b|CLASS\s*OF\s*VEHICLE/, 2]],
    number: findDl,
    numberScore: 3,
  },
  salary_slip: {
    words: [[/PAY\s*SLIP|SALARY\s*SLIP|PAYSLIP/, 4], [/NET\s*PAY|NET\s*SALARY/, 2], [/GROSS/, 1], [/EARNINGS/, 1], [/DEDUCTIONS/, 1], [/\bBASIC\b/, 1]],
  },
  bank_statement: {
    words: [[/STATEMENT\s*OF\s*ACCOUNT|ACCOUNT\s*STATEMENT/, 4], [/OPENING\s*BALANCE|CLOSING\s*BALANCE/, 2], [/\bIFSC\b/, 1], [/WITHDRAWAL|DEBIT/, 1], [/DEPOSIT|CREDIT/, 1]],
  },
  utility_bill: {
    words: [[/ELECTRICITY|POWER\s*SUPPLY|WATER\s*SUPPLY|GAS\s*BILL|TELEPHONE/, 2], [/\bBILL\b/, 1], [/CONSUMER\s*(NO|NUMBER|ID)/, 2], [/\bUNITS\b|\bKWH\b/, 2], [/DUE\s*DATE/, 1]],
  },
  itr: { words: [[/INCOME\s*TAX\s*RETURN|ITR-?V/, 4], [/ASSESSMENT\s*YEAR/, 2], [/ACKNOWLEDGEMENT/, 1]] },
  form16: { words: [[/FORM\s*(NO\.?\s*)?16\b/, 4], [/SECTION\s*203/, 2], [/\bTDS\b|TAX\s*DEDUCTED/, 2]] },
  form60: { words: [[/FORM\s*(NO\.?\s*)?60\b/, 4], [/DOES\s*NOT\s*HAVE|NOT\s*ALLOTTED.*PERMANENT/, 2], [/RULE\s*114B/, 2]] },
  admission: { words: [[/ADMISSION/, 3], [/OFFER\s*LETTER|PROVISIONAL/, 2], [/UNIVERSITY|COLLEGE|INSTITUTE/, 1], [/ACADEMIC\s*YEAR/, 1]] },
  marksheet: { words: [[/MARKS?\s*SHEET|STATEMENT\s*OF\s*MARKS|GRADE\s*CARD/, 4], [/\bMARKS\b|\bGRADE\b/, 1], [/RESULT|PASSED/, 1], [/BOARD|UNIVERSITY/, 1]] },
  gold_bill: {
    words: [[/HALLMARK|\bHUID\b|\bBIS\b/, 3], [/JEWELL?ERS?|JEWELLERY|ORNAMENTS?/, 2], [/\b(22|20|18)\s*(K|KT|CT|KARAT|CARAT)\b/, 2], [/GROSS\s*(WT|WEIGHT)|NET\s*(WT|WEIGHT)/, 2], [/\bGOLD\b/, 1], [/INVOICE/, 1]],
  },
  property: {
    words: [[/SALE\s*DEED|AGREEMENT\s*(FOR|OF)\s*SALE|ALLOTMENT\s*LETTER/, 4], [/BUILDING\s*PLAN|OCCUPANCY\s*CERTIFICATE|NO\s*OBJECTION/, 3], [/PROPERTY|FLAT|PLOT/, 1], [/SUB-?\s*REGISTRAR/, 2]],
  },
};

const NEED = 4; // score at which we say "this is X"

export function scoreText(text: string): Record<string, { score: number; number: string | null }> {
  const t = text.toUpperCase().replace(/[‐-―]/g, "-");
  const out: Record<string, { score: number; number: string | null }> = {};
  for (const [kind, r] of Object.entries(RULES)) {
    let score = 0;
    for (const [re, w] of r.words) if (re.test(t)) score += w;
    const number = r.number ? r.number(t) : null;
    if (number) score += r.numberScore ?? 0;
    out[kind] = { score, number };
  }
  return out;
}

/** Mask ID numbers: only the last characters are kept, like banks print them. */
export function maskNumber(kind: AiKind, n: string | null): string | undefined {
  if (!n) return undefined;
  if (kind === "aadhaar") return "XXXX XXXX " + n.slice(-4);
  if (n === "MRZ") return undefined;
  return "X".repeat(Math.max(0, n.length - 4)) + n.slice(-4);
}

/** Does the applicant's name appear in the document? null = cannot tell. */
export function nameFound(text: string, fullName: string): boolean | null {
  const parts = fullName.toUpperCase().split(/[^A-Z]+/).filter((p) => p.length >= 3);
  if (!parts.length || text.trim().length < 20) return null;
  const t = text.toUpperCase();
  const hit = parts.filter((p) => t.includes(p)).length;
  return hit / parts.length >= 0.5;
}

const ID_KINDS: AiKind[] = ["pan", "aadhaar", "voter", "passport", "dl"];

/**
 * Decide from the document's text (and, for photos, its shape) whether it is the expected kind.
 * `image` is given for picture files: width, height and how much text was found.
 */
export function judge(
  expected: AiKind,
  text: string,
  opts: { fullName?: string; image?: { w: number; h: number }; engine: AiResult["engine"]; ms: number },
): AiResult {
  const scores = scoreText(text);
  const letters = (text.match(/[A-Za-z0-9]/g) ?? []).length;
  const ranked = Object.entries(scores).sort((a, b) => b[1].score - a[1].score);
  const [bestKind, best] = ranked[0];
  const base = { expected, engine: opts.engine, ms: Math.round(opts.ms), checkedAt: Date.now() };

  if (expected === "photo") {
    // A passport photo is a picture with (almost) no printed text, taller than wide or square.
    if (!opts.image) return { ...base, verdict: "mismatch", detected: "unknown", findings: ["ai.f.photoNotImage"] };
    const ratio = opts.image.h / opts.image.w;
    if (best.score >= NEED) return { ...base, verdict: "mismatch", detected: bestKind as AiKind, findings: ["ai.f.photoIsDoc"] };
    if (letters > 40) return { ...base, verdict: "mismatch", detected: "unknown", findings: ["ai.f.photoHasText"] };
    if (ratio < 0.9 || ratio > 1.8) return { ...base, verdict: "unreadable", detected: "photo", findings: ["ai.f.photoShape"] };
    return { ...base, verdict: "match", detected: "photo", findings: ["ai.f.photoOk"] };
  }

  if (letters < 12) return { ...base, verdict: "unreadable", detected: "unknown", findings: ["ai.f.noText"] };

  const mine = scores[expected];
  const findings: string[] = [];
  let verdict: AiResult["verdict"];
  let detected: AiKind | "unknown";
  if (mine.score >= NEED && mine.score >= best.score - 2) {
    verdict = "match";
    detected = expected;
  } else if (best.score >= NEED) {
    verdict = "mismatch";
    detected = bestKind as AiKind;
  } else {
    verdict = "unreadable";
    detected = "unknown";
    findings.push("ai.f.notSure");
  }

  const num = verdict === "match" ? mine.number : null;
  if (verdict === "match" && ID_KINDS.includes(expected)) findings.push(num ? "ai.f.numberOk" : "ai.f.numberMissing");
  if (verdict === "match" && expected === "pan" && num && num[3] !== "P") findings.push("ai.f.panNotPerson");
  const nm = verdict === "match" && ID_KINDS.includes(expected) && opts.fullName ? nameFound(text, opts.fullName) : null;
  if (nm === true) findings.push("ai.f.nameOk");
  if (nm === false) findings.push("ai.f.nameMissing");

  return { ...base, verdict, detected, number: maskNumber(expected, num), nameMatch: nm, findings };
}
