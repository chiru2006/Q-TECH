import { useEffect, useState } from "react";
import { BellRing, BrainCircuit, CalendarClock, Clock, HeartHandshake, MapPin, Megaphone, QrCode, Users, X } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { cancelBooking, getAvailableSlots, getBookableDates, rescheduleBooking } from "../lib/api";
import { fmtDate, fmtNum, fmtTime, todayStr } from "../lib/format";
import { navigate } from "../lib/router";
import type { Token } from "../lib/types";
import { Button, Card } from "./ui";
import { Qr } from "./Qr";
import { MetroLine, type MetroStop } from "./MetroLine";
import { BranchSuggest, DocChecklist } from "./TokenExtras";

/** Shown only when the customer really has a booking. */
export function TokenCard({ token, onChanged }: { token: Token; onChanged: () => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);

  // The "turn is near" notice comes from the real queue: today, and 2 or fewer people ahead.
  const near = !token.called && !token.skipped && token.date === todayStr() && token.peopleAhead <= 2;

  const doCancel = async () => {
    setBusy(true);
    try {
      await cancelBooking();
      toast(t("tok.cancelled"), "info");
      onChanged();
    } catch (e) {
      toast(errText(e, t), "error");
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  // The queue as a metro line: you, then the people ahead of you (up to three drawn), then the counter.
  const drawn = Math.min(token.peopleAhead, 3);
  const stops: MetroStop[] = [
    { id: "you", label: token.number, you: true, inner: token.priority ? "P" : "" },
    ...Array.from({ length: drawn }, (_, i) => ({ id: "a" + i, label: "" })),
  ];
  const line = (
    <MetroLine
      stops={stops}
      more={Math.max(0, token.peopleAhead - drawn)}
      end={token.called ? t("tok.counterN", { n: fmtNum(token.called.counter, lang) }) : t("tok.counterEnd")}
      color={token.priority ? "pink" : "blue"}
      label={t("tok.lineLabel", { n: fmtNum(token.peopleAhead, lang) })}
    />
  );

  return (
    <Card data-testid="token-card" className="border-t-[6px] !border-t-mari-400 shadow-lg">
      {token.called && (
        <div role="alert" data-testid="your-turn" className="mb-5 flex items-center gap-4 rounded-2xl bg-mari-400 p-5 text-brand-500 shadow-lg shadow-mari-400/40">
          <Megaphone className="h-8 w-8 shrink-0 animate-pulse" />
          <div>
            <p className="text-xl font-extrabold">{t("tok.yourTurn")}</p>
            <p className="text-base font-semibold">{t("tok.goCounter", { n: fmtNum(token.called.counter, lang) })}</p>
          </div>
        </div>
      )}
      {token.skipped && (
        <div role="alert" data-testid="missed-turn" className="mb-5 flex items-start gap-3 border-l-4 border-red-600 bg-red-50 p-4 text-red-800 dark:bg-red-950 dark:text-red-200">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">{t("tok.skipped")}</p>
            <p className="text-sm">{t("tok.skippedSub")}</p>
          </div>
        </div>
      )}
      {token.priority && (
        <p data-testid="priority-note" className="mb-5 border-l-4 border-mari-400 bg-amber-50 p-3 text-sm font-medium text-slate-800 dark:bg-slate-800 dark:text-slate-100">
          {t("prio.tokenNote", { kind: t("prio.k." + token.priority) })}
        </p>
      )}
      {near && (
        <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl bg-amber-50 p-4 text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">{t("tok.near")}</p>
            <p className="text-sm">{t("tok.nearSub")}</p>
          </div>
        </div>
      )}
      {!token.called && !token.skipped && token.date === todayStr() && (
        token.arrived ? (
          <p data-testid="checked-in" className="mb-5 flex items-center gap-2 rounded-2xl bg-line-green-soft px-4 py-3 font-semibold text-line-green-ink dark:bg-slate-800 dark:text-emerald-300">
            <MapPin className="h-5 w-5 shrink-0" />
            {t("tok.here")}
          </p>
        ) : (
          <p data-testid="checkin-hint" className="mb-5 flex items-start gap-2 rounded-2xl border border-mari-100 bg-mari-50 px-4 py-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-mari-700 dark:text-mari-400" />
            {t("tok.hereHint")}
          </p>
        )
      )}
      {!token.called && !token.skipped && (
        <div className="mb-6 rounded-2xl border border-rule bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
          <p className="mb-3 flex items-center justify-between text-sm font-extrabold">
            <span>{token.peopleAhead === 0 ? t("tok.nextStop") : t("tok.stopsAway", { n: fmtNum(token.peopleAhead, lang) })}</span>
            <span className="text-line-blue-ink dark:text-sky-300">{t("tok.min", { n: fmtNum(token.estWaitMinutes, lang) })}</span>
          </p>
          {line}
        </div>
      )}
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
        <div className="rounded-3xl border-2 border-dashed border-mari-400 bg-mari-50 px-8 py-5 text-center dark:bg-slate-800">
          <p className="text-sm font-bold text-line-blue-ink dark:text-sky-300">{t("tok.title")}</p>
          <p data-testid="token-number" className="text-5xl font-extrabold tracking-tight text-ink dark:text-white">
            {token.number}
          </p>
          <div className="mt-3">
            <Qr value={token.qr} />
          </div>
          <p className="mt-2 text-xs text-slate-500">{t("tok.showAtCounter")}</p>
        </div>

        <dl className="w-full flex-1 space-y-4 text-sm">
          <div>
            <dt className="text-slate-500">{t("tok.service")}</dt>
            <dd className="text-base font-semibold">{pick(token.service, lang)}</dd>
          </div>
          {token.forPerson && (
            <div className="flex items-start gap-2 rounded-2xl bg-brand-50 px-3 py-2.5 dark:bg-slate-800" data-testid="token-for">
              <HeartHandshake className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-sky-300" />
              <div>
                <dt className="text-slate-500">{t("fam.for")}</dt>
                <dd className="font-semibold">
                  {token.forPerson.name} ({t("fam.rel." + token.forPerson.relation)})
                  {token.forPerson.phone && <span className="block text-xs font-normal text-slate-600 dark:text-slate-300">{t("fam.smsTo", { phone: token.forPerson.phone })}</span>}
                </dd>
              </div>
            </div>
          )}
          <div>
            <dt className="text-slate-500">{t("bank.bankBranch")}</dt>
            <dd className="font-semibold" data-testid="token-branch">
              {pick(token.bank, lang)} · {pick(token.branch, lang)}
            </dd>
          </div>
          <div className="flex items-start gap-2">
            <CalendarClock className="mt-0.5 h-4 w-4 text-slate-400" />
            <div>
              <dt className="text-slate-500">{t("tok.when")}</dt>
              <dd className="font-semibold" data-testid="token-when">
                {fmtDate(token.date, lang, { weekday: "short", day: "numeric", month: "short", year: "numeric" })},{" "}
                {fmtTime(token.time, lang)}
              </dd>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-line-green-soft p-4 dark:bg-slate-800">
              <dt className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <Users className="h-4 w-4" />
                {t("tok.peopleAhead")}
              </dt>
              <dd className="mt-1 text-2xl font-bold" data-testid="people-ahead">
                {fmtNum(token.peopleAhead, lang)}
              </dd>
            </div>
            <div className="rounded-2xl bg-line-orange-soft p-4 dark:bg-slate-800">
              <dt className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <Clock className="h-4 w-4" />
                {t("tok.estWait")}
              </dt>
              <dd className="mt-1 text-2xl font-bold">{t("tok.min", { n: fmtNum(token.estWaitMinutes, lang) })}</dd>
            </div>
          </div>
          {token.waitModel && (
            <p className="-mt-1 flex items-start gap-1.5 text-xs text-slate-600 dark:text-slate-400" data-testid="wait-model">
              <BrainCircuit className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {token.waitModel.samples
                ? t("wait.learned", { n: fmtNum(token.waitModel.samples, lang), m: fmtNum(token.waitModel.perPerson, lang), c: fmtNum(token.waitModel.counters, lang) })
                : t("wait.default", { m: fmtNum(token.waitModel.perPerson, lang) })}
            </p>
          )}

          <BranchSuggest token={token} onDone={onChanged} />
          {!token.called && <DocChecklist token={token} />}
          {moving && !token.called && <QuickMove token={token} onDone={() => { setMoving(false); onChanged(); }} onClose={() => setMoving(false)} />}
          {asking ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950">
              <p className="font-medium">{t("tok.cancelAsk")}</p>
              <div className="mt-3 flex gap-2">
                <Button onClick={doCancel} loading={busy} className="!bg-red-600 hover:!bg-red-700 !py-2">
                  {t("tok.cancelYes")}
                </Button>
                <Button variant="secondary" onClick={() => setAsking(false)} className="!py-2">
                  {t("tok.cancelNo")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="secondary" onClick={() => setMoving((m) => !m)} disabled={!!token.called} data-testid="move-open">
                <CalendarClock className="h-4 w-4" />
                {t("tok.reschedule")}
              </Button>
              <Button variant="ghost" onClick={() => setAsking(true)}>
                <X className="h-4 w-4" />
                {t("tok.cancel")}
              </Button>
            </div>
          )}
        </dl>
      </div>
    </Card>
  );
}

/** Stage 18: move the token in one tap. The next free times at the same branch, today and the next open days. */
function QuickMove({ token, onDone, onClose }: { token: Token; onDone: () => void; onClose: () => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const [opts, setOpts] = useState<{ date: string; time: string }[] | null>(null);
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let alive = true;
    (async () => {
      const out: { date: string; time: string }[] = [];
      try {
        const days = (await getBookableDates(token.branchId)).slice(0, 4);
        for (const d of days) {
          for (const s of await getAvailableSlots(token.serviceId, d, token.branchId)) {
            if (s.state === "free" && out.length < 6) out.push({ date: d, time: s.time });
          }
          if (out.length >= 6) break;
        }
      } catch {
        /* show what we have */
      }
      if (alive) setOpts(out);
    })();
    return () => {
      alive = false;
    };
  }, [token.branchId, token.serviceId]);
  const move = async (o: { date: string; time: string }) => {
    setBusy(o.date + o.time);
    try {
      const tk = await rescheduleBooking(o);
      toast(t("book.rescheduled", { number: tk.number }), "success");
      onDone();
    } catch (e) {
      toast(errText(e, t), "error");
      setBusy("");
    }
  };
  return (
    <div className="rounded-2xl border-2 border-brand-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-testid="quick-move">
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold">{t("move.title")}</p>
        <button onClick={onClose} className="text-sm font-semibold text-brand-500 underline dark:text-sky-300">{t("common.close")}</button>
      </div>
      {opts === null ? (
        <p className="mt-2 text-sm text-slate-600">{t("move.loading")}</p>
      ) : opts.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">{t("move.none")}</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {opts.map((o) => (
            <button
              key={o.date + o.time}
              onClick={() => move(o)}
              disabled={!!busy}
              data-testid="move-slot"
              className="rounded-xl border-2 border-rule px-3 py-2 text-left hover:border-mari-400 disabled:opacity-50 dark:border-slate-700"
            >
              <span className="block text-xs text-slate-600 dark:text-slate-300">
                {o.date === todayStr() ? t("move.today") : fmtDate(o.date, lang, { weekday: "short", day: "numeric", month: "short" })}
              </span>
              <span className="text-lg font-bold">{fmtTime(o.time, lang)}</span>
            </button>
          ))}
        </div>
      )}
      <button onClick={() => navigate("/book?reschedule=1")} className="mt-3 text-sm font-semibold text-brand-500 underline dark:text-sky-300">
        {t("move.more")}
      </button>
    </div>
  );
}
