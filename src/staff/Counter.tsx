import { useCallback, useEffect, useState } from "react";
import { BellRing, CheckCheck, Printer, UserPlus, FileText, Megaphone, MonitorUp, PauseCircle, PlayCircle, Repeat, Send, SkipForward, UserX } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtNum, fmtTime } from "../lib/format";
import { navigate } from "../lib/router";
import { callNext, callToken, createWalkIn, finishToken, getCounterPauses, getQueue, listServices, recallToken, setCounterPaused, setTokenPriority, skipToken, transferToken } from "../lib/api";
import { PRIORITY_KINDS, type CounterPause, type PriorityKind, type QueueEntry, type Service, type WalkInSlip } from "../lib/types";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { MetroLine } from "../components/MetroLine";
import { AppStatusPill } from "../components/AppStatus";
import { useConsole } from "../admin/AdminApp";

const COUNTER_KEY = "qtech.myCounter";
const readCounter = () => {
  try {
    return Number(sessionStorage.getItem(COUNTER_KEY)) || 1;
  } catch {
    return 1;
  }
};

/**
 * The clerk's counter for today: call the next token, then mark it served or no-show.
 * One token per counter at a time. Priority tokens are called first; a clerk can call a token again, skip it,
 * send it to another counter, pause their counter, and give or remove priority.
 */
export function Counter() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail, session } = useConsole();
  const [queue, setQueue] = useState<QueueEntry[] | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [svc, setSvc] = useState("");
  const [counter, setCounter] = useState(readCounter);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [pauses, setPauses] = useState<CounterPause[]>([]);
  const [sendTo, setSendTo] = useState(0);
  const [walkOpen, setWalkOpen] = useState(false);

  const load = useCallback(() => {
    getQueue({ serviceId: svc || undefined })
      .then((q) => {
        setQueue(q);
        setError("");
      })
      .catch((e) => fail(e, setError));
    getCounterPauses().then(setPauses).catch(() => {});
  }, [svc, fail]);
  useEffect(() => {
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [load]);
  useEffect(() => {
    listServices().then(setServices).catch(() => {});
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(COUNTER_KEY, String(counter));
    } catch {
      /* not essential */
    }
  }, [counter]);

  const mine = queue?.find((e) => e.state === "called" && e.counter === counter);
  const waiting = queue?.filter((e) => e.state === "waiting") ?? [];
  const served = queue?.filter((e) => e.state === "served").length ?? 0;
  const paused = pauses.some((p) => p.counter === counter);
  const otherCounters = Array.from({ length: 10 }, (_, i) => i + 1).filter((n) => n !== counter);

  /** Run one queue action, show its message, refresh the list. */
  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setError("");
    try {
      await fn();
      toast(done, "info");
      load();
    } catch (e) {
      fail(e, setError);
    } finally {
      setBusy("");
    }
  };
  const togglePause = () =>
    run("pause", async () => setPauses(await setCounterPaused(counter, !paused)), t(paused ? "stf.q.resumedToast" : "stf.q.pausedToast", { n: fmtNum(counter, lang) }));
  const changePriority = (e: QueueEntry, kind: PriorityKind | null) =>
    run("prio" + e.id, () => setTokenPriority(e.id, kind), t(kind ? "stf.q.prioritySet" : "stf.q.priorityCleared", { number: e.number }));

  const call = async () => {
    setBusy("call");
    setError("");
    try {
      const e = await callNext({ counter, serviceId: svc || undefined });
      toast(t("stf.q.called", { number: e.number, counter: fmtNum(counter, lang) }), "success");
      load();
    } catch (e) {
      fail(e, setError);
    } finally {
      setBusy("");
    }
  };
  const finish = async (e: QueueEntry, outcome: "served" | "no_show") => {
    setBusy(outcome);
    setError("");
    try {
      await finishToken(e.id, outcome);
      toast(t(outcome === "served" ? "stf.q.servedToast" : "stf.q.noShowToast", { number: e.number }), "info");
      load();
    } catch (err) {
      fail(err, setError);
    } finally {
      setBusy("");
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("stf.q.title")}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("stf.q.sub")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <button
            type="button"
            onClick={() => setWalkOpen((o) => !o)}
            aria-expanded={walkOpen}
            data-testid="walkin-open"
            className="flex items-center gap-2 rounded-xl bg-mari-400 px-3 py-2 text-sm font-bold text-brand-500 hover:bg-mari-500"
          >
            <UserPlus className="h-4 w-4" />
            {t("stf.wi.open")}
          </button>
          <a
            href={"#/board?branch=" + encodeURIComponent(session.user.branchId ?? "")}
            target="_blank"
            rel="noreferrer"
            data-testid="open-board"
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium hover:border-brand-500 dark:border-slate-700 dark:bg-slate-900"
          >
            <MonitorUp className="h-4 w-4" />
            {t("stf.q.board")}
          </a>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-semibold text-slate-500">{t("stf.q.myCounter")}</span>
            <select
              value={counter}
              onChange={(e) => setCounter(Number(e.target.value))}
              data-testid="counter-select"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            >
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {t("stf.q.counterN", { n: fmtNum(n, lang) })}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-semibold text-slate-500">{t("stf.q.service")}</span>
            <select
              value={svc}
              onChange={(e) => setSvc(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">{t("stf.q.allServices")}</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {pick(s.name, lang)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {walkOpen && (
        <WalkInPanel
          services={services.filter((s) => s.bankId === session.user.bankId)}
          defaultService={svc}
          onMade={(slip) => {
            toast(t("stf.wi.made", { number: slip.entry.number }), "success");
            load();
          }}
          onClose={() => setWalkOpen(false)}
        />
      )}

      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900" data-testid="now-serving">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {t("stf.q.nowServing", { n: fmtNum(counter, lang) })}
          </h2>
          {mine ? (
            <div className="mt-3">
              <div className="font-mono text-5xl font-extrabold text-brand-600 dark:text-sky-300" data-testid="serving-number">
                {mine.number}
              </div>
              <div className="mt-2 font-semibold">{mine.citizenName}</div>
              {mine.bookedBy && <div className="text-xs text-slate-600 dark:text-slate-300" data-testid="booked-by">{t("fam.bookedBy", { name: mine.bookedBy, rel: t("fam.rel." + mine.relation) })}</div>}
              <div className="text-sm text-slate-600 dark:text-slate-300">
                {pick(mine.service, lang)} · {fmtTime(mine.time, lang)}
              </div>
              {mine.appId ? (
                <button
                  onClick={() => navigate("/staff/application?id=" + mine.appId)}
                  className="mt-3 flex items-center gap-2 text-sm font-medium text-brand-600 hover:underline dark:text-sky-300"
                >
                  <FileText className="h-4 w-4" />
                  {t("stf.q.openApp", { number: mine.appNumber ?? "" })}
                </button>
              ) : (
                <p className="mt-3 text-xs text-slate-500">{t("stf.q.noApp")}</p>
              )}
              <div className="mt-5 grid grid-cols-2 gap-2">
                <Button className="!bg-emerald-600 hover:!bg-emerald-700" loading={busy === "served"} onClick={() => finish(mine, "served")}>
                  <CheckCheck className="h-4 w-4" />
                  {t("stf.q.served")}
                </Button>
                <Button variant="secondary" loading={busy === "no_show"} onClick={() => finish(mine, "no_show")}>
                  <UserX className="h-4 w-4" />
                  {t("stf.q.noShow")}
                </Button>
                <Button variant="secondary" loading={busy === "recall"} onClick={() => run("recall", () => recallToken(mine.id), t("stf.q.recalled", { number: mine.number }))} data-testid="recall">
                  <Repeat className="h-4 w-4" />
                  {t("stf.q.recall")}
                </Button>
                <Button variant="secondary" loading={busy === "skip"} onClick={() => run("skip", () => skipToken(mine.id), t("stf.q.skipped", { number: mine.number }))} data-testid="skip">
                  <SkipForward className="h-4 w-4" />
                  {t("stf.q.skip")}
                </Button>
              </div>
              {(mine.recalls ?? 0) > 0 && <p className="mt-2 text-xs text-slate-500">{t("stf.q.again", { n: fmtNum((mine.recalls ?? 0) + 1, lang) })}</p>}
              <div className="mt-3 flex items-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <label className="min-w-0 flex-1 text-sm">
                  <span className="mb-1 block text-xs font-semibold text-slate-500">{t("stf.q.transfer")}</span>
                  <select
                    value={sendTo || otherCounters[0]}
                    onChange={(e) => setSendTo(Number(e.target.value))}
                    data-testid="transfer-select"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                  >
                    {otherCounters.map((n) => (
                      <option key={n} value={n}>
                        {t("stf.q.counterN", { n: fmtNum(n, lang) })}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  variant="secondary"
                  loading={busy === "transfer"}
                  data-testid="transfer"
                  onClick={() => {
                    const to = sendTo && sendTo !== counter ? sendTo : otherCounters[0];
                    run("transfer", () => transferToken(mine.id, to), t("stf.q.transferred", { number: mine.number, counter: fmtNum(to, lang) }));
                  }}
                >
                  <Send className="h-4 w-4" />
                  {t("stf.q.transferGo")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-3">
              {paused ? (
                <p role="status" data-testid="paused-note" className="border-l-4 border-amber-500 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  {t("stf.q.pausedMine", { n: fmtNum(counter, lang) })}
                </p>
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-300">{waiting.length ? t("stf.q.idle") : t("stf.q.empty")}</p>
              )}
              <Button className="mt-4 w-full !py-4 text-base" loading={busy === "call"} disabled={!waiting.length || paused} onClick={call} data-testid="call-next">
                <Megaphone className="h-5 w-5" />
                {t("stf.q.callNext")}
              </Button>
              <Button variant="ghost" className="mt-2 w-full" loading={busy === "pause"} onClick={togglePause} data-testid="pause-toggle">
                {paused ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
                {t(paused ? "stf.q.resume" : "stf.q.pause")}
              </Button>
            </div>
          )}
          <ErrorBanner text={error} />
          <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-center dark:border-slate-800">
            <div>
              <dt className="text-xs text-slate-500">{t("stf.q.waiting")}</dt>
              <dd className="text-2xl font-bold tabular-nums">{fmtNum(waiting.length, lang)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">{t("stf.q.servedToday")}</dt>
              <dd className="text-2xl font-bold tabular-nums">{fmtNum(served, lang)}</dd>
            </div>
          </dl>
          {pauses.length > 0 && (
            <p className="mt-3 text-center text-xs text-amber-700 dark:text-amber-300" data-testid="paused-list">
              {t("stf.q.pausedList", { list: pauses.map((p) => fmtNum(p.counter, lang)).join(", ") })}
            </p>
          )}
          <p className="mt-3 text-center text-xs text-slate-400">{t("stf.q.signedAs", { name: session.user.name })}</p>
        </section>

        <section className="min-w-0">
          <h2 className="mb-3 flex items-center gap-2 font-bold">
            <BellRing className="h-4 w-4" />
            {t("stf.q.today")}
          </h2>
          <p className="mb-3 text-xs text-slate-500">{t("stf.q.order")}</p>
          {queue !== null && (
            <div className="mb-4 space-y-3" data-testid="queue-map">
              {[
                { key: "priority", color: "pink" as const, title: t("stf.map.priority"), list: waiting.filter((e) => e.priority), box: "border-line-pink bg-line-pink-soft" },
                { key: "regular", color: "blue" as const, title: t("stf.map.regular"), list: waiting.filter((e) => !e.priority), box: "border-rule bg-slate-50" },
              ]
                .filter((l) => l.key === "regular" || l.list.length > 0)
                .map((l) => {
                  const shown = l.list.slice(0, 6);
                  return (
                    <div key={l.key} data-testid={"map-" + l.key} className={`rounded-2xl border-2 p-4 dark:border-slate-700 dark:bg-slate-900 ${l.box}`}>
                      <p className="mb-3 flex items-center justify-between text-sm font-extrabold">
                        <span>{l.title}</span>
                        <span className="font-semibold text-slate-600 dark:text-slate-300">{l.list.length ? t("stf.map.waiting", { n: fmtNum(l.list.length, lang) }) : t("stf.map.empty")}</span>
                      </p>
                      <MetroLine
                        data-testid={"line-" + l.key}
                        color={l.color}
                        end={t("tok.counterN", { n: fmtNum(counter, lang) })}
                        label={t("stf.map.label", { n: fmtNum(l.list.length, lang) })}
                        more={Math.max(0, l.list.length - shown.length)}
                        // the next token to be called sits closest to the counter
                        stops={[...shown].reverse().map((e) => ({ id: e.id, label: e.number }))}
                      />
                    </div>
                  );
                })}
            </div>
          )}
          {queue === null ? (
            <Spinner />
          ) : queue.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">{t("stf.q.none")}</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                  <tr>
                    <th className="px-4 py-3">{t("stf.q.time")}</th>
                    <th className="px-4 py-3">{t("stf.q.token")}</th>
                    <th className="px-4 py-3">{t("stf.q.citizen")}</th>
                    <th className="px-4 py-3">{t("adm.col.status")}</th>
                    <th className="px-4 py-3">{t("stf.q.application")}</th>
                    <th className="px-4 py-3">{t("stf.q.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {queue.map((e) => (
                    <tr key={e.id} data-testid="queue-row" data-state={e.state} data-number={e.number} data-missed={e.skipped ? "1" : undefined} className={e.state === "served" || e.state === "no_show" ? "text-slate-400" : ""}>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{fmtTime(e.time, lang)}</td>
                      <td className="px-4 py-3">
                        <span className="font-mono font-bold">{e.number}</span>
                        {e.walkIn && (
                          <span data-testid="walkin-badge" className="ml-2 inline-block whitespace-nowrap rounded-sm bg-brand-500 px-1.5 py-0.5 text-[0.7rem] font-bold text-white">
                            {t("stf.q.walkIn")}
                          </span>
                        )}
                        {e.arrived && e.state === "waiting" && (
                          <span data-testid="here-badge" className="ml-2 inline-block whitespace-nowrap rounded-sm bg-line-green px-1.5 py-0.5 text-[0.7rem] font-bold text-white">
                            {t("stf.q.here")}
                          </span>
                        )}
                        {e.priority && (
                          <span data-testid="priority-badge" className="ml-2 inline-block whitespace-nowrap rounded-sm bg-mari-400 px-1.5 py-0.5 text-[0.7rem] font-bold text-white" title={e.priorityBy === "customer" ? t("stf.q.byCustomer") : undefined}>
                            {t("prio.badge")}
                          </span>
                        )}
                        {e.priority && (
                          <span className="block text-xs text-slate-500">
                            {t("prio.k." + e.priority)}
                            {e.priorityBy === "customer" ? " · " + t("stf.q.byCustomer") : ""}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div>{e.citizenName}</div>
                        {e.bookedBy && <div className="text-xs text-brand-500 dark:text-sky-300" data-testid="booked-by">{t("fam.bookedBy", { name: e.bookedBy, rel: t("fam.rel." + e.relation) })}</div>}
                        <div className="text-xs text-slate-500">{pick(e.service, lang)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <QueuePill e={e} />
                      </td>
                      <td className="px-4 py-3">
                        {e.appId ? (
                          <button className="text-left" onClick={() => navigate("/staff/application?id=" + e.appId)}>
                            <span className="block font-mono text-xs text-brand-600 hover:underline dark:text-sky-300">{e.appNumber}</span>
                            {e.appStatus && <AppStatusPill status={e.appStatus} />}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {e.state === "waiting" && (
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={t("stf.q.priorityFor", { number: e.number })}
                              data-testid="priority-select"
                              value={e.priority ?? ""}
                              disabled={busy === "prio" + e.id}
                              onChange={(ev) => changePriority(e, (ev.target.value || null) as PriorityKind | null)}
                              className="max-w-[9.5rem] rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                            >
                              <option value="">{t("stf.q.noPriority")}</option>
                              {PRIORITY_KINDS.map((k) => (
                                <option key={k} value={k}>
                                  {t("prio.k." + k)}
                                </option>
                              ))}
                            </select>
                            {!mine && !paused && (
                              <button
                                data-testid="call-this"
                                disabled={!!busy}
                                onClick={() => run("call" + e.id, () => callToken(e.id, counter), t("stf.q.called", { number: e.number, counter: fmtNum(counter, lang) }))}
                                className="rounded-lg border border-brand-500 px-2.5 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:text-sky-300 dark:hover:bg-slate-800"
                              >
                                {t("stf.q.callThis")}
                              </button>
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
        </section>
      </div>
    </div>
  );
}

function QueuePill({ e }: { e: QueueEntry }) {
  const { t, lang } = useT();
  const cls =
    e.state === "called"
      ? "bg-brand-100 text-brand-700 dark:bg-brand-700/30 dark:text-sky-200"
      : e.state === "served"
        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
        : e.state === "no_show"
          ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
          : e.skipped
            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
            : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      {e.state === "called" ? t("stf.q.atCounter", { n: fmtNum(e.counter ?? 0, lang) }) : e.skipped ? t("stf.q.missed") : t("stf.q.st." + e.state)}
    </span>
  );
}

/** Stage 16: a token for someone at the counter without the app. Optional mobile number = SMS updates. */
function WalkInPanel({ services, defaultService, onMade, onClose }: { services: Service[]; defaultService: string; onMade: (s: WalkInSlip) => void; onClose: () => void }) {
  const { t, lang } = useT();
  const { fail } = useConsole();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [serviceId, setServiceId] = useState(defaultService);
  const [priority, setPriority] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [slip, setSlip] = useState<WalkInSlip | null>(null);
  const svcId = serviceId || services[0]?.id || "";

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError("");
    try {
      const s = await createWalkIn({ serviceId: svcId, name, phone: phone.trim() || undefined, priority: (priority || null) as PriorityKind | null });
      setSlip(s);
      onMade(s);
    } catch (e) {
      fail(e, setError);
    } finally {
      setBusy(false);
    }
  };
  const again = () => {
    setSlip(null);
    setName("");
    setPhone("");
    setPriority("");
  };
  // Print only the slip: the page hides everything else while this class is on.
  const print = () => {
    document.body.classList.add("print-slip");
    window.print();
    setTimeout(() => document.body.classList.remove("print-slip"), 500);
  };
  const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900";

  return (
    <section className="mt-5 rounded-2xl border-2 border-mari-400 bg-white p-5 dark:bg-slate-900" data-testid="walkin-panel">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{t("stf.wi.title")}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">{t("stf.wi.sub")}</p>
        </div>
        <button onClick={onClose} className="rounded-lg px-2 py-1 text-sm font-semibold text-brand-500 hover:bg-brand-50 dark:text-sky-300 dark:hover:bg-slate-800">
          {t("common.close")}
        </button>
      </div>
      {error && <div className="mt-3"><ErrorBanner text={error} /></div>}
      {slip ? (
        <div className="mt-4 flex flex-wrap items-start gap-5">
          <div className="walkin-slip w-64 rounded-2xl border-2 border-dashed border-mari-400 bg-mari-50 p-5 text-center text-ink" data-testid="walkin-slip">
            <p className="text-sm font-bold">{t("stf.wi.slipTitle")}</p>
            <p className="font-mono text-5xl font-extrabold tracking-tight">{slip.entry.number}</p>
            <p className="mt-1 text-sm">{pick(slip.entry.service, lang)}</p>
            {slip.entry.priority && <p className="mt-1 text-sm font-bold text-mari-700">{t("prio.k." + slip.entry.priority)}</p>}
            <p className="mt-3 text-base font-semibold">
              {t("stf.wi.ahead", { n: fmtNum(slip.peopleAhead, lang) })} · {t("stf.wi.wait", { n: fmtNum(slip.estWaitMinutes, lang) })}
            </p>
            <p className="mt-2 text-xs">{t("stf.wi.watch")}</p>
            <p className="mt-1 text-xs tabular-nums">{fmtTime(slip.entry.time, lang)}</p>
          </div>
          <div className="flex flex-col gap-2">
            {phone.trim() && <p className="text-sm font-semibold text-line-green-ink">{t("stf.wi.sms")}</p>}
            <Button onClick={print} data-testid="walkin-print">
              <Printer className="h-4 w-4" />
              {t("stf.wi.print")}
            </Button>
            <Button variant="secondary" onClick={again}>
              {t("stf.wi.new")}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">
            <span className="mb-1 block font-semibold">{t("stf.wi.name")}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} className={field} data-testid="walkin-name" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-semibold">{t("stf.wi.phone")}</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="numeric" maxLength={12} className={field} data-testid="walkin-phone" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-semibold">{t("stf.wi.service")}</span>
            <select value={svcId} onChange={(e) => setServiceId(e.target.value)} className={field} data-testid="walkin-service">
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {pick(s.name, lang)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-semibold">{t("stf.wi.priority")}</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value)} className={field} data-testid="walkin-priority">
              <option value="">{t("stf.q.noPriority")}</option>
              {PRIORITY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t("prio.k." + k)}
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2 lg:col-span-4">
            <Button type="submit" loading={busy} disabled={!svcId} data-testid="walkin-create">
              <UserPlus className="h-4 w-4" />
              {t("stf.wi.create")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
