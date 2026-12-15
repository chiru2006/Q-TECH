import { useMemo, useState } from "react";
import { Calculator, FilePen, Info } from "lucide-react";
import { useT } from "../lib/i18n";
import { fmtMoney, fmtNum } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { LOAN_DEFAULTS, checkLoan, emi, homeLtv, type LoanKind } from "../lib/loan";
import { Button, Card } from "../components/ui";

const KINDS: LoanKind[] = ["personal", "home", "education"];
const num = (s: string) => Math.max(0, Number(String(s).replace(/[^\d.]/g, "")) || 0);

/** Stage 21: how much might I get? A rough check before applying for a loan. */
export function LoanCheckPage() {
  const { t, lang } = useT();
  const { query } = useRoute();
  const start = (KINDS as string[]).includes(query.get("kind") ?? "") ? (query.get("kind") as LoanKind) : "personal";
  const [kind, setKind] = useState<LoanKind>(start);
  const [income, setIncome] = useState("50000");
  const [existing, setExisting] = useState("0");
  const [years, setYears] = useState(String(LOAN_DEFAULTS[start].years));
  const [rate, setRate] = useState(String(LOAN_DEFAULTS[start].rate));
  const [property, setProperty] = useState("4000000");
  const [course, setCourse] = useState("800000");
  const [want, setWant] = useState("");

  const choose = (k: LoanKind) => {
    setKind(k);
    setYears(String(LOAN_DEFAULTS[k].years));
    setRate(String(LOAN_DEFAULTS[k].rate));
  };
  const r = useMemo(
    () => checkLoan({ kind, income: num(income), existingEmi: num(existing), years: num(years), rate: num(rate), propertyValue: num(property), courseCost: num(course) }),
    [kind, income, existing, years, rate, property, course],
  );
  const months = Math.round(Math.min(LOAN_DEFAULTS[kind].maxYears, Math.max(1, num(years))) * 12);
  const wantN = num(want);
  const wantEmi = wantN > 0 ? Math.round(emi(wantN, num(rate), months)) : 0;
  const money = (n: number) => fmtMoney(n, lang);

  const input = (id: string, label: string, value: string, set: (v: string) => void, hint?: string) => (
    <label className="block" htmlFor={id}>
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <input id={id} inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} data-testid={id}
        className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base tabular-nums dark:border-slate-700 dark:bg-slate-900" />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="flex items-center gap-2 text-3xl font-bold"><Calculator className="h-7 w-7 text-mari-500" />{t("loan.title")}</h1>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{t("loan.sub")}</p>

      <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label={t("loan.kind")}>
        {KINDS.map((k) => (
          <button key={k} onClick={() => choose(k)} aria-pressed={kind === k} data-testid={"loan-" + k}
            className={`rounded-full border-2 px-4 py-2 font-semibold ${kind === k ? "border-brand-500 bg-brand-500 text-white" : "border-rule bg-white text-brand-500 dark:border-slate-700 dark:bg-slate-900 dark:text-sky-300"}`}>
            {t("loan.k." + k)}
          </button>
        ))}
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <Card>
          <div className="grid gap-4">
            {input("loan-income", t(kind === "education" ? "loan.incomeCo" : "loan.income"), income, setIncome, t("loan.incomeHint"))}
            {input("loan-existing", t("loan.existing"), existing, setExisting)}
            {kind === "home" && input("loan-property", t("loan.property"), property, setProperty, t("loan.ltvHint", { p: fmtNum(Math.round(homeLtv(num(property)) * 100), lang) }))}
            {kind === "education" && input("loan-course", t("loan.course"), course, setCourse)}
            <div className="grid grid-cols-2 gap-3">
              {input("loan-years", t("loan.years", { max: fmtNum(LOAN_DEFAULTS[kind].maxYears, lang) }), years, setYears)}
              {input("loan-rate", t("loan.rate"), rate, setRate, t("loan.rateHint"))}
            </div>
          </div>
        </Card>

        <div className="grid content-start gap-4">
          <section className="rounded-2xl bg-brand-500 p-5 text-white jaali" data-testid="loan-result">
            {r.ok ? (
              <>
                <p className="text-sm text-slate-200">{t("loan.upTo")}</p>
                <p className="text-4xl font-extrabold tabular-nums" data-testid="loan-max">{money(r.maxLoan)}</p>
                <p className="mt-1 text-sm text-slate-100">{t("loan.emiAt", { emi: money(r.emiAtMax), n: fmtNum(months, lang) })}</p>
                <p className="mt-3 text-xs text-slate-200" data-testid="loan-why">
                  {t("loan.why." + r.limitedBy, { foir: fmtNum(Math.round(r.foir * 100), lang), room: money(r.room) })}
                </p>
              </>
            ) : (
              <p className="text-lg font-semibold" data-testid="loan-none">{t("loan.none", { foir: fmtNum(Math.round(r.foir * 100), lang) })}</p>
            )}
          </section>
          <Card>
            {input("loan-want", t("loan.want"), want, setWant)}
            {wantN > 0 && (
              <p className="mt-2 text-sm" data-testid="loan-want-result">
                {t("loan.wantEmi", { emi: money(wantEmi) })}{" "}
                {wantN <= r.maxLoan ? <span className="font-semibold text-line-green-ink dark:text-emerald-300">{t("loan.fits")}</span>
                  : <span className="font-semibold text-red-700 dark:text-red-300">{t("loan.tooMuch")}</span>}
              </p>
            )}
          </Card>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => navigate("/documents")}><FilePen className="h-4 w-4" />{t("loan.next")}</Button>
          </div>
        </div>
      </div>

      <p className="mt-6 flex gap-2 rounded-xl bg-[#fdf3e7] p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        {t("loan.note")}
      </p>
    </div>
  );
}
