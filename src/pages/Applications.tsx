import { useEffect, useState, type FormEvent } from "react";
import { ChevronRight, FilePlus2, Search } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { fmtNum, fmtStamp } from "../lib/format";
import { navigate } from "../lib/router";
import { listMyApplications, trackApplication } from "../lib/api";
import { uploadProgress } from "../lib/requirements";
import type { Application, TrackInfo } from "../lib/types";
import { Button, Card, ErrorBanner, Field, Spinner } from "../components/ui";
import { AppStatusPill, StatusTimeline } from "../components/AppStatus";

export function AppRow({ a }: { a: Application }) {
  const { t, lang } = useT();
  const p = uploadProgress(a.documents, a.files);
  return (
    <button
      onClick={() => navigate("/application?id=" + a.id)}
      data-testid="app-row"
      className="flex w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-500 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{pick(a.serviceName, lang)}</span>
          <AppStatusPill status={a.status} />
        </div>
        <div className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
          {pick(a.bankName, lang)} · {pick(a.branchName, lang)}
        </div>
        <div className="mt-1 text-xs text-slate-500">
          {a.number ? <span className="font-mono">{a.number}</span> : t("app.reqProgress", { done: fmtNum(p.mandatoryDone, lang), total: fmtNum(p.mandatory, lang) })}
          {" · "}
          {t("apps.updated", { date: fmtStamp(a.updatedAt, lang) })}
        </div>
      </div>
      <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
    </button>
  );
}

export function MyApplicationsPage() {
  const { t } = useT();
  const [list, setList] = useState<Application[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    listMyApplications()
      .then(setList)
      .catch((e) => setError(errText(e, t)));
  }, [t]);
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">{t("app.myApps")}</h1>
          <p className="mt-1 text-slate-600 dark:text-slate-300">{t("apps.sub")}</p>
        </div>
        <Button onClick={() => navigate("/services")}>
          <FilePlus2 className="h-4 w-4" />
          {t("apps.new")}
        </Button>
      </div>
      <div className="mt-6 space-y-3">
        <ErrorBanner text={error} />
        {list === null ? (
          !error && <Spinner />
        ) : list.length === 0 ? (
          <Card className="text-center">
            <h2 className="text-lg font-semibold">{t("apps.empty")}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("apps.emptySub")}</p>
            <Button className="mt-4" onClick={() => navigate("/services")}>
              {t("nav.services")}
            </Button>
          </Card>
        ) : (
          list.map((a) => <AppRow key={a.id} a={a} />)
        )}
      </div>
    </div>
  );
}

/** Anyone can check a status with the application number and the registered mobile. */
export function TrackPage() {
  const { t, lang } = useT();
  const { session } = useApp();
  const [number, setNumber] = useState("");
  const [phone, setPhone] = useState(session?.user.phone ?? "");
  const [res, setRes] = useState<TrackInfo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const go = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setRes(null);
    setBusy(true);
    try {
      setRes(await trackApplication(number, phone));
    } catch (err) {
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <h1 className="text-3xl font-bold">{t("trk.title")}</h1>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{t("trk.sub")}</p>
      <Card className="mt-6">
        <form onSubmit={go} className="space-y-4" noValidate>
          <Field label={t("trk.number")} placeholder="QT-2026-000001" value={number} onChange={(e) => setNumber(e.target.value.toUpperCase())} autoCapitalize="characters" />
          <Field label={t("trk.phone")} inputMode="numeric" maxLength={10} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} />
          <ErrorBanner text={error} />
          <Button type="submit" loading={busy} className="w-full">
            <Search className="h-4 w-4" />
            {t("trk.go")}
          </Button>
        </form>
      </Card>
      {res && (
        <Card className="mt-5" data-testid="track-result">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-mono text-lg font-bold">{res.number}</div>
              <div className="text-sm text-slate-600 dark:text-slate-300">{pick(res.serviceName, lang)}</div>
              <div className="text-sm font-medium" data-testid="track-branch">
                {pick(res.bankName, lang)} · {pick(res.branchName, lang)}
              </div>
            </div>
            <AppStatusPill status={res.status} />
          </div>
          <p className="mb-4 mt-1 text-xs text-slate-500">{t("trk.submittedOn", { date: fmtStamp(res.submittedAt, lang) })}</p>
          <StatusTimeline status={res.status} history={res.history} />
        </Card>
      )}
      {session && (
        <p className="mt-6 text-center text-sm">
          <button className="font-medium text-brand-600 hover:underline dark:text-sky-300" onClick={() => navigate("/applications")}>
            {t("trk.mine")}
          </button>
        </p>
      )}
    </div>
  );
}
