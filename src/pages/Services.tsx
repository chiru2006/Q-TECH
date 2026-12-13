import { useEffect, useState } from "react";
import { CalendarCheck, Coins, FilePen, Search, ScanSearch } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText } from "../lib/context";
import { fmtMoney, fmtNum } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { listServices } from "../lib/api";
import type { Service } from "../lib/types";
import { Button, Card, ErrorBanner, Spinner } from "../components/ui";
import { countRequirements } from "../components/DocChecklist";
import { BankChips, useBanks } from "../components/BankPicker";

export function ServicesPage() {
  const { t, lang } = useT();
  const { query } = useRoute();
  const [q, setQ] = useState(query.get("q") ?? "");
  const [dept, setDept] = useState("");
  const [bankId, setBankId] = useState(query.get("bank") ?? "");
  const banks = useBanks();
  const [departments, setDepartments] = useState<Service["department"][]>([]);
  const [items, setItems] = useState<Service[] | null>(null);
  const [error, setError] = useState("");

  // department chips come from the unfiltered list, loaded once
  useEffect(() => {
    listServices()
      .then((all) => {
        const seen = new Map<string, Service["department"]>();
        all.forEach((s) => seen.set(s.department.en, s.department));
        setDepartments([...seen.values()]);
      })
      .catch((e) => setError(errText(e, t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => {
      listServices({ q, department: dept, bankId })
        .then((r) => alive && (setItems(r), setError("")))
        .catch((e) => alive && setError(errText(e, t)));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, dept, bankId]);

  const chip = (active: boolean) =>
    `min-h-[2.5rem] border-b-[3px] px-1 pb-1 text-sm font-semibold transition-colors ${
      active ? "border-mari-400 text-brand-700 dark:text-white" : "border-transparent text-slate-500 hover:text-brand-700 dark:text-slate-400"
    }`;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <h1 className="text-4xl font-bold">{t("svc.title")}</h1>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{t("svc.sub")}</p>

      <div className="mt-6 flex max-w-xl items-center gap-2 border-2 border-brand-500 bg-white p-1 dark:bg-[#111c30]">
        <Search className="ml-3 h-5 w-5 shrink-0 text-slate-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("svc.searchPlaceholder")}
          aria-label={t("svc.searchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent px-2 py-2.5 text-sm outline-none"
        />
      </div>

      <h2 className="mt-6 text-sm font-semibold text-slate-700 dark:text-slate-200">{t("bank.choose")}</h2>
      <div className="mt-2">
        <BankChips value={bankId} onChange={setBankId} allowAll />
      </div>

      <div className="mt-6 flex flex-wrap gap-x-6 gap-y-1 border-b border-rule dark:border-slate-700" role="group" aria-label={t("svc.dept")}>
        <button className={chip(dept === "")} aria-pressed={dept === ""} onClick={() => setDept("")}>
          {t("svc.all")}
        </button>
        {departments.map((d) => (
          <button key={d.en} className={chip(dept === d.en)} aria-pressed={dept === d.en} onClick={() => setDept(d.en)}>
            {pick(d, lang)}
          </button>
        ))}
      </div>

      <div className="mt-6 space-y-4">
        <ErrorBanner text={error} />
        {items === null ? (
          <Spinner />
        ) : items.length === 0 ? (
          <Card className="text-center">
            <h2 className="text-lg font-semibold">{t("svc.empty")}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("svc.emptySub")}</p>
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setQ("");
                setDept("");
                setBankId("");
              }}
            >
              {t("svc.clear")}
            </Button>
          </Card>
        ) : (
          <ul className="overflow-hidden border-t-2 border-brand-500 dark:border-sky-400">
            {items.map((s) => {
              const b = banks.find((x) => x.id === s.bankId);
              return (
                <li
                  key={s.id}
                  data-testid="service-card"
                  className="grid gap-x-8 gap-y-4 border-b border-rule py-5 dark:border-slate-700 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] lg:items-center"
                >
                  <div>
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-brand-600 dark:text-sky-300" data-testid="service-bank">
                        {b ? pick(b.name, lang) : ""}
                      </span>
                      <span className="mx-2 text-slate-300">/</span>
                      {pick(s.department, lang)}
                    </p>
                    <h2 className="mt-0.5 text-2xl font-bold leading-tight text-brand-500 dark:text-white">{pick(s.name, lang)}</h2>
                    <p className="mt-1 max-w-[40rem] text-[0.95rem] text-slate-600 dark:text-slate-300">{pick(s.description, lang)}</p>
                    {(s.gold || s.documents.some((d) => d.ai)) && (
                      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        {s.gold && (
                          <span className="flex items-center gap-1.5 text-mari-700 dark:text-mari-400" data-testid="gold-line">
                            <Coins className="h-4 w-4" />
                            {t("gold.svcLine")}
                          </span>
                        )}
                        {s.documents.some((d) => d.ai) && (
                          <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                            <ScanSearch className="h-4 w-4" />
                            {t("ai.svcLine")}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <dl className="nums grid grid-cols-3 gap-3 text-sm lg:grid-cols-1 lg:gap-1">
                    <Fact label={t("svc.fee")} value={s.fee === 0 ? t("svc.free") : fmtMoney(s.fee, lang)} />
                    <Fact label={t("svc.processing")} value={t("svc.days", { n: fmtNum(s.processingDays, lang) })} />
                    <div className="lg:flex lg:gap-2">
                      <dd className="font-semibold text-slate-800 dark:text-slate-100">{t("svc.docs", { n: fmtNum(countRequirements(s.documents).mandatory, lang) })}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2 lg:w-44 lg:flex-col lg:items-stretch">
                    {b?.features?.apply !== false && (
                      <Button className="!py-2.5" onClick={() => navigate("/apply?service=" + s.id)}>
                        <FilePen className="h-4 w-4" />
                        {t("svc.apply")}
                      </Button>
                    )}
                    {b?.features?.booking !== false && (
                      <Button variant="secondary" className="!py-2.5" onClick={() => navigate("/book?service=" + s.id)}>
                        <CalendarCheck className="h-4 w-4" />
                        {t("svc.book")}
                      </Button>
                    )}
                    <Button variant="ghost" className="!py-2 underline underline-offset-4" onClick={() => navigate("/documents?service=" + s.id)}>
                      {t("svc.viewDocs")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="lg:flex lg:gap-2">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="font-semibold text-slate-800 dark:text-slate-100">{value}</dd>
    </div>
  );
}
