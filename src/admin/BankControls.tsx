import { useState, type FormEvent } from "react";
import { CalendarOff, Clock, Trash2 } from "lucide-react";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtDate } from "../lib/format";
import { addHoliday, DEFAULT_HOURS, removeHoliday, setBankFeature, updateBranchHours } from "../lib/api";
import { ApiError, FEATURE_KEYS, type Bank, type Branch, type BranchHours, type FeatureKey } from "../lib/types";
import { Button, ErrorBanner } from "../components/ui";
import { useConsole } from "./AdminApp";

/** The bank's feature switches. Off means customers cannot use it at this bank, and the data layer refuses it too. */
export function FeatureSwitches({ bank, onSaved }: { bank: Bank; onSaved: () => void }) {
  const { t } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const [busy, setBusy] = useState<FeatureKey | "">("");
  const flip = async (k: FeatureKey, on: boolean) => {
    setBusy(k);
    try {
      await setBankFeature(bank.id, k, on);
      toast(t(on ? "ctl.featOn" : "ctl.featOff", { name: t("ctl.feat." + k) }), "success");
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };
  return (
    <fieldset className="mt-4 border border-slate-200 p-4 dark:border-slate-700" data-testid="features">
      <legend className="px-1 text-sm font-bold">{t("ctl.features")}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {FEATURE_KEYS.map((k) => {
          const on = bank.features?.[k] !== false;
          return (
            <label key={k} className="flex cursor-pointer items-start gap-3 text-sm">
              <input
                type="checkbox"
                role="switch"
                className="mt-1 h-4 w-4 accent-[#13294b]"
                checked={on}
                disabled={busy === k}
                onChange={(e) => flip(k, e.target.checked)}
                data-testid={"feat-" + k}
              />
              <span>
                <span className="font-semibold">{t("ctl.feat." + k)}</span>
                <span className={`ml-2 text-xs font-bold ${on ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>{t(on ? "ctl.on" : "ctl.off")}</span>
                <span className="block text-xs text-slate-600 dark:text-slate-300">{t("ctl.featHelp." + k)}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const DAYS = [1, 2, 3, 4, 5, 6, 0]; // Monday first

/** Opening hours, slot length, weekly closed days and holidays of one branch. */
export function BranchHoursEditor({ branch, onSaved }: { branch: Branch; onSaved: () => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useConsole();
  const cur: BranchHours = { ...DEFAULT_HOURS, ...(branch.hours ?? {}) };
  const [f, setF] = useState({ open: cur.open, close: cur.close, breakFrom: cur.breakFrom, breakTo: cur.breakTo, slotMinutes: cur.slotMinutes, closedDays: cur.closedDays });
  const [hol, setHol] = useState({ date: "", name: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const today = new Date();
  const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const dayName = (d: number) => new Intl.DateTimeFormat(lang === "en" ? "en-IN" : lang + "-IN", { weekday: "short" }).format(new Date(2024, 0, 7 + d));

  const call = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    setError("");
    try {
      toast(await fn(), "success");
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.code === 422) setError(t(e.key));
      else fail(e, setError);
    } finally {
      setBusy("");
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    call("hours", async () => {
      await updateBranchHours(branch.id, f);
      return t("ctl.hoursSaved");
    });
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    call("hol", async () => {
      const r = await addHoliday(branch.id, hol.date, hol.name);
      setHol({ date: "", name: "" });
      return r.cancelled ? t("ctl.holAddedCancelled", { n: r.cancelled }) : t("ctl.holAdded");
    });
  };
  const inp = "w-full border border-slate-400 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900";
  const time = (k: "open" | "close" | "breakFrom" | "breakTo", label: string) => (
    <label>
      <span className="mb-1 block text-xs font-semibold">{label}</span>
      <input type="time" step={300} className={inp} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} data-testid={"hours-" + k} />
    </label>
  );

  return (
    <div className="mt-3 w-full border-t border-slate-200 pt-3 dark:border-slate-700" data-testid="hours-editor">
      <ErrorBanner text={error} />
      <form onSubmit={save} noValidate>
        <h4 className="flex items-center gap-1.5 text-sm font-bold">
          <Clock className="h-4 w-4" />
          {t("ctl.hours")}
        </h4>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {time("open", t("ctl.open"))}
          {time("close", t("ctl.close"))}
          {time("breakFrom", t("ctl.breakFrom"))}
          {time("breakTo", t("ctl.breakTo"))}
          <label>
            <span className="mb-1 block text-xs font-semibold">{t("ctl.slot")}</span>
            <select className={inp} value={f.slotMinutes} onChange={(e) => setF({ ...f, slotMinutes: Number(e.target.value) })} data-testid="hours-slot">
              {[10, 15, 20, 30].map((m) => (
                <option key={m} value={m}>
                  {t("ctl.minutes", { n: m })}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="mt-3" role="group" aria-label={t("ctl.closedDays")}>
          <span className="mb-1 block text-xs font-semibold">{t("ctl.closedDays")}</span>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {DAYS.map((d) => (
              <label key={d} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  className="accent-[#13294b]"
                  checked={f.closedDays.includes(d)}
                  onChange={(e) => setF({ ...f, closedDays: e.target.checked ? [...f.closedDays, d] : f.closedDays.filter((x) => x !== d) })}
                  data-testid={"closed-" + d}
                />
                {dayName(d)}
              </label>
            ))}
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{t("ctl.hoursNote")}</p>
        <Button type="submit" className="mt-2 !px-4 !py-1.5" loading={busy === "hours"} data-testid="hours-save">
          {t("ctl.saveHours")}
        </Button>
      </form>

      <h4 className="mt-5 flex items-center gap-1.5 text-sm font-bold">
        <CalendarOff className="h-4 w-4" />
        {t("ctl.holidays")}
      </h4>
      {cur.holidays.filter((h) => h.date >= todayYmd).length === 0 ? (
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("ctl.noHolidays")}</p>
      ) : (
        <ul className="mt-1 text-sm">
          {cur.holidays
            .filter((h) => h.date >= todayYmd)
            .map((h) => (
              <li key={h.date} className="flex items-center justify-between gap-3 border-b border-slate-200 py-1.5 dark:border-slate-700" data-testid="holiday-row">
                <span>
                  <strong>{fmtDate(h.date, lang, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</strong> · {h.name}
                </span>
                <button
                  className="flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline dark:text-red-400"
                  disabled={busy === h.date}
                  onClick={() =>
                    call(h.date, async () => {
                      await removeHoliday(branch.id, h.date);
                      return t("ctl.holRemoved");
                    })
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("ctl.holRemove")}
                </button>
              </li>
            ))}
        </ul>
      )}
      <form onSubmit={add} noValidate className="mt-2 flex flex-wrap items-end gap-3">
        <label>
          <span className="mb-1 block text-xs font-semibold">{t("ctl.holDate")}</span>
          <input type="date" min={todayYmd} className={inp} value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} data-testid="hol-date" />
        </label>
        <label className="min-w-[12rem] flex-1">
          <span className="mb-1 block text-xs font-semibold">{t("ctl.holName")}</span>
          <input className={inp} maxLength={60} value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })} data-testid="hol-name" />
        </label>
        <Button type="submit" variant="secondary" className="!px-4 !py-1.5" loading={busy === "hol"} data-testid="hol-add">
          {t("ctl.holAdd")}
        </Button>
      </form>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t("ctl.holNote")}</p>
    </div>
  );
}
