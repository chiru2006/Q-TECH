// Reads the text of a picture with the same OCR engine and language file the app uses, in a separate
// browser tab, so a test can check that a masked Aadhaar really has its first 8 digits hidden.
import { readFileSync } from "node:fs";

/** Text read from a JPEG/PNG given as base64. `base` is the app's address (its /ocr files are used). */
export async function ocrInBrowser(browser, base, b64, mime = "image/jpeg") {
  const ctx = await browser.newContext({ bypassCSP: true });
  const p = await ctx.newPage();
  await p.goto(base + "demo-documents/index.html"); // a plain page at the app's address, so its /ocr files may be used
  await p.addScriptTag({ content: readFileSync(new URL("../node_modules/tesseract.js/dist/tesseract.min.js", import.meta.url), "utf8") });
  const text = await p.evaluate(
    async ({ base, b64, mime }) => {
      const w = await Tesseract.createWorker("eng", 1, { workerPath: base + "ocr/worker.min.js", corePath: base + "ocr", langPath: base + "ocr", gzip: true, workerBlobURL: false });
      const r = await w.recognize("data:" + mime + ";base64," + b64);
      await w.terminate();
      return r.data.text;
    },
    { base, b64, mime },
  );
  await ctx.close();
  return text;
}

/** In the offline demo the uploaded file sits in the browser's IndexedDB: read it back as base64. */
export async function storedFile(page, appId, docId) {
  return page.evaluate(
    ({ key }) =>
      new Promise((res, rej) => {
        const r = indexedDB.open("qtech-files", 1);
        r.onsuccess = () => {
          const g = r.result.transaction("files").objectStore("files").get(key);
          g.onsuccess = () => {
            const v = g.result;
            if (!v) return res(null);
            let s = "";
            const u = new Uint8Array(v.data);
            for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
            res({ type: v.type, b64: btoa(s), size: u.length });
          };
          g.onerror = () => rej(g.error);
        };
        r.onerror = () => rej(r.error);
      }),
    { key: appId + "/" + docId },
  );
}
