import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Star } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtDate, fmtNum, fmtStamp } from "../lib/format";
import { listFeedback, replyFeedback } from "../lib/api";
import type { FeedbackItem } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { useConsole } from "../admin/AdminApp";

type Tab = "open" | "resolved" | "all";

/** Stage 19: complaints and ratings. Manager: their branch. Bank admin: the whole bank, escalated ones first. */
export function FeedbackPage() {
  const { t } = useT();
  const { fail } = useConsole();
  const [tab, setTab] = useState<Tab>("open");
  const [items, setItems] = useState<FeedbackItem[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setItems(await listFeedback({ status: tab }));
    } catch (e) {
      fail(e, setError);
    }
  }, [tab, fail]);
  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  return (
    <div>
      <h1 className="text-2xl font-bold">{t("fb.staffTitle")}</h1>
      <p className="text-sm text-slate-600 dark:text-slate-300">{t("fb.staffSub")}</p>
      <div className="mt-4 flex gap-1" role="tablist">
        {(["open", "resolved", "all"] as Tab[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={"fb-tab-" + k}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === k ? "bg-brand-500 text-white" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}>
            {t("fb.tab." + k)}
          </button>
        ))}
      </div>
      {error && <div className="mt-4"><ErrorBanner text={error} /></div>}
      {!items ? (
        <div className="mt-10 flex justify-center"><Spinner /></div>
      ) : items.length === 0 ? (
        <p className="mt-6 text-slate-600 dark:text-slate-300" data-testid="fb-none">{t("fb.none")}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {items.map((f) => <FeedbackCardStaff key={f.id} f={f} onChanged={load} />)}
        </ul>
      )}
    </div>
  );
}

export function StarsShow({ n }: { n: number }) {
  return (
    <span className="inline-flex" role="img" aria-label={`${n} / 5`}>
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`h-4 w-4 ${i <= n ? "fill-mari-400 text-mari-500" : "text-slate-300"}`} />)}
    </span>
  );
}

function FeedbackCardStaff({ f, onChanged }: { f: FeedbackItem; onChanged: () => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const send = async (resolve: boolean) => {
    setBusy(resolve ? "close" : "reply");
    setError("");
    try {
      await replyFeedback({ id: f.id, reply, resolve });
      toast(resolve ? t("fb.closed") : t("fb.replied"), "success");
      setReply("");
      onChanged();
    } catch (e) {
      fail(e, setError);
    } finally {
      setBusy("");
    }
  };
  return (
    <li className={`rounded-2xl border bg-white p-4 dark:bg-slate-900 ${f.escalated ? "border-red-400" : "border-rule dark:border-slate-700"}`} data-testid="fb-item">
      <div className="flex flex-wrap items-center gap-2">
        <StarsShow n={f.stars} />
        <span className="font-mono font-bold">{f.number}</span>
        <span className="text-sm text-slate-600 dark:text-slate-300">{pick(f.service, lang)} · {pick(f.branch, lang)} · {fmtDate(f.date, lang, { day: "numeric", month: "short" })}</span>
        {f.escalated && <span className="flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800 dark:bg-red-950 dark:text-red-200" data-testid="fb-escalated"><AlertTriangle className="h-3.5 w-3.5" />{t("fb.escalated")}</span>}
        {f.status === "resolved" && <span className="flex items-center gap-1 rounded-full bg-line-green-soft px-2 py-0.5 text-xs font-bold text-line-green-ink"><CheckCircle2 className="h-3.5 w-3.5" />{t("fb.status.resolved")}</span>}
      </div>
      <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
        {t("fb.who", { name: f.citizenName ?? "—", counter: f.counter === null ? "—" : fmtNum(f.counter, lang), clerk: f.clerkName || "—" })}
      </p>
      {f.comment && <blockquote className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800">“{f.comment}”</blockquote>}
      {f.reply && (
        <p className="mt-2 text-sm"><span className="font-semibold">{t("fb.replyBy", { name: f.repliedBy ?? "" })}</span> {f.reply} <span className="text-xs text-slate-500">{f.repliedAt ? fmtStamp(f.repliedAt, lang) : ""}</span></p>
      )}
      {f.complaint && f.status === "open" && (
        <div className="mt-3">
          {error && <div className="mb-2"><ErrorBanner text={error} /></div>}
          <label className="text-sm font-semibold" htmlFor={"r-" + f.id}>{t("fb.replyLabel")}</label>
          <textarea id={"r-" + f.id} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={500} rows={2} data-testid="fb-reply"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => send(false)} loading={busy === "reply"} disabled={!!busy || reply.trim().length < 5}>{t("fb.send")}</Button>
            <Button onClick={() => send(true)} loading={busy === "close"} disabled={!!busy || reply.trim().length < 5} data-testid="fb-close">{t("fb.sendClose")}</Button>
          </div>
        </div>
      )}
    </li>
  );
}
