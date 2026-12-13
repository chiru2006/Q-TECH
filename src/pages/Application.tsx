import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, CalendarCheck, CheckCircle2, FileStack, Loader2, Pencil, RotateCcw, Send, ShieldCheck, XCircle } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { fmtDate, fmtNum, fmtStamp } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { discardDraft, getApplication, getService, resubmitApplication, saveApplicationForm, startApplication, submitApplication, withdrawApplication, listDocumentViews } from "../lib/api";
import { BranchSelect, useBanks } from "../components/BankPicker";
import { GoldEditor, GoldSummary } from "../components/GoldPanel";
import { checkItems } from "../lib/gold";
import { checkApplicantForm, toBlocks, uploadProgress, type FormField } from "../lib/requirements";
import { ApiError, type ApplicantForm, type Application, type DocView, type Service } from "../lib/types";
import { Button, Card, ErrorBanner, Field, Spinner } from "../components/ui";
import { UploadCard } from "../components/UploadCard";
import { PrivacyPanel } from "../components/Privacy";
import { AppStatusPill, StatusTimeline } from "../components/AppStatus";

/** #/apply?service=ID → choose the branch that will handle it, then open (or create) the draft. */
export function ApplyPage() {
  const { t, lang } = useT();
  const q = useRoute().query;
  const sid = q.get("service") ?? "";
  const [svc, setSvc] = useState<Service | null>(null);
  const [branchId, setBranchId] = useState(q.get("branch") ?? "");
  const [error, setError] = useState("");
  const [existing, setExisting] = useState("");
  const [busy, setBusy] = useState(false);
  const banks = useBanks();

  useEffect(() => {
    if (!sid) return navigate("/services");
    getService(sid)
      .then(setSvc)
      .catch((e) => setError(errText(e, t)));
  }, [sid, t]);

  const start = useCallback(
    async (br: string) => {
      setBusy(true);
      setError("");
      try {
        const a = await startApplication(sid, br);
        navigate("/application?id=" + a.id);
      } catch (e) {
        if (e instanceof ApiError && e.key === "err.app_active") setExisting(String(e.vars?.number ?? ""));
        setError(errText(e, t));
      } finally {
        setBusy(false);
      }
    },
    [sid, t],
  );
  // Coming back to an existing draft from a link that already names the branch.
  useEffect(() => {
    if (svc && q.get("branch")) start(q.get("branch")!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc]);

  const bank = banks.find((b) => b.id === svc?.bankId);
  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <Card>
        {!svc && !error ? (
          <Spinner />
        ) : (
          <>
            {svc && (
              <>
                <p className="text-sm font-semibold text-brand-600 dark:text-sky-300">{bank ? pick(bank.name, lang) : ""}</p>
                <h1 className="mt-1 text-2xl font-bold">{pick(svc.name, lang)}</h1>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("bank.applyAt")}</p>
                <div className="mt-5">
                  <BranchSelect bankId={svc.bankId} value={branchId} onChange={setBranchId} id="apply-branch" />
                </div>
              </>
            )}
            <ErrorBanner text={error} />
            <div className="mt-5 flex flex-wrap gap-2">
              {svc && (
                <Button disabled={!branchId} loading={busy} onClick={() => start(branchId)} data-testid="apply-start">
                  {t("bank.continue")}
                </Button>
              )}
              {existing && (
                <Button variant="secondary" onClick={() => navigate("/applications")}>
                  {t("app.myApps")}
                </Button>
              )}
              <Button variant="ghost" onClick={() => navigate("/services")}>
                {t("nav.services")}
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

export function ApplicationPage() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const id = useRoute().query.get("id") ?? "";
  const [app, setApp] = useState<Application | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    getApplication(id)
      .then((a) => {
        setApp(a);
        setError("");
      })
      .catch((e) => setError(errText(e, t)));
  }, [id, t]);
  useEffect(load, [load]);
  // Submitted applications move on in the office; keep the status fresh without a manual refresh.
  const live = !!app && app.status !== "draft";
  useEffect(() => {
    if (!live) return;
    const h = setInterval(load, 15000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(h);
      window.removeEventListener("focus", onFocus);
    };
  }, [live, load]);

  if (error && !app)
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <ErrorBanner text={error} />
        <Button className="mt-4" variant="secondary" onClick={() => navigate("/applications")}>
          {t("app.myApps")}
        </Button>
      </div>
    );
  if (!app) return <Spinner />;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      <button onClick={() => navigate("/applications")} className="flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline dark:text-sky-300">
        <ArrowLeft className="h-4 w-4" />
        {t("app.myApps")}
      </button>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold sm:text-3xl">{pick(app.serviceName, lang)}</h1>
        <AppStatusPill status={app.status} />
      </div>
      <p className="mt-1 text-sm font-medium text-slate-700 dark:text-slate-200" data-testid="app-bank">
        {pick(app.bankName, lang)} · {pick(app.branchName, lang)}
      </p>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
        {app.number ? (
          <>
            {t("app.number")}: <strong className="font-mono" data-testid="app-number">{app.number}</strong>
          </>
        ) : (
          t("app.draftSub")
        )}
      </p>
      <div className="mt-6">
        {app.status === "draft" ? <DraftEditor app={app} setApp={setApp} onGone={() => navigate("/applications")} toast={toast} /> : <Submitted app={app} setApp={setApp} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- draft

function DraftEditor({
  app,
  setApp,
  onGone,
  toast,
}: {
  app: Application;
  setApp: (a: Application) => void;
  onGone: () => void;
  toast: (s: string, k?: "success" | "error" | "info") => void;
}) {
  const { t, lang } = useT();
  const [form, setForm] = useState<ApplicantForm>(app.form);
  const [touched, setTouched] = useState<Partial<Record<FormField, boolean>>>({});
  const [save, setSave] = useState<"idle" | "saving" | "saved">("idle");
  const [declared, setDeclared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const first = useRef(true);

  // Autosave the details a moment after typing stops, like an app.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSave("saving");
    const h = setTimeout(() => {
      saveApplicationForm(app.id, form)
        .then(() => setSave("saved"))
        .catch((e) => {
          setSave("idle");
          setError(errText(e, t));
        });
    }, 700);
    return () => clearTimeout(h);
  }, [form, app.id, t]);

  const errs = useMemo(() => checkApplicantForm(form), [form]);
  const formOk = Object.keys(errs).length === 0;
  const prog = uploadProgress(app.documents, app.files);
  const isGold = !!app.gold;
  const goldOk = !isGold || (app.gold!.length > 0 && checkItems(app.gold!).length === 0);
  const ready = formOk && prog.ready && goldOk && declared;
  const show = (f: FormField) => (touched[f] && errs[f] ? t(errs[f]!) : undefined);
  const set = (f: FormField) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((x) => ({ ...x, [f]: f === "pincode" ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value }));
  const blur = (f: FormField) => () => setTouched((x) => ({ ...x, [f]: true }));

  const submit = async () => {
    setError("");
    setTouched(Object.fromEntries(Object.keys(form).map((k) => [k, true])));
    setBusy(true);
    try {
      const a = await submitApplication(app.id, form, declared);
      toast(t("app.submittedToast", { number: a.number ?? "" }), "success");
      setApp(a);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    setBusy(true);
    try {
      await discardDraft(app.id);
      toast(t("app.discarded"), "info");
      onGone();
    } catch (e) {
      setError(errText(e, t));
      setBusy(false);
    }
  };

  const ta =
    "w-full rounded-xl border bg-white px-4 py-3 text-sm outline-none transition focus:ring-2 focus:ring-brand-500/40 dark:bg-slate-900 dark:text-slate-100";
  const missingNames = prog.missing.map((b) => (b.kind === "single" ? pick(b.doc.name, lang) : pick(b.label, lang)));

  // ---- one step at a time
  const steps: StepKey[] = isGold ? ["details", "gold", "docs", "review"] : ["details", "docs", "review"];
  const done: Record<StepKey, boolean> = { details: formOk, gold: goldOk, docs: prog.ready, review: false };
  const reachable = (k: StepKey) => steps.slice(0, steps.indexOf(k)).every((x) => done[x]);
  const [step, setStep] = useState<StepKey>(() => {
    const asked = new URLSearchParams(location.hash.split("?")[1] ?? "").get("step") as StepKey | null;
    if (asked && steps.includes(asked) && reachable(asked)) return asked;
    return steps.find((k) => k !== "review" && !done[k]) ?? "review";
  });
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const idx = steps.indexOf(step);
  const title: Record<StepKey, string> = { details: t("app.s1"), gold: t("gold.step"), docs: t("app.s2"), review: t("app.s3") };
  const sub: Record<StepKey, string> = { details: t("app.s1Sub"), gold: t("gold.stepSub"), docs: t("app.s2Sub"), review: t("wiz.reviewHint") };

  const go = (k: StepKey) => {
    setStep(k);
    setNotice("");
    history.replaceState(null, "", "#/application?id=" + encodeURIComponent(app.id) + "&step=" + k);
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(() => heading.current?.focus(), 50);
  };
  const next = () => {
    if (step === "details" && !formOk) {
      setTouched(Object.fromEntries(Object.keys(form).map((k) => [k, true])));
      setNotice(t("wiz.fixFirst"));
      setTimeout(() => (document.querySelector('main [aria-invalid="true"], main select.border-red-400, main textarea.border-red-400') as HTMLElement | null)?.focus(), 50);
      return;
    }
    if (step === "gold" && !goldOk) return setNotice(t("wiz.goldFirst"));
    if (step === "docs" && !prog.ready) return setNotice(t("wiz.docsFirst", { names: missingNames.join(", ") }));
    go(steps[idx + 1]);
  };
  // Once the step is complete, the warning has done its job.
  useEffect(() => {
    if (step !== "review" && done[step]) setNotice("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOk, goldOk, prog.ready, step]);

  const genderText = form.gender ? t("app.f." + form.gender) : "";
  const details: [string, string][] = [
    [t("app.f.fullName"), form.fullName],
    [t("app.f.guardian"), form.guardianName],
    [t("app.f.dob"), form.dob ? fmtDate(form.dob, lang, { day: "numeric", month: "long", year: "numeric" }) : ""],
    [t("app.f.gender"), genderText],
    [t("app.f.address"), form.address],
    [t("app.f.district"), form.district],
    [t("app.f.pincode"), form.pincode],
    [t("app.f.purpose"), form.purpose],
  ];

  return (
    <div className="space-y-5">
      {app.listNotice && (
        <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="list-notice">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">{t("app.listChanged", { date: fmtStamp(app.listNotice.at, lang) })}</p>
            {app.listNotice.removed.length > 0 && <p>{t("app.listRemoved", { names: app.listNotice.removed.join(", ") })}</p>}
          </div>
        </div>
      )}

      <Stepper steps={steps} current={step} done={done} reachable={reachable} title={title} onGo={go} />

      <Card className="!p-5 sm:!p-7">
        <div className="mb-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600 dark:text-sky-300" data-testid="wiz-count">
            {t("wiz.stepOf", { n: fmtNum(idx + 1, lang), total: fmtNum(steps.length, lang) })}
          </p>
          <h2 ref={heading} tabIndex={-1} className="mt-1 text-xl font-bold outline-none">
            {title[step]}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">{sub[step]}</p>
        </div>

        {step === "details" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("app.f.fullName")} autoComplete="name" value={form.fullName} onChange={set("fullName")} onBlur={blur("fullName")} error={show("fullName")} />
              <Field label={t("app.f.guardian")} value={form.guardianName} onChange={set("guardianName")} onBlur={blur("guardianName")} error={show("guardianName")} />
              <Field label={t("app.f.dob")} type="date" max={new Date().toISOString().slice(0, 10)} value={form.dob} onChange={set("dob")} onBlur={blur("dob")} error={show("dob")} />
              <div>
                <label htmlFor="f-gender" className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200">
                  {t("app.f.gender")}
                </label>
                <select id="f-gender" aria-invalid={show("gender") ? true : undefined} value={form.gender} onChange={set("gender")} onBlur={blur("gender")} className={`${ta} ${show("gender") ? "border-red-400" : "border-slate-200 dark:border-slate-700"}`}>
                  <option value="">{t("app.f.choose")}</option>
                  <option value="female">{t("app.f.female")}</option>
                  <option value="male">{t("app.f.male")}</option>
                  <option value="other">{t("app.f.other")}</option>
                </select>
                {show("gender") && <span className="mt-1 block text-xs text-red-500">{show("gender")}</span>}
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="f-address" className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200">
                  {t("app.f.address")}
                </label>
                <textarea id="f-address" aria-invalid={show("address") ? true : undefined} rows={2} autoComplete="street-address" value={form.address} onChange={set("address")} onBlur={blur("address")} className={`${ta} ${show("address") ? "border-red-400" : "border-slate-200 dark:border-slate-700"}`} />
                {show("address") && <span className="mt-1 block text-xs text-red-500">{show("address")}</span>}
              </div>
              <Field label={t("app.f.district")} value={form.district} onChange={set("district")} onBlur={blur("district")} error={show("district")} />
              <Field label={t("app.f.pincode")} inputMode="numeric" autoComplete="postal-code" value={form.pincode} onChange={set("pincode")} onBlur={blur("pincode")} error={show("pincode")} />
              <div className="sm:col-span-2">
                <Field label={t("app.f.purpose")} hint={t("app.f.purposeHint")} value={form.purpose} onChange={set("purpose")} onBlur={blur("purpose")} error={show("purpose")} />
              </div>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500" data-testid="autosave">
              {save === "saving" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {t("app.saving")}
                </>
              ) : save === "saved" ? (
                t("app.saved")
              ) : (
                t("app.autosave")
              )}
            </p>
          </>
        )}

        {step === "gold" && <GoldEditor app={app} onApp={setApp} />}

        {step === "docs" && (
          <>
            <PrivacyPanel />
            <div className="mb-4" data-testid="upload-progress">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="font-semibold">{t("app.reqProgress", { done: fmtNum(prog.mandatoryDone, lang), total: fmtNum(prog.mandatory, lang) })}</span>
                {prog.optional > 0 && (
                  <span className="text-slate-500">{t("app.optProgress", { done: fmtNum(prog.optionalDone, lang), total: fmtNum(prog.optional, lang) })}</span>
                )}
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: (prog.mandatory ? (prog.mandatoryDone / prog.mandatory) * 100 : 100) + "%" }} />
              </div>
            </div>
            {app.documents.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-slate-300">{t("doc.noDocs")}</p>
            ) : (
              <div className="space-y-3">
                {toBlocks(app.documents).map((b) =>
                  b.kind === "single" ? (
                    <UploadCard key={b.doc.id} app={app} doc={b.doc} editable onApp={setApp} />
                  ) : (
                    <GroupBox key={b.id} app={app} block={b} setApp={setApp} editable />
                  ),
                )}
              </div>
            )}
          </>
        )}

        {step === "review" && (
          <div className="space-y-5">
            <ReviewBlock title={t("wiz.yourDetails")} onEdit={() => go("details")} testId="review-details">
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                {details.map(([k, v]) => (
                  <div key={k} className={k === t("app.f.address") || k === t("app.f.purpose") ? "sm:col-span-2" : ""}>
                    <dt className="text-xs text-slate-500">{k}</dt>
                    <dd className="font-medium break-words">{v}</dd>
                  </div>
                ))}
              </dl>
            </ReviewBlock>
            {isGold && (
              <ReviewBlock title={t("gold.step")} onEdit={() => go("gold")} testId="review-gold">
                <GoldSummary app={app} />
              </ReviewBlock>
            )}
            <ReviewBlock title={t("wiz.docs")} onEdit={() => go("docs")} testId="review-docs">
              <ul className="space-y-1.5 text-sm">
                {toBlocks(app.documents).map((b) => {
                  const up = b.kind === "single" ? (app.files[b.doc.id] ? b.doc : null) : b.docs.find((d) => app.files[d.id]) ?? null;
                  const name = b.kind === "single" ? pick(b.doc.name, lang) : pick(b.label, lang);
                  const mand = b.kind === "single" ? b.doc.mandatory : b.mandatory;
                  return (
                    <li key={b.kind === "single" ? b.doc.id : b.id} className="flex items-start justify-between gap-3">
                      <span className="flex items-start gap-2">
                        {up ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-400" />}
                        <span>
                          {name}
                          {b.kind === "group" && up && <span className="text-slate-500"> ({pick(up.name, lang)})</span>}
                          {!mand && <span className="ml-1 text-xs text-slate-500">· {t("wiz.optional")}</span>}
                        </span>
                      </span>
                      <span className={`shrink-0 text-xs font-semibold ${up ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500"}`}>{up ? t("wiz.uploaded") : t("wiz.notUploaded")}</span>
                    </li>
                  );
                })}
              </ul>
            </ReviewBlock>
            <ul className="space-y-1.5 text-sm" data-testid="checklist">
              <Check ok={formOk}>{formOk ? t("app.c.details") : t("app.c.detailsMissing")}</Check>
              {isGold && <Check ok={goldOk}>{goldOk ? t("gold.c.ok") : t("gold.c.missing")}</Check>}
              <Check ok={prog.ready}>{prog.ready ? t("app.c.docs") : t("app.c.docsMissing", { names: missingNames.join(", ") })}</Check>
            </ul>
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={declared} onChange={(e) => setDeclared(e.target.checked)} />
              <span>{t("app.declaration")}</span>
            </label>
            <ErrorBanner text={error} />
          </div>
        )}

        {notice && (
          <p role="alert" className="mt-4 flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="wiz-notice">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {notice}
          </p>
        )}
        {step !== "review" && <ErrorBanner text={error} />}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          {idx > 0 ? (
            <Button variant="secondary" onClick={() => go(steps[idx - 1])} data-testid="wiz-back">
              <ArrowLeft className="h-4 w-4" />
              {t("wiz.back")}
            </Button>
          ) : (
            <span />
          )}
          {step === "review" ? (
            <div className="flex flex-wrap items-center justify-end gap-3">
              {!ready && <span className="text-xs text-slate-500">{t("app.submitHint")}</span>}
              <Button loading={busy} disabled={!ready} onClick={submit} data-testid="submit-app">
                <Send className="h-4 w-4" />
                {t("app.submit")}
              </Button>
            </div>
          ) : (
            <Button onClick={next} data-testid="wiz-next">
              {t("wiz.next")}
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      </Card>

      <div className="px-1">
        {confirmDiscard ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alertdialog">
            <span>{t("app.discardQ")}</span>
            <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setConfirmDiscard(false)}>
              {t("common.cancel")}
            </Button>
            <Button className="!bg-red-600 !px-3 !py-1.5 hover:!bg-red-700" loading={busy} onClick={discard}>
              {t("app.discardYes")}
            </Button>
          </div>
        ) : (
          <button className="text-sm font-medium text-red-600 hover:underline" onClick={() => setConfirmDiscard(true)}>
            {t("app.discard")}
          </button>
        )}
      </div>
    </div>
  );
}

type StepKey = "details" | "gold" | "docs" | "review";

function Stepper({
  steps,
  current,
  done,
  reachable,
  title,
  onGo,
}: {
  steps: StepKey[];
  current: StepKey;
  done: Record<StepKey, boolean>;
  reachable: (k: StepKey) => boolean;
  title: Record<StepKey, string>;
  onGo: (k: StepKey) => void;
}) {
  const { t, lang } = useT();
  return (
    <nav aria-label={t("wiz.steps")}>
      <ol className="flex items-start" data-testid="wiz-steps">
        {steps.map((k, i) => {
          const isCur = k === current;
          const ok = done[k] && !isCur;
          const can = reachable(k) && !isCur;
          return (
            <li key={k} className="relative flex flex-1 flex-col items-center text-center">
              {i > 0 && <span aria-hidden className={`absolute right-1/2 top-4 h-0.5 w-full -translate-y-1/2 ${done[steps[i - 1]] ? "bg-emerald-500" : "bg-slate-200 dark:bg-slate-700"}`} />}
              <button
                type="button"
                disabled={!can}
                onClick={() => onGo(k)}
                aria-current={isCur ? "step" : undefined}
                data-testid={"wiz-step-" + k}
                className="relative z-10 flex flex-col items-center gap-1.5 rounded-lg px-1 disabled:cursor-default"
              >
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ring-4 ring-white dark:ring-slate-950 ${
                    isCur ? "bg-brand-500 text-white" : ok ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
                  }`}
                >
                  {ok ? <CheckCircle2 className="h-5 w-5" /> : fmtNum(i + 1, lang)}
                </span>
                <span className={`text-xs leading-tight ${isCur ? "font-bold text-slate-900 dark:text-white" : "hidden text-slate-500 sm:block"} ${can ? "underline-offset-2 hover:underline" : ""}`}>{title[k]}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function ReviewBlock({ title, onEdit, testId, children }: { title: string; onEdit: () => void; testId: string; children: ReactNode }) {
  const { t } = useT();
  return (
    <section className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700" data-testid={testId}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="font-bold">{title}</h3>
        <button type="button" onClick={onEdit} className="flex items-center gap-1 text-sm font-semibold text-brand-600 hover:underline dark:text-sky-300">
          <Pencil className="h-3.5 w-3.5" />
          {t("wiz.edit")}
        </button>
      </div>
      {children}
    </section>
  );
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className={`flex items-start gap-2 ${ok ? "text-emerald-700 dark:text-emerald-400" : "text-slate-600 dark:text-slate-300"}`}>
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-amber-500" />}
      <span>{children}</span>
    </li>
  );
}

function GroupBox({
  app,
  block,
  setApp,
  editable,
}: {
  app: Application;
  block: Extract<ReturnType<typeof toBlocks>[number], { kind: "group" }>;
  setApp: (a: Application) => void;
  editable: boolean;
}) {
  const { t, lang } = useT();
  const chosen = block.docs.find((d) => app.files[d.id]);
  return (
    <div className="rounded-2xl border border-dashed border-brand-500/50 bg-brand-50/50 p-3 dark:bg-brand-700/10 sm:p-4" data-testid="upload-group">
      <div className="mb-3 flex flex-wrap items-center gap-2 px-1">
        <span className="font-semibold">{pick(block.label, lang)}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${block.mandatory ? "bg-brand-100 text-brand-700 dark:bg-brand-700/30 dark:text-sky-200" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>
          {block.mandatory ? t("doc.mandatoryAny") : t("doc.optionalAny")}
        </span>
        <span className="w-full text-sm text-slate-600 dark:text-slate-300">{t("up.groupSub")}</span>
      </div>
      <div className="space-y-2">
        {block.docs.map((d) => (
          <UploadCard
            key={d.id}
            app={app}
            doc={d}
            inGroup
            editable={editable}
            lockedBy={chosen && chosen.id !== d.id ? pick(chosen.name, lang) : undefined}
            onApp={setApp}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- after submission

function Submitted({ app, setApp }: { app: Application; setApp: (a: Application) => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const [confirmW, setConfirmW] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const uploaded = app.documents.filter((d) => app.files[d.id]);
  const canFix = app.status === "action_required";
  const stillRejected = uploaded.filter((d) => app.checks[d.id]?.status === "rejected");

  const resubmit = async () => {
    setBusy(true);
    setError("");
    try {
      setApp(await resubmitApplication(app.id));
      toast(t("app.resubmitted"), "success");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    setBusy(true);
    setError("");
    try {
      setApp(await withdrawApplication(app.id));
      toast(t("app.withdrawn"), "info");
      setConfirmW(false);
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {app.status === "submitted" && (
        <div className="flex gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" data-testid="submitted-banner">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">{t("app.doneTitle")}</p>
            <p>{t("app.doneSub", { number: app.number ?? "" })}</p>
          </div>
        </div>
      )}
      {canFix && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="action-banner">
          <p className="flex items-center gap-2 text-base font-bold">
            <AlertTriangle className="h-5 w-5" />
            {t("app.fixTitle")}
          </p>
          <p className="mt-1">{t("app.fixSub")}</p>
          {app.citizenMessage && <p className="mt-2 rounded-lg bg-white/70 p-2 dark:bg-slate-900/50">“{app.citizenMessage}”</p>}
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {app.documents
              .filter((d) => app.checks[d.id]?.reason && app.checks[d.id]?.status === "rejected")
              .map((d) => (
                <li key={d.id}>
                  <strong>{pick(d.name, lang)}</strong>: {app.checks[d.id].reason}
                </li>
              ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button loading={busy} disabled={stillRejected.length > 0} onClick={resubmit} data-testid="resubmit">
              <RotateCcw className="h-4 w-4" />
              {t("app.resubmit")}
            </Button>
            {stillRejected.length > 0 && <span className="text-xs">{t("app.fixLeft", { n: fmtNum(stillRejected.length, lang) })}</span>}
          </div>
          <ErrorBanner text={error} />
        </div>
      )}
      {(app.status === "approved" || app.status === "rejected") && (
        <div
          data-testid="decision-banner"
          className={`flex gap-3 rounded-2xl border p-4 text-sm ${
            app.status === "approved"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
          }`}
        >
          {app.status === "approved" ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0" />}
          <div>
            <p className="font-semibold">{app.status === "approved" ? t("app.approvedTitle") : t("app.rejectedTitle")}</p>
            {app.decision?.note && <p>“{app.decision.note}”</p>}
            {app.decision && <p className="mt-1 text-xs opacity-80">{fmtStamp(app.decision.at, lang)}</p>}
          </div>
        </div>
      )}
      {app.gold && (
        <Card className="!p-5 sm:!p-6">
          <h2 className="font-bold">{t("gold.yourGold")}</h2>
          {!app.appraisal && !["approved", "rejected", "withdrawn"].includes(app.status) && (
            <p className="mb-3 mt-1 text-sm text-amber-800 dark:text-amber-200" data-testid="gold-bring">
              {t("gold.bring")}
            </p>
          )}
          <div className="mt-3">
            <GoldSummary app={app} />
          </div>
        </Card>
      )}
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
        <Card className="!p-5 sm:!p-6">
          <h2 className="flex items-center gap-2 font-bold">
            <FileStack className="h-5 w-5" />
            {t("app.yourDocs")}
          </h2>
          <p className="mb-4 text-xs text-slate-500">{t("app.frozen", { v: fmtNum(app.docVersion, lang) })}</p>
          <div className="space-y-3">
            {uploaded.map((d) => (
              <UploadCard key={d.id} app={app} doc={d} editable={canFix && app.checks[d.id]?.status !== "verified"} onApp={setApp} />
            ))}
          </div>
        </Card>
        <div className="space-y-5">
          <Card className="!p-5">
            <h2 className="mb-4 font-bold">{t("app.progress")}</h2>
            <StatusTimeline status={app.status} history={app.history} />
          </Card>
          <DocViews app={app} />
          {(app.status === "submitted" || (app.gold && !app.appraisal && app.status === "under_review")) && (
            <Card className="!p-5">
              <Button className="w-full" onClick={() => navigate("/book?service=" + app.serviceId + "&branch=" + app.branchId)}>
                <CalendarCheck className="h-4 w-4" />
                {t("app.bookVisit")}
              </Button>
              <ErrorBanner text={error} />
              {app.status === "submitted" && (confirmW ? (
                <div className="mt-3 space-y-2 text-sm" role="alertdialog">
                  <p>{t("app.withdrawQ")}</p>
                  <div className="flex gap-2">
                    <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setConfirmW(false)}>
                      {t("common.cancel")}
                    </Button>
                    <Button className="!bg-red-600 !px-3 !py-1.5 hover:!bg-red-700" loading={busy} onClick={withdraw}>
                      {t("app.withdrawYes")}
                    </Button>
                  </div>
                </div>
              ) : (
                <button className="mt-3 w-full text-center text-sm font-medium text-red-600 hover:underline" onClick={() => setConfirmW(true)}>
                  {t("app.withdraw")}
                </button>
              ))}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/** Every time bank staff opened one of this customer's documents (recorded by the server). */
function DocViews({ app }: { app: Application }) {
  const { t, lang } = useT();
  const [views, setViews] = useState<DocView[] | null>(null);
  useEffect(() => {
    let alive = true;
    listDocumentViews(app.id)
      .then((v) => alive && setViews(v))
      .catch(() => alive && setViews([]));
    return () => {
      alive = false;
    };
  }, [app.id, app.status]);
  const docName = (id: string) => {
    const d = app.documents.find((x) => x.id === id);
    return d ? pick(d.name, lang) : id;
  };
  return (
    <Card className="!p-5" data-testid="doc-views">
      <h2 className="flex items-center gap-2 font-bold">
        <ShieldCheck className="h-5 w-5 text-emerald-600" />
        {t("views.title")}
      </h2>
      <p className="mb-3 mt-1 text-xs text-slate-500">{t("views.sub")}</p>
      {views === null ? (
        <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
      ) : views.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">{t("views.none")}</p>
      ) : (
        <ul className="space-y-2.5 text-sm">
          {views.slice(0, 20).map((v, i) => (
            <li key={i} data-testid="doc-view">
              <div className="font-medium">{docName(v.docId)}</div>
              <div className="text-xs text-slate-500">
                {t("views.by." + v.role)} · {fmtStamp(v.at, lang)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
