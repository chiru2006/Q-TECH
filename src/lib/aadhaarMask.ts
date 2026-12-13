// Finds where an Aadhaar number sits on a page, so its first 8 digits can be blacked out on the device
// before the file is uploaded (like UIDAI's own "masked Aadhaar"). Pure logic: docAi.ts draws the boxes.
import { verhoeffOk } from "./docRules";

export interface Word {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

// OCR sometimes reads a digit as a look-alike letter.
const toDigit: Record<string, string> = { O: "0", o: "0", D: "0", Q: "0", I: "1", l: "1", "|": "1", Z: "2", S: "5", B: "8", G: "6" };
const digitsOf = (w: string): string | null => {
  const t = w.replace(/^[^\w|]+|[^\w|]+$/g, "");
  if (!t) return null;
  const d = t.split("").map((c) => toDigit[c] ?? c).join("");
  return /^\d+$/.test(d) ? d : null;
};

/**
 * Boxes covering the first 8 digits of every valid Aadhaar number (12 digits, Verhoeff checksum),
 * whether it is printed as "2345 6789 0124", "23456789 0124" or "234567890124".
 */
export function aadhaarBoxes(words: Word[]): { boxes: (Word["bbox"] & { digits: number })[]; numbers: number } {
  const boxes: (Word["bbox"] & { digits: number })[] = [];
  let numbers = 0;
  // Every starting word is tried, so "DOB 1999 2345 6789 0124" still finds 2345 6789 0124.
  for (let i = 0; i < words.length; i++) {
    let all = "";
    const parts: { k: number; start: number; len: number }[] = [];
    for (let j = i; j < words.length && all.length < 12; j++) {
      const d = digitsOf(words[j].text);
      if (!d) break;
      // Stay on one line: the next word must start roughly where the last one sits vertically.
      if (j > i) {
        const a = words[j - 1].bbox, b = words[j].bbox;
        const mid = (b.y0 + b.y1) / 2;
        if (mid < a.y0 - 2 || mid > a.y1 + 2) break;
      }
      parts.push({ k: j, start: all.length, len: d.length });
      all += d;
    }
    if (all.length !== 12 || !/^[2-9]/.test(all) || !verhoeffOk(all)) continue;
    numbers++;
    for (const p of parts) {
      const hide = Math.max(0, Math.min(8 - p.start, p.len));
      if (!hide) continue;
      const b = words[p.k].bbox;
      boxes.push({ x0: b.x0, y0: b.y0, x1: b.x0 + ((b.x1 - b.x0) * hide) / p.len, y1: b.y1, digits: hide });
    }
  }
  return { boxes, numbers };
}

/** Already masked (XXXX XXXX 1234), so there is nothing to hide. */
export const looksMasked = (text: string) => /[X×x*]{4}\s?[X×x*]{4}\s?\d{4}/.test(text);
