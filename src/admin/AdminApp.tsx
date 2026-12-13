import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BarChart3, History, Landmark, LayoutList, LogOut, Moon, ShieldCheck, Sun, Timer, Users, type LucideIcon, MessageSquareWarning } from "lucide-react";
import { LANGS, useT, type Lang } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { navigate, useRoute } from "../lib/router";
import { adminLogout, getAdminSession, selectConsole } from "../lib/api";
import { ApiError, type StaffSession } from "../lib/types";
import { AdminLogin } from "./AdminLogin";
import { ServicesList } from "./ServicesList";
import { ServiceEditor } from "./ServiceEditor";
import { AuditLog } from "./AuditLog";
import { StaffAccounts } from "./StaffAccounts";
import { BanksPage } from "./BanksPage";
import { Reports } from "../staff/Reports";
import { FeedbackPage } from "../staff/Feedback";
import { ScopeLabel } from "../components/BankPicker";
import { LogoMark } from "../components/Brand";
import { Button } from "../components/ui";
import { fmtStamp } from "../lib/format";

/** Shared by the admin console (#/admin) and the staff console (#/staff). */
interface ConsoleCtx {
  session: StaffSession;
  /** "/admin" or "/staff": where this console's pages live. */
  base: string;
  /** Call from every catch: a 401 (signed out / idle timeout / disabled) sends you back to sign-in. */
  fail: (e: unknown, setError?: (s: string) => void) => void;
}
const Ctx = createContext<ConsoleCtx | null>(null);
export const ConsoleProvider = Ctx.Provider;
export function useConsole(): ConsoleCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useConsole outside a console");
  return c;
}
export const useAdmin = useConsole;

/** Session handling shared by both consoles: idle check every 20 s, and 401 -> sign-in. */
export function useConsoleSession(get: () => StaffSession | null, base: string) {
  const { t } = useT();
  const { toast } = useApp();
  const [session, setSession] = useState<StaffSession | null>(() => get());

  useEffect(() => {
    if (!session) return;
    const id = setInterval(() => {
      if (!get()) {
        setSession(null);
        toast(t("err.session_expired"), "info");
      }
    }, 20000);
    return () => clearInterval(id);
  }, [session, t, toast, get]);

  const fail = useCallback(
    (e: unknown, setError?: (s: string) => void) => {
      if (e instanceof ApiError && e.code === 401) {
        setSession(null);
        toast(errText(e, t), "info");
        navigate(base);
        return;
      }
      if (setError) setError(errText(e, t));
      else toast(errText(e, t), "error");
    },
    [t, toast, base],
  );
  const ctx = useMemo(() => (session ? { session, fail, base } : null), [session, fail, base]);
  return { session, setSession, ctx };
}

export function AdminApp() {
  selectConsole("admin"); // this tab acts as the admin console
  const { t } = useT();
  const { toast } = useApp();
  const { path } = useRoute();
  const { setSession, ctx } = useConsoleSession(getAdminSession, "/admin");

  if (!ctx)
    return (
      <AdminLogin
        kind="admin"
        onSignedIn={(s) => {
          setSession(s);
          navigate("/admin/services");
        }}
      />
    );

  let page: ReactNode;
  if (path === "/admin/audit") page = <AuditLog />;
  else if (path === "/admin/banks") page = <BanksPage />;
  else if (path === "/admin/reports") page = <Reports />;
  else if (path === "/admin/feedback") page = <FeedbackPage />;
  else if (path === "/admin/staff") page = <StaffAccounts />;
  else if (path === "/admin/service") page = <ServiceEditor />;
  else page = <ServicesList />;

  const items: NavItem[] = [
    { to: "/admin/banks", label: t("bank.nav"), icon: Landmark, on: path === "/admin/banks" },
    { to: "/admin/services", label: t("adm.nav.services"), icon: LayoutList, on: path === "/admin/services" || path === "/admin/service" || path === "/admin" },
    { to: "/admin/staff", label: t("stf.nav.accounts"), icon: Users, on: path === "/admin/staff" },
    { to: "/admin/reports", label: t("rep.nav"), icon: BarChart3, on: path === "/admin/reports" },
    { to: "/admin/feedback", label: t("fb.navAdmin"), icon: MessageSquareWarning, on: path === "/admin/feedback" },
    { to: "/admin/audit", label: t("adm.nav.audit"), icon: History, on: path === "/admin/audit" },
  ];

  return (
    <ConsoleProvider value={ctx}>
      <ConsoleLayout
        brand={t("adm.brand")}
        items={items}
        onLogout={async () => {
          await adminLogout();
          setSession(null);
          toast(t("adm.signedOut"), "info");
          navigate("/admin");
        }}
      >
        {page}
      </ConsoleLayout>
    </ConsoleProvider>
  );
}

export function LangSelect({ className = "" }: { className?: string }) {
  const { t, lang, setLang } = useT();
  return (
    <select
      aria-label={t("lang.label")}
      value={lang}
      onChange={(e) => setLang(e.target.value as Lang)}
      className={`rounded-lg border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-slate-100 ${className}`}
    >
      {LANGS.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
}

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  on: boolean;
  badge?: number;
}

export function ConsoleLayout({
  brand,
  items,
  children,
  onLogout,
}: {
  brand: string;
  items: NavItem[];
  children: ReactNode;
  onLogout: () => void;
}) {
  const { t, lang } = useT();
  const { dark, toggleDark } = useApp();
  const { session } = useConsole();
  const idle = useIdleSignOut(onLogout);
  const navBtn = (i: NavItem, side: boolean) => (
    <button
      key={i.to}
      onClick={() => navigate(i.to)}
      aria-current={i.on ? "page" : undefined}
      className={
        side
          ? `flex w-full items-center gap-3 border-l-4 px-4 py-2.5 text-left text-sm font-medium ${
              i.on ? "border-mari-400 bg-white/10 text-white" : "border-transparent text-slate-300 hover:bg-white/5 hover:text-white"
            }`
          : `flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium ${
              i.on ? "border-mari-400 text-white" : "border-transparent text-slate-400 hover:text-slate-200"
            }`
      }
    >
      <i.icon className="h-4 w-4 shrink-0" />
      <span className={side ? "flex-1" : ""}>{i.label}</span>
      {!!i.badge && (
        <span className="rounded-full bg-mari-400 px-1.5 text-xs font-bold text-slate-950" data-testid={side ? "nav-badge" : undefined}>
          {i.badge}
        </span>
      )}
    </button>
  );

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 lg:flex" data-testid="console">
      {/* Side menu (wide screens), like office software. */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col jaali text-slate-200 lg:flex" data-testid="console-side">
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-4">
          <LogoMark className="h-10 w-10 shrink-0" />
          <div className="min-w-0">
            <div className="serif text-lg font-bold leading-none text-white">Q-Tech</div>
            <div className="mt-1 truncate text-xs text-slate-300">{brand}</div>
          </div>
        </div>
        <div className="border-b border-white/10 px-4 py-3 text-xs">
          <div className="text-slate-400">{t("con.workingFor")}</div>
          <div className="mt-0.5 font-semibold text-white">
            <ScopeLabel bankId={session.user.bankId} branchId={session.user.branchId} />
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto py-3" aria-label={brand}>
          {items.map((i) => navBtn(i, true))}
        </nav>
        <div className="border-t border-white/10 px-4 py-3 text-[11px] leading-snug text-slate-400">
          <p className="flex items-center gap-1.5 font-semibold text-amber-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("adm.restricted")}
          </p>
          <p className="mt-1">{t("con.recorded")}</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 bg-slate-900 text-slate-100 shadow lg:bg-white lg:text-slate-800 lg:dark:bg-slate-900 lg:dark:text-slate-100">
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5 lg:hidden">
              <LogoMark className="h-8 w-8 shrink-0" />
              <span className="truncate font-bold">{brand}</span>
            </div>
            <div className="hidden min-w-0 items-center gap-4 text-xs text-slate-500 dark:text-slate-400 lg:flex">
              <span data-testid="last-login">
                {t("con.lastLogin")}{" "}
                <b className="font-semibold text-slate-700 dark:text-slate-200">
                  {session.lastLoginAt ? fmtStamp(session.lastLoginAt, lang) : t("con.firstLogin")}
                </b>
              </span>
              <span className="flex items-center gap-1" data-testid="session-left" title={t("con.sessionHint")}>
                <Timer className="h-3.5 w-3.5" />
                {t("con.sessionLeft", { time: mmss(idle.left) })}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <LangSelect className="hidden sm:block lg:border-slate-300 lg:bg-white lg:text-slate-800 lg:dark:border-slate-600 lg:dark:bg-slate-800 lg:dark:text-slate-100" />
              <button onClick={toggleDark} aria-label={t("theme.toggle")} className="rounded-lg p-2 text-slate-300 hover:bg-slate-800 lg:text-slate-500 lg:hover:bg-slate-100 lg:dark:hover:bg-slate-800">
                {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <div className="hidden items-center gap-2 border-l border-slate-700 pl-3 text-right text-xs leading-tight sm:flex lg:border-slate-200 lg:dark:border-slate-700" data-testid="admin-who">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-500 text-sm font-bold text-white" aria-hidden>
                  {session.user.name.trim().charAt(0).toUpperCase()}
                </span>
                <span>
                  <span className="block font-semibold">{session.user.name}</span>
                  <span className="block text-slate-400 lg:text-slate-500">
                    {t("adm.role." + session.user.role)} · <ScopeLabel bankId={session.user.bankId} branchId={session.user.branchId} />
                  </span>
                </span>
              </div>
              <button onClick={onLogout} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 lg:text-slate-700 lg:hover:bg-slate-100 lg:dark:text-slate-200 lg:dark:hover:bg-slate-800">
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">{t("adm.logout")}</span>
              </button>
            </div>
          </div>
          {/* Narrow screens: the menu sits under the bar. */}
          <nav className="flex gap-1 overflow-x-auto px-4 sm:px-6 lg:hidden" aria-label={brand}>
            {items.map((i) => navBtn(i, false))}
            <LangSelect className="my-1.5 ml-auto sm:hidden" />
          </nav>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">{children}</main>
        <footer className="border-t border-slate-200 px-4 py-3 text-center text-[11px] text-slate-500 dark:border-slate-800 sm:px-6">
          {t("con.footer")}
        </footer>
      </div>
      {idle.warn && <IdleWarning left={idle.left} onStay={idle.stay} onLeave={onLogout} />}
    </div>
  );
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Signed out after 15 minutes without anyone touching the console (a test may only shorten this). */
const IDLE_MS = 15 * 60 * 1000;
const WARN_MS = 60 * 1000;
function idleLimit(): number {
  try {
    const v = Number(localStorage.getItem("qtech.idleMs"));
    return v > 0 && v < IDLE_MS ? v : IDLE_MS;
  } catch {
    return IDLE_MS;
  }
}

function useIdleSignOut(onLogout: () => void) {
  const { t } = useT();
  const { toast } = useApp();
  const limit = useMemo(idleLimit, []);
  const [last, setLast] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const warn = limit - (now - last) <= Math.min(WARN_MS, limit / 2);
  useEffect(() => {
    // Any real use of the console counts; the background refresh of lists does not.
    let lastSet = 0;
    const touch = () => {
      if (warn) return; // once the warning shows, only "Stay signed in" keeps the session
      const n = Date.now();
      if (n - lastSet > 1000) {
        lastSet = n;
        setLast(n);
      }
    };
    const evs = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    return () => evs.forEach((e) => window.removeEventListener(e, touch));
  }, [warn]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = limit - (now - last);
  useEffect(() => {
    if (left <= 0) {
      toast(t("con.idleOut", { min: Math.round(limit / 60000) || 1 }), "info");
      onLogout();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left <= 0]);
  return { left, warn, stay: () => setLast(Date.now()) };
}

function IdleWarning({ left, onStay, onLeave }: { left: number; onStay: () => void; onLeave: () => void }) {
  const { t } = useT();
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" role="alertdialog" aria-modal="true" aria-labelledby="idle-title" data-testid="idle-warning">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl dark:bg-slate-900">
        <Timer className="mx-auto h-10 w-10 text-amber-500" />
        <h2 id="idle-title" className="mt-2 text-lg font-bold">
          {t("con.idleTitle")}
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("con.idleText", { time: mmss(left) })}</p>
        <div className="mt-5 flex justify-center gap-2">
          <Button variant="ghost" onClick={onLeave}>
            {t("adm.logout")}
          </Button>
          <Button autoFocus onClick={onStay} data-testid="idle-stay">
            {t("con.idleStay")}
          </Button>
        </div>
      </div>
    </div>
  );
}
