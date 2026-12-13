import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { EyeOff, FileLock2, History, Lock, ShieldCheck, UserCheck } from "lucide-react";
import { useT } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { getConsent, giveConsent } from "../lib/api";
import { Button } from "./ui";

// Whether this customer has already agreed, so the notice is asked for only once per sign-in.
const agreed = new Map<string, boolean>();

const POINTS: [typeof Lock, string][] = [
  [UserCheck, "priv.p.who"],
  [Lock, "priv.p.lock"],
  [EyeOff, "priv.p.aadhaar"],
  [History, "priv.p.log"],
  [FileLock2, "priv.p.use"],
];

function Points({ compact }: { compact?: boolean }) {
  const { t } = useT();
  return (
    <ul className={compact ? "space-y-1.5" : "space-y-3"}>
      {POINTS.map(([Icon, k]) => (
        <li key={k} className="flex gap-2.5 text-sm">
          <Icon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{t(k)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Shown above the upload cards: how the documents are protected. */
export function PrivacyPanel() {
  const { t } = useT();
  return (
    <details className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100" data-testid="privacy-panel">
      <summary className="flex cursor-pointer items-center gap-2 font-semibold">
        <ShieldCheck className="h-5 w-5 shrink-0" />
        {t("priv.panelTitle")}
      </summary>
      <div className="mt-3">
        <Points compact />
      </div>
    </details>
  );
}

/**
 * Asks for the privacy notice before the first upload. `ensure()` resolves true once the customer
 * has agreed (now or earlier), false if they chose "Not now".
 */
export function useConsentGate(): { ensure: () => Promise<boolean>; dialog: ReactNode } {
  const { session } = useApp();
  const uid = session?.user.id ?? "";
  const [open, setOpen] = useState(false);
  const waiting = useRef<((ok: boolean) => void) | null>(null);

  const ensure = useCallback(async () => {
    if (agreed.get(uid)) return true;
    try {
      if (await getConsent()) {
        agreed.set(uid, true);
        return true;
      }
    } catch {
      // Could not ask: show the notice; agreeing will tell.
    }
    setOpen(true);
    return new Promise<boolean>((res) => (waiting.current = res));
  }, [uid]);

  const done = (ok: boolean) => {
    if (ok) agreed.set(uid, true);
    setOpen(false);
    waiting.current?.(ok);
    waiting.current = null;
  };

  return { ensure, dialog: open ? <ConsentDialog onDone={done} /> : null };
}

function ConsentDialog({ onDone }: { onDone: (ok: boolean) => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onDone(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onDone]);

  const agree = async () => {
    setBusy(true);
    setError("");
    try {
      await giveConsent();
      onDone(true);
    } catch (e) {
      setError(errText(e, t));
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="consent-title" data-testid="consent">
      <div className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900 sm:p-6">
        <div className="mb-3 flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <h2 id="consent-title" className="text-lg font-bold">
            {t("priv.title")}
          </h2>
        </div>
        <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">{t("priv.intro")}</p>
        <Points />
        <p className="mt-4 text-xs text-slate-500">{t("priv.law")}</p>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => onDone(false)} data-testid="consent-no">
            {t("priv.notNow")}
          </Button>
          <Button autoFocus loading={busy} onClick={agree} data-testid="consent-yes">
            {t("priv.agree")}
          </Button>
        </div>
      </div>
    </div>
  );
}
