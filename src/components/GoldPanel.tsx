import { useEffect, useMemo, useRef, useState } from "react";
import { Coins, Gem, Info, Plus, Scale, Trash2 } from "lucide-react";
import { useT } from "../lib/i18n";
import { fmtMoney, fmtNum, fmtStamp } from "../lib/format";
import { getGoldRate, saveGoldItems } from "../lib/api";
import { checkItems, estimate, KARATS, MAX_COIN_GRAMS, MAX_ORNAMENT_GRAMS, type GoldItem, type GoldType, type Karat } from "../lib/gold";
import type { Appraisal, Application, Bank } from "../lib/types";
import { errText } from "../lib/context";

const newItem = (): GoldItem => ({ id: "g" + Math.random().toString(36).slice(2, 10), type: "ornament", description: "", pieces: 1, grams: 0, karat: 22 });

/** The bank's lending rate, loaded once per bank. */
export function useGoldRate(bankId: string) {
  const [rate, setRate] = useState<Bank["goldRate"] | null | undefined>(undefined);
  useEffect(() => {
    getGoldRate(bankId)
      .then(setRate)
      .catch(() => setRate(null));
  }, [bankId]);
  return rate;
}

/** How a gold loan works, in four steps. Shown on the application. */
export function GoldHowTo() {
  const { t } = useT();
  return (
    <ol className="space-y-1.5 rounded-xl bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100" data-testid="gold-howto">
      {[1, 2, 3, 4].map((n) => (
        <li key={n} className="flex gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-200 text-xs font-bold text-amber-900 dark:bg-amber-800 dark:text-amber-100">{n}</span>
          <span>{t("gold.how." + n)}</span>
        </li>
      ))}
    </ol>
  );
}

/** Draft: the customer lists the gold they will bring, with a live estimate. Saved automatically. */
export function GoldEditor({ app, onApp }: { app: Application; onApp: (a: Application) => void }) {
  const { t, lang } = useT();
  const [items, setItems] = useState<GoldItem[]>(() => (app.gold?.length ? app.gold : [newItem()]));
  const [save, setSave] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");
  const rate = useGoldRate(app.bankId);
  const first = useRef(true);
  const problems = useMemo(() => checkItems(items), [items]);

  // Save shortly after typing stops, but only a list that passes the rules.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (problems.length) {
      setSave("idle");
      return;
    }
    setSave("saving");
    const h = setTimeout(() => {
      saveGoldItems(app.id, items)
        .then((a) => {
          setSave("saved");
          setError("");
          onApp(a);
        })
        .catch((e) => {
          setSave("idle");
          setError(errText(e, t));
        });
    }, 700);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const patch = (i: number, p: Partial<GoldItem>) =>
    setItems((xs) =>
      xs.map((x, j) => {
        if (j !== i) return x;
        const next = { ...x, ...p };
        if (!KARATS[next.type].includes(next.karat)) next.karat = KARATS[next.type][0];
        return next;
      }),
    );
  const inp = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900";
  const est = rate ? estimate(items.filter((x) => x.grams > 0), rate.perGram) : null;

  return (
    <div className="space-y-4">
      <GoldHowTo />
      <div className="space-y-3" data-testid="gold-items">
        {items.map((it, i) => (
          <div key={it.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700" data-testid="gold-row">
            <div className="grid gap-3 sm:grid-cols-12">
              <label className="sm:col-span-3">
                <span className="mb-1 block text-xs font-semibold">{t("gold.type")}</span>
                <select className={inp} value={it.type} onChange={(e) => patch(i, { type: e.target.value as GoldType })} data-testid="gold-type">
                  <option value="ornament">{t("gold.ornament")}</option>
                  <option value="coin">{t("gold.coin")}</option>
                </select>
              </label>
              <label className="sm:col-span-3">
                <span className="mb-1 block text-xs font-semibold">{t("gold.desc")}</span>
                <input className={inp} value={it.description} placeholder={t("gold.descPh")} maxLength={60} onChange={(e) => patch(i, { description: e.target.value })} data-testid="gold-desc" />
              </label>
              <label className="sm:col-span-2">
                <span className="mb-1 block text-xs font-semibold">{t("gold.pieces")}</span>
                <input className={inp} type="number" min={1} max={50} inputMode="numeric" value={it.pieces || ""} onChange={(e) => patch(i, { pieces: Math.floor(Number(e.target.value)) })} data-testid="gold-pieces" />
              </label>
              <label className="sm:col-span-2">
                <span className="mb-1 block text-xs font-semibold">{t("gold.grams")}</span>
                <input className={inp} type="number" min={0.1} step={0.1} inputMode="decimal" value={it.grams || ""} onChange={(e) => patch(i, { grams: Number(e.target.value) })} data-testid="gold-grams" />
              </label>
              <label className="sm:col-span-2">
                <span className="mb-1 block text-xs font-semibold">{t("gold.karat")}</span>
                <select className={inp} value={it.karat} onChange={(e) => patch(i, { karat: Number(e.target.value) as Karat })} data-testid="gold-karat">
                  {KARATS[it.type].map((k) => (
                    <option key={k} value={k}>
                      {k}K
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {items.length > 1 && (
              <button className="mt-2 flex items-center gap-1 text-xs font-medium text-red-600 hover:underline" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
                {t("gold.remove")}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
          disabled={items.length >= 20}
          onClick={() => setItems((xs) => [...xs, newItem()])}
          data-testid="gold-add"
        >
          <Plus className="h-4 w-4" />
          {t("gold.add")}
        </button>
        <span className="text-xs text-slate-500" data-testid="gold-save">
          {save === "saving" ? t("app.saving") : save === "saved" ? t("app.saved") : ""}
        </span>
      </div>
      {problems.length > 0 && (
        <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="gold-problem">
          {t(problems[0].key, problems[0].vars)}
        </p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <EstimateBox est={est} rate={rate} />
      <p className="flex gap-1.5 text-xs text-slate-500">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {t("gold.limits", { o: fmtNum(MAX_ORNAMENT_GRAMS, lang), c: fmtNum(MAX_COIN_GRAMS, lang) })}
      </p>
    </div>
  );
}

function EstimateBox({ est, rate }: { est: ReturnType<typeof estimate> | null; rate: Bank["goldRate"] | null | undefined }) {
  const { t, lang } = useT();
  if (rate === undefined) return null;
  if (!rate) return <p className="text-sm text-slate-500">{t("gold.noRate")}</p>;
  return (
    <div className="rounded-xl border border-amber-200 bg-white p-4 dark:border-amber-900 dark:bg-slate-900" data-testid="gold-estimate">
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <Stat icon={<Scale className="h-4 w-4" />} label={t("gold.weight")} value={`${fmtNum((est?.ornamentGrams ?? 0) + (est?.coinGrams ?? 0), lang)} g`} />
        <Stat icon={<Gem className="h-4 w-4" />} label={t("gold.value")} value={fmtMoney(est?.value ?? 0, lang)} />
        <Stat icon={<Coins className="h-4 w-4" />} label={t("gold.loan")} value={fmtMoney(est?.loan ?? 0, lang)} strong testid="gold-loan" />
      </div>
      <p className="mt-3 text-xs text-slate-500">
        {t("gold.estNote", { rate: fmtMoney(rate.perGram, lang), ltv: est?.ltv ? Math.round(est.ltv * 100) : 85 })}
        {rate.at ? " " + t("gold.rateSet", { date: fmtStamp(rate.at, lang, false) }) : ""}
      </p>
    </div>
  );
}

function Stat({ icon, label, value, strong, testid }: { icon: React.ReactNode; label: string; value: string; strong?: boolean; testid?: string }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-xs text-slate-500">
        {icon}
        {label}
      </div>
      <div className={`mt-0.5 ${strong ? "text-lg font-bold text-amber-700 dark:text-amber-300" : "font-semibold"}`} data-testid={testid}>
        {value}
      </div>
    </div>
  );
}

/** Submitted: what was declared, the estimate, and the branch's appraisal once done. */
export function GoldSummary({ app }: { app: Application }) {
  const { t, lang } = useT();
  const rate = useGoldRate(app.bankId);
  const items = app.gold ?? [];
  const est = rate ? estimate(items, rate.perGram) : null;
  return (
    <div className="space-y-3" data-testid="gold-summary">
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-700">
        {items.map((it) => (
          <li key={it.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
            <span>
              {it.type === "coin" ? t("gold.coin") : t("gold.ornament")}: <strong>{it.description}</strong> × {fmtNum(it.pieces, lang)}
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              {fmtNum(it.grams, lang)} g · {it.karat}K
            </span>
          </li>
        ))}
      </ul>
      {app.appraisal ? <AppraisalCard a={app.appraisal} /> : <EstimateBox est={est} rate={rate} />}
    </div>
  );
}

/** The branch's test of the gold. The customer sees the same card, without the clerk's name. */
export function AppraisalCard({ a }: { a: Appraisal }) {
  const { t, lang } = useT();
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100" data-testid="appraisal">
      <p className="font-semibold">{t("gold.apprTitle", { date: fmtStamp(a.at, lang) })}</p>
      <dl className="mt-2 grid gap-2 sm:grid-cols-3">
        <div>
          <dt className="text-xs opacity-70">{t("gold.gross")}</dt>
          <dd className="font-semibold">{fmtNum(a.grossGrams, lang)} g</dd>
        </div>
        <div>
          <dt className="text-xs opacity-70">{t("gold.net")}</dt>
          <dd className="font-semibold">
            {fmtNum(a.netGrams, lang)} g · {a.karat}K
          </dd>
        </div>
        <div>
          <dt className="text-xs opacity-70">{t("gold.rate")}</dt>
          <dd className="font-semibold">{fmtMoney(a.rate, lang)}</dd>
        </div>
        <div>
          <dt className="text-xs opacity-70">{t("gold.value")}</dt>
          <dd className="font-semibold">{fmtMoney(a.value, lang)}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs opacity-70">{t("gold.loanMax", { ltv: Math.round(a.ltv * 100) })}</dt>
          <dd className="text-lg font-bold" data-testid="appraisal-loan">
            {fmtMoney(a.loan, lang)}
          </dd>
        </div>
      </dl>
      {a.deductions && (
        <p className="mt-2">
          <span className="font-semibold">{t("gold.deductions")}:</span> {a.deductions}
        </p>
      )}
    </div>
  );
}
