import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Ban, CheckCircle2, ClipboardCheck, Eye, FileText, Forward, Gavel, Lock, RotateCcw, ScanSearch, Scale, Send, ShieldCheck, AlertTriangle, Undo2, XCircle } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtDate, fmtMoney, fmtNum, fmtStamp } from "../lib/format";
import { GoldSummary, useGoldRate } from "../components/GoldPanel";
import { goldValue, maxLoan, type Karat } from "../lib/gold";
import { navigate, useRoute } from "../lib/router";
import {
  decideApplication,
  forwardToManager,
  recordAppraisal,
  getApplicationForStaff,
  getStaffDocumentFile,
  reportMaskCheck,
  listStaff,
  reassignReview,
  returnToClerk,
  sendBackToCitizen,
  setDocCheck,
  startReview,
} from "../lib/api";
import type { AiResult, RequiredDoc, StaffAccount, StaffApplication } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { AppStatusPill } from "../components/AppStatus";
import { FilePreview } from "../components/FilePreview";
import { useConsole } from "../admin/AdminApp";

const sizeText = (b: number) => (b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + " KB" : (b / 1024 / 1024).toFixed(1) + " MB");
const QUICK = ["blurry", "wrong_doc", "name_mismatch", "expired", "incomplete", "not_attested"];
const ta =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";

function Box({ title, icon, children, testId }: { title: string; icon?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900" data-testid={testId}>
      <h2 className="mb-4 flex items-center gap-2 font-bold">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

/** One application, as the office sees it. What you can do depends on your role and the status. */
export function Review() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail, session } = useConsole();
  const id = useRoute().query.get("id") ?? "";
  const [a, setA] = useState<StaffApplication | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const me = session.user;

  const load = useCallback(() => {
    getApplicationForStaff(id)
      .then((x) => {
        setA(x);
        setError("");
      })
      .catch((e) => fail(e, setError));
  }, [id, fail]);
  useEffect(load, [load]);

  /** Run an action; on success show the updated application. */
  const act = async (key: string, fn: () => Promise<StaffApplication>, okMsg?: string) => {
    setBusy(key);
    setError("");
    try {
      setA(await fn());
      if (okMsg) toast(okMsg, "success");
    } catch (e) {
      fail(e, setError);
    } finally {
      setBusy("");
    }
  };

  if (!a)
    return error ? (
      <div>
        <ErrorBanner text={error} />
        <Button className="mt-4" variant="secondary" onClick={() => navigate("/staff/applications")}>
          {t("stf.nav.applications")}
        </Button>
      </div>
    ) : (
      <Spinner />
    );

  const isReviewer = a.status === "under_review" && a.reviewer?.id === me.id;
  const uploaded = a.documents.filter((d) => a.files[d.id]);
  const notGiven = a.documents.filter((d) => !a.files[d.id]);
  const st = (d: RequiredDoc) => a.checks[d.id]?.status ?? "pending";
  const pending = uploaded.filter((d) => st(d) === "pending").length;
  const rejected = uploaded.filter((d) => st(d) === "rejected").length;
  const verified = uploaded.length - pending - rejected;
  // Documents the on-device check confirmed (right kind and, where asked, the applicant's name) and nobody has checked yet.
  const aiSure = uploaded.filter((d) => st(d) === "pending" && a.files[d.id].ai?.verdict === "match" && a.files[d.id].ai?.nameMatch !== false);
  const verifyAiSure = () =>
    act(
      "ai-all",
      async () => {
        let last = a;
        for (const d of aiSure) last = await setDocCheck(a.id, d.id, "verified");
        return last;
      },
      t("ai.rv.allDone", { n: fmtNum(aiSure.length, lang) }),
    );

  return (
    <div>
      <button onClick={() => navigate("/staff/applications")} className="flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline dark:text-sky-300">
        <ArrowLeft className="h-4 w-4" />
        {t("stf.nav.applications")}
      </button>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-bold">{a.number}</h1>
        <AppStatusPill status={a.status} />
      </div>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
        <span className="font-semibold" data-testid="review-branch">{pick(a.bankName, lang)} · {pick(a.branchName, lang)}</span> · {pick(a.serviceName, lang)} · {t("trk.submittedOn", { date: fmtStamp(a.submittedAt ?? a.createdAt, lang) })} ·{" "}
        {t("stf.rv.listVersion", { v: fmtNum(a.docVersion, lang) })}
      </p>
      <ErrorBanner text={error} />

      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="min-w-0 space-y-5">
          <Box title={t("app.s1")} icon={<ShieldCheck className="h-5 w-5" />} testId="applicant">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Row k={t("app.f.fullName")} v={a.form.fullName} />
              <Row k={t("app.f.guardian")} v={a.form.guardianName} />
              <Row k={t("app.f.dob")} v={a.form.dob ? fmtDate(a.form.dob, lang) : "—"} />
              <Row k={t("app.f.gender")} v={a.form.gender ? t("app.f." + a.form.gender) : "—"} />
              <Row k={t("app.f.address")} v={`${a.form.address}, ${a.form.district} – ${a.form.pincode}`} wide />
              <Row k={t("app.f.purpose")} v={a.form.purpose} wide />
              <Row k={t("stf.rv.account")} v={`${a.applicant.name} · ${a.applicant.phone} · ${a.applicant.email}`} wide />
            </dl>
          </Box>
          {a.gold && (
            <Box title={t("gold.staffTitle")} icon={<Scale className="h-5 w-5" />} testId="gold-box">
              <GoldSummary app={a} />
              {a.appraisal?.by && <p className="mt-2 text-xs text-slate-500">{t("gold.apprBy", { name: a.appraisal.by.name })}</p>}
              {isReviewer && <AppraisalForm a={a} busy={busy} act={act} />}
            </Box>
          )}

          <Box title={t("stf.rv.docs")} icon={<ClipboardCheck className="h-5 w-5" />} testId="review-docs">
            <p className="mb-3 text-xs text-slate-500" data-testid="check-summary">
              {t("stf.rv.summary", { v: fmtNum(verified, lang), r: fmtNum(rejected, lang), p: fmtNum(pending, lang) })}
            </p>
            {isReviewer && aiSure.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-violet-50 p-3 text-sm text-violet-900 dark:bg-violet-950/30 dark:text-violet-200">
                <span>{t("ai.rv.allHint", { n: fmtNum(aiSure.length, lang) })}</span>
                <Button className="!px-3 !py-1.5" loading={busy === "ai-all"} onClick={verifyAiSure} data-testid="verify-ai">
                  <ScanSearch className="h-4 w-4" />
                  {t("ai.rv.all")}
                </Button>
              </div>
            )}
            <div className="space-y-3">
              {uploaded.map((d) => (
                <DocRow
                  key={d.id}
                  a={a}
                  doc={d}
                  canCheck={isReviewer}
                  busy={busy}
                  onCheck={(status, reason) =>
                    act("chk-" + d.id, () => setDocCheck(a.id, d.id, status, reason))
                  }
                  onApp={setA}
                />
              ))}
              {notGiven.length > 0 && (
                <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 dark:bg-slate-800/50">
                  {t("stf.rv.notGiven")}: {notGiven.map((d) => pick(d.name, lang)).join(", ")}
                </div>
              )}
            </div>
          </Box>
        </div>

        <div className="space-y-5">
          <Box title={t("stf.rv.actions")} icon={<Gavel className="h-5 w-5" />} testId="actions">
            <Actions
              a={a}
              meId={me.id}
              role={me.role}
              isReviewer={isReviewer}
              counts={{ pending, rejected }}
              busy={busy}
              act={act}
            />
          </Box>
          {a.recommendation && (
            <Box title={t("stf.rv.recommendation")} icon={<Forward className="h-5 w-5" />} testId="recommendation">
              <Verdict d={a.recommendation} />
            </Box>
          )}
          {a.decision && (
            <Box title={t("stf.rv.decision")} icon={<Gavel className="h-5 w-5" />} testId="decision">
              <Verdict d={a.decision} />
            </Box>
          )}
          <Box title={t("stf.rv.history")} icon={<RotateCcw className="h-5 w-5" />} testId="office-history">
            <ol className="space-y-3 text-sm">
              {[...a.history].reverse().map((h, i) => (
                <li key={i} className="border-l-2 border-slate-200 pl-3 dark:border-slate-700">
                  <div className="font-medium">
                    {h.resubmitted ? t("stf.rv.resubmitted") : t("ast." + h.status)}
                    <span className="font-normal text-slate-500"> · {t("stf.by." + h.by)}</span>
                  </div>
                  <div className="text-xs text-slate-500">{fmtStamp(h.at, lang)}</div>
                  {h.note && (
                    <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                      {h.internal && <span className="mr-1 rounded bg-amber-100 px-1 font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{t("stf.rv.internal")}</span>}
                      “{h.note}”
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </Box>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, wide }: { k: string; v: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <dt className="text-xs text-slate-500">{k}</dt>
      <dd className="font-medium">{v || "—"}</dd>
    </div>
  );
}

function Verdict({ d }: { d: NonNullable<StaffApplication["decision"]> }) {
  const { t, lang } = useT();
  const yes = d.decision === "approve";
  return (
    <div className="text-sm">
      <div className={`flex items-center gap-2 font-bold ${yes ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
        {yes ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
        {yes ? t("stf.rv.approve") : t("stf.rv.reject")}
      </div>
      {d.note && <p className="mt-2 text-slate-700 dark:text-slate-300">“{d.note}”</p>}
      <p className="mt-2 text-xs text-slate-500">
        {d.by.name} · {fmtStamp(d.at, lang)}
      </p>
    </div>
  );
}

function DocRow({
  a,
  doc,
  canCheck,
  busy,
  onCheck,
  onApp,
}: {
  a: StaffApplication;
  doc: RequiredDoc;
  canCheck: boolean;
  busy: string;
  onCheck: (status: "verified" | "rejected", reason?: string) => void;
  onApp: (a: StaffApplication) => void;
}) {
  const { t, lang } = useT();
  const { fail, session } = useConsole();
  const meta = a.files[doc.id];
  const chk = a.checks[doc.id];
  const status = chk?.status ?? "pending";
  const [blob, setBlob] = useState<Blob | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [checking, setChecking] = useState<number | null>(null);
  // Stage 18: an Aadhaar file is read again here, on the bank's computer, before it is shown.
  const isAadhaar = doc.ai?.kind === "aadhaar" || meta.ai?.detected === "aadhaar" || meta.ai?.masked === true;
  const open = async () => {
    try {
      const b = await getStaffDocumentFile(a.id, doc.id);
      if (isAadhaar && !meta.maskCheck) {
        setChecking(0);
        let n: number | null = null;
        try {
          const { countFullAadhaar } = await import("../lib/docAi");
          n = await countFullAadhaar(b, setChecking);
        } catch {
          n = null; // could not read it: shown with a warning, not marked as checked
        }
        setChecking(null);
        if (n !== null) {
          const sa = await reportMaskCheck(a.id, doc.id, n);
          onApp(sa);
          if (n > 0) return; // deleted: never shown
        }
      }
      setBlob(b);
    } catch (e) {
      setChecking(null);
      fail(e);
    }
  };
  const pill =
    status === "verified"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
      : status === "rejected"
        ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
        : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
  return (
    <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700" data-testid="review-doc" data-doc={doc.id}>
      <div className="flex flex-wrap items-start gap-3">
        <FileText className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{pick(doc.name, lang)}</span>
            {doc.group && <span className="text-xs text-slate-500">({pick(doc.group.label, lang)})</span>}
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${pill}`} data-testid="check-status">
              {t("stf.ck." + status)}
            </span>
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            {meta.name} · {sizeText(meta.size)}
            {meta.rotation ? " · " + t("stf.rv.rotated", { deg: fmtNum(meta.rotation, lang) }) : ""}
          </div>
          {doc.ai && <AiPanel ai={meta.ai} />}
          {meta.blocked ? (
            <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 text-sm font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300" data-testid="mask-blocked">
              {t("mask2.blocked")}
            </p>
          ) : meta.maskCheck?.ok ? (
            <p className="mt-1 text-xs font-semibold text-line-green-ink dark:text-emerald-300" data-testid="mask-ok">
              {t("mask2.ok", { name: meta.maskCheck.by })}
            </p>
          ) : checking !== null ? (
            <p className="mt-1 text-xs font-semibold text-brand-500 dark:text-sky-300" data-testid="mask-checking">
              {t("mask2.checking", { pct: fmtNum(checking, lang) })}
            </p>
          ) : null}
          {chk?.reason && <p className="mt-1 text-sm text-red-600 dark:text-red-400">{t("up.reason", { reason: chk.reason })}</p>}
          {chk?.by && status !== "pending" && (
            <p className="mt-0.5 text-xs text-slate-400">
              {chk.by} · {chk.at ? fmtStamp(chk.at, lang) : ""}
            </p>
          )}
        </div>
        <Button variant="secondary" className="!px-3 !py-1.5" onClick={open} disabled={!!meta.blocked || checking !== null}>
          <Eye className="h-4 w-4" />
          {t("up.preview")}
        </Button>
      </div>

      {canCheck &&
        (rejecting ? (
          <div className="mt-3 rounded-xl bg-red-50 p-3 dark:bg-red-950/30" data-testid="reject-box">
            <p className="mb-2 text-xs font-semibold text-red-800 dark:text-red-300">{t("stf.rv.reasonLabel")}</p>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {QUICK.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setReason(t("stf.r." + k))}
                  className="rounded-full border border-red-200 bg-white px-2.5 py-1 text-xs text-red-800 hover:bg-red-100 dark:border-red-900 dark:bg-slate-900 dark:text-red-300"
                >
                  {t("stf.r." + k)}
                </button>
              ))}
            </div>
            <textarea rows={2} className={ta} value={reason} onChange={(e) => setReason(e.target.value)} aria-label={t("stf.rv.reasonLabel")} />
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setRejecting(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                className="!bg-red-600 !px-3 !py-1.5 hover:!bg-red-700"
                loading={busy === "chk-" + doc.id}
                onClick={() => {
                  onCheck("rejected", reason);
                  setRejecting(false);
                }}
              >
                {t("stf.rv.confirmReject")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              className="!bg-emerald-600 !px-3 !py-1.5 hover:!bg-emerald-700"
              disabled={status === "verified"}
              loading={busy === "chk-" + doc.id}
              onClick={() => onCheck("verified")}
            >
              <CheckCircle2 className="h-4 w-4" />
              {t("stf.rv.verify")}
            </Button>
            <Button
              variant="secondary"
              className="!px-3 !py-1.5 !text-red-600"
              onClick={() => {
                setReason(chk?.reason ?? "");
                setRejecting(true);
              }}
            >
              <XCircle className="h-4 w-4" />
              {t("stf.rv.rejectDoc")}
            </Button>
          </div>
        ))}

      {blob && (
        <FilePreview
          blob={blob}
          meta={meta}
          title={pick(doc.name, lang)}
          onClose={() => setBlob(null)}
          watermark={`${session.user.name} · ${session.user.email} · ${fmtStamp(Date.now(), lang)} · Q-Tech`}
        />
      )}
    </div>
  );
}

/** Manager only: move a review to another clerk of the branch, or back to the queue. */
function Reassign({ a, busy, act }: { a: StaffApplication; busy: string; act: (key: string, fn: () => Promise<StaffApplication>, okMsg?: string) => void }) {
  const { t } = useT();
  const [clerks, setClerks] = useState<StaffAccount[]>([]);
  const [to, setTo] = useState("");
  useEffect(() => {
    listStaff()
      .then((l) => setClerks(l.filter((u) => u.role === "clerk" && !u.disabled && u.id !== a.reviewer?.id)))
      .catch(() => {});
  }, [a.reviewer?.id]);
  return (
    <div className="border-t border-slate-100 pt-4 dark:border-slate-800" data-testid="reassign">
      <label htmlFor="reassign-to" className="block text-sm font-semibold">
        {t("stf.rv.reassign")}
      </label>
      <p className="mt-1 text-xs text-slate-500">{t("stf.rv.reassignHelp", { name: a.reviewer?.name ?? "" })}</p>
      <select
        id="reassign-to"
        value={to}
        onChange={(e) => setTo(e.target.value)}
        className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
      >
        <option value="">{t("stf.rv.toQueue")}</option>
        {clerks.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <Button variant="secondary" className="mt-2 w-full" loading={busy === "reassign"} onClick={() => act("reassign", () => reassignReview(a.id, to || null), t("stf.rv.reassigned"))}>
        <Undo2 className="h-4 w-4" />
        {t("stf.rv.reassignGo")}
      </Button>
    </div>
  );
}

function Actions({
  a,
  meId,
  role,
  isReviewer,
  counts,
  busy,
  act,
}: {
  a: StaffApplication;
  meId: string;
  role: string;
  isReviewer: boolean;
  counts: { pending: number; rejected: number };
  busy: string;
  act: (key: string, fn: () => Promise<StaffApplication>, okMsg?: string) => void;
}) {
  const { t } = useT();
  const [msg, setMsg] = useState("");
  const [rec, setRec] = useState<"approve" | "reject">(counts.rejected ? "reject" : "approve");
  const [note, setNote] = useState("");
  const info = (text: string, icon: ReactNode = <Lock className="h-4 w-4" />) => (
    <p className="flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300" data-testid="action-info">
      <span className="mt-0.5 shrink-0">{icon}</span>
      {text}
    </p>
  );

  if (a.status === "submitted")
    return role === "clerk" ? (
      <div>
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">{t("stf.rv.startHint")}</p>
        <Button className="w-full" loading={busy === "start"} onClick={() => act("start", () => startReview(a.id), t("stf.rv.started"))}>
          <ClipboardCheck className="h-4 w-4" />
          {t("stf.rv.start")}
        </Button>
      </div>
    ) : (
      info(t("stf.rv.waitClerk"))
    );

  if (a.status === "under_review" && !isReviewer)
    return (
      <div className="space-y-4">
        {info(t("stf.rv.takenBy", { name: a.reviewer?.name ?? "" }))}
        {role === "manager" && <Reassign a={a} busy={busy} act={act} />}
      </div>
    );

  if (a.status === "under_review") {
    const allChecked = counts.pending === 0;
    return (
      <div className="space-y-5">
        {!allChecked && info(t("stf.rv.checkAll", { n: counts.pending }), <ClipboardCheck className="h-4 w-4" />)}
        <div>
          <h3 className="text-sm font-bold">{t("stf.rv.sendBack")}</h3>
          <p className="mb-2 text-xs text-slate-500">{t("stf.rv.sendBackHint")}</p>
          <textarea rows={2} className={ta} placeholder={t("stf.rv.msgPh")} value={msg} onChange={(e) => setMsg(e.target.value)} aria-label={t("stf.rv.sendBack")} />
          <Button
            variant="secondary"
            className="mt-2 w-full"
            disabled={!allChecked || counts.rejected === 0}
            loading={busy === "back"}
            onClick={() => act("back", () => sendBackToCitizen(a.id, msg), t("stf.rv.sentBack"))}
          >
            <Undo2 className="h-4 w-4" />
            {t("stf.rv.sendBackBtn")}
          </Button>
        </div>
        <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
          <h3 className="text-sm font-bold">{t("stf.rv.forward")}</h3>
          <div className="mt-2 flex gap-3 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="radio" name="rec" checked={rec === "approve"} disabled={counts.rejected > 0} onChange={() => setRec("approve")} />
              {t("stf.rv.recApprove")}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="rec" checked={rec === "reject"} onChange={() => setRec("reject")} />
              {t("stf.rv.recReject")}
            </label>
          </div>
          <textarea rows={2} className={ta + " mt-2"} placeholder={t("stf.rv.notePh")} value={note} onChange={(e) => setNote(e.target.value)} aria-label={t("stf.rv.forward")} />
          {a.gold && !a.appraisal && rec === "approve" && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t("gold.needAppraisal")}</p>}
          <Button className="mt-2 w-full" disabled={!allChecked || (!!a.gold && !a.appraisal && rec === "approve")} loading={busy === "fwd"} onClick={() => act("fwd", () => forwardToManager(a.id, rec, note), t("stf.rv.forwarded"))}>
            <Send className="h-4 w-4" />
            {t("stf.rv.forwardBtn")}
          </Button>
        </div>
      </div>
    );
  }

  if (a.status === "action_required")
    return (
      <div className="space-y-2">
        {info(t("stf.rv.waitCitizen"), <Undo2 className="h-4 w-4" />)}
        {a.citizenMessage && <p className="rounded-lg bg-slate-50 p-2 text-xs dark:bg-slate-800">“{a.citizenMessage}”</p>}
      </div>
    );

  if (a.status === "forwarded") {
    if (role !== "manager") return info(t("stf.rv.waitManager"), <Forward className="h-4 w-4" />);
    if (a.reviewer?.id === meId || a.recommendation?.by.id === meId) return info(t("err.own_work"), <Ban className="h-4 w-4" />);
    return (
      <div className="space-y-2">
        <p className="text-xs text-slate-500">{t("stf.rv.decideHint")}</p>
        <textarea rows={3} className={ta} placeholder={t("stf.rv.decisionPh")} value={note} onChange={(e) => setNote(e.target.value)} aria-label={t("stf.rv.decision")} />
        <div className="grid grid-cols-2 gap-2">
          <Button className="!bg-emerald-600 hover:!bg-emerald-700" loading={busy === "approve"} onClick={() => act("approve", () => decideApplication(a.id, "approve", note), t("stf.rv.approvedToast"))}>
            <CheckCircle2 className="h-4 w-4" />
            {t("stf.rv.approve")}
          </Button>
          <Button className="!bg-red-600 hover:!bg-red-700" loading={busy === "reject"} onClick={() => act("reject", () => decideApplication(a.id, "reject", note), t("stf.rv.rejectedToast"))}>
            <XCircle className="h-4 w-4" />
            {t("stf.rv.reject")}
          </Button>
        </div>
        <Button variant="ghost" className="w-full" loading={busy === "return"} onClick={() => act("return", () => returnToClerk(a.id, note), t("stf.rv.returned"))}>
          <Undo2 className="h-4 w-4" />
          {t("stf.rv.return")}
        </Button>
      </div>
    );
  }

  return info(t("stf.rv.closed", { status: t("ast." + a.status) }), <Lock className="h-4 w-4" />);
}

/** What the on-device check found, for the clerk. It helps; the clerk still decides. */
function AiPanel({ ai }: { ai?: AiResult }) {
  const { t, lang } = useT();
  if (!ai)
    return (
      <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300" data-testid="ai-panel" data-verdict="none">
        <AlertTriangle className="h-3.5 w-3.5" />
        {t("ai.rv.none")}
      </p>
    );
  const ok = ai.verdict === "match";
  return (
    <div
      className={`mt-2 rounded-lg p-2.5 text-xs ${ok ? "bg-violet-50 text-violet-900 dark:bg-violet-950/30 dark:text-violet-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"}`}
      data-testid="ai-panel"
      data-verdict={ai.verdict}
    >
      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
        {ok ? <ScanSearch className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
        {ok
          ? t("ai.rv.match", { kind: t("ai.k." + ai.expected) })
          : ai.verdict === "mismatch"
            ? t("ai.rv.mismatch", { kind: t("ai.k." + ai.detected) })
            : t("ai.rv.unsure")}
        {ai.number && <span className="font-mono font-normal">· {ai.number}</span>}
      </div>
      {ai.findings.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {ai.findings.map((f) => (
            <li key={f}>{t(f)}</li>
          ))}
        </ul>
      )}
      <p className="mt-1 opacity-70">
        {t("ai.rv.engine." + ai.engine)} · {fmtNum(Math.max(1, Math.round(ai.ms / 100) / 10), lang)} s · {fmtStamp(ai.checkedAt, lang)}
      </p>
    </div>
  );
}

/** Clerk: record the test of the gold, done at the branch in front of the customer. */
function AppraisalForm({ a, busy, act }: { a: StaffApplication; busy: string; act: (key: string, fn: () => Promise<StaffApplication>, okMsg?: string) => void }) {
  const { t, lang } = useT();
  const rate = useGoldRate(a.bankId);
  const declared = (a.gold ?? []).reduce((x, it) => x + it.grams, 0);
  const [gross, setGross] = useState(a.appraisal ? String(a.appraisal.grossGrams) : "");
  const [net, setNet] = useState(a.appraisal ? String(a.appraisal.netGrams) : "");
  const [karat, setKarat] = useState(String(a.appraisal?.karat ?? 22));
  const [ded, setDed] = useState(a.appraisal?.deductions ?? "");
  const n = Number(net);
  const preview = rate && n > 0 ? maxLoan(goldValue(n, Number(karat) as Karat, rate.perGram)) : null;
  const inp = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900";
  return (
    <div className="mt-4 rounded-xl border border-slate-200 p-4 dark:border-slate-700" data-testid="appraisal-form">
      <h3 className="text-sm font-bold">{t(a.appraisal ? "gold.apprRedo" : "gold.apprForm")}</h3>
      <p className="mb-3 text-xs text-slate-500">{t("gold.apprHint", { g: fmtNum(Math.round(declared * 10) / 10, lang) })}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          <span className="mb-1 block text-xs font-semibold">{t("gold.gross")}</span>
          <input className={inp} type="number" step={0.01} inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} data-testid="appr-gross" />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold">{t("gold.net")}</span>
          <input className={inp} type="number" step={0.01} inputMode="decimal" value={net} onChange={(e) => setNet(e.target.value)} data-testid="appr-net" />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold">{t("gold.karat")}</span>
          <select className={inp} value={karat} onChange={(e) => setKarat(e.target.value)} data-testid="appr-karat">
            {[24, 22, 20, 18].map((k) => (
              <option key={k} value={k}>
                {k}K
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="mt-3 block">
        <span className="mb-1 block text-xs font-semibold">{t("gold.deductions")}</span>
        <textarea className={inp} rows={2} placeholder={t("gold.dedPh")} value={ded} onChange={(e) => setDed(e.target.value)} data-testid="appr-ded" />
      </label>
      {preview && (
        <p className="mt-2 text-sm" data-testid="appr-preview">
          {t("gold.apprPreview", { loan: fmtMoney(preview.amount, lang), ltv: Math.round(preview.ltv * 100), rate: fmtMoney(rate!.perGram, lang) })}
        </p>
      )}
      <Button
        className="mt-3"
        loading={busy === "appr"}
        onClick={() => act("appr", () => recordAppraisal(a.id, { grossGrams: Number(gross), netGrams: n, karat: Number(karat), deductions: ded }), t("gold.apprSaved"))}
        data-testid="appr-save"
      >
        <Scale className="h-4 w-4" />
        {t("gold.apprSave")}
      </Button>
    </div>
  );
}
