import { useCallback, useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtMoney, fmtNum } from "../lib/format";
import { navigate } from "../lib/router";
import { adminListServices, setServiceActive } from "../lib/api";
import type { AdminServiceRow } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { useAdmin } from "./AdminApp";
import { BankChips, useBanks } from "../components/BankPicker";

export function StatusPill({ svc }: { svc: { active: boolean; docVersion: number } }) {
  const { t } = useT();
  const [cls, text] = svc.active
    ? ["bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300", t("adm.status.active")]
    : svc.docVersion === 0
      ? ["bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300", t("adm.status.draft")]
      : ["bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300", t("adm.status.inactive")];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{text}</span>;
}

export function ServicesList() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail, base, session } = useAdmin();
  const sup = session.user.role === "superadmin";
  const banks = useBanks();
  const [bankId, setBankId] = useState("");
  const [rows, setRows] = useState<AdminServiceRow[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<AdminServiceRow | null>(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(() => {
    adminListServices()
      .then((r) => {
        setRows(r);
        setError("");
      })
      .catch((e) => fail(e, setError));
  }, [fail]);
  useEffect(load, [load]);

  const toggle = async (row: AdminServiceRow, active: boolean) => {
    setBusy(row.id);
    try {
      await setServiceActive(row.id, active);
      toast(t(active ? "adm.toast.activated" : "adm.toast.deactivated", { name: pick(row.name, lang) }), "success");
      setConfirm(null);
      load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };

  const needle = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !bankId || r.bankId === bankId).filter(
    (r) =>
      !needle ||
      [r.name, r.department].some((x) => Object.values(x).some((v) => v.toLowerCase().includes(needle))) ||
      r.prefix.toLowerCase() === needle,
  );

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("adm.svc.title")}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("adm.svc.sub")}</p>
        </div>
        <Button onClick={() => navigate(base + "/service?id=new" + (bankId ? "&bank=" + bankId : ""))}>
          <Plus className="h-4 w-4" />
          {t("adm.svc.new")}
        </Button>
      </div>

      {sup && (
        <div className="mt-5">
          <BankChips value={bankId} onChange={setBankId} allowAll />
        </div>
      )}
      <div className="relative mt-6 max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("adm.svc.search")}
          aria-label={t("adm.svc.search")}
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
      </div>

      <div className="mt-4 space-y-3">
        <ErrorBanner text={error} />
        {rows === null ? (
          !error && <Spinner />
        ) : shown.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            {t("adm.svc.empty")}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-4 py-3">{t("adm.col.service")}</th>
                  <th className="px-4 py-3">{t("adm.col.prefix")}</th>
                  <th className="px-4 py-3">{t("adm.col.docs")}</th>
                  <th className="px-4 py-3">{t("adm.col.status")}</th>
                  <th className="px-4 py-3 text-right">{t("adm.col.bookings")}</th>
                  <th className="px-4 py-3 text-right">{t("adm.col.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {shown.map((r) => (
                  <tr key={r.id} data-testid="admin-service-row" className="align-top">
                    <td className="px-4 py-3">
                      <div className="font-semibold">{pick(r.name, lang)}</div>
                      <div className="text-xs text-slate-500">
                        {sup && <span className="font-semibold text-slate-700 dark:text-slate-200" data-testid="row-bank">{banks.find((b) => b.id === r.bankId)?.short ?? r.bankId.toUpperCase()} · </span>}
                        {pick(r.department, lang)} · {r.fee === 0 ? t("svc.free") : fmtMoney(r.fee, lang)}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold">{r.prefix}</td>
                    <td className="px-4 py-3">
                      {r.docVersion === 0 ? (
                        <span className="text-slate-500">{t("adm.svc.noList")}</span>
                      ) : (
                        t("adm.svc.docsN", { n: fmtNum(r.documents.length, lang), v: fmtNum(r.docVersion, lang) })
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill svc={r} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{fmtNum(r.activeBookings, lang)}</td>
                    <td className="px-4 py-3">
                      {confirm?.id === r.id ? (
                        <div className="ml-auto max-w-xs rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="alertdialog">
                          <p>{t("adm.confirmDeactivate", { name: pick(r.name, lang), n: fmtNum(r.activeBookings, lang) })}</p>
                          <div className="mt-2 flex justify-end gap-2">
                            <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setConfirm(null)}>
                              {t("adm.cancel")}
                            </Button>
                            <Button className="!bg-red-600 !px-3 !py-1.5 hover:!bg-red-700" loading={busy === r.id} onClick={() => toggle(r, false)}>
                              {t("adm.yesDeactivate")}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" className="!px-3 !py-1.5" onClick={() => navigate(base + "/service?id=" + r.id)}>
                            {t("adm.edit")}
                          </Button>
                          {r.active ? (
                            <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setConfirm(r)}>
                              {t("adm.deactivate")}
                            </Button>
                          ) : (
                            <Button variant="ghost" className="!px-3 !py-1.5" loading={busy === r.id} onClick={() => toggle(r, true)}>
                              {t("adm.activate")}
                            </Button>
                          )}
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
