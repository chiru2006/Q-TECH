import { useEffect, useState } from "react";
import { CheckCircle2, Inbox, Info, X, XCircle } from "lucide-react";
import { useApp } from "../lib/context";
import { pick, useT } from "../lib/i18n";
import { BACKEND, clearDemoInbox, getDemoInbox } from "../lib/api";
import type { DemoMessage } from "../lib/types";

export function Toasts() {
  const { toasts } = useApp();
  return (
    <div className="print:hidden pointer-events-none fixed right-4 top-20 z-50 flex w-[min(92vw,22rem)] flex-col gap-2">
      {toasts.map((x) => (
        <div
          key={x.id}
          role="status"
          className="pointer-events-auto flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {x.kind === "success" ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
          ) : x.kind === "error" ? (
            <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
          ) : (
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-brand-500" />
          )}
          <span>{x.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Stands in for SMS/email until a real backend sends messages. */
export function DemoInbox() {
  const { t, lang } = useT();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<DemoMessage[]>([]);

  // Refresh right away when the panel opens, then keep it fresh so a new code never shows up late.
  // Offline it is free to look every half second; with the shared server, ask less often (more while open).
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const m = await getDemoInbox();
      if (alive) setMsgs(m);
    };
    load();
    const id = setInterval(load, BACKEND === "local" ? 500 : open ? 3000 : 8000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [open]);

  return (
    <div className="print:hidden fixed bottom-20 left-3 z-40 sm:left-4 md:bottom-4">
      {open && (
        <div className="mb-3 w-[min(92vw,20rem)] rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm shadow-xl dark:border-amber-900 dark:bg-slate-900">
          <div className="mb-1 flex items-center justify-between">
            <strong>{t("inbox.title")}</strong>
            <button onClick={() => setOpen(false)} aria-label={t("common.close")}>
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mb-3 text-xs text-amber-700 dark:text-amber-300">{t("inbox.demoOnly")}</p>
          <a
            href={(import.meta.env.BASE_URL || "/") + "demo-documents/"}
            target="_blank"
            rel="noopener"
            className="mb-3 block rounded-xl bg-white p-3 text-sm font-medium text-brand-700 underline dark:bg-slate-800 dark:text-sky-300"
            data-testid="demo-docs-link"
          >
            {t("inbox.demoDocs")}
          </a>
          {msgs.length === 0 ? (
            <p className="text-slate-500">{t("inbox.empty")}</p>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-auto">
              {msgs.map((m) => (
                <li key={m.id} className="rounded-xl bg-white p-3 dark:bg-slate-800">
                  <div className="text-xs text-slate-500">{m.to}</div>
                  {m.code ? (
                    <div className="font-mono text-lg font-bold tracking-widest">{m.code}</div>
                  ) : (
                    <div className="text-sm" data-testid="inbox-notice">
                      {m.text ? pick(m.text, lang) : ""}
                    </div>
                  )}
                  {m.sms && (
                    <div className="mt-1 inline-block rounded-full bg-line-green-soft px-2 py-0.5 text-xs font-semibold text-line-green-ink" data-testid="inbox-sms">
                      {t("inbox.sms", { phone: m.sms })}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {msgs.length > 0 && (
            <button
              onClick={async () => {
                await clearDemoInbox();
                setMsgs([]);
              }}
              className="mt-3 text-xs font-medium text-brand-600 underline"
            >
              {t("inbox.clear")}
            </button>
          )}
        </div>
      )}
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={t("inbox.toggle")}
        className="relative flex items-center gap-2 rounded-full bg-amber-500 p-3 text-sm font-semibold text-white shadow-lg hover:bg-amber-600 sm:px-4 sm:py-2.5"
      >
        <Inbox className="h-4 w-4" />
        <span className="hidden sm:inline">{t("inbox.toggle")}</span>
        {msgs.length > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs">
            {msgs.length}
          </span>
        )}
      </button>
    </div>
  );
}
