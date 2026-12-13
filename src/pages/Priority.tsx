import { useCallback, useEffect, useState } from "react";
import { Accessibility, AlertTriangle, CalendarCheck, HeartPulse, PhoneCall, UserRound } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { fmtDate, fmtTime } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { bookSlot, getAvailableSlots, getBookableDates, getMyToken, listServices } from "../lib/api";
import { ForPersonFields, emptyForPerson, toForPerson, type ForPersonDraft } from "../components/ForPersonFields";
import type { Bank, Service, Token } from "../lib/types";
import { PRIORITY_KINDS, type PriorityKind } from "../lib/types";
import { Button, Card, ErrorBanner, Spinner } from "../components/ui";
import { BranchSelect, useBanks } from "../components/BankPicker";

const ICON: Record<PriorityKind, typeof UserRound> = { senior: UserRound, disability: Accessibility, urgent: HeartPulse };

/** Can a customer book a priority slot online at this bank? */
function bankState(b: Bank): "on" | "noPriority" | "noBooking" {
  if (b.features?.booking === false) return "noBooking";
  if (b.features?.priority === false) return "noPriority";
  return "on";
}

/**
 * Emergency / priority booking for every bank in one place.
 * Reason first, then bank, branch and service; the earliest free time is picked for the customer.
 * The server still checks everything (bank switch, slot free, one token per person).
 */
export function PriorityPage() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { query } = useRoute();
  const banks = useBanks();

  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<Token | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [kind, setKind] = useState<PriorityKind | "">((PRIORITY_KINDS as string[]).includes(query.get("kind") ?? "") ? (query.get("kind") as PriorityKind) : "");
  const [bankId, setBankId] = useState(query.get("bank") ?? "");
  const [branchId, setBranchId] = useState(query.get("branch") ?? "");
  const [serviceId, setServiceId] = useState(query.get("service") ?? "");
  const [dates, setDates] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const [earliest, setEarliest] = useState("");
  const [free, setFree] = useState<string[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [time, setTime] = useState("");
  const [error, setError] = useState("");
  const [family, setFamily] = useState<ForPersonDraft>(emptyForPerson);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([listServices(), getMyToken()])
      .then(([s, tk]) => {
        setServices(s);
        setToken(tk);
        const pre = s.find((x) => x.id === (query.get("service") ?? ""));
        if (pre) setBankId(pre.bankId);
      })
      .catch((e) => setError(errText(e, t)))
      .finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bank = banks.find((b) => b.id === bankId);
  const bankOk = !!bank && bankState(bank) === "on";
  const svc = services.find((s) => s.id === serviceId && s.bankId === bankId);

  // A bank chosen through a link may have priority switched off: do not carry on with it.
  useEffect(() => {
    if (bank && !bankOk) {
      setBranchId("");
      setServiceId("");
    }
  }, [bank, bankOk]);

  // Find the earliest open day with a free time at this branch, and pick its first free time.
  const findEarliest = useCallback(async () => {
    setFree(null);
    setTime("");
    setDate("");
    setEarliest("");
    setDates([]);
    if (!svc || !branchId || !bankOk) return;
    setSearching(true);
    try {
      const d = await getBookableDates(branchId);
      setDates(d);
      for (const day of d) {
        const slots = await getAvailableSlots(svc.id, day, branchId);
        const open = slots.filter((s) => s.state === "free").map((s) => s.time);
        if (open.length) {
          setEarliest(day);
          setDate(day);
          setFree(open);
          setTime(open[0]);
          return;
        }
      }
      setFree([]);
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setSearching(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc?.id, branchId, bankOk]);

  useEffect(() => {
    findEarliest();
  }, [findEarliest]);

  const pickDay = async (day: string) => {
    if (!svc) return;
    setDate(day);
    setTime("");
    setFree(null);
    try {
      const slots = await getAvailableSlots(svc.id, day, branchId);
      setFree(slots.filter((s) => s.state === "free").map((s) => s.time));
    } catch (e) {
      setError(errText(e, t));
    }
  };

  const confirm = async () => {
    if (!kind || !svc) return;
    setError("");
    setBusy(true);
    try {
      const tk = await bookSlot({ serviceId: svc.id, branchId, date, time, priority: kind, forPerson: toForPerson(family) });
      toast(t("em.done", { number: tk.number }), "success");
      navigate("/dashboard");
    } catch (e) {
      setError(errText(e, t));
      findEarliest(); // the time may have been taken meanwhile
    } finally {
      setBusy(false);
    }
  };

  if (!ready) return <Spinner />;

  if (token) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <Card className="text-center" data-testid="em-has-token">
          <h1 className="text-xl font-bold">{t("book.alreadyHave")}</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t("em.hasToken")}</p>
          <Button className="mt-5" onClick={() => navigate("/dashboard")}>
            {t("book.goDash")}
          </Button>
        </Card>
      </div>
    );
  }

  const step = (n: number, title: string, on: boolean) => (
    <h2 className={`flex items-center gap-2 text-lg font-bold ${on ? "" : "text-slate-400 dark:text-slate-500"}`}>
      <span className={`nums flex h-7 w-7 shrink-0 items-center justify-center text-sm font-bold text-white ${on ? "bg-red-700" : "bg-slate-400 dark:bg-slate-600"}`}>{n}</span>
      {title}
    </h2>
  );

  const bankServices = services.filter((s) => s.bankId === bankId);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-red-700 dark:text-red-400">
        <AlertTriangle className="h-4 w-4" />
        {t("em.badge")}
      </p>
      <h1 className="mt-1 text-3xl font-bold">{t("em.title")}</h1>
      <p className="mt-2 max-w-[40rem] text-slate-700 dark:text-slate-300">{t("em.sub")}</p>

      <p className="mt-4 flex items-start gap-2 border-l-4 border-red-700 bg-red-50 px-3 py-2.5 text-sm text-red-900 dark:bg-red-950/60 dark:text-red-100" data-testid="em-112">
        <PhoneCall className="mt-0.5 h-4 w-4 shrink-0" />
        {t("em.not112")}
      </p>

      <div className="mt-6 space-y-5">
        <ErrorBanner text={error} />

        <Card className="!p-6">
          {step(1, t("em.step.reason"), true)}
          <div className="mt-4 grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("em.step.reason")}>
            {PRIORITY_KINDS.map((k) => {
              const Icon = ICON[k];
              const on = kind === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-testid="em-kind"
                  data-kind={k}
                  onClick={() => setKind(k)}
                  className={`flex flex-col items-start gap-1 border-2 p-3 text-left transition-colors ${
                    on ? "border-red-700 bg-red-50 dark:bg-red-950/50" : "border-slate-300 bg-white hover:border-red-700 dark:border-slate-600 dark:bg-[#111c30]"
                  }`}
                >
                  <Icon className={`h-6 w-6 ${on ? "text-red-700 dark:text-red-400" : "text-slate-500"}`} />
                  <span className="font-semibold">{t("prio.k." + k)}</span>
                  <span className="text-xs text-slate-600 dark:text-slate-300">{t("em.reason." + k)}</span>
                </button>
              );
            })}
          </div>
        </Card>

        <Card className="!p-6">
          {step(2, t("em.step.bank"), !!kind)}
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("em.bankHelp")}</p>
          <div className="mt-3 border-t border-rule dark:border-slate-700" role="radiogroup" aria-label={t("em.step.bank")}>
            {banks.map((b) => {
              const st = bankState(b);
              const on = bankId === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-testid="em-bank"
                  data-bank={b.id}
                  data-state={st}
                  disabled={st !== "on"}
                  onClick={() => {
                    setBankId(b.id);
                    setBranchId("");
                    setServiceId("");
                  }}
                  className={`grid w-full grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 border-b border-rule px-2 py-2.5 text-left dark:border-slate-700 sm:grid-cols-[4.5rem_minmax(0,1fr)_auto] ${
                    on ? "bg-red-50 shadow-[inset_4px_0_0_#b91c1c] dark:bg-red-950/40" : st === "on" ? "hover:bg-brand-50 dark:hover:bg-slate-800" : "cursor-not-allowed opacity-80"
                  }`}
                >
                  <span className="font-bold text-brand-500 dark:text-sky-300">{b.short}</span>
                  <span>{pick(b.name, lang)}</span>
                  <span
                    className={`col-start-2 text-xs font-semibold sm:col-start-3 ${st === "on" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-300"}`}
                  >
                    {st === "on" ? t("em.bank.on") : st === "noPriority" ? t("em.bank.offShort") : t("em.bank.noBookingShort")}
                  </span>
                </button>
              );
            })}
          </div>
          {bank && !bankOk && (
            <p className="mt-3 border-l-4 border-mari-400 bg-amber-50 px-3 py-2 text-sm dark:bg-slate-800" data-testid="em-bank-off">
              {t(bankState(bank) === "noPriority" ? "em.bank.off" : "em.bank.noBooking")}
            </p>
          )}
        </Card>

        <Card className="!p-6">
          {step(3, t("em.step.where"), bankOk)}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <BranchSelect bankId={bankOk ? bankId : ""} value={branchId} onChange={setBranchId} id="em-branch" />
            <div>
              <label htmlFor="em-service" className="block text-sm font-medium">
                {t("book.service")}
              </label>
              <select
                id="em-service"
                value={svc ? serviceId : ""}
                disabled={!bankOk}
                onChange={(e) => setServiceId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm disabled:opacity-70 dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">{bankOk ? t("book.selectService") : t("bank.pickBankFirst")}</option>
                {bankServices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {pick(s.name, lang)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </Card>

        <Card className="!p-6">
          {step(4, t("em.step.time"), !!svc && !!branchId)}
          {!svc || !branchId ? (
            <p className="mt-2 text-sm text-slate-500">{t("em.needWhere")}</p>
          ) : searching ? (
            <p className="mt-2 text-sm text-slate-500" data-testid="em-searching">
              {t("em.searching")}
            </p>
          ) : (
            <>
              {earliest && (
                <p className="mt-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300" data-testid="em-earliest">
                  {t("em.earliest", { date: fmtDate(earliest, lang, { weekday: "long", day: "numeric", month: "long" }) })}
                </p>
              )}
              {dates.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("book.date")}>
                  {dates.map((d) => (
                    <button
                      key={d}
                      data-testid="em-date"
                      data-date={d}
                      aria-pressed={date === d}
                      onClick={() => pickDay(d)}
                      className={`border px-3 py-2 text-sm font-medium ${
                        date === d ? "border-red-700 bg-red-700 text-white" : "border-slate-300 bg-white hover:border-red-700 dark:border-slate-600 dark:bg-slate-900"
                      }`}
                    >
                      {fmtDate(d, lang)}
                    </button>
                  ))}
                </div>
              )}
              {free === null ? (
                <p className="mt-3 text-sm text-slate-500">{t("common.loading")}</p>
              ) : free.length === 0 ? (
                <p className="mt-3 text-sm text-amber-800 dark:text-amber-300" data-testid="em-none">
                  {t(earliest ? "book.noSlots" : "em.noneSoon")}
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {free.map((x) => (
                    <button
                      key={x}
                      data-testid="em-slot"
                      aria-pressed={time === x}
                      onClick={() => setTime(x)}
                      className={`border px-2 py-2.5 text-sm font-medium ${
                        time === x ? "border-red-700 bg-red-700 text-white" : "border-slate-300 bg-white hover:border-red-700 dark:border-slate-600 dark:bg-slate-900"
                      }`}
                    >
                      {fmtTime(x, lang)}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </Card>

        <Card className="!p-6 border-l-4 !border-l-red-700">
          <h2 className="font-semibold">{t("em.summary")}</h2>
          {kind && svc && bank && date && time ? (
            <p className="mt-2 text-sm" data-testid="em-summary">
              <strong>{t("prio.k." + kind)}</strong> · {pick(svc.name, lang)} · {bank.short} ·{" "}
              {fmtDate(date, lang, { weekday: "long", day: "numeric", month: "long" })} · {fmtTime(time, lang)}
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-500">{t("em.needs")}</p>
          )}
          <ForPersonFields value={family} onChange={setFamily} />
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{t("em.proof")}</p>
          <Button className="mt-4 w-full !border-red-700 !bg-red-700 hover:!border-red-800 hover:!bg-red-800 sm:w-auto" disabled={!kind || !svc || !branchId || !date || !time} loading={busy} onClick={confirm} data-testid="em-confirm">
            <CalendarCheck className="h-4 w-4" />
            {t("em.confirm")}
          </Button>
        </Card>
      </div>
    </div>
  );
}
