import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, UserPlus } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { createStaff, listStaff, resetStaffPassword, setStaffActive } from "../lib/api";
import { ApiError, type StaffAccount, type StaffRole } from "../lib/types";
import { Button, ErrorBanner, Field, Spinner } from "../components/ui";
import { BranchSelect, ScopeLabel, useBanks } from "../components/BankPicker";
import { useConsole } from "./AdminApp";

/**
 * Office accounts. Admin: adds and manages clerks and managers.
 * Manager: adds and manages clerks only. Admin accounts are never changed here, and nobody changes their own.
 */
export function StaffAccounts() {
  const { t } = useT();
  const { toast } = useApp();
  const { session, fail } = useConsole();
  const me = session.user;
  // Who you may add: the super-admin adds bank admins too; a bank admin adds managers and clerks; a manager adds clerks.
  const roles: StaffRole[] = me.role === "superadmin" ? ["admin", "manager", "clerk"] : me.role === "admin" ? ["clerk", "manager"] : ["clerk"];
  const [rows, setRows] = useState<StaffAccount[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<{ id: string; kind: "toggle" | "reset" } | null>(null);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    listStaff()
      .then(setRows)
      .catch((e) => fail(e, setError));
  }, [fail]);
  useEffect(load, [load]);

  const canManage = (r: StaffAccount) => r.id !== me.id && roles.includes(r.role as StaffRole);

  const toggle = async (r: StaffAccount) => {
    setBusy(true);
    try {
      await setStaffActive(r.id, r.disabled);
      toast(t(r.disabled ? "stf.acc.enabled" : "stf.acc.disabledToast", { name: r.name }), "success");
      setOpen(null);
      load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const reset = async (r: StaffAccount, e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await resetStaffPassword(r.id, pw);
      toast(t("stf.acc.resetDone", { name: r.name }), "success");
      setOpen(null);
      setPw("");
      load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("stf.acc.title")}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t(me.role === "superadmin" ? "stf.acc.subSuper" : me.role === "admin" ? "stf.acc.subAdmin" : "stf.acc.subManager")}</p>
        </div>
        {!adding && (
          <Button onClick={() => setAdding(true)}>
            <UserPlus className="h-4 w-4" />
            {t("stf.acc.add")}
          </Button>
        )}
      </div>

      {adding && (
        <AddStaff
          roles={roles}
          meRole={me.role}
          meBank={me.bankId ?? ""}
          onDone={(created) => {
            setAdding(false);
            if (created) load();
          }}
        />
      )}

      <div className="mt-6">
        <ErrorBanner text={error} />
        {rows === null ? (
          !error && <Spinner />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-4 py-3">{t("stf.acc.name")}</th>
                  <th className="px-4 py-3">{t("stf.acc.role")}</th>
                  <th className="px-4 py-3">{t("bank.bankBranch")}</th>
                  <th className="px-4 py-3">{t("adm.col.status")}</th>
                  <th className="px-4 py-3 text-right">{t("adm.col.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.id} data-testid="staff-row" className="align-top">
                    <td className="px-4 py-3">
                      <div className="font-semibold">
                        {r.name}
                        {r.id === me.id && <span className="ml-2 text-xs font-normal text-slate-500">({t("stf.acc.you")})</span>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {r.email} · {r.phone}
                      </div>
                    </td>
                    <td className="px-4 py-3">{t("adm.role." + r.role)}</td>
                    <td className="px-4 py-3" data-testid="staff-scope">
                      <ScopeLabel bankId={r.bankId} branchId={r.branchId} />
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          r.disabled
                            ? "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            : r.locked
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                              : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                        }`}
                      >
                        {r.disabled ? t("stf.acc.disabled") : r.locked ? t("stf.acc.locked") : t("adm.status.active")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {!canManage(r) ? (
                        <span className="block text-right text-xs text-slate-400">—</span>
                      ) : open?.id === r.id && open.kind === "toggle" ? (
                        <div className="ml-auto max-w-xs rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="alertdialog">
                          <p>{t(r.disabled ? "stf.acc.enableQ" : "stf.acc.disableQ", { name: r.name })}</p>
                          <div className="mt-2 flex justify-end gap-2">
                            <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setOpen(null)}>
                              {t("common.cancel")}
                            </Button>
                            <Button className={`!px-3 !py-1.5 ${r.disabled ? "" : "!bg-red-600 hover:!bg-red-700"}`} loading={busy} onClick={() => toggle(r)}>
                              {r.disabled ? t("stf.acc.enable") : t("stf.acc.disable")}
                            </Button>
                          </div>
                        </div>
                      ) : open?.id === r.id && open.kind === "reset" ? (
                        <form onSubmit={(e) => reset(r, e)} className="ml-auto max-w-xs space-y-2" noValidate>
                          <Field label={t("stf.acc.newPw")} type="password" autoComplete="new-password" value={pw} hint={t("stf.acc.pwHint")} onChange={(e) => setPw(e.target.value)} />
                          <div className="flex justify-end gap-2">
                            <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setOpen(null)}>
                              {t("common.cancel")}
                            </Button>
                            <Button type="submit" className="!px-3 !py-1.5" loading={busy}>
                              {t("stf.acc.setPw")}
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" className="!px-3 !py-1.5" onClick={() => { setPw(""); setOpen({ id: r.id, kind: "reset" }); }}>
                            <KeyRound className="h-4 w-4" />
                            {t("stf.acc.reset")}
                          </Button>
                          <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setOpen({ id: r.id, kind: "toggle" })}>
                            {r.disabled ? t("stf.acc.enable") : t("stf.acc.disable")}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function AddStaff({ roles, meRole, meBank, onDone }: { roles: StaffRole[]; meRole: string; meBank: string; onDone: (created: boolean) => void }) {
  const { t } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const { lang } = useT();
  const banks = useBanks();
  const [f, setF] = useState({ name: "", email: "", phone: "", role: roles[roles.length - 1], password: "", bankId: meBank, branchId: "" });
  const pickBank = meRole === "superadmin";
  const pickBranch = meRole !== "manager" && f.role !== "admin";
  const [fieldErr, setFieldErr] = useState<{ field: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const err = (k: string) => (fieldErr?.field === k ? fieldErr.text : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setFieldErr(null);
    setBusy(true);
    try {
      const a = await createStaff(f);
      toast(t("stf.acc.created", { name: a.name }), "success");
      onDone(true);
    } catch (e2) {
      if (e2 instanceof ApiError && typeof e2.vars?.field === "string") setFieldErr({ field: e2.vars.field, text: t(e2.key, e2.vars) });
      else if (e2 instanceof ApiError && e2.key === "err.email_invalid") setFieldErr({ field: "email", text: t(e2.key) });
      else fail(e2, setError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900" data-testid="add-staff">
      <h2 className="mb-4 text-lg font-bold">{t("stf.acc.add")}</h2>
      <ErrorBanner text={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("auth.name")} value={f.name} error={err("name")} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label={t("adm.email")} type="email" value={f.email} error={err("email")} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Field label={t("auth.phone")} inputMode="numeric" maxLength={10} value={f.phone} error={err("phone")} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, "") })} />
        <div>
          <label htmlFor="staff-role" className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200">
            {t("stf.acc.role")}
          </label>
          <select
            id="staff-role"
            value={f.role}
            onChange={(e) => setF({ ...f, role: e.target.value as StaffRole })}
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {t("adm.role." + r)}
              </option>
            ))}
          </select>
        </div>
        {pickBank && (
          <div>
            <label htmlFor="staff-bank" className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200">
              {t("bank.bank")}
            </label>
            <select
              id="staff-bank"
              value={f.bankId}
              onChange={(e) => setF({ ...f, bankId: e.target.value, branchId: "" })}
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">{t("bank.choose")}</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {pick(b.name, lang)}
                </option>
              ))}
            </select>
            {err("bank") && <p className="mt-1 text-sm text-red-600">{err("bank")}</p>}
          </div>
        )}
        {pickBranch && (
          <div>
            <BranchSelect id="staff-branch" bankId={f.bankId} value={f.branchId} onChange={(id) => setF((x) => ({ ...x, branchId: id }))} />
            {err("branch") && <p className="mt-1 text-sm text-red-600">{err("branch")}</p>}
          </div>
        )}
        <Field label={t("stf.acc.tempPw")} type="password" autoComplete="new-password" value={f.password} error={err("password")} hint={t("stf.acc.pwHint")} onChange={(e) => setF({ ...f, password: e.target.value })} />
      </div>
      <div className="mt-4 flex gap-2">
        <Button type="submit" loading={busy}>
          {t("stf.acc.create")}
        </Button>
        <Button variant="ghost" onClick={() => onDone(false)}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}
