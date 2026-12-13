import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useT } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import { navigate } from "../lib/router";
import { getStaffOverview } from "../lib/api";
import type { StaffOverview } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { useConsole } from "../admin/AdminApp";

/** The manager's start page: what is waiting, and what got done today. */
export function Overview() {
  const { t, lang } = useT();
  const { fail, session } = useConsole();
  const [o, setO] = useState<StaffOverview | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    getStaffOverview()
      .then(setO)
      .catch((e) => fail(e, setError));
  }, [fail]);
  useEffect(() => {
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, [load]);

  const card = (label: string, n: number, to?: string, tone = "") => (
    <button
      key={label}
      disabled={!to}
      onClick={() => to && navigate(to)}
      data-testid="stat"
      className={`rounded-2xl border border-slate-200 bg-white p-5 text-left transition enabled:hover:border-brand-500 dark:border-slate-800 dark:bg-slate-900 ${tone}`}
    >
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-2 text-3xl font-extrabold tabular-nums">{fmtNum(n, lang)}</div>
    </button>
  );

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("stf.ov.title")}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("stf.ov.sub", { name: session.user.name })}</p>
        </div>
        <a
          href={"#/board?branch=" + encodeURIComponent(session.user.branchId ?? "")}
          target="_blank"
          rel="noreferrer"
          data-testid="open-board"
          className="ml-auto text-sm font-semibold text-brand-600 underline dark:text-sky-300"
        >
          {t("stf.q.board")}
        </a>
        <Button variant="secondary" onClick={load}>
          <RefreshCw className="h-4 w-4" />
          {t("adm.audit.refresh")}
        </Button>
      </div>
      <ErrorBanner text={error} />
      {!o ? (
        !error && <Spinner />
      ) : (
        <>
          <h2 className="mb-3 mt-8 text-sm font-bold uppercase tracking-wider text-slate-500">{t("stf.ov.pipeline")}</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {card(t("stf.ov.awaitingDecision"), o.awaitingDecision, "/staff/applications?status=forwarded", o.awaitingDecision ? "!border-amber-400" : "")}
            {card(t("ast.submitted"), o.waitingReview, "/staff/applications?status=submitted")}
            {card(t("ast.under_review"), o.inReview, "/staff/applications?status=under_review")}
            {card(t("ast.action_required"), o.actionNeeded, "/staff/applications?status=action_required")}
          </div>
          <h2 className="mb-3 mt-8 text-sm font-bold uppercase tracking-wider text-slate-500">{t("stf.ov.today")}</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {card(t("stf.ov.approvedToday"), o.approvedToday, "/staff/applications?status=approved")}
            {card(t("stf.ov.rejectedToday"), o.rejectedToday, "/staff/applications?status=rejected")}
            {card(t("stf.ov.queueWaiting"), o.queueWaiting)}
            {card(t("stf.ov.servedToday"), o.servedToday)}
          </div>
        </>
      )}
    </div>
  );
}
