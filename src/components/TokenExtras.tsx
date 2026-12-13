import { useEffect, useState } from "react";
import { CheckSquare, Route, Square } from "lucide-react";
import { useT, pick } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { getAvailableSlots, getBranchWaits, getService, listMyApplications, rescheduleBooking } from "../lib/api";
import { fmtNum, fmtTime, todayStr } from "../lib/format";
import type { BranchWait, RequiredDoc, Token } from "../lib/types";
import { Button } from "./ui";

const BRING_KEY = (id: string) => "qtech.bring." + id;

function loadTicks(id: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(BRING_KEY(id)) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** One row of the checklist: a single document, or an "any one of" group. */
interface Row {
  id: string;
  label: string;
  sub?: string;
  optional: boolean;
  uploaded: boolean;
}

/** Stage 20: what to bring for this visit. Ticks are kept on this phone for this booking. */
export function DocChecklist({ token }: { token: Token }) {
  const { t, lang } = useT();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ticks, setTicks] = useState<string[]>(() => loadTicks(token.id));

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const svc = await getService(token.serviceId);
        const apps = await listMyApplications().catch(() => []);
        const uploaded = new Set<string>();
        for (const a of apps) if (a.serviceId === token.serviceId) for (const k of Object.keys(a.files || {})) uploaded.add(k);
        const out: Row[] = [];
        const groups = new Map<string, RequiredDoc[]>();
        for (const d of svc.documents) {
          if (d.group) {
            const g = groups.get(d.group.id);
            if (g) g.push(d);
            else {
              groups.set(d.group.id, [d]);
              out.push({ id: "g:" + d.group.id, label: pick(d.group.label, lang), optional: !d.mandatory, uploaded: false });
            }
          } else {
            out.push({ id: d.id, label: pick(d.name, lang), optional: !d.mandatory, uploaded: uploaded.has(d.id) });
          }
        }
        for (const r of out) {
          if (!r.id.startsWith("g:")) continue;
          const g = groups.get(r.id.slice(2))!;
          r.sub = t("bring.anyOne", { g: g.map((d) => pick(d.name, lang)).join(", ") });
          r.uploaded = g.some((d) => uploaded.has(d.id));
          r.optional = g.every((d) => !d.mandatory);
        }
        if (alive) setRows(out);
      } catch {
        if (alive) setRows([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [token.serviceId, lang, t]);

  if (!rows || rows.length === 0) return null;
  const toggle = (id: string) => {
    const next = ticks.includes(id) ? ticks.filter((x) => x !== id) : [...ticks, id];
    setTicks(next);
    try {
      localStorage.setItem(BRING_KEY(token.id), JSON.stringify(next));
    } catch {
      /* private mode: ticks last for this visit only */
    }
  };
  const needed = rows.filter((r) => !r.optional);
  const done = needed.filter((r) => ticks.includes(r.id)).length;

  return (
    <section className="rounded-2xl border border-rule p-4 dark:border-slate-700" data-testid="bring-list">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold">{t("bring.title")}</p>
        <p className="text-xs font-semibold text-line-green-ink dark:text-emerald-300" data-testid="bring-progress">
          {t("bring.progress", { done: fmtNum(done, lang), total: fmtNum(needed.length, lang) })}
        </p>
      </div>
      <ul className="mt-2 space-y-1">
        {rows.map((r) => {
          const on = ticks.includes(r.id);
          return (
            <li key={r.id}>
              <button
                onClick={() => toggle(r.id)}
                aria-pressed={on}
                data-testid="bring-item"
                className="flex w-full items-start gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {on ? <CheckSquare className="mt-0.5 h-5 w-5 shrink-0 text-line-green" /> : <Square className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />}
                <span className="min-w-0">
                  <span className={`block font-medium ${on ? "text-slate-500 line-through" : ""}`}>
                    {r.label}
                    {r.optional && <span className="ml-1.5 text-xs font-normal text-slate-500">({t("bring.optional")})</span>}
                  </span>
                  {r.sub && <span className="block text-xs text-slate-600 dark:text-slate-400">{r.sub}</span>}
                  {r.uploaded && <span className="block text-xs text-line-blue-ink dark:text-sky-300">{t("bring.uploaded")}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{t("bring.originals")}</p>
    </section>
  );
}

/** Stage 20: if another branch of the same bank has a much shorter wait right now, offer to move there today. */
export function BranchSuggest({ token, onDone }: { token: Token; onDone: () => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const [waits, setWaits] = useState<BranchWait[] | null>(null);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [busy, setBusy] = useState("");
  const today = todayStr();
  const eligible = token.date === today && !token.called && !token.skipped;

  useEffect(() => {
    if (!eligible) return;
    let alive = true;
    getBranchWaits(token.serviceId)
      .then((w) => alive && setWaits(w))
      .catch(() => alive && setWaits([]));
    return () => {
      alive = false;
    };
  }, [eligible, token.serviceId, token.branchId, token.peopleAhead]);

  if (!eligible || !waits) return null;
  const mine = token.estWaitMinutes;
  const best = waits
    .filter((w) => w.branchId !== token.branchId && w.estWaitMinutes <= mine - 15)
    .sort((a, b) => a.estWaitMinutes - b.estWaitMinutes)[0];
  if (!best) return null;

  const open = async () => {
    setSlots(null);
    setBusy("open");
    try {
      const s = await getAvailableSlots(token.serviceId, today, best.branchId);
      setSlots(s.filter((x) => x.state === "free").slice(0, 6).map((x) => x.time));
    } catch {
      setSlots([]);
    }
    setBusy("");
  };
  const move = async (time: string) => {
    setBusy(time);
    try {
      const tk = await rescheduleBooking({ date: today, time, branchId: best.branchId });
      toast(t("bw.moved", { branch: pick(best.name, lang), number: tk.number }), "success");
      onDone();
    } catch (e) {
      toast(errText(e, t), "error");
      setBusy("");
    }
  };

  return (
    <section className="rounded-2xl border-2 border-line-green/40 bg-line-green-soft p-4 dark:border-emerald-800 dark:bg-slate-800" data-testid="branch-suggest">
      <p className="flex items-center gap-2 font-bold text-line-green-ink dark:text-emerald-300">
        <Route className="h-5 w-5" />
        {t("bw.title")}
      </p>
      <p className="mt-1 text-sm">
        {best.estWaitMinutes === 0
          ? t("bw.offerNow", { branch: pick(best.name, lang), mine: fmtNum(mine, lang) })
          : t("bw.offer", { branch: pick(best.name, lang), wait: fmtNum(best.estWaitMinutes, lang), mine: fmtNum(mine, lang) })}
      </p>
      <ul className="mt-2 space-y-0.5 text-xs text-slate-700 dark:text-slate-300" aria-label={t("bw.compare")}>
        {waits.map((w) => (
          <li key={w.branchId} className={w.branchId === token.branchId ? "font-semibold" : ""}>
            {/* your own branch shows your own wait; the others show the wait for someone joining now */}
            {pick(w.name, lang)}: {t("bw.min", { n: fmtNum(w.branchId === token.branchId ? mine : w.estWaitMinutes, lang) })}, {t("bw.waiting", { n: fmtNum(w.waiting, lang) })}
          </li>
        ))}
      </ul>
      {slots === null ? (
        <Button onClick={open} loading={busy === "open"} className="mt-3 !py-2" data-testid="bw-move">
          {t("bw.move")}
        </Button>
      ) : slots.length === 0 ? (
        <p className="mt-3 text-sm text-slate-700">{t("bw.none")}</p>
      ) : (
        <div className="mt-3">
          <p className="text-sm font-semibold">{t("bw.pick", { branch: pick(best.name, lang) })}</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {slots.map((s) => (
              <button
                key={s}
                onClick={() => move(s)}
                disabled={!!busy}
                data-testid="bw-slot"
                className="rounded-xl border-2 border-rule bg-white px-3 py-2 font-bold hover:border-mari-400 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
              >
                {fmtTime(s, lang)}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
