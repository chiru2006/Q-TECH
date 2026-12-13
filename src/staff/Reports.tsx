import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtDate, fmtNum } from "../lib/format";
import { exportRows, getReport } from "../lib/api";
import type { ExportKind, Report } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { useConsole } from "../admin/AdminApp";

// Two series colours, checked for colour-blind separation and contrast on both the light and dark surface.
const C1 = "#2f6fd0";
const C2 = "#d9661a";

/** Spreadsheet text: quoted, and a cell that starts like a formula is made plain text. */
export function toCsv(rows: string[][]): string {
  const cell = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
    return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Numbers and charts for the manager (branch), bank admin (bank) and super-admin (all banks), with downloads. */
export function Reports() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const [days, setDays] = useState<7 | 30>(7);
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<ExportKind | "">("");

  const load = useCallback(() => {
    setR(null);
    getReport(days)
      .then(setR)
      .catch((e) => fail(e, setError));
  }, [days, fail]);
  useEffect(load, [load]);

  const download = async (kind: ExportKind) => {
    setBusy(kind);
    try {
      const rows = await exportRows(kind);
      const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `qtech-${kind}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast(t("rep.downloaded", { n: fmtNum(rows.length - 1, lang) }), "success");
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };

  const dayLabel = (d: string) => fmtDate(d, lang, { day: "numeric", month: "short" });
  const tile = (label: string, n: number) => (
    <div key={label} className="border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-testid="rep-tile">
      <div className="text-sm text-slate-600 dark:text-slate-300">{label}</div>
      <div className="nums mt-1 text-3xl font-bold">{fmtNum(n, lang)}</div>
    </div>
  );

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("rep.title")}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("rep.sub")}</p>
        </div>
        <div className="flex gap-2" role="group" aria-label={t("rep.period")}>
          {([7, 30] as const).map((n) => (
            <Button key={n} variant={days === n ? "primary" : "secondary"} className="!px-4 !py-1.5" aria-pressed={days === n} onClick={() => setDays(n)} data-testid={"rep-days-" + n}>
              {t("rep.lastDays", { n })}
            </Button>
          ))}
        </div>
      </div>
      <ErrorBanner text={error} />
      {!r ? (
        !error && <Spinner />
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            {tile(t("rep.tokens"), r.totals.tokens)}
            {tile(t("rep.served"), r.totals.served)}
            {tile(t("rep.noShow"), r.totals.noShow)}
            {tile(t("rep.submitted"), r.totals.submitted)}
            {tile(t("rep.approved"), r.totals.approved)}
            {tile(t("rep.rejected"), r.totals.rejected)}
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <Bars
              title={t("rep.chartTokens")}
              labels={r.days.map(dayLabel)}
              series={[
                { name: t("rep.served"), color: C1, values: r.tokens.map((x) => x.served) },
                { name: t("rep.noShow"), color: C2, values: r.tokens.map((x) => x.noShow) },
              ]}
            />
            <Bars title={t("rep.chartApps")} labels={r.days.map(dayLabel)} series={[{ name: t("rep.submitted"), color: C1, values: r.apps.map((x) => x.submitted) }]} />
            <Bars
              title={t("rep.chartHours")}
              labels={r.byHour.map((h) => String(h.hour).padStart(2, "0") + ":00")}
              series={[{ name: t("rep.tokens"), color: C1, values: r.byHour.map((h) => h.n) }]}
            />
            <section className="border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
              <h2 className="text-base font-bold">{t("rep.byService")}</h2>
              {r.byService.length === 0 ? (
                <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{t("rep.none")}</p>
              ) : (
                <table className="mt-2 w-full text-sm" data-testid="rep-services">
                  <thead>
                    <tr className="border-b border-slate-300 text-left dark:border-slate-600">
                      <th className="py-1.5 font-semibold">{t("rep.service")}</th>
                      <th className="py-1.5 text-right font-semibold">{t("rep.tokens")}</th>
                      <th className="py-1.5 text-right font-semibold">{t("rep.submitted")}</th>
                      <th className="py-1.5 text-right font-semibold">{t("rep.approved")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.byService.slice(0, 8).map((s) => (
                      <tr key={s.id} className="border-b border-slate-100 dark:border-slate-800">
                        <td className="py-1.5">
                          <span className="font-semibold">{s.bank}</span> {pick(s.name, lang)}
                        </td>
                        <td className="py-1.5 text-right">{fmtNum(s.tokens, lang)}</td>
                        <td className="py-1.5 text-right">{fmtNum(s.apps, lang)}</td>
                        <td className="py-1.5 text-right">{fmtNum(s.approved, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          <details className="mt-5 border border-slate-200 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
            <summary className="cursor-pointer font-bold">{t("rep.table")}</summary>
            <div className="overflow-x-auto">
              <table className="mt-3 w-full" data-testid="rep-days-table">
                <thead>
                  <tr className="border-b border-slate-300 text-left dark:border-slate-600">
                    {[t("rep.day"), t("rep.served"), t("rep.noShow"), t("rep.cancelled"), t("rep.waiting"), t("rep.submitted"), t("rep.approved"), t("rep.rejected")].map((h, i) => (
                      <th key={h} className={`py-1.5 font-semibold ${i ? "text-right" : ""}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.days.map((d, i) => (
                    <tr key={d} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="py-1">{dayLabel(d)}</td>
                      {[r.tokens[i].served, r.tokens[i].noShow, r.tokens[i].cancelled, r.tokens[i].waiting, r.apps[i].submitted, r.apps[i].approved, r.apps[i].rejected].map((v, k) => (
                        <td key={k} className="py-1 text-right">
                          {fmtNum(v, lang)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <section className="mt-6 border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
            <h2 className="text-base font-bold">{t("rep.export")}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("rep.exportSub")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(["applications", "tokens", "audit"] as const).map((k) => (
                <Button key={k} variant="secondary" className="!px-4 !py-2" loading={busy === k} onClick={() => download(k)} data-testid={"export-" + k}>
                  <Download className="h-4 w-4" />
                  {t("rep.exp." + k)}
                </Button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

/** Stacked bar chart: one bar per label, a legend when there is more than one series, the value on hover or focus. */
export function Bars({ title, labels, series }: { title: string; labels: string[]; series: { name: string; color: string; values: number[] }[] }) {
  const { t, lang } = useT();
  const [hover, setHover] = useState<number | null>(null);
  const totals = labels.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const max = Math.max(0, ...totals);
  const step = max <= 4 ? 1 : max <= 10 ? 2 : Math.ceil(max / 4 / 5) * 5;
  const top = Math.max(step * Math.ceil(max / step), step * 2);
  const W = 560, H = 220, L = 34, B = 26, T = 10;
  const pw = W - L - 6, ph = H - B - T;
  const n = Math.max(labels.length, 1);
  const slot = pw / n;
  const bw = Math.min(28, slot * 0.62);
  const y = (v: number) => T + ph - (v / top) * ph;
  const every = Math.ceil(n / 8);
  return (
    <section className="border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-testid="rep-chart">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">{title}</h2>
        {series.length > 1 && (
          <ul className="flex gap-4 text-xs text-slate-700 dark:text-slate-200">
            {series.map((s) => (
              <li key={s.name} className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5" style={{ background: s.color }} />
                {s.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="nums h-5 text-xs text-slate-600 dark:text-slate-300" aria-live="polite" data-testid="rep-hover">
        {hover !== null && labels[hover] !== undefined ? `${labels[hover]}: ${series.map((s) => `${s.name} ${fmtNum(s.values[hover] ?? 0, lang)}`).join(", ")}` : ""}
      </p>
      {max === 0 ? (
        <p className="py-10 text-center text-sm text-slate-600 dark:text-slate-300">{t("rep.none")}</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={title}>
          {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}>
              <line x1={L} x2={W - 6} y1={y(v)} y2={y(v)} className={v === 0 ? "stroke-slate-500" : "stroke-slate-200 dark:stroke-slate-700"} strokeWidth={1} />
              <text x={L - 6} y={y(v) + 3.5} textAnchor="end" fontSize="10.5" className="nums fill-slate-600 dark:fill-slate-300">
                {fmtNum(v, lang)}
              </text>
            </g>
          ))}
          {labels.map((lab, i) => {
            const cx = L + slot * i + slot / 2;
            let acc = 0;
            return (
              <g key={i} tabIndex={0} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} className="outline-none">
                <rect x={L + slot * i} y={T} width={slot} height={ph} fill="transparent" />
                {hover === i && <rect x={L + slot * i} y={T} width={slot} height={ph} className="fill-slate-100 dark:fill-slate-800" />}
                {series.map((s) => {
                  const v = s.values[i] ?? 0;
                  if (!v) return null;
                  const below = acc;
                  acc += v;
                  const y1 = y(acc);
                  // a 2px surface gap separates stacked parts
                  return <rect key={s.name} x={cx - bw / 2} y={y1} width={bw} height={Math.max(y(below) - y1 - (below > 0 ? 2 : 0), 1)} rx={2} fill={s.color} />;
                })}
                {i % every === 0 && (
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize="10.5" className="fill-slate-600 dark:fill-slate-300">
                    {lab}
                  </text>
                )}
                <title>{`${lab}: ${series.map((s) => `${s.name} ${s.values[i] ?? 0}`).join(", ")}`}</title>
              </g>
            );
          })}
        </svg>
      )}
    </section>
  );
}
