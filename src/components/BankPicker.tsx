import { useEffect, useState } from "react";
import { ChevronRight, Landmark } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { listBanks, listBranches } from "../lib/api";
import type { Bank, Branch } from "../lib/types";

// Banks rarely change: load once per page view and share.
let banksP: Promise<Bank[]> | null = null;
export function useBanks(): Bank[] {
  const [banks, setBanks] = useState<Bank[]>([]);
  useEffect(() => {
    if (!banksP) banksP = listBanks().catch((e) => ((banksP = null), Promise.reject(e)));
    banksP.then(setBanks).catch(() => {});
  }, []);
  return banks;
}

export function useBranches(bankId: string): Branch[] | null {
  const [list, setList] = useState<Branch[] | null>(null);
  useEffect(() => {
    if (!bankId) return setList(null);
    let alive = true;
    setList(null);
    listBranches(bankId)
      .then((b) => alive && setList(b))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [bankId]);
  return list;
}

/** Bank names only (no logos or bank colours: Q-Tech never imitates a bank's own branding). */
export function BankChips({ value, onChange, allowAll, tiles }: { value: string; onChange: (id: string) => void; allowAll?: boolean; tiles?: boolean }) {
  const { t, lang } = useT();
  const banks = useBanks();
  // Home: the bank directory, one row per bank.
  if (tiles)
    return (
      <div role="radiogroup" aria-label={t("bank.choose")} className="mt-2 text-[0.95rem]">
        <div className="hidden grid-cols-[5.5rem_minmax(0,1fr)_6rem_6rem] gap-2 bg-brand-50 px-2 py-2 text-sm font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200 sm:grid" aria-hidden="true">
          <span>{t("bank.bank")}</span>
          <span>{t("bank.fullName")}</span>
          <span>{t("bank.sector")}</span>
          <span />
        </div>
        {banks.map((b) => (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={false}
            data-testid="bank-chip"
            onClick={() => onChange(b.id)}
            className="grid min-h-[3rem] w-full grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-2 border-b border-rule px-2 py-2.5 text-left hover:bg-brand-50 dark:border-slate-700 dark:hover:bg-slate-800 sm:grid-cols-[5.5rem_minmax(0,1fr)_6rem_6rem]"
          >
            <span className="font-bold text-brand-500 dark:text-sky-300">{b.short}</span>
            <span>{pick(b.name, lang)}</span>
            <span className="hidden text-slate-600 dark:text-slate-300 sm:block">{t(b.sector === "public" ? "bank.public" : "bank.private")}</span>
            <span className="flex items-center justify-end font-semibold text-brand-500 dark:text-sky-300">
              {t("bank.viewServices")}
              <ChevronRight className="h-4 w-4" />
            </span>
          </button>
        ))}
      </div>
    );
  const chip = (id: string, label: string, sub?: string) => (
    <button
      key={id || "all"}
      type="button"
      role="radio"
      aria-checked={value === id}
      data-testid="bank-chip"
      onClick={() => onChange(id)}
      className={`flex min-h-[2.75rem] items-center gap-2 rounded-xl border px-3.5 py-2 text-left text-sm font-medium transition-colors ${
        value === id
          ? "border-brand-500 bg-brand-500 text-white"
          : "border-slate-400 bg-white hover:border-brand-500 dark:border-slate-600 dark:bg-[#111c30]"
      }`}
    >
      <Landmark className="h-4 w-4 shrink-0" />
      <span>
        <span className="block leading-tight">{label}</span>
        {sub && <span className={`block text-xs leading-tight ${value === id ? "opacity-80" : "text-slate-500"}`}>{sub}</span>}
      </span>
    </button>
  );
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("bank.choose")}>
      {allowAll && chip("", t("bank.all"))}
      {banks.map((b) => chip(b.id, b.short, pick(b.name, lang).startsWith(b.short) ? undefined : pick(b.name, lang)))}
    </div>
  );
}

export function BranchSelect({ bankId, value, onChange, id = "branch-select", disabled }: { bankId: string; value: string; onChange: (id: string) => void; id?: string; disabled?: boolean }) {
  const { t, lang } = useT();
  const branches = useBranches(bankId);
  // Only one branch: choose it for the citizen.
  useEffect(() => {
    if (branches && branches.length === 1 && value !== branches[0].id) onChange(branches[0].id);
  }, [branches, value, onChange]);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">
        {t("bank.branch")}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled || !bankId}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm disabled:opacity-70 dark:border-slate-700 dark:bg-slate-900"
      >
        <option value="">{bankId ? t("bank.pickBranch") : t("bank.pickBankFirst")}</option>
        {(branches ?? []).map((b) => (
          <option key={b.id} value={b.id}>
            {pick(b.name, lang)}
            {b.city.en ? ", " + pick(b.city, lang) : ""}
          </option>
        ))}
      </select>
      {value && branches && (
        <p className="mt-1 text-xs text-slate-500">{pick(branches.find((b) => b.id === value)?.address ?? { en: "", hi: "", kn: "" }, lang)}</p>
      )}
    </div>
  );
}

/** "SBI · Vijayanagar" for a staff member, or the bank alone for a bank admin. */
export function ScopeLabel({ bankId, branchId }: { bankId?: string; branchId?: string }) {
  const { t, lang } = useT();
  const banks = useBanks();
  const branches = useBranches(bankId ?? "");
  if (!bankId) return <>{t("bank.allBanks")}</>;
  const bank = banks.find((b) => b.id === bankId);
  const br = branches?.find((b) => b.id === branchId);
  return (
    <>
      {bank?.short ?? ""}
      {br ? " · " + pick(br.name, lang) : ""}
    </>
  );
}
