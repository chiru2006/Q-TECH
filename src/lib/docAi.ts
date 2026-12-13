// On-device AI document check. Reads the document's text in the browser (nothing is uploaded
// anywhere), then docRules.ts decides whether it is the document that was asked for.
// With a real backend, the same rules should also run on the server, because a browser can be bypassed.
import type { AiKind, AiResult } from "./types";
import { judge } from "./docRules";
import { aadhaarBoxes, looksMasked, type Word } from "./aadhaarMask";

type OcrWorker = { recognize: (img: HTMLCanvasElement) => Promise<{ data: { text: string; words?: Word[] } }> };
let workerP: Promise<OcrWorker> | null = null;
let progressCb: ((p: number) => void) | null = null;

/** The OCR engine (about 7 MB) is loaded once, from the app's own files, the first time it is needed. */
function ocr(): Promise<OcrWorker> {
  if (!workerP)
    workerP = import("tesseract.js").then(async ({ createWorker }) => {
      const base = (import.meta.env.BASE_URL || "/") + "ocr";
      const w = await createWorker("eng", 1, {
        workerPath: base + "/worker.min.js",
        corePath: base,
        langPath: base,
        gzip: true,
        workerBlobURL: false,
        logger: (m: { status: string; progress: number }) => {
          if (m.status === "recognizing text") progressCb?.(m.progress);
        },
      });
      return w as unknown as OcrWorker;
    }).catch((e) => {
      workerP = null;
      throw e;
    });
  return workerP;
}

/** Draw a picture onto a canvas, no larger than 2000 px, white behind transparent parts. */
async function toCanvas(file: Blob): Promise<{ canvas: HTMLCanvasElement; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return { canvas, w: bmp.width, h: bmp.height };
}

async function pdfText(file: Blob): Promise<{ text: string; firstPage: HTMLCanvasElement | null }> {
  const [lib, w] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = w.default;
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    let text = "";
    for (let i = 1; i <= Math.min(doc.numPages, 3); i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      text += " " + c.items.map((x) => ("str" in x ? x.str : "")).join(" ");
    }
    if (text.replace(/\s/g, "").length >= 30) return { text, firstPage: null };
    // A scanned PDF has no text layer: draw page 1 and read it like a photo.
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: 2 });
    const canvas = document.createElement("canvas");
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
    return { text: "", firstPage: canvas };
  } finally {
    doc.destroy();
  }
}

/**
 * Check one file against the document kind that was asked for.
 * onProgress gets 0–100 while the text is being read.
 */
export async function analyzeDocument(
  file: File,
  expected: AiKind,
  opts: { fullName?: string; onProgress?: (pct: number) => void } = {},
): Promise<AiResult> {
  const t0 = performance.now();
  progressCb = (p) => opts.onProgress?.(Math.round(p * 100));
  try {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (isPdf) {
      const { text, firstPage } = await pdfText(file);
      if (!firstPage) return judge(expected, text, { fullName: opts.fullName, engine: "pdf-text", ms: performance.now() - t0 });
      const r = await (await ocr()).recognize(firstPage);
      return judge(expected, r.data.text, { fullName: opts.fullName, engine: "ocr", ms: performance.now() - t0 });
    }
    const { canvas, w, h } = await toCanvas(file);
    const r = await (await ocr()).recognize(canvas);
    return judge(expected, r.data.text, { fullName: opts.fullName, image: { w, h }, engine: "ocr", ms: performance.now() - t0 });
  } finally {
    progressCb = null;
    opts.onProgress?.(100);
  }
}

/** The Aadhaar number could not be found on the page, so it could not be hidden. */
export class MaskError extends Error {}

/** The pages of a PDF (up to 4) as pictures, each with where its text sits (none for a scanned page). */
async function pdfPages(file: Blob): Promise<{ canvas: HTMLCanvasElement; words: Word[]; text: string }[]> {
  const [lib, w] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = w.default;
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const out = [];
    for (let n = 1; n <= Math.min(doc.numPages, 4); n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const words: Word[] = [];
      let text = "";
      for (const it of (await page.getTextContent()).items) {
        if (!("str" in it) || !it.str.trim()) continue;
        text += " " + it.str;
        const tx = lib.Util.transform(vp.transform, it.transform);
        const h = Math.hypot(tx[2], tx[3]);
        const width = it.width * vp.scale;
        const x = tx[4], top = tx[5] - h;
        // Where each word starts and ends: measure the characters (digits are wider than spaces),
        // then scale to the width the PDF gives for the whole piece.
        ctx.font = `${Math.max(1, h)}px Arial, Helvetica, sans-serif`;
        const total = ctx.measureText(it.str).width || 1;
        const at = (i: number) => x + (ctx.measureText(it.str.slice(0, i)).width / total) * width;
        for (const m of it.str.matchAll(/\S+/g)) {
          const i = m.index ?? 0;
          words.push({ text: m[0], bbox: { x0: at(i), y0: top, x1: at(i + m[0].length), y1: top + h * 1.15 } });
        }
      }
      out.push({ canvas, words, text });
    }
    return out;
  } finally {
    doc.destroy();
  }
}

/**
 * Black out the first 8 digits of every Aadhaar number on the document, here on the device,
 * before anything is uploaded. Returns one JPEG picture (all pages of a PDF, one under the other, up to 4)
 * with only the last 4 digits showing.
 * Throws MaskError when no Aadhaar number can be found (unless the document is already masked).
 */
export async function maskAadhaar(file: File, onProgress?: (pct: number) => void): Promise<{ file: File; numbers: number }> {
  progressCb = (p) => onProgress?.(Math.round(p * 100));
  try {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    // Every page (front and back of the card, or the e-Aadhaar letter) goes into one picture.
    const pages = isPdf ? await pdfPages(file) : [{ canvas: (await toCanvas(file)).canvas, words: [] as Word[], text: "" }];
    let text = "";
    let numbers = 0;
    const boxes: ReturnType<typeof aadhaarBoxes>["boxes"] = [];
    let y = 0;
    for (const pg of pages) {
      let found = aadhaarBoxes(pg.words);
      if (!found.numbers && pg.text.replace(/\s/g, "").length < 30) {
        // A photo or a scanned page: read it to find where the digits are.
        const r = await (await ocr()).recognize(pg.canvas);
        pg.text = r.data.text;
        found = aadhaarBoxes(r.data.words ?? []);
      }
      text += " " + pg.text;
      numbers += found.numbers;
      for (const b of found.boxes) boxes.push({ ...b, y0: b.y0 + y, y1: b.y1 + y });
      y += pg.canvas.height;
    }
    if (!numbers) {
      if (looksMasked(text)) return { file, numbers: 0 };
      throw new MaskError("aadhaar number not found");
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(...pages.map((p) => p.canvas.width));
    canvas.height = y;
    {
      const c = canvas.getContext("2d")!;
      c.fillStyle = "#fff";
      c.fillRect(0, 0, canvas.width, canvas.height);
      let top = 0;
      for (const pg of pages) {
        c.drawImage(pg.canvas, 0, top);
        top += pg.canvas.height;
      }
    }
    // Cover the digits completely, then write X in their place, like UIDAI's own masked Aadhaar
    // ("XXXX XXXX 0124"), so the page still reads naturally and the bank sees it was masked.
    const ctx = canvas.getContext("2d")!;
    const pad = Math.max(3, canvas.width / 400);
    for (const b of boxes) {
      const w = b.x1 - b.x0 + 2 * pad, h = b.y1 - b.y0 + 2 * pad;
      ctx.fillStyle = "#fff";
      ctx.fillRect(b.x0 - pad, b.y0 - pad, w, h);
      ctx.fillStyle = "#000";
      ctx.font = `bold ${Math.round((b.y1 - b.y0) * 0.8)}px Arial, Helvetica, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillText("X".repeat(b.digits), b.x0, (b.y0 + b.y1) / 2, b.x1 - b.x0);
    }
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.9));
    const base = file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "aadhaar";
    return { file: new File([blob], base + "-masked.jpg", { type: "image/jpeg" }), numbers };
  } finally {
    progressCb = null;
    onProgress?.(100);
  }
}

/**
 * Stage 18: the second check, run on the bank's own computer when a clerk opens an Aadhaar file.
 * Reads the stored picture again and counts full, valid 12-digit Aadhaar numbers still visible.
 * 0 = properly masked. The server deletes the file if this finds any.
 */
export async function countFullAadhaar(file: Blob, onProgress?: (pct: number) => void): Promise<number> {
  progressCb = (p) => onProgress?.(Math.round(p * 100));
  try {
    const isPdf = file.type === "application/pdf";
    const pages = isPdf ? await pdfPages(file) : [{ canvas: (await toCanvas(file)).canvas, words: [] as Word[], text: "" }];
    let numbers = 0;
    for (const pg of pages) {
      let found = aadhaarBoxes(pg.words).numbers;
      if (!found) found = aadhaarBoxes((await (await ocr()).recognize(pg.canvas)).data.words ?? []).numbers;
      numbers += found;
    }
    return numbers;
  } finally {
    progressCb = null;
  }
}
