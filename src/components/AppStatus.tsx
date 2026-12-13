import { CheckCircle2, Circle, CircleDot, XCircle } from "lucide-react";
import { useT } from "../lib/i18n";
import { fmtStamp } from "../lib/format";
import type { AppEvent, AppStatus } from "../lib/types";

const PILL: Record<AppStatus, string> = {
  draft: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  submitted: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
  under_review: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300",
  action_required: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  forwarded: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
  approved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  rejected: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  withdrawn: "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
};

export function AppStatusPill({ status }: { status: AppStatus }) {
  const { t } = useT();
  return (
    <span data-testid="app-status" className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${PILL[status]}`}>
      {t("ast." + status)}
    </span>
  );
}

/**
 * The path every application follows, with dates where a step has happened.
 * Future steps are shown grey, so the citizen knows what comes next.
 */
export function StatusTimeline({ status, history }: { status: AppStatus; history: AppEvent[] }) {
  const { t, lang } = useT();
  const when = (s: AppStatus) => [...history].reverse().find((h) => h.status === s)?.at;
  const final = status === "approved" || status === "rejected" || status === "withdrawn";
  const reviewing = ["under_review", "action_required", "forwarded"].includes(status);
  const steps: { key: string; label: string; at?: number; state: "done" | "now" | "todo" | "bad" }[] = [
    { key: "submitted", label: t("ast.submitted"), at: when("submitted"), state: "done" },
    {
      key: "review",
      label: status === "action_required" ? t("ast.action_required") : t("ast.under_review"),
      at: when("under_review"),
      state: status === "submitted" ? "now" : reviewing ? (status === "action_required" ? "bad" : "now") : status === "withdrawn" ? "todo" : "done",
    },
    {
      key: "decision",
      label: final ? t("ast." + status) : t("tl.decision"),
      at: final ? when(status) : undefined,
      state: status === "approved" ? "done" : status === "rejected" || status === "withdrawn" ? "bad" : "todo",
    },
  ];
  const icon = (s: string) =>
    s === "done" ? (
      <CheckCircle2 className="h-5 w-5 text-emerald-600" />
    ) : s === "now" ? (
      <CircleDot className="h-5 w-5 text-brand-500" />
    ) : s === "bad" ? (
      <XCircle className="h-5 w-5 text-amber-600" />
    ) : (
      <Circle className="h-5 w-5 text-slate-300 dark:text-slate-600" />
    );
  return (
    <ol className="space-y-0" data-testid="timeline">
      {steps.map((s, i) => (
        <li key={s.key} className="flex gap-3">
          <div className="flex flex-col items-center">
            {icon(s.state)}
            {i < steps.length - 1 && <span className="my-1 w-px flex-1 bg-slate-200 dark:bg-slate-700" />}
          </div>
          <div className="pb-5">
            <div className={`text-sm font-semibold ${s.state === "todo" ? "text-slate-400" : ""}`}>{s.label}</div>
            {s.at ? (
              <div className="text-xs text-slate-500">{fmtStamp(s.at, lang)}</div>
            ) : s.state === "now" ? (
              <div className="text-xs text-slate-500">{t("tl.inProgress")}</div>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
