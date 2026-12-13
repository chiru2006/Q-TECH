import { useCallback, useEffect, useState } from "react";
import { MessageSquareWarning, Star } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { fmtDate, fmtStamp } from "../lib/format";
import { getPendingFeedback, giveFeedback, listMyFeedback } from "../lib/api";
import type { FeedbackItem, PendingFeedback } from "../lib/types";
import { Button, Card } from "./ui";

/** Stage 19 (customer): "How was your visit?" after being served, and the answers to their complaints. */
export function FeedbackBox() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const [pending, setPending] = useState<PendingFeedback | null>(null);
  const [mine, setMine] = useState<FeedbackItem[]>([]);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [complaint, setComplaint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    getPendingFeedback().then(setPending).catch(() => setPending(null));
    listMyFeedback().then((xs) => setMine(xs.filter((x) => x.complaint))).catch(() => setMine([]));
  }, []);
  useEffect(load, [load]);

  const low = stars > 0 && stars <= 2;
  const send = async () => {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      const f = await giveFeedback({ bookingId: pending.bookingId, stars, comment, complaint });
      toast(f.complaint ? t("fb.sentComplaint") : t("fb.thanks"), "success");
      setStars(0);
      setComment("");
      setComplaint(false);
      load();
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {pending && (
        <Card data-testid="fb-ask">
          <h2 className="text-lg font-bold">{t("fb.ask")}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {pending.number} · {pick(pending.service, lang)} · {pick(pending.branch, lang)} · {fmtDate(pending.date, lang, { day: "numeric", month: "short" })}
          </p>
          <div className="mt-3 flex gap-1" role="radiogroup" aria-label={t("fb.starsLabel")}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="radio" aria-checked={stars === n} aria-label={t("fb.starN", { n })} onClick={() => setStars(n)} data-testid={"fb-star-" + n}
                className="rounded-lg p-1.5 hover:bg-mari-50 dark:hover:bg-slate-800">
                <Star className={`h-8 w-8 ${n <= stars ? "fill-mari-400 text-mari-500" : "text-slate-300"}`} />
              </button>
            ))}
          </div>
          {stars > 0 && (
            <>
              <label className="mt-3 block text-sm font-semibold" htmlFor="fb-comment">{low || complaint ? t("fb.whatWrong") : t("fb.comment")}</label>
              <textarea id="fb-comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} rows={3} data-testid="fb-comment"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" />
              {!low && (
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={complaint} onChange={(e) => setComplaint(e.target.checked)} className="h-4 w-4 accent-brand-500" />
                  {t("fb.isComplaint")}
                </label>
              )}
              {(low || complaint) && <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{t("fb.complaintNote")}</p>}
              {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">{error}</p>}
              <Button className="mt-3" onClick={send} loading={busy} data-testid="fb-send">{t("fb.submit")}</Button>
            </>
          )}
        </Card>
      )}
      {mine.length > 0 && (
        <section data-testid="fb-mine">
          <h2 className="mb-3 flex items-center gap-2 text-xl font-bold"><MessageSquareWarning className="h-5 w-5" />{t("fb.myComplaints")}</h2>
          <ul className="space-y-2">
            {mine.map((f) => (
              <li key={f.id} className="rounded-2xl border border-rule bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{f.number} · {pick(f.branch, lang)}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${f.status === "resolved" ? "bg-line-green-soft text-line-green-ink" : "bg-mari-50 text-mari-700"}`}>{t("fb.status." + f.status)}</span>
                </div>
                <p className="mt-1 text-slate-700 dark:text-slate-200">“{f.comment}”</p>
                {f.reply && <p className="mt-2 rounded-xl bg-brand-50 px-3 py-2 dark:bg-slate-800"><span className="font-semibold">{t("fb.bankReply")}</span> {f.reply} <span className="text-xs text-slate-500">{f.repliedAt ? fmtStamp(f.repliedAt, lang) : ""}</span></p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
