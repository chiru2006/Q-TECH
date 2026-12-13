import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { fmtStamp } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { listApplicationsForStaff } from "../lib/api";
import type { StaffApplication } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { AppStatusPill } from "../components/AppStatus";
import { useConsole } from "../admin/AdminApp";

const FILTERS = ["", "submitted", "under_review", "action_required", "forwarded", "approved", "rejected", "withdrawn"] as const;

/** Every submitted application, oldest first (first come, first served). */
export function StaffApplications() {
  const { t, lang } = useT();
  const { fail, session } = useConsole();
  const query = useRoute().query;
  const status = query.get("status") ?? "";
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<StaffApplication[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    listApplicationsForStaff({ status: status || undefined, q })
      .then((r) => {
        setRows(r);
        setError("");
      })
      .catch((e) => fail(e, setError));
  }, [status, q, fail]);
  useEffect(() => {
    const id = setTimeout(load, 200);
    return () => clearTimeout(id);
  }, [load]);

  const title = status === "forwarded" && session.user.role === "manager" ? t("stf.nav.decisions") : status === "submitted" ? t("stf.nav.toReview") : t("stf.nav.applications");

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("stf.apps.sub")}</p>
        </div>
        <Button variant="secondary" onClick={load}>
          <RefreshCw className="h-4 w-4" />
          {t("adm.audit.refresh")}
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap gap-2" role="tablist">
        {FILTERS.map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={status === f}
            onClick={() => navigate("/staff/applications" + (f ? "?status=" + f : ""))}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
              status === f
                ? "border-slate-900 bg-slate-900 text-white dark:border-amber-400 dark:bg-amber-400 dark:text-slate-900"
                : "border-slate-200 bg-white text-slate-600 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            {f ? t("ast." + f) : t("adm.audit.all")}
          </button>
        ))}
      </div>

      <div className="relative mt-4 max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("stf.apps.search")}
          aria-label={t("stf.apps.search")}
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
      </div>

      <div className="mt-4">
        <ErrorBanner text={error} />
        {rows === null ? (
          !error && <Spinner />
        ) : rows.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">{t("stf.apps.empty")}</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-4 py-3">{t("app.number")}</th>
                  <th className="px-4 py-3">{t("stf.apps.applicant")}</th>
                  <th className="px-4 py-3">{t("adm.col.service")}</th>
                  <th className="px-4 py-3">{t("stf.apps.submitted")}</th>
                  <th className="px-4 py-3">{t("adm.col.status")}</th>
                  <th className="px-4 py-3">{t("stf.apps.reviewer")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((a) => (
                  <tr
                    key={a.id}
                    data-testid="staff-app-row"
                    onClick={() => navigate("/staff/application?id=" + a.id)}
                    className="cursor-pointer align-top hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <td className="px-4 py-3 font-mono font-semibold text-brand-600 dark:text-sky-300">{a.number}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{a.form.fullName}</div>
                      <div className="text-xs text-slate-500">{a.applicant.phone}</div>
                    </td>
                    <td className="px-4 py-3">{pick(a.serviceName, lang)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{a.submittedAt ? fmtStamp(a.submittedAt, lang) : "—"}</td>
                    <td className="px-4 py-3">
                      <AppStatusPill status={a.status} />
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{a.reviewer?.name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
