import { useCallback, useEffect, useState } from "react";
import { BrainCircuit, Lightbulb, MessageSquareWarning, Sparkles, Star, Users } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtNum } from "../lib/format";
import { BACKEND, addSampleHistory, getInsights } from "../lib/api";
import { navigate } from "../lib/router";
import type { BranchInsights } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { useConsole } from "../admin/AdminApp";
import { Bars } from "./Reports";
import { NoShowPanel, WhatIf } from "./Forecast";

// One hue, light to dark: how busy an hour usually is. The darkest two steps carry white text.
const RAMP = ["#eef2f8", "#c9d6ea", "#8fa6cc", "#4f6fa5", "#13294b"];
const hh = (h: number) => String(h).padStart(2, "0") + ":00";

/** Stage 19: what the branch's own history says, for the manager. */
export function Insights() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const [days, setDays] = useState<28 | 56>(28);
  const [r, setR] = useState<BranchInsights | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setR(await getInsights(days));
    } catch (e) {
      fail(e, setError);
    }
  }, [days, fail]);
  useEffect(() => {
    load();
  }, [load]);

  const addSample = async () => {
    setBusy(true);
    try {
      const n = await addSampleHistory();
      toast(t("ins.sampleAdded", { n: fmtNum(n, lang) }), "success");
      await load();
    } catch (e) {
      fail(e, setError);
    } finally {
      setBusy(false);
    }
  };

  const wd = (i: number) => t("ins.wd." + i);
  const max = r ? Math.max(0.1, ...r.heat.flat()) : 1;
  const step = (v: number) => (v <= 0 ? -1 : Math.min(4, Math.floor((v / max) * 4.999)));

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("ins.title")}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{t("ins.sub", { n: fmtNum(days, lang) })}</p>
        </div>
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="group" aria-label={t("ins.period")}>
          {([28, 56] as const).map((d) => (
            <button key={d} onClick={() => setDays(d)} aria-pressed={days === d}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${days === d ? "bg-white text-brand-500 shadow-sm dark:bg-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-300"}`}>
              {t("ins.weeks", { n: fmtNum(d / 7, lang) })}
            </button>
          ))}
        </div>
      </div>
      {error && <div className="mt-4"><ErrorBanner text={error} /></div>}
      {!r ? (
        <div className="mt-10 flex justify-center"><Spinner /></div>
      ) : r.visits < 20 ? (
        <div className="mt-6 rounded-2xl border border-rule bg-white p-6 dark:border-slate-700 dark:bg-slate-900" data-testid="ins-empty">
          <p className="font-semibold">{t("ins.empty")}</p>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("ins.emptySub")}</p>
          {BACKEND === "local" && (
            <Button className="mt-4" onClick={addSample} loading={busy} data-testid="ins-sample">
              <Sparkles className="h-4 w-4" />
              {t("ins.sample")}
            </Button>
          )}
        </div>
      ) : (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi icon={Users} label={t("ins.visits")} value={fmtNum(r.visits, lang)} />
            <Kpi icon={Star} label={t("ins.rating", { n: fmtNum(r.rating.count, lang) })} value={r.rating.average === null ? "—" : fmtNum(r.rating.average, lang) + " / 5"} />
            <Kpi icon={MessageSquareWarning} label={t("ins.open")} value={fmtNum(r.rating.open, lang)} warn={r.rating.escalated > 0}
              note={r.rating.escalated ? t("ins.escalated", { n: fmtNum(r.rating.escalated, lang) }) : undefined} onClick={() => navigate("/staff/feedback")} />
            <Kpi icon={BrainCircuit} label={t("ins.peak")} value={r.peak ? `${wd(r.peak.weekday)} ${hh(r.peak.hour)}` : "—"} />
          </dl>

          {r.tips.length > 0 && (
            <section className="mt-5 rounded-2xl border-2 border-mari-400 bg-mari-50 p-4 dark:bg-slate-900" data-testid="ins-tips">
              <h2 className="flex items-center gap-2 font-bold"><Lightbulb className="h-5 w-5 text-mari-700" />{t("ins.tipsTitle")}</h2>
              <ul className="mt-2 space-y-1 text-sm">
                {r.tips.map((tp) => (
                  <li key={tp.hour}>{t("ins.tip", { hour: hh(tp.hour), e: fmtNum(tp.expected, lang), need: fmtNum(tp.needed, lang), open: fmtNum(tp.open, lang) })}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="mt-5 rounded-2xl border border-rule bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-testid="ins-heat">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-bold">{t("ins.heatTitle")}</h2>
              <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300" aria-hidden="true">
                {t("ins.quiet")}
                {RAMP.map((c) => <span key={c} className="inline-block h-3 w-5 rounded-sm" style={{ background: c }} />)}
                {t("ins.busy")}
              </div>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-separate text-xs" style={{ borderSpacing: 3 }}>
                <caption className="sr-only">{t("ins.heatTitle")}</caption>
                <thead>
                  <tr>
                    <th />
                    {r.hours.map((h) => <th key={h} scope="col" className="font-semibold text-slate-600 dark:text-slate-300">{hh(h)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {r.heat.map((row, w) => (
                    <tr key={w}>
                      <th scope="row" className="pr-2 text-left font-semibold text-slate-600 dark:text-slate-300">{wd(w)}</th>
                      {row.map((v, i) => {
                        const s = step(v);
                        return (
                          <td key={i} title={`${wd(w)} ${hh(r.hours[i])}: ${t("ins.perDay", { n: fmtNum(v, lang) })}`}
                            className="h-9 min-w-[2.6rem] rounded-md text-center font-semibold tabular-nums"
                            style={s < 0 ? { background: "transparent", border: "1px dashed #c9d0db", color: "#6b7484" } : { background: RAMP[s], color: s >= 3 ? "#fff" : "#13294b" }}>
                            {v > 0 ? fmtNum(v, lang) : "–"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{t("ins.heatNote")}</p>
          </section>

          <div className="mt-5">
            <Bars title={t("ins.waitTitle")} labels={r.waitByHour.map((w) => hh(w.hour))} series={[{ name: t("ins.minutes"), color: "#13294b", values: r.waitByHour.map((w) => w.minutes) }]} />
          </div>

          <WhatIf r={r} />
          <NoShowPanel />
          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <section className="rounded-2xl border border-rule bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
              <h2 className="text-base font-bold">{t("ins.countersTitle")}</h2>
              <table className="mt-2 w-full text-sm" data-testid="ins-counters">
                <thead><tr className="text-left text-xs text-slate-600 dark:text-slate-300">
                  <th className="py-1">{t("ins.counter")}</th><th className="py-1 text-right">{t("ins.served")}</th><th className="py-1 text-right">{t("ins.median")}</th><th className="py-1 text-right">{t("ins.stars")}</th>
                </tr></thead>
                <tbody>
                  {r.counters.map((c) => (
                    <tr key={c.counter} className="border-t border-rule dark:border-slate-700">
                      <td className="py-1.5 font-semibold">{t("ins.counterN", { n: fmtNum(c.counter, lang) })}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtNum(c.served, lang)}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.medianMinutes === null ? "—" : t("tok.min", { n: fmtNum(c.medianMinutes, lang) })}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.stars === null ? "—" : `${fmtNum(c.stars, lang)} (${fmtNum(c.ratings, lang)})`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="rounded-2xl border border-rule bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
              <h2 className="text-base font-bold">{t("ins.servicesTitle")}</h2>
              <table className="mt-2 w-full text-sm" data-testid="ins-services">
                <thead><tr className="text-left text-xs text-slate-600 dark:text-slate-300">
                  <th className="py-1">{t("tok.service")}</th><th className="py-1 text-right">{t("ins.served")}</th><th className="py-1 text-right">{t("ins.median")}</th><th className="py-1 text-right">{t("ins.noShow")}</th>
                </tr></thead>
                <tbody>
                  {r.services.map((s) => (
                    <tr key={s.id} className="border-t border-rule dark:border-slate-700">
                      <td className="py-1.5">{pick(s.name, lang)}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtNum(s.served, lang)}</td>
                      <td className="py-1.5 text-right tabular-nums">{s.medianMinutes === null ? "—" : t("tok.min", { n: fmtNum(s.medianMinutes, lang) })}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtNum(s.noShowRate, lang)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({ icon: Icon, label, value, note, warn, onClick }: { icon: typeof Users; label: string; value: string; note?: string; warn?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <dt className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"><Icon className="h-4 w-4" />{label}</dt>
      <dd className="mt-1 text-2xl font-extrabold tabular-nums text-ink dark:text-white">{value}</dd>
      {note && <dd className="mt-0.5 text-xs font-semibold text-red-700 dark:text-red-300">{note}</dd>}
    </>
  );
  const cls = `rounded-2xl border bg-white p-4 text-left dark:bg-slate-900 ${warn ? "border-red-300 dark:border-red-800" : "border-rule dark:border-slate-700"}`;
  return onClick ? <button onClick={onClick} className={cls + " hover:border-brand-500"}><dl>{body}</dl></button> : <div className={cls}>{body}</div>;
}
