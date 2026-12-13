import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { I18nContext, loadLang, translate, type Lang, type TFn } from "./i18n";
import { getSession } from "./api";
import { ApiError, type Session } from "./types";

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

interface AppCtx {
  session: Session | null;
  setSession: (s: Session | null) => void;
  toast: (text: string, kind?: ToastKind) => void;
  toasts: ToastItem[];
  dark: boolean;
  toggleDark: () => void;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside provider");
  return c;
}

/** Turn any thrown error into a translated message. */
export function errText(e: unknown, t: TFn): string {
  if (e instanceof ApiError) return t(e.key, e.vars);
  return t("err.unknown");
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(loadLang);
  const [session, setSession] = useState<Session | null>(() => getSession());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dark, setDark] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem("qtech.dark");
      if (v !== null) return v === "1";
    } catch {
      /* ignore */
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("qtech.dark", dark ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [dark]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem("qtech.lang", l);
    } catch {
      /* ignore */
    }
  }, []);

  const t = useCallback<TFn>((key, vars) => translate(lang, key, vars), [lang]);

  const toast = useCallback((text: string, kind: ToastKind = "info") => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { id, text, kind }]);
    setTimeout(() => setToasts((x) => x.filter((i) => i.id !== id)), 4000);
  }, []);

  const app = useMemo<AppCtx>(
    () => ({ session, setSession, toast, toasts, dark, toggleDark: () => setDark((d) => !d) }),
    [session, toast, toasts, dark],
  );
  const i18n = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);

  return (
    <I18nContext.Provider value={i18n}>
      <Ctx.Provider value={app}>{children}</Ctx.Provider>
    </I18nContext.Provider>
  );
}
