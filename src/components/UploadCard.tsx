import { useEffect, useRef, useState, type DragEvent } from "react";
import { AlertTriangle, BadgeCheck, CheckCircle2, Eye, EyeOff, FileText, Loader2, RefreshCw, ScanSearch, Trash2, UploadCloud, XCircle } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText } from "../lib/context";
import { fmtNum } from "../lib/format";
import { acceptFor } from "../lib/requirements";
import { getDocumentFile, removeDocument, setDocumentRotation, uploadDocument } from "../lib/api";
import { ApiError, type AiResult, type Application, type RequiredDoc } from "../lib/types";
import { useApp } from "../lib/context";
import { Button } from "./ui";
import { FilePreview } from "./FilePreview";
import { useConsentGate } from "./Privacy";

const sizeText = (b: number) => (b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + " KB" : (b / 1024 / 1024).toFixed(1) + " MB");

/**
 * One required document. "Upload" opens the device's own picker:
 * on a computer the file explorer, on a phone Gallery / Camera / Files.
 */
export function UploadCard({
  app,
  doc,
  editable,
  lockedBy,
  inGroup,
  onApp,
}: {
  app: Application;
  doc: RequiredDoc;
  editable: boolean;
  /** Another document of the same "any one of" group is already uploaded. */
  lockedBy?: string;
  inGroup?: boolean;
  onApp: (a: Application) => void;
}) {
  const { t, lang } = useT();
  const input = useRef<HTMLInputElement>(null);
  const meta = app.files[doc.id];
  const [pct, setPct] = useState<number | null>(null);
  const [phase, setPhase] = useState<"ai" | "mask" | "upload">("upload");
  const consent = useConsentGate();
  const { session } = useApp();
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Blob | null>(null);
  const [thumb, setThumb] = useState("");
  const [drag, setDrag] = useState(false);
  const check = app.checks[doc.id];
  const rejected = check?.status === "rejected";

  // Small picture of an uploaded photo, so the citizen can see it is the right one.
  useEffect(() => {
    if (!meta || meta.kind === "pdf") return setThumb("");
    let url = "";
    let alive = true;
    getDocumentFile(app.id, doc.id)
      .then((b) => {
        if (!alive) return;
        url = URL.createObjectURL(b);
        setThumb(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [app.id, doc.id, meta?.uploadedAt, meta?.kind]);

  // Wrong-document messages name the documents in the citizen's language.
  const aiError = (e: unknown) => {
    if (e instanceof ApiError && /^err\.ai_/.test(e.key)) {
      const k = (v: unknown) => t("ai.k." + String(v ?? ""));
      return t(e.key, { expected: k(e.vars?.expected), detected: k(e.vars?.detected) });
    }
    return errText(e, t);
  };

  const send = async (picked: File | undefined) => {
    if (!picked) return;
    let file = picked;
    setError("");
    setConfirmDel(false);
    // The privacy notice comes first, before the document is even read.
    if (!(await consent.ensure())) {
      if (input.current) input.current.value = "";
      return;
    }
    setPct(0);
    try {
      let ai: AiResult | undefined;
      // Wrong type or too big: let the upload refuse it with the usual message, no need to read it.
      const ext = (file.name.split(".").pop() ?? "").toLowerCase().replace("jpeg", "jpg");
      const plausible = (doc.types as string[]).includes(ext) && file.size > 0 && file.size <= doc.maxMb * 1024 * 1024;
      if (doc.ai && plausible) {
        // Read the document on this device first: nothing leaves the phone or computer for this.
        setPhase("ai");
        const { analyzeDocument } = await import("../lib/docAi");
        const name = doc.ai.checkName === false ? "" : app.form.fullName || session?.user.name || "";
        try {
          ai = await analyzeDocument(file, doc.ai.kind, { fullName: name, onProgress: setPct });
        } catch {
          ai = undefined; // the server decides: strict documents are refused, advisory ones go to the clerk
        }
        setPct(0);
      }
      // (A wrong document is not masked: the server refuses it with the reason the check found.)
      // Stage 18: an Aadhaar card given for something else (e.g. address proof) is masked too.
      const aadhaarHere = (doc.ai?.kind === "aadhaar" && (!ai || ai.verdict === "match")) || (doc.ai?.kind !== "aadhaar" && ai?.detected === "aadhaar" && doc.ai?.mode !== "strict");
      if (aadhaarHere && plausible) {
        // Black out the first 8 digits here on the device: the full Aadhaar number never leaves it.
        setPhase("mask");
        const { maskAadhaar, MaskError } = await import("../lib/docAi");
        try {
          file = (await maskAadhaar(file, setPct)).file;
          ai = { ...(ai ?? ({} as AiResult)), masked: true };
        } catch (e) {
          if (e instanceof MaskError) {
            setError(t("mask.notFound"));
            return;
          }
          // The file could not even be opened (damaged, or not what its name says): send it as it is,
          // and the server refuses it with the right reason. An unhidden Aadhaar is never accepted.
        }
        setPct(0);
      }
      setPhase("upload");
      onApp(await uploadDocument(app.id, doc.id, file, setPct, ai));
    } catch (e) {
      setError(aiError(e));
    } finally {
      setPct(null);
      setPhase("upload");
      if (input.current) input.current.value = ""; // so the same file can be picked again
    }
  };

  const del = async () => {
    setBusy(true);
    setError("");
    try {
      onApp(await removeDocument(app.id, doc.id));
      setConfirmDel(false);
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const open = async () => {
    setError("");
    try {
      setPreview(await getDocumentFile(app.id, doc.id));
    } catch (e) {
      setError(errText(e, t));
    }
  };

  const canPick = editable && !lockedBy && pct === null;
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (canPick) send(e.dataTransfer.files?.[0]);
  };

  const name = pick(doc.name, lang);
  const instr = pick(doc.instructions, lang);
  const rules = t("doc.types", { types: doc.types.map((x) => x.toUpperCase()).join(", ") }) + " · " + t("doc.maxSize", { mb: fmtNum(doc.maxMb, lang) });

  return (
    <div
      data-testid="upload-card"
      data-doc={doc.id}
      onDragOver={(e) => {
        if (!canPick) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={onDrop}
      className={`rounded-2xl border p-4 transition ${
        drag
          ? "border-brand-500 bg-brand-50 dark:bg-brand-700/20"
          : rejected
            ? "border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20"
            : meta
            ? "border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/20"
            : lockedBy
              ? "border-slate-200 bg-slate-50 opacity-70 dark:border-slate-800 dark:bg-slate-900/40"
              : "border-dashed border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
      }`}
    >
      <input
        ref={input}
        type="file"
        accept={acceptFor(doc)}
        className="hidden"
        data-testid="file-input"
        onChange={(e) => send(e.target.files?.[0])}
      />
      <div className="flex gap-3">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
          {meta && thumb ? (
            <img src={thumb} alt="" className="h-full w-full object-cover" style={{ transform: `rotate(${meta.rotation}deg)` }} />
          ) : meta ? (
            <FileText className="h-7 w-7 text-red-500" />
          ) : (
            <UploadCloud className="h-7 w-7 text-slate-400" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{name}</span>
            {!inGroup && (
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  doc.mandatory ? "bg-brand-100 text-brand-700 dark:bg-brand-700/30 dark:text-sky-200" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {doc.mandatory ? t("doc.mandatory") : t("doc.optional")}
              </span>
            )}
            {doc.ai && !meta && (
              <span className="flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-800 dark:bg-violet-900/40 dark:text-violet-200" title={t("ai.badgeHelp")}>
                <ScanSearch className="h-3.5 w-3.5" />
                {t("ai.badge")}
              </span>
            )}
            {rejected && (
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/40 dark:text-red-300">{t("up.rejected")}</span>
            )}
            {check?.status === "verified" && (
              <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" data-testid="verified-badge">
                <BadgeCheck className="h-3.5 w-3.5" />
                {t("up.verified")}
              </span>
            )}
          </div>
          {meta ? (
            <p
              className={`mt-1 flex items-center gap-1.5 text-sm ${rejected ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}
              data-testid="uploaded"
            >
              {rejected ? <XCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
              <span className="truncate">
                {meta.name} · {sizeText(meta.size)}
              </span>
            </p>
          ) : (
            <>
              {instr && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{instr}</p>}
              <p className="mt-1 text-xs text-slate-500">{rules}</p>
            </>
          )}
          {meta?.ai && <AiLine ai={meta.ai} />}
          {meta?.ai?.masked && !meta.blocked && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-400" data-testid="masked-line">
              <EyeOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t("mask.done")}
            </p>
          )}
          {meta?.blocked && (
            <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 text-sm font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300" data-testid="blocked-line">
              {t("mask2.blockedCustomer")}
            </p>
          )}
          {rejected && check?.reason && (
            <p className="mt-1 text-sm text-red-600 dark:text-red-400">{t("up.reason", { reason: check.reason })}</p>
          )}
          {lockedBy && !meta && <p className="mt-1 text-xs text-slate-500">{t("up.groupLocked", { name: lockedBy })}</p>}

          {pct !== null && (
            <div className="mt-3" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("up.uploading")}>
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1.5">
                  {phase === "ai" ? <ScanSearch className="h-3.5 w-3.5 animate-pulse" /> : phase === "mask" ? <EyeOff className="h-3.5 w-3.5 animate-pulse" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {phase === "ai" ? t("ai.reading") : phase === "mask" ? t("mask.working") : pct < 90 ? t("up.uploading") : t("up.checking")}
                </span>
                <span className="tabular-nums">{fmtNum(pct, lang)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: pct + "%" }} />
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </p>
          )}

          {confirmDel ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-red-50 p-2.5 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-200" role="alertdialog">
              <span className="flex-1">{t("up.deleteQ")}</span>
              <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setConfirmDel(false)}>
                {t("common.cancel")}
              </Button>
              <Button className="!bg-red-600 !px-3 !py-1.5 hover:!bg-red-700" loading={busy} onClick={del}>
                {t("up.deleteYes")}
              </Button>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {!meta && editable && (
                <Button className="!px-4 !py-2" disabled={!canPick} onClick={() => input.current?.click()}>
                  <UploadCloud className="h-4 w-4" />
                  {t("up.upload")}
                </Button>
              )}
              {meta && (
                <Button variant="secondary" className="!px-3 !py-1.5" onClick={open}>
                  <Eye className="h-4 w-4" />
                  {t("up.preview")}
                </Button>
              )}
              {meta && editable && (
                <>
                  <Button variant="secondary" className="!px-3 !py-1.5" disabled={pct !== null} onClick={() => input.current?.click()}>
                    <RefreshCw className="h-4 w-4" />
                    {t("up.replace")}
                  </Button>
                  <Button variant="ghost" className="!px-3 !py-1.5 !text-red-600" onClick={() => setConfirmDel(true)}>
                    <Trash2 className="h-4 w-4" />
                    {t("up.delete")}
                  </Button>
                </>
              )}
            </div>
          )}
          {!meta && canPick && <p className="mt-2 hidden text-xs text-slate-400 sm:block">{t("up.dragHint")}</p>}
        </div>
      </div>

      {consent.dialog}
      {preview && meta && (
        <FilePreview
          blob={preview}
          meta={meta}
          title={name}
          onClose={() => setPreview(null)}
          onRotate={
            editable
              ? (deg) =>
                  setDocumentRotation(app.id, doc.id, deg)
                    .then(onApp)
                    .catch((e) => setError(errText(e, t)))
              : undefined
          }
        />
      )}
    </div>
  );
}

/** What the on-device check found, as the citizen sees it. */
function AiLine({ ai }: { ai: AiResult }) {
  const { t } = useT();
  const ok = ai.verdict === "match";
  return (
    <p
      data-testid="ai-result"
      data-verdict={ai.verdict}
      className={`mt-1 flex items-start gap-1.5 text-xs ${ok ? "text-violet-700 dark:text-violet-300" : "text-amber-700 dark:text-amber-300"}`}
    >
      {ok ? <ScanSearch className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
      <span>
        {ok
          ? t("ai.okLine", { kind: t("ai.k." + ai.expected) }) + (ai.number ? " · " + ai.number : "")
          : ai.verdict === "mismatch"
            ? t("ai.warnMismatch", { expected: t("ai.k." + ai.expected), detected: t("ai.k." + ai.detected) })
            : t("ai.warnUnsure", { expected: t("ai.k." + ai.expected) })}
      </span>
    </p>
  );
}
