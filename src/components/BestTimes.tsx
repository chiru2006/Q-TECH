import { useEffect, useState } from "react";
import { BrainCircuit } from "lucide-react";
import { useT } from "../lib/i18n";
import { fmtTime } from "../lib/format";
import { getBestTimes } from "../lib/api";
import type { BestTimes } from "../lib/types";

const LEVEL = [
  "bg-line-green-soft text-line-green-ink border-line-green",
  "bg-white text-slate-700 border-rule dark:bg-slate-900 dark:text-slate-200 dark:border-slate-700",
  "bg-mari-50 text-mari-700 border-mari-400",
];

/** Stage 19: on the booking page, how busy each hour usually is on the chosen day (from the branch's own history). */
export function BestTimesStrip({ branchId, date }: { branchId: string; date: string }) {
  const { t, lang } = useT();
  const [bt, setBt] = useState<BestTimes | null>(null);
  useEffect(() => {
    let alive = true;
    getBestTimes(branchId).then((x) => alive && setBt(x)).catch(() => alive && setBt(null));
    return () => {
      alive = false;
    };
  }, [branchId]);
  if (!bt || !date) return null;
  const [y, m, d] = date.split("-").map(Number);
  const wd = (new Date(y, m - 1, d).getDay() + 6) % 7;
  if (wd > 5) return null;
  const row = bt.levels[wd];
  const quiet = bt.hours.filter((_, i) => row[i] === 0);
  const hh = (h: number) => fmtTime(String(h).padStart(2, "0") + ":00", lang);
  return (
    <div className="mt-4 rounded-2xl border border-rule bg-[#f5f6f8] p-3 dark:border-slate-700 dark:bg-slate-800/60" data-testid="best-times">
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <BrainCircuit className="h-4 w-4" />
        {quiet.length ? t("bt.quiet", { hours: quiet.map(hh).join(", ") }) : t("bt.title")}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5" aria-hidden="true">
        {bt.hours.map((h, i) =>
          row[i] < 0 ? null : (
            <span key={h} className={`rounded-lg border px-2 py-1 text-xs font-semibold ${LEVEL[row[i]]}`} title={t("bt.level." + row[i])}>
              {hh(h)} · {t("bt.level." + row[i])}
            </span>
          ),
        )}
      </div>
      <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{t("bt.note")}</p>
    </div>
  );
}
