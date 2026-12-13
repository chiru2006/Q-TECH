import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Building, Clock, Coins, Landmark, Plus } from "lucide-react";
import { BranchHoursEditor, FeatureSwitches } from "./BankControls";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { adminListBanks, createBranch, setBankActive, setBranchActive, setGoldRate, type BankRow } from "../lib/api";
import { fmtMoney, fmtStamp } from "../lib/format";
import { ApiError } from "../lib/types";
import { Button, ErrorBanner, Field, Spinner } from "../components/ui";
import { useConsole } from "./AdminApp";

const L = (en: string) => ({ en, hi: "", kn: "" });

/**
 * Banks and their branches. The super-admin sees every bank and can switch a whole bank off;
 * a bank admin sees only their own bank and manages its branches.
 * A bank or branch that is switched off disappears from the customer site; nothing is deleted.
 */
export function BanksPage() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { session, fail } = useConsole();
  const sup = session.user.role === "superadmin";
  const [rows, setRows] = useState<BankRow[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState("");
  const [hoursFor, setHoursFor] = useState("");

  const load = useCallback(() => {
    adminListBanks()
      .then(setRows)
      .catch((e) => fail(e, setError));
  }, [fail]);
  useEffect(load, [load]);

  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try {
      await fn();
      toast(msg, "success");
      load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold">{t("bank.pageTitle")}</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t(sup ? "bank.pageSubSuper" : "bank.pageSubAdmin")}</p>
      <div className="mt-6 space-y-5">
        <ErrorBanner text={error} />
        {rows === null ? (
          !error && <Spinner />
        ) : (
          rows.map((b) => (
            <section key={b.id} data-testid="bank-row" className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <Landmark className="mt-1 h-5 w-5 text-slate-500" />
                  <div>
                    <h2 className="text-lg font-bold">{pick(b.name, lang)}</h2>
                    <p className="text-xs text-slate-500">
                      {t(b.sector === "public" ? "bank.public" : "bank.private")} · {t("bank.counts", { s: b.services, b: b.branches.length })}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Status on={b.active} />
                  {sup && (
                    <Button
                      variant="ghost"
                      className="!px-3 !py-1.5"
                      loading={busy === b.id}
                      onClick={() => run(b.id, () => setBankActive(b.id, !b.active), t(b.active ? "bank.offDone" : "bank.onDone", { name: pick(b.name, lang) }))}
                    >
                      {b.active ? t("bank.turnOff") : t("bank.turnOn")}
                    </Button>
                  )}
                </div>
              </div>

              <FeatureSwitches bank={b} onSaved={load} />
              <GoldRate bank={b} onSaved={load} />

              <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                {b.branches.map((br) => (
                  <li key={br.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm" data-testid="branch-row">
                    <div className="flex items-start gap-2">
                      <Building className="mt-0.5 h-4 w-4 text-slate-400" />
                      <div>
                        <div className="font-semibold">{pick(br.name, lang)}</div>
                        <div className="text-xs text-slate-500">
                          {pick(br.address, lang)} · {t("bank.staffCount", { n: br.staff })}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Status on={br.active} />
                      <Button variant="ghost" className="!px-3 !py-1.5" aria-expanded={hoursFor === br.id} onClick={() => setHoursFor(hoursFor === br.id ? "" : br.id)} data-testid="hours-toggle">
                        <Clock className="h-4 w-4" />
                        {t("ctl.timings")}
                      </Button>
                      <Button
                        variant="ghost"
                        className="!px-3 !py-1.5"
                        loading={busy === br.id}
                        onClick={() =>
                          run(br.id, () => setBranchActive(br.id, !br.active), t(br.active ? "bank.offDone" : "bank.onDone", { name: pick(br.name, lang) }))
                        }
                      >
                        {br.active ? t("bank.turnOff") : t("bank.turnOn")}
                      </Button>
                    </div>
                    {hoursFor === br.id && <BranchHoursEditor branch={br} onSaved={load} />}
                  </li>
                ))}
              </ul>

              {adding === b.id ? (
                <AddBranch
                  bankId={b.id}
                  onDone={(ok) => {
                    setAdding("");
                    if (ok) load();
                  }}
                />
              ) : (
                <Button variant="secondary" className="mt-3 !px-3 !py-1.5" onClick={() => setAdding(b.id)}>
                  <Plus className="h-4 w-4" />
                  {t("bank.addBranch")}
                </Button>
              )}
            </section>
          ))
        )}
      </div>
    </div>
  );
}

function Status({ on }: { on: boolean }) {
  const { t } = useT();
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        on ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
      }`}
    >
      {on ? t("adm.status.active") : t("adm.status.inactive")}
    </span>
  );
}

function AddBranch({ bankId, onDone }: { bankId: string; onDone: (ok: boolean) => void }) {
  const { t } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const [f, setF] = useState({ name: "", city: "", address: "" });
  const [fieldErr, setFieldErr] = useState<{ field: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const err = (k: string) => (fieldErr?.field === k ? fieldErr.text : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setFieldErr(null);
    try {
      const br = await createBranch(bankId, { name: L(f.name), city: L(f.city), address: L(f.address) });
      toast(t("bank.branchAdded", { name: br.name.en }), "success");
      onDone(true);
    } catch (e2) {
      if (e2 instanceof ApiError && typeof e2.vars?.field === "string") setFieldErr({ field: e2.vars.field, text: t(e2.key) });
      else fail(e2, setError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="mt-4 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/50" data-testid="add-branch">
      <ErrorBanner text={error} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("bank.branchName")} value={f.name} error={err("name")} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label={t("bank.city")} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
        <Field label={t("bank.address")} value={f.address} error={err("address")} onChange={(e) => setF({ ...f, address: e.target.value })} />
      </div>
      <p className="mt-2 text-xs text-slate-500">{t("bank.englishNote")}</p>
      <div className="mt-3 flex gap-2">
        <Button type="submit" loading={busy}>
          {t("bank.addBranch")}
        </Button>
        <Button variant="ghost" onClick={() => onDone(false)}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** The rate the bank lends against, per gram of 22 carat gold. Used for estimates and appraisals. */
function GoldRate({ bank, onSaved }: { bank: BankRow; onSaved: () => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(String(bank.goldRate?.perGram ?? ""));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await setGoldRate(bank.id, Number(val));
      toast(t("gold.rateSaved", { name: pick(bank.name, lang) }), "success");
      setEdit(false);
      onSaved();
    } catch (e2) {
      if (e2 instanceof ApiError && e2.vars?.field === "rate") setErr(t(e2.key));
      else fail(e2);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm dark:bg-amber-950/30" data-testid="gold-rate">
      <Coins className="h-4 w-4 text-amber-700 dark:text-amber-300" />
      {edit ? (
        <form onSubmit={save} className="flex flex-wrap items-start gap-2">
          <div>
            <input
              className="w-36 rounded-lg border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-900"
              type="number"
              inputMode="numeric"
              value={val}
              onChange={(e) => setVal(e.target.value)}
              aria-label={t("gold.rateLabel")}
              data-testid="gold-rate-input"
            />
            {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
          </div>
          <Button type="submit" className="!px-3 !py-1.5" loading={busy}>
            {t("gold.save")}
          </Button>
          <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setEdit(false)}>
            {t("common.cancel")}
          </Button>
        </form>
      ) : (
        <>
          <span>
            {t("gold.rateLabel")}: <strong>{bank.goldRate ? fmtMoney(bank.goldRate.perGram, lang) : "—"}</strong>
            {bank.goldRate?.at ? <span className="text-xs text-slate-500"> · {t("gold.rateBy", { name: bank.goldRate.by, date: fmtStamp(bank.goldRate.at, lang) })}</span> : null}
          </span>
          <Button variant="ghost" className="!px-3 !py-1" onClick={() => setEdit(true)} data-testid="gold-rate-edit">
            {t("gold.rateChange")}
          </Button>
        </>
      )}
    </div>
  );
}
