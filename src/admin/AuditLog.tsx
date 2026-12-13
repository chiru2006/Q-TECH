import { useCallback, useEffect, useState } from "react";
import { Link2, RefreshCw, Search, ShieldAlert, ShieldCheck } from "lucide-react";
import { useT, pick, type TFn } from "../lib/i18n";
import { fmtNum, fmtStamp } from "../lib/format";
import { listAuditLog, verifyAuditLog } from "../lib/api";
import type { AuditCheck, AuditEntry } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { useAdmin } from "./AdminApp";

/** Turn the stored facts of an entry into a readable line in the current language. */
function describe(e: AuditEntry, t: TFn, lang: "en" | "hi" | "kn"): string[] {
  const d = e.detail ?? {};
  const out: string[] = [];
  if (typeof d.reason === "string" && ["wrong_password", "unknown_account", "disabled"].includes(d.reason)) out.push(t("adm.det." + d.reason));
  if (typeof d.fields === "string")
    out.push(t("adm.det.fields", { v: d.fields.split(", ").map((f) => t("adm.fld." + f)).join(", ") }));
  if (d.added) out.push(t("adm.det.added", { v: String(d.added) }));
  if (d.removed) out.push(t("adm.det.removed", { v: String(d.removed) }));
  if (d.changed) out.push(t("adm.det.changed", { v: fmtNum(Number(d.changed), lang) }));
  if (d.bookingsKept !== undefined) out.push(t("adm.det.kept", { v: fmtNum(Number(d.bookingsKept), lang) }));
  if (typeof d.doc === "string") out.push(t("adm.det.doc", { v: d.doc }));
  if (typeof d.reason === "string" && !["wrong_password", "unknown_account", "disabled"].includes(d.reason)) out.push(t("adm.det.reasonText", { v: d.reason }));
  if (typeof d.note === "string") out.push(t("adm.det.note", { v: d.note }));
  if (typeof d.recommendation === "string") out.push(t("adm.det.rec." + d.recommendation));
  if (d.rejected !== undefined) out.push(t("adm.det.rejected", { v: fmtNum(Number(d.rejected), lang) }));
  if (typeof d.email === "string" && typeof d.name === "string") out.push(`${d.name} · ${d.email}` + (typeof d.role === "string" ? " · " + t("adm.role." + d.role) : ""));
  if (d.realm === "staff") out.push(t("adm.det.staffConsole"));
  return out;
}

export function AuditLog() {
  const { t, lang } = useT();
  const { fail, session } = useAdmin();
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    listAuditLog({ q, action })
      .then((r) => {
        setRows(r);
        setError("");
      })
      .catch((e) => fail(e, setError));
  }, [q, action, fail]);

  useEffect(() => {
    const id = setTimeout(load, 250); // wait for typing to pause
    return () => clearTimeout(id);
  }, [load]);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("adm.audit.title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-300">{t("adm.audit.sub")}</p>
        </div>
        <Button variant="secondary" onClick={load}>
          <RefreshCw className="h-4 w-4" />
          {t("adm.audit.refresh")}
        </Button>
      </div>

      {session.user.role === "superadmin" && <ChainCheck />}

      <div className="mt-6 flex flex-wrap gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("adm.audit.search")}
            aria-label={t("adm.audit.search")}
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
        <select
          value={action}
          onChange={(e) => setAction(e.target.value)}
          aria-label={t("adm.audit.all")}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">{t("adm.audit.all")}</option>
          <option value="auth.">{t("adm.audit.auth")}</option>
          <option value="service.">{t("adm.audit.service")}</option>
          <option value="app.">{t("adm.audit.apps")}</option>
          <option value="queue.">{t("adm.audit.queue")}</option>
          <option value="staff.">{t("adm.audit.staff")}</option>
          <option value="doc.">{t("chain.filterDocs")}</option>
        </select>
      </div>

      <div className="mt-4">
        <ErrorBanner text={error} />
        {rows === null ? (
          !error && <Spinner />
        ) : rows.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            {t("adm.audit.empty")}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-4 py-3">{t("adm.audit.when")}</th>
                  <th className="px-4 py-3">{t("adm.audit.who")}</th>
                  <th className="px-4 py-3">{t("adm.audit.what")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((e) => {
                  const bad = ["auth.login_failed", "auth.locked", "auth.otp_failed", "app.reject", "app.doc_reject", "staff.disable"].includes(e.action);
                  return (
                    <tr key={e.id} data-testid="audit-row" className="align-top">
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
                        {fmtStamp(e.at, lang)}
                        {e.hash && (
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-slate-400" title={t("chain.hashTitle") + " " + e.hash} data-testid="audit-hash">
                            <Link2 className="h-3 w-3" />
                            {e.hash.slice(0, 10)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{e.actorName !== "-" ? e.actorName : e.actorEmail}</div>
                        <div className="text-xs text-slate-500">
                          {e.actorEmail} · {t("adm.role." + e.actorRole)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className={`font-medium ${bad ? "text-red-600 dark:text-red-400" : ""}`}>
                          {t("adm.act." + e.action, {
                            ...e.detail,
                            minutes: fmtNum(Number(e.detail?.minutes ?? 0), lang),
                            to: fmtNum(Number(e.detail?.to ?? 0), lang),
                            counter: fmtNum(Number(e.detail?.counter ?? 0), lang),
                          })}
                          {e.targetName && <span className="font-normal text-slate-600 dark:text-slate-300"> · {pick(e.targetName, lang)}</span>}
                        </div>
                        {describe(e, t, lang).map((line, i) => (
                          <div key={i} className="text-xs text-slate-500">
                            {line}
                          </div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/** Super-admin: check that no entry of the log was changed or removed (the hash chain is intact). */
function ChainCheck() {
  const { t, lang } = useT();
  const { fail } = useAdmin();
  const [res, setRes] = useState<AuditCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setRes(await verifyAuditLog());
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" data-testid="chain-check">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 font-bold">
            <Link2 className="h-5 w-5" />
            {t("chain.title")}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("chain.sub")}</p>
        </div>
        <Button variant="secondary" loading={busy} onClick={run} data-testid="chain-run">
          <ShieldCheck className="h-4 w-4" />
          {t("chain.run")}
        </Button>
      </div>
      {res &&
        (res.ok ? (
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" data-testid="chain-ok">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {t("chain.ok", { n: fmtNum(res.checked, lang) })}
              {res.lastHash && <span className="mt-1 block break-all font-mono text-[11px] opacity-80">{t("chain.last")} {res.lastHash}</span>}
            </span>
          </p>
        ) : (
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200" data-testid="chain-broken">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {t("chain.broken", { n: fmtNum(res.checked, lang), when: res.brokenAt ? fmtStamp(res.brokenAt.at, lang) : "" })}
          </p>
        ))}
    </div>
  );
}
