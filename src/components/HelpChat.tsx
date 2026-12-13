import { useEffect, useRef, useState } from "react";
import { MessageCircleQuestion, Send, X } from "lucide-react";
import { useT, translate, pick, type Lang } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtNum, fmtTime } from "../lib/format";
import { getMyToken, listMyApplications, listServices } from "../lib/api";
import { navigate } from "../lib/router";
import { classify, detectLang, findServices } from "../lib/assistant";
import type { Service } from "../lib/types";

interface Msg {
  from: "me" | "bot";
  text: string;
  list?: string[];
  actions?: { label: string; to: string }[];
  chips?: string[];
}

const CHIPS = ["ai.chip.docs", "ai.chip.token", "ai.chip.app", "ai.chip.book", "ai.chip.prio"];

/** Stage 20: "Ask Q-Tech". Answers about documents, the person's token and applications, booking and more. */
export function HelpChat() {
  const { t, lang } = useT();
  const { session } = useApp();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const services = useRef<Service[] | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && msgs.length === 0) setMsgs([{ from: "bot", text: t("ai.hello"), chips: CHIPS.map((k) => t(k)) }]);
  }, [open, msgs.length, t]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs]);

  const answer = async (text: string): Promise<Msg> => {
    const L: Lang = detectLang(text, lang);
    const tr = (k: string, v?: Record<string, string | number>) => translate(L, k, v);
    const chips = CHIPS.map((k) => tr(k));
    if (!services.current) services.current = await listServices().catch(() => []);
    const { intent } = classify(text);
    let bankHint: string | undefined;
    if (session) bankHint = (await getMyToken().catch(() => null))?.bankId;
    const svc = findServices(text, services.current, bankHint);
    const needLogin = (): Msg => ({ from: "bot", text: tr("ai.signIn"), actions: [{ label: tr("ai.act.login"), to: "/login" }] });

    if ((intent === "docs" || (!intent && svc.length)) && svc.length) {
      const s = svc[0];
      const others = svc.slice(1, 4).map((x) => x.bankId.toUpperCase());
      const list = s.documents.map((d) => {
        const opt = d.mandatory ? "" : " " + tr("ai.optional");
        const grp = d.group ? " " + tr("ai.anyOne", { g: pick(d.group.label, L) }) : "";
        return pick(d.name, L) + grp + opt;
      });
      return {
        from: "bot",
        text: tr("ai.docs", { service: pick(s.name, L), bank: s.bankId.toUpperCase() }) + (others.length ? " " + tr("ai.otherBanks", { banks: others.join(", ") }) : ""),
        list,
        actions: [
          { label: tr("ai.act.check"), to: "/documents?service=" + s.id },
          { label: tr("ai.act.book"), to: "/book?service=" + s.id },
        ],
      };
    }
    if (intent === "fee") {
      if (!svc.length) return { from: "bot", text: tr("ai.feeWhich"), chips };
      const s = svc[0];
      return {
        from: "bot",
        text: s.fee ? tr("ai.fee", { service: pick(s.name, L), fee: fmtNum(s.fee, L), days: fmtNum(s.processingDays, L) }) : tr("ai.feeFree", { service: pick(s.name, L), days: fmtNum(s.processingDays, L) }),
        actions: [{ label: tr("ai.act.book"), to: "/book?service=" + s.id }],
      };
    }
    if (intent === "docs") return { from: "bot", text: tr("ai.docsWhich"), chips };
    if (intent === "token") {
      if (!session) return needLogin();
      const tk = await getMyToken().catch(() => null);
      if (!tk) return { from: "bot", text: tr("ai.noToken"), actions: [{ label: tr("ai.act.book"), to: "/book" }] };
      if (tk.called) return { from: "bot", text: tr("ai.called", { number: tk.number, counter: fmtNum(tk.called.counter, L) }) };
      return {
        from: "bot",
        text: tr("ai.token", { number: tk.number, ahead: fmtNum(tk.peopleAhead, L), wait: fmtNum(tk.estWaitMinutes, L), branch: pick(tk.branch, L), time: fmtTime(tk.time, L) }),
        actions: [{ label: tr("ai.act.token"), to: "/dashboard" }],
      };
    }
    if (intent === "app") {
      if (!session) return needLogin();
      const apps = (await listMyApplications().catch(() => [])).filter((a) => a.status !== "draft").slice(0, 3);
      if (!apps.length) return { from: "bot", text: tr("ai.noApp"), actions: [{ label: tr("ai.act.apply"), to: "/services" }] };
      return {
        from: "bot",
        text: tr("ai.apps"),
        list: apps.map((a) => `${a.number ?? ""} · ${pick(a.serviceName, L)}: ${tr("ast." + a.status)}`),
        actions: [{ label: tr("ai.act.apps"), to: "/applications" }],
      };
    }
    const simple: Record<string, { text: string; to?: string; act?: string }> = {
      book: { text: "ai.book", to: svc.length ? "/book?service=" + svc[0].id : "/book", act: "ai.act.book" },
      move: { text: "ai.move", to: "/dashboard", act: "ai.act.token" },
      priority: { text: "ai.priority", to: "/priority", act: "ai.act.prio" },
      aadhaar: { text: "ai.aadhaar" },
      hours: { text: "ai.hours", to: "/book", act: "ai.act.book" },
      complaint: { text: "ai.complaint", to: "/dashboard", act: "ai.act.token" },
      checkin: { text: "ai.checkin" },
      family: { text: "ai.family", to: "/book", act: "ai.act.book" },
      thanks: { text: "ai.thanks" },
      greet: { text: "ai.hello" },
    };
    const s = intent ? simple[intent] : undefined;
    if (s) return { from: "bot", text: tr(s.text), ...(s.to ? { actions: [{ label: tr(s.act!), to: s.to }] } : {}), ...(intent === "greet" ? { chips } : {}) };
    return { from: "bot", text: tr("ai.fallback"), chips };
  };

  const send = async (text: string) => {
    const v = text.trim();
    if (!v || busy) return;
    setQ("");
    setMsgs((m) => [...m, { from: "me", text: v }]);
    setBusy(true);
    const r = await answer(v);
    setMsgs((m) => [...m, r]);
    setBusy(false);
  };

  return (
    <div className="print:hidden">
      {!open && (
        <button
          onClick={() => setOpen(true)}
          data-testid="ai-open"
          className="fixed bottom-20 right-4 z-40 flex items-center gap-2 rounded-full bg-brand-500 px-4 py-3 font-bold text-white shadow-lg hover:bg-brand-600 md:bottom-6"
        >
          <MessageCircleQuestion className="h-5 w-5" />
          {t("ai.open")}
        </button>
      )}
      {open && (
        <section
          role="dialog"
          aria-label={t("ai.title")}
          data-testid="ai-panel"
          className="fixed bottom-20 right-3 z-50 flex max-h-[75vh] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-rule bg-white shadow-lg dark:border-slate-700 dark:bg-[#111c30] md:bottom-6"
        >
          <header className="jaali flex items-center justify-between gap-2 px-4 py-3 text-white">
            <div>
              <p className="font-bold">{t("ai.title")}</p>
              <p className="text-xs text-slate-200">{t("ai.sub")}</p>
            </div>
            <button onClick={() => setOpen(false)} aria-label={t("common.close")} className="rounded-full p-1.5 hover:bg-white/15">
              <X className="h-5 w-5" />
            </button>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
            {msgs.map((m, i) => (
              <div key={i} className={m.from === "me" ? "flex justify-end" : ""}>
                <div
                  data-testid={m.from === "bot" ? "ai-bot" : "ai-me"}
                  className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm ${m.from === "me" ? "bg-brand-500 text-white" : "bg-[#f5f6f8] text-ink dark:bg-slate-800 dark:text-slate-100"}`}
                >
                  <p className="whitespace-pre-line">{m.text}</p>
                  {m.list && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                      {m.list.map((x, j) => <li key={j}>{x}</li>)}
                    </ul>
                  )}
                  {m.actions && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.actions.map((a) => (
                        <button key={a.to + a.label} onClick={() => { navigate(a.to); setOpen(false); }}
                          className="rounded-full bg-mari-400 px-3 py-1 text-xs font-bold text-brand-500 hover:bg-mari-500">
                          {a.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.chips && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.chips.map((c) => (
                        <button key={c} onClick={() => send(c)} data-testid="ai-chip"
                          className="rounded-full border border-brand-200 bg-white px-3 py-1 text-xs font-semibold text-brand-500 hover:border-brand-500 dark:bg-slate-900 dark:text-sky-300">
                          {c}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && <p className="text-xs text-slate-500">{t("ai.thinking")}</p>}
            <div ref={end} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(q); }} className="flex gap-2 border-t border-rule p-2 dark:border-slate-700">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("ai.placeholder")} aria-label={t("ai.placeholder")} maxLength={200}
              data-testid="ai-input" className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" />
            <button type="submit" aria-label={t("ai.send")} disabled={busy || !q.trim()} className="rounded-xl bg-brand-500 px-3 text-white disabled:opacity-50">
              <Send className="h-4 w-4" />
            </button>
          </form>
          <p className="px-3 pb-2 text-[0.7rem] text-slate-500">{t("ai.note")}</p>
        </section>
      )}
    </div>
  );
}
