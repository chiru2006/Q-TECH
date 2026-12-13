import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, RotateCcw, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useT } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import type { UploadedFile } from "../lib/types";

type Pdf = { numPages: number; getPage: (n: number) => Promise<any>; destroy: () => void };

/** pdf.js is large, so it is only loaded the first time someone opens a PDF. */
let pdfjsP: Promise<any> | null = null;
function loadPdfJs() {
  if (!pdfjsP)
    pdfjsP = Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([lib, w]) => {
      lib.GlobalWorkerOptions.workerSrc = w.default;
      return lib;
    });
  return pdfjsP;
}

/**
 * Full-screen preview. Images: zoom and rotate. PDFs: every page, zoom.
 * `onRotate` is given only when the citizen may still change this document.
 */
export function FilePreview({
  blob,
  meta,
  title,
  onClose,
  onRotate,
  watermark,
}: {
  blob: Blob;
  meta: UploadedFile;
  title: string;
  onClose: () => void;
  onRotate?: (deg: number) => void;
  /** Staff views: who is looking, stamped across the document so a screenshot shows who took it. */
  watermark?: string;
}) {
  const { t, lang } = useT();
  const [zoom, setZoom] = useState(1);
  const [rot, setRot] = useState<number>(meta.rotation);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const turn = (by: number) => {
    const next = (((rot + by) % 360) + 360) % 360;
    setRot(next);
    onRotate?.(next);
  };

  const btn = "rounded-lg p-2 text-slate-100 hover:bg-white/10 disabled:opacity-30";
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[60] flex flex-col bg-slate-950" data-testid="preview">
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2 text-slate-100">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{title}</div>
          <div className="truncate text-xs text-slate-400">{meta.name}</div>
        </div>
        <button className={btn} aria-label={t("pv.zoomOut")} disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}>
          <ZoomOut className="h-5 w-5" />
        </button>
        <span className="w-12 text-center text-xs tabular-nums" data-testid="zoom">
          {fmtNum(Math.round(zoom * 100), lang)}%
        </span>
        <button className={btn} aria-label={t("pv.zoomIn")} disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}>
          <ZoomIn className="h-5 w-5" />
        </button>
        {meta.kind !== "pdf" && (
          <>
            <button className={btn} aria-label={t("pv.rotateLeft")} onClick={() => turn(-90)}>
              <RotateCcw className="h-5 w-5" />
            </button>
            <button className={btn} aria-label={t("pv.rotateRight")} onClick={() => turn(90)}>
              <RotateCw className="h-5 w-5" />
            </button>
          </>
        )}
        <button ref={closeRef} className={btn} aria-label={t("common.close")} onClick={onClose}>
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1" onContextMenu={watermark ? (e) => e.preventDefault() : undefined}>
        <div className="h-full overflow-auto" onClick={(e) => e.target === e.currentTarget && onClose()}>
          {meta.kind === "pdf" ? <PdfView blob={blob} zoom={zoom} /> : <ImageView blob={blob} zoom={zoom} rot={rot} />}
        </div>
        {watermark && (
          <div
            aria-hidden
            data-testid="watermark"
            data-text={watermark}
            className="pointer-events-none absolute inset-0 select-none"
            style={{ backgroundImage: `url("${markSvg(watermark)}")`, backgroundRepeat: "repeat" }}
          />
        )}
      </div>
      {onRotate && meta.kind !== "pdf" && <p className="px-4 py-2 text-center text-xs text-slate-400">{t("pv.rotateNote")}</p>}
    </div>
  );
}

function ImageView({ blob, zoom, rot }: { blob: Blob; zoom: number; rot: number }) {
  const { t } = useT();
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  const sideways = rot % 180 !== 0;
  return (
    <div className="flex min-h-full min-w-full items-center justify-center p-6">
      {url && (
        <img
          src={url}
          alt={t("pv.image")}
          data-testid="preview-image"
          data-rotation={rot}
          style={{
            transform: `rotate(${rot}deg) scale(${zoom})`,
            maxWidth: sideways ? "70vh" : "100%",
            maxHeight: sideways ? "90vw" : "75vh",
          }}
          className="origin-center object-contain shadow-2xl transition-transform"
        />
      )}
    </div>
  );
}

function PdfView({ blob, zoom }: { blob: Blob; zoom: number }) {
  const { t, lang } = useT();
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let doc: Pdf | null = null;
    let alive = true;
    (async () => {
      try {
        const lib = await loadPdfJs();
        doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
        if (alive) setPdf(doc);
      } catch {
        if (alive) setError(true);
      }
    })();
    return () => {
      alive = false;
      doc?.destroy();
    };
  }, [blob]);

  const render = useCallback(async () => {
    if (!pdf || !canvas.current) return;
    const p = await pdf.getPage(page);
    const ratio = window.devicePixelRatio || 1;
    const base = p.getViewport({ scale: 1 });
    const fit = Math.min(1.5, (window.innerWidth - 48) / base.width);
    const vp = p.getViewport({ scale: fit * zoom * ratio });
    const c = canvas.current;
    c.width = vp.width;
    c.height = vp.height;
    c.style.width = vp.width / ratio + "px";
    c.style.height = vp.height / ratio + "px";
    await p.render({ canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    c.dataset.rendered = String(page);
  }, [pdf, page, zoom]);
  useEffect(() => {
    render().catch(() => setError(true));
  }, [render]);

  if (error) return <p className="p-10 text-center text-sm text-red-300">{t("pv.pdfError")}</p>;
  if (!pdf)
    return (
      <div className="flex items-center justify-center gap-2 p-10 text-sm text-slate-300">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("common.loading")}
      </div>
    );
  return (
    <div className="flex flex-col items-center gap-3 p-4">
      <div className="sticky top-0 z-10 flex items-center gap-2 rounded-full bg-slate-800/90 px-2 py-1 text-slate-100">
        <button className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30" aria-label={t("pv.prevPage")} disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-xs tabular-nums" data-testid="pdf-page">
          {t("pv.page", { n: fmtNum(page, lang), total: fmtNum(pdf.numPages, lang) })}
        </span>
        <button className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30" aria-label={t("pv.nextPage")} disabled={page >= pdf.numPages} onClick={() => setPage((n) => n + 1)}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <canvas ref={canvas} data-testid="pdf-canvas" className="bg-white shadow-2xl" />
    </div>
  );
}

/** A tile with the watermark text written diagonally, repeated over the whole document. */
function markSvg(text: string): string {
  const esc = text.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="230">` +
    `<text x="230" y="125" text-anchor="middle" transform="rotate(-24 230 115)" font-family="sans-serif" font-size="15" font-weight="700" ` +
    `fill="rgba(220,38,38,0.30)" stroke="rgba(255,255,255,0.35)" stroke-width="0.6">${esc}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
