// Stage 20: the "Ask Q-Tech" help assistant.
//
// A small intent model that runs in the browser. It works out what the question is about (documents, my token, my
// application, booking, priority, Aadhaar safety, branch hours, fees, complaints, check-in, booking for family) by
// scoring the words of the question against keyword lists in English, Hindi and Kannada, and it finds the service the
// question names in the bank's own service list. Answers come from Q-Tech's data and the person's own account.
// Nothing typed here is sent to any outside AI service.
import type { L, Service } from "./types";

export type Lang = "en" | "hi" | "kn";
export type Intent =
  | "docs" | "token" | "app" | "book" | "move" | "priority" | "aadhaar" | "hours" | "fee"
  | "complaint" | "checkin" | "family" | "greet" | "thanks";

/** Keywords per intent. Matching is by word start, so "document" also matches "documents". */
const KEYWORDS: Record<Intent, string[]> = {
  docs: ["document", "documents", "docs", "papers", "paper", "proof", "proofs", "bring", "required", "requirements", "checklist", "need", "carry",
    "दस्तावेज", "दस्तावेज़", "कागज", "कागज़", "कागजात", "प्रमाण", "लाना", "चाहिए", "ज़रूरी", "जरूरी",
    "ದಾಖಲೆ", "ದಾಖಲಾತಿ", "ಪುರಾವೆ", "ತರಬೇಕು", "ಬೇಕು", "ಬೇಕಾದ"],
  token: ["token", "turn", "queue", "wait", "waiting", "long", "ahead", "line", "called",
    "टोकन", "बारी", "कतार", "इंतज़ार", "इंतजार", "लाइन",
    "ಟೋಕನ್", "ಸರದಿ", "ಸಾಲು", "ಕಾಯ"],
  app: ["application", "applied", "status", "approved", "rejected", "track", "progress",
    "आवेदन", "स्थिति", "मंजूर", "मंज़ूर",
    "ಅರ್ಜಿ", "ಸ್ಥಿತಿ", "ಮಂಜೂರು"],
  book: ["book", "booking", "appointment", "slot", "schedule", "visit",
    "बुक", "अपॉइंटमेंट", "स्लॉट",
    "ಬುಕ್", "ಅಪಾಯಿಂಟ್", "ಸ್ಲಾಟ್"],
  move: ["reschedule", "change", "cancel", "postpone", "move", "shift",
    "बदल", "रद्द", "आगे",
    "ಬದಲ", "ರದ್ದು", "ಮುಂದೂಡ"],
  priority: ["priority", "senior", "elderly", "old", "disabled", "disability", "wheelchair", "pregnant", "emergency", "urgent",
    "प्राथमिकता", "वरिष्ठ", "बुजुर्ग", "बुज़ुर्ग", "दिव्यांग", "गर्भवती", "आपात",
    "ಆದ್ಯತೆ", "ಹಿರಿಯ", "ವಿಕಲಚೇತನ", "ಗರ್ಭಿಣಿ", "ತುರ್ತು"],
  aadhaar: ["aadhaar", "aadhar", "privacy", "private", "safe", "secure", "mask", "masked", "hidden", "data",
    "आधार", "सुरक्षित", "गोपनीय", "छिपा",
    "ಆಧಾರ್", "ಸುರಕ್ಷಿತ", "ಗೌಪ್ಯ", "ಮರೆಮಾ"],
  hours: ["timing", "timings", "hours", "open", "opening", "close", "closing", "closed", "holiday", "sunday", "lunch",
    "खुल", "बंद", "छुट्टी", "रविवार",
    "ತೆರೆ", "ಮುಚ್ಚ", "ರಜೆ", "ಭಾನುವಾರ"],
  fee: ["fee", "fees", "charge", "charges", "cost", "price", "pay", "days", "processing",
    "शुल्क", "फीस", "फ़ीस", "खर्च", "दिन",
    "ಶುಲ್ಕ", "ಫೀಸ್", "ಖರ್ಚು", "ದಿನ"],
  complaint: ["complaint", "complain", "problem", "rude", "bad", "feedback", "issue", "unhappy",
    "शिकायत", "समस्या", "परेशानी",
    "ದೂರು", "ಸಮಸ್ಯೆ", "ತೊಂದರೆ"],
  checkin: ["check", "checkin", "arrived", "reached", "scan", "qr", "here",
    "पहुँच", "पहुंच", "स्कैन", "चेक",
    "ತಲುಪ", "ಸ್ಕ್ಯಾನ್", "ಚೆಕ್"],
  family: ["parent", "parents", "mother", "father", "mom", "dad", "family", "behalf", "someone", "amma", "appa",
    "माता", "पिता", "माँ", "मां", "परिवार",
    "ತಾಯಿ", "ತಂದೆ", "ಅಮ್ಮ", "ಅಪ್ಪ", "ಕುಟುಂಬ"],
  greet: ["hi", "hello", "hey", "namaste", "namaskara", "help",
    "नमस्ते", "नमस्कार", "मदद",
    "ನಮಸ್ಕಾರ", "ಸಹಾಯ"],
  thanks: ["thanks", "thank", "dhanyavad", "धन्यवाद", "शुक्रिया", "ಧನ್ಯವಾದ"],
};
// On a tie the more specific intent wins: "cancel my booking" is about moving it, "book for my mother" about family.
const ORDER: Intent[] = ["docs", "move", "family", "complaint", "app", "token", "priority", "checkin", "aadhaar", "hours", "fee", "book", "greet", "thanks"];

/** Words that say nothing about the service. */
const STOP = new Set(["for", "the", "a", "an", "of", "to", "in", "my", "me", "i", "is", "what", "which", "how", "do", "does", "need", "want", "and", "or",
  "account", "के", "लिए", "का", "की", "क्या", "मुझे", "मेरा", "मेरी", "है", "ಗೆ", "ಏನು", "ನನ್ನ", "ಬೇಕು", "ಯಾವ"]);

/** Script of the question: Devanagari = Hindi, Kannada script = Kannada, otherwise the screen's language. */
export function detectLang(q: string, fallback: Lang): Lang {
  if (/[ಀ-೿]/.test(q)) return "kn";
  if (/[ऀ-ॿ]/.test(q)) return "hi";
  return fallback;
}

export function tokens(q: string): string[] {
  return q.toLowerCase().normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
}

// The word may extend the keyword ("documents" for "document"), or be a keyword cut short by at most 2 letters.
const matches = (w: string, k: string) =>
  w === k || (k.length >= 3 && w.length >= 3 && (w.startsWith(k) || (k.startsWith(w) && k.length - w.length <= 2)));

/** Which intent the question is about, with a score (0 = none). */
export function classify(q: string): { intent: Intent | null; score: number } {
  const ws = tokens(q);
  let best: Intent | null = null;
  let top = 0;
  for (const it of ORDER) {
    let s = 0;
    for (const w of ws) if (KEYWORDS[it].some((k) => matches(w, k))) s += 1;
    // "documents" beats "need"/"bring" alone; a strong word wins ties by list order
    if (s > top) {
      top = s;
      best = it;
    }
  }
  return { intent: best, score: top };
}

/** Services named in the question, best first. Prefers the person's own bank when several banks offer the same one. */
export function findServices(q: string, services: Service[], preferBankId?: string): Service[] {
  const ws = tokens(q).filter((w) => w.length >= 3 && !STOP.has(w));
  if (!ws.length) return [];
  const scored = services
    .map((s) => {
      const name = tokens([s.name.en, s.name.hi, s.name.kn].join(" ")).filter((w) => w.length >= 3 && !STOP.has(w));
      const hit = ws.filter((w) => name.some((n) => matches(w, n))).length;
      return { s, hit, frac: name.length ? hit / name.length : 0 };
    })
    .filter((x) => x.hit > 0);
  const best = Math.max(0, ...scored.map((x) => x.hit));
  return scored
    .filter((x) => x.hit === best)
    .sort((a, b) => b.frac - a.frac || Number(b.s.bankId === preferBankId) - Number(a.s.bankId === preferBankId))
    .map((x) => x.s);
}

export const pickL = (l: L, lang: Lang) => l[lang] || l.en;
