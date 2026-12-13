import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, Lock } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { fmtDate, fmtTime } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import { bookSlot, getAvailableSlots, getBookableDates, getMyToken, listServices, rescheduleBooking } from "../lib/api";
import { BestTimesStrip } from "../components/BestTimes";
import { ForPersonFields, emptyForPerson, toForPerson, type ForPersonDraft } from "../components/ForPersonFields";
import type { Service, SlotInfo, Token } from "../lib/types";
import { Button, Card, ErrorBanner, Spinner } from "../components/ui";
import { BankChips, BranchSelect, useBanks } from "../components/BankPicker";

export function BookPage() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { query } = useRoute();
  const wantsReschedule = query.get("reschedule") === "1";

  const [services, setServices] = useState<Service[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [token, setToken] = useState<Token | null>(null);
  const [ready, setReady] = useState(false);
  const [serviceId, setServiceId] = useState(query.get("service") ?? "");
  const [bankId, setBankId] = useState(query.get("bank") ?? "");
  const [branchId, setBranchId] = useState(query.get("branch") ?? "");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [slots, setSlots] = useState<SlotInfo[] | null>(null);
  const [error, setError] = useState("");
  const [family, setFamily] = useState<ForPersonDraft>(emptyForPerson);
  const [busy, setBusy] = useState(false);

  const rescheduling = wantsReschedule && !!token;
  const banks = useBanks();
  // The bank admin can switch online priority requests off; then the link to the priority section is hidden.
  const canAskPriority = !!bankId && banks.find((b) => b.id === bankId)?.features?.priority !== false;

  useEffect(() => {
    Promise.all([listServices(), getMyToken()])
      .then(([s, tk]) => {
        setServices(s);
        setToken(tk);
        if (wantsReschedule && tk) {
          setServiceId(tk.serviceId);
          setBankId(tk.bankId);
          setBranchId(tk.branchId);
        }
        const pre = s.find((x) => x.id === (query.get("service") ?? ""));
        if (pre) setBankId(pre.bankId);
      })
      .catch((e) => setError(errText(e, t)))
      .finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Open days differ per branch (weekly closed days, holidays).
  useEffect(() => {
    let alive = true;
    setDates([]);
    getBookableDates(branchId || undefined)
      .then((d) => {
        if (!alive) return;
        setDates(d);
        setDate((cur) => (cur && !d.includes(cur) ? "" : cur));
      })
      .catch((e) => alive && setError(errText(e, t)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  const loadSlots = useCallback(() => {
    if (!serviceId || !date || !branchId) {
      setSlots(null);
      return;
    }
    getAvailableSlots(serviceId, date, branchId)
      .then(setSlots)
      .catch((e) => setError(errText(e, t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, date, branchId]);

  useEffect(() => {
    setTime("");
    loadSlots();
  }, [loadSlots]);

  const confirm = async () => {
    setError("");
    setBusy(true);
    try {
      const tk = rescheduling ? await rescheduleBooking({ date, time }) : await bookSlot({ serviceId, branchId, date, time, forPerson: toForPerson(family) });
      toast(t(rescheduling ? "book.rescheduled" : "book.done", { number: tk.number }), "success");
      navigate("/dashboard");
    } catch (e) {
      setError(errText(e, t));
      setTime("");
      loadSlots(); // the slot may have been taken meanwhile
    } finally {
      setBusy(false);
    }
  };

  if (!ready) return <Spinner />;

  // one active token at a time
  if (token && !wantsReschedule) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <Card className="text-center">
          <h1 className="text-xl font-bold">{t("book.alreadyHave")}</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t("book.alreadyHaveSub")}</p>
          <Button className="mt-5" onClick={() => navigate("/dashboard")}>
            {t("book.goDash")}
          </Button>
        </Card>
      </div>
    );
  }

  const svc = services.find((s) => s.id === serviceId);
  const bankServices = services.filter((s) => s.bankId === bankId);
  const morning = slots?.filter((s) => s.time < "13:00") ?? [];
  const afternoon = slots?.filter((s) => s.time >= "13:00") ?? [];
  const anyFree = slots?.some((s) => s.state === "free") ?? false;
  const bank = banks.find((b) => b.id === svc?.bankId);
  const bankLabel = bank ? pick(bank.name, lang) : "";

  const slotBtn = (s: SlotInfo) => {
    const disabled = s.state !== "free";
    const selected = time === s.time;
    return (
      <button
        key={s.time}
        data-testid="slot"
        data-state={s.state}
        disabled={disabled}
        aria-pressed={selected}
        onClick={() => setTime(s.time)}
        className={`rounded-xl border px-2 py-2.5 text-sm font-medium transition ${
          selected
            ? "border-brand-500 bg-brand-500 text-white"
            : disabled
              ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through dark:border-slate-800 dark:bg-slate-800/50"
              : "border-slate-200 bg-white hover:border-brand-500 dark:border-slate-700 dark:bg-slate-900"
        }`}
      >
        <span className="block">{fmtTime(s.time, lang)}</span>
        {disabled && (
          <span className="block text-[10px] font-semibold uppercase no-underline">
            {s.state === "taken" ? t("book.full") : s.state === "past" ? t("book.past") : t("book.yours")}
          </span>
        )}
      </button>
    );
  };

  const group = (label: string, list: SlotInfo[]) =>
    list.length > 0 && (
      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">{list.map(slotBtn)}</div>
      </div>
    );

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-bold">{rescheduling ? t("book.rescheduleTitle") : t("book.title")}</h1>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{t("book.sub")}</p>

      <div className="mt-6 space-y-5">
        <ErrorBanner text={error} />

        <Card className="!p-6">
          <p className="mb-1.5 text-sm font-medium">{t("bank.bank")}</p>
          {rescheduling ? (
            <p className="mb-4 text-sm font-semibold">{token && pick(token.bank, lang)}</p>
          ) : (
            <div className="mb-5">
              <BankChips
                value={bankId}
                onChange={(id) => {
                  setBankId(id);
                  setServiceId("");
                  setBranchId("");
                }}
              />
            </div>
          )}
          <label htmlFor="book-service" className="block text-sm font-medium">
            {t("book.service")}
          </label>
          <div className="relative mt-1.5">
            <select
              id="book-service"
              value={serviceId}
              disabled={rescheduling || !bankId}
              onChange={(e) => setServiceId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm disabled:opacity-70 dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">{bankId ? t("book.selectService") : t("bank.pickBankFirst")}</option>
              {(rescheduling ? services.filter((s) => s.id === serviceId) : bankServices).map((s) => (
                <option key={s.id} value={s.id}>
                  {pick(s.name, lang)}
                </option>
              ))}
            </select>
            {rescheduling && <Lock className="pointer-events-none absolute right-8 top-3.5 h-4 w-4 text-slate-400" />}
          </div>

          <div className="mt-5">
            <BranchSelect bankId={bankId} value={branchId} onChange={setBranchId} id="book-branch" disabled={rescheduling} />
          </div>

          <p className="mt-6 text-sm font-medium">{t("book.date")}</p>
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label={t("book.date")}>
            {dates.map((d) => (
              <button
                key={d}
                data-testid="date-chip"
                data-date={d}
                aria-pressed={date === d}
                onClick={() => setDate(d)}
                className={`rounded-xl border px-4 py-2.5 text-sm font-medium transition ${
                  date === d
                    ? "border-brand-500 bg-brand-500 text-white"
                    : "border-slate-200 bg-white hover:border-brand-500 dark:border-slate-700 dark:bg-slate-900"
                }`}
              >
                {fmtDate(d, lang)}
              </button>
            ))}
          </div>

          {branchId && date && <BestTimesStrip branchId={branchId} date={date} />}
          <p className="mt-6 text-sm font-medium">{t("book.time")}</p>
          {slots === null ? (
            <p className="mt-2 text-sm text-slate-500">{t("book.pickFirst")}</p>
          ) : (
            <>
              {!anyFree && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{t("book.noSlots")}</p>}
              {group(t("book.morning"), morning)}
              {group(t("book.afternoon"), afternoon)}
            </>
          )}
        </Card>

        <Card className="!p-6">
          <h2 className="font-semibold">{t("book.summary")}</h2>
          {svc && date && time ? (
            <p className="mt-2 text-sm" data-testid="summary">
              <strong>{pick(svc.name, lang)}</strong> · {bankLabel} · {fmtDate(date, lang, { weekday: "long", day: "numeric", month: "long" })} ·{" "}
              {fmtTime(time, lang)}
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-500">{t("book.needsSelection")}</p>
          )}
          {!rescheduling && <ForPersonFields value={family} onChange={setFamily} />}
          {!rescheduling && canAskPriority && (
            <div className="mt-5 rounded-2xl border-2 border-line-pink bg-line-pink-soft p-4 dark:bg-slate-800/60" data-testid="priority-link">
              <p className="text-sm font-semibold">{t("book.prioLink.title")}</p>
              <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">{t("book.prioLink.sub")}</p>
              <button
                type="button"
                className="mt-2 text-sm font-bold text-red-800 underline dark:text-red-300"
                onClick={() => navigate("/priority?" + new URLSearchParams({ ...(bankId ? { bank: bankId } : {}), ...(branchId ? { branch: branchId } : {}), ...(serviceId ? { service: serviceId } : {}) }).toString())}
              >
                {t("book.prioLink.go")}
              </button>
            </div>
          )}
          <Button className="mt-4 w-full sm:w-auto" disabled={!svc || !branchId || !date || !time} loading={busy} onClick={confirm}>
            <CalendarCheck className="h-4 w-4" />
            {rescheduling ? t("book.confirmReschedule") : t("book.confirm")}
          </Button>
        </Card>
      </div>
    </div>
  );
}
