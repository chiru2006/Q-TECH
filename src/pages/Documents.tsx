import { useEffect, useState } from "react";
import { Calculator, FilePen, Printer } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText } from "../lib/context";
import { fmtMoney, fmtNum, fmtStamp } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { listServices } from "../lib/api";
import type { Service } from "../lib/types";
import { DocChecklist, countRequirements } from "../components/DocChecklist";
import { Button, Card, ErrorBanner, Spinner } from "../components/ui";
import { BankChips, useBanks } from "../components/BankPicker";

export function DocumentsPage() {
  const { t, lang } = useT();
  const { query } = useRoute();
  const selected = query.get("service") ?? "";
  const [services, setServices] = useState<Service[] | null>(null);
  const [error, setError] = useState("");
  const [bankPick, setBankPick] = useState(query.get("bank") ?? "");
  const banks = useBanks();

  useEffect(() => {
    listServices()
      .then(setServices)
      .catch((e) => setError(errText(e, t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const svc = services?.find((s) => s.id === selected);
  const bankId = svc?.bankId ?? bankPick;
  const bank = banks.find((b) => b.id === bankId);
  const counts = svc ? countRequirements(svc.documents) : { mandatory: 0, optional: 0 };

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <div className="print:hidden">
        <h1 className="text-3xl font-bold">{t("doc.title")}</h1>
        <p className="mt-1 text-slate-600 dark:text-slate-300">{t("doc.sub")}</p>
        <p className="mt-6 text-sm font-medium">{t("bank.choose")}</p>
        <div className="mt-1.5">
          <BankChips
            value={bankId}
            onChange={(id) => {
              setBankPick(id);
              navigate("/documents?bank=" + id);
            }}
          />
        </div>
        <label htmlFor="doc-service" className="mt-5 block text-sm font-medium">
          {t("doc.choose")}
        </label>
        <select
          id="doc-service"
          value={selected}
          disabled={!bankId}
          onChange={(e) => navigate("/documents?" + (e.target.value ? "service=" + e.target.value : "bank=" + bankId))}
          className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">{bankId ? t("doc.select") : t("bank.pickBankFirst")}</option>
          {services?.filter((s) => s.bankId === bankId).map((s) => (
            <option key={s.id} value={s.id}>
              {pick(s.name, lang)}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-6 space-y-4">
        <ErrorBanner text={error} />
        {services === null ? (
          <Spinner />
        ) : !svc ? (
          <Card className="text-center text-slate-600 dark:text-slate-300">{t("doc.pick")}</Card>
        ) : (
          <Card id="checklist">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-brand-700 dark:text-sky-300">{bank ? pick(bank.name, lang) : ""}</p>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{pick(svc.department, lang)}</p>
                <h2 className="text-2xl font-bold">{pick(svc.name, lang)}</h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {t("doc.fee", { fee: svc.fee === 0 ? t("svc.free") : fmtMoney(svc.fee, lang) })} ·{" "}
                  {t("doc.processing", { days: t("svc.days", { n: fmtNum(svc.processingDays, lang) }) })}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 print:hidden">
                <Button onClick={() => navigate("/apply?service=" + svc.id)}>
                  <FilePen className="h-4 w-4" />
                  {t("svc.apply")}
                </Button>
                {["personal", "home", "education"].some((k) => svc.id.endsWith("-" + k)) && (
                  <Button variant="secondary" data-testid="doc-loan-check" onClick={() => navigate("/loan-check?kind=" + svc.id.split("-").pop())}>
                    <Calculator className="h-4 w-4" />
                    {t("loan.check")}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  {t("doc.print")}
                </Button>
              </div>
            </div>

            <h3 className="mt-6 text-lg font-semibold">{t("doc.required")}</h3>
            <p className="text-sm text-slate-500">
              {t("doc.count", { m: fmtNum(counts.mandatory, lang), o: fmtNum(counts.optional, lang) })}
            </p>

            <DocChecklist docs={svc.documents} />
            {svc.updatedAt > 0 && (
              <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800">
                {t("doc.updated", { date: fmtStamp(svc.updatedAt, lang, false) })}
              </p>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
