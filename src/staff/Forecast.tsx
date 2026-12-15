import { useEffect, useMemo, useState } from "react";
import { BellRing, Calculator, UserX } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtNum } from "../lib/format";
import { getNoShowData, remindBookings } from "../lib/api";
import { countersFor, mmc } from "../lib/queueing";
import { fitAndCheck, score, type Score } from "../lib/noshow";
import type { BranchInsights, NoShowData } from "../lib/types";
import { Button } from "../components/ui";
import { useConsole } from "../admin/AdminApp";

const hh = (h: number) => String(h).padStart(2, "0") + ":00";
const box = "rounded-2xl border border-rule bg-white p-4 dark:border-slate-700 dark:bg-slate-900";

/** Typical minutes per visit at the branch: the services' medians, weighted by how many each served. */
function typicalMinutes(r: BranchInsights): number {
  const s = r.services.filter((x) => x.medianMinutes !== null && x.served > 0);
  const n = s.reduce((a, x) => a + x.served, 0);
  return n ? Math.round((s.reduce((a, x) => a + x.served * (x.medianMinutes as number), 0) / n) * 10) / 10 : 10;
}

/** Stage 21: "what if I open another counter?" An M/M/c queue model fed by the branch's own history. */
export function WhatIf({ r }: { r: BranchInsights }) {
  const { t, lang } = useT();
  const today = (new Date().getDay() + 6) % 7;
  const [wd, setWd] = useState(Math.min(5, today));
  const [hi, setHi] = useState(() => Math.max(0, r.hours.indexOf(r.peak?.hour ?? r.hours[0])));
  const learned = (w: number, i: number) => Math.round((r.heat[w]?.[i] ?? 0) * 10) / 10;
  const [people, setPeople] = useState(String(learned(wd, hi)));
  const [mins, setMins] = useState(String(typicalMinutes(r)));
  useEffect(() => setPeople(String(learned(wd, hi))), [wd, hi]); // eslint-disable-line react-hooks/exhaustive-deps
  const lam = Math.max(0, Number(people) || 0);
  const m = Math.max(0.5, Number(mins) || 10);
  const rows = [1, 2, 3, 4, 5].map((c) => mmc(lam, m, c));
  const best = countersFor(lam, m, 10, 5);
  const day = r.hours.map((h, i) => ({ h, lam: learned(wd, i), need: countersFor(learned(wd, i), m, 10, 8) }));
  const pct = (x: number) => fmtNum(Math.round(x * 100), lang) + "%";

  return (
    <section className={`${box} mt-5`} data-testid="whatif">
      <h2 className="flex items-center gap-2 text-base font-bold"><Calculator className="h-5 w-5 text-mari-500" />{t("wi.title")}</h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">{t("wi.sub")}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block font-medium">{t("wi.day")}</span>
          <select value={wd} onChange={(e) => setWd(Number(e.target.value))} className="rounded-lg border border-slate-300 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900" data-testid="wi-day">
            {[0, 1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{t("ins.wd." + d)}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">{t("wi.hour")}</span>
          <select value={hi} onChange={(e) => setHi(Number(e.target.value))} className="rounded-lg border border-slate-300 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900" data-testid="wi-hour">
            {r.hours.map((h, i) => <option key={h} value={i}>{hh(h)}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">{t("wi.people")}</span>
          <input value={people} onChange={(e) => setPeople(e.target.value)} inputMode="decimal" className="w-24 rounded-lg border border-slate-300 px-2 py-1.5 tabular-nums dark:border-slate-700 dark:bg-slate-900" data-testid="wi-people" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">{t("wi.minutes")}</span>
          <input value={mins} onChange={(e) => setMins(e.target.value)} inputMode="decimal" className="w-24 rounded-lg border border-slate-300 px-2 py-1.5 tabular-nums dark:border-slate-700 dark:bg-slate-900" data-testid="wi-mins" />
        </label>
      </div>
      <table className="mt-3 w-full text-sm" data-testid="wi-table">
        <thead><tr className="text-left text-xs text-slate-600 dark:text-slate-300">
          <th className="py-1">{t("wi.counters")}</th><th className="py-1 text-right">{t("wi.busy")}</th><th className="py-1 text-right">{t("wi.wait")}</th><th className="py-1 text-right">{t("wi.over10")}</th>
        </tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.counters} className={`border-t border-rule dark:border-slate-700 ${x.counters === best && lam > 0 ? "bg-line-green-soft font-semibold dark:bg-slate-800" : ""}`} data-testid="wi-row">
              <td className="py-1.5">{fmtNum(x.counters, lang)}{x.counters === best && lam > 0 ? ` · ${t("wi.enough")}` : ""}</td>
              <td className="py-1.5 text-right tabular-nums">{pct(Math.min(1, x.utilisation))}</td>
              <td className="py-1.5 text-right tabular-nums">{x.stable ? t("tok.min", { n: fmtNum(Math.round(x.waitMinutes), lang) }) : t("wi.grows")}</td>
              <td className="py-1.5 text-right tabular-nums">{x.stable ? pct(x.pOver) : "100%"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs font-semibold text-slate-600 dark:text-slate-300">{t("wi.dayPlan", { day: t("ins.wd." + wd) })}</p>
      <div className="mt-1 flex flex-wrap gap-1.5" data-testid="wi-day-plan">
        {day.map((d) => (
          <span key={d.h} className="rounded-lg bg-slate-100 px-2 py-1 text-xs tabular-nums dark:bg-slate-800">
            {hh(d.h)}: {t("wi.need", { n: fmtNum(d.need, lang) })}
          </span>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">{t("wi.note")}</p>
    </section>
  );
}

/** Stage 21: who may not come today, learned from the branch's past visits, with a reminder button. */
export function NoShowPanel() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const [data, setData] = useState<NoShowData | null>(null);
  const [pickd, setPickd] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      setData(await getNoShowData());
    } catch (e) {
      fail(e, () => {});
    }
  };
  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = useMemo(() => (data ? fitAndCheck(data.history) : null), [data]);
  const scored = useMemo(
    () => (data && fit ? data.today.map((b) => ({ b, s: score(fit.model, b) as Score })).sort((x, y) => y.s.p - x.s.p) : []),
    [data, fit],
  );
  if (!data || !fit) return null;
  const expected = scored.reduce((a, x) => a + x.s.p, 0);
  const high = scored.filter((x) => x.s.level === "high" && !x.b.reminded).map((x) => x.b.bookingId);
  const send = async (ids: string[]) => {
    setBusy(true);
    try {
      const n = await remindBookings(ids);
      toast(t("ns.sent", { n: fmtNum(n, lang) }), "success");
      setPickd([]);
      await load();
    } catch (e) {
      fail(e, () => {});
    } finally {
      setBusy(false);
    }
  };
  const badge = (l: Score["level"]) =>
    l === "high" ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200" : l === "medium" ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";

  return (
    <section className={`${box} mt-5`} data-testid="noshow">
      <h2 className="flex items-center gap-2 text-base font-bold"><UserX className="h-5 w-5 text-mari-500" />{t("ns.title")}</h2>
      {!fit.enough ? (
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300" data-testid="ns-few">{t("ns.few", { n: fmtNum(data.history.length, lang) })}</p>
      ) : (
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300" data-testid="ns-quality">
          {t("ns.learned", { n: fmtNum(fit.model.n, lang), rate: fmtNum(Math.round(fit.model.base * 100), lang) })}{" "}
          {fit.quality !== null && t("ns.quality", { q: fmtNum(Math.round(fit.quality * 100), lang) })}
        </p>
      )}
      {fit.enough && (scored.length === 0 ? (
        <p className="mt-3 text-sm" data-testid="ns-none">{t("ns.noneToday")}</p>
      ) : (
        <>
          <p className="mt-3 text-sm font-semibold" data-testid="ns-expected">{t("ns.expected", { n: fmtNum(Math.round(expected * 10) / 10, lang), total: fmtNum(scored.length, lang) })}</p>
          <table className="mt-2 w-full text-sm" data-testid="ns-table">
            <thead><tr className="text-left text-xs text-slate-600 dark:text-slate-300">
              <th className="py-1 w-6"></th><th className="py-1">{t("ns.token")}</th><th className="py-1">{t("ns.time")}</th><th className="py-1">{t("ns.risk")}</th><th className="py-1">{t("ns.why")}</th>
            </tr></thead>
            <tbody>
              {scored.map(({ b, s }) => (
                <tr key={b.bookingId} className="border-t border-rule dark:border-slate-700" data-testid="ns-row">
                  <td className="py-1.5">
                    <input type="checkbox" aria-label={t("ns.pick", { n: b.number })} disabled={b.reminded} checked={pickd.includes(b.bookingId)}
                      onChange={(e) => setPickd(e.target.checked ? [...pickd, b.bookingId] : pickd.filter((x) => x !== b.bookingId))} />
                  </td>
                  <td className="py-1.5"><span className="font-semibold">{b.number}</span> <span className="text-xs text-slate-500">{b.name} · {pick(b.service, lang)}</span></td>
                  <td className="py-1.5 tabular-nums">{b.time}</td>
                  <td className="py-1.5"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${badge(s.level)}`} data-testid="ns-level">{t("ns.l." + s.level)} · {fmtNum(Math.round(s.p * 100), lang)}%</span></td>
                  <td className="py-1.5 text-xs text-slate-600 dark:text-slate-300">
                    {b.reminded ? t("ns.reminded") : s.reasons.map((r) => t(`ns.r.${r.feature}.${r.value}`)).join(", ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => send(high)} disabled={busy || high.length === 0} data-testid="ns-remind-high">
              <BellRing className="h-4 w-4" />{t("ns.remindHigh", { n: fmtNum(high.length, lang) })}
            </Button>
            <Button variant="secondary" onClick={() => send(pickd)} disabled={busy || pickd.length === 0} data-testid="ns-remind-picked">
              {t("ns.remindPicked", { n: fmtNum(pickd.length, lang) })}
            </Button>
          </div>
        </>
      ))}
      <p className="mt-3 text-xs text-slate-500">{t("ns.note")}</p>
    </section>
  );
}
