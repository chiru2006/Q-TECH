import { Download, FileStack, Globe, Home, LayoutGrid, LogOut, Menu, Moon, Sun, UserRound, WifiOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { LANGS, useT, type Lang } from "../lib/i18n";
import { useApp } from "../lib/context";
import { logout } from "../lib/api";
import { navigate, useRoute } from "../lib/router";
import { useOnline, usePwaInstall } from "../lib/usePwa";
import { Button } from "./ui";
import { LogoMark } from "./Brand";

type Size = "s" | "m" | "l";
/** Text size from the top bar, remembered on this device. */
function useTextSize(): [Size, (s: Size) => void] {
  const [size, setSize] = useState<Size>(() => {
    try {
      const v = localStorage.getItem("qtech.textSize");
      return v === "s" || v === "l" ? v : "m";
    } catch {
      return "m";
    }
  });
  useEffect(() => {
    if (size === "m") delete document.documentElement.dataset.size;
    else document.documentElement.dataset.size = size;
    try {
      localStorage.setItem("qtech.textSize", size);
    } catch {
      /* private window: the size still applies for this visit */
    }
  }, [size]);
  return [size, setSize];
}

export function Navbar() {
  const { t, lang, setLang } = useT();
  const { session, setSession, toast, dark, toggleDark } = useApp();
  const { path } = useRoute();
  const [open, setOpen] = useState(false);
  const pwa = usePwaInstall();
  const install = async () => {
    setOpen(false);
    if (await pwa.install()) toast(t("pwa.installed"), "success");
  };

  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  const doLogout = async () => {
    await logout();
    setSession(null);
    toast(t("toast.loggedOut"), "info");
    go("/");
  };

  const links = [
    { to: "/", label: t("tab.home"), on: path === "/" },
    { to: "/services", label: t("nav.services"), on: path === "/services" || path === "/apply" },
    { to: "/documents", label: t("hero.check"), on: path === "/documents" },
    { to: "/book", label: t("hero.book"), on: path === "/book" },
    { to: "/priority", label: t("nav.priority"), on: path === "/priority" },
    { to: "/track", label: t("nav.track"), on: path === "/track" },
    { to: "/#how", label: t("nav.how"), on: false },
    ...(session ? [{ to: "/applications", label: t("app.myApps"), on: path === "/applications" || path === "/application" }] : []),
  ];

  return (
    <header className="print:hidden">
      <div className="tricolour" aria-hidden="true" />
      <UtilityBar />

      {/* Name of the site and the account. */}
      <div className="border-b border-rule bg-white dark:border-slate-700 dark:bg-[#0c1424]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4">
          <button onClick={() => go("/")} className="flex items-center gap-3 text-left">
            <LogoMark className="h-11 w-11 shrink-0" />
            <span>
              <span className="block text-2xl font-extrabold leading-none text-ink dark:text-white">Q-Tech</span>
              <span className="mt-1 hidden text-sm text-slate-600 dark:text-slate-300 sm:block">{t("brand.tagline")}</span>
            </span>
          </button>
          <div className="flex items-center gap-2">
            {pwa.canInstall && (
              <Button variant="ghost" className="hidden !px-3 lg:inline-flex" onClick={install} data-testid="install-app">
                <Download className="h-4 w-4" />
                {t("pwa.install")}
              </Button>
            )}
            {!session ? null : (
              <div className="hidden items-center gap-2 sm:flex">
                <Button variant="secondary" onClick={() => go("/dashboard")}>
                  {t("nav.dashboard")}
                </Button>
                <button
                  onClick={doLogout}
                  aria-label={t("nav.logout")}
                  title={t("nav.logout")}
                  className="rounded-full p-2.5 text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-5 w-5" />
                </button>
              </div>
            )}
            <button className={`${session ? "" : "!hidden "}rounded-xl border-2 border-brand-200 p-2 text-brand-500 dark:border-sky-300 dark:text-sky-300 md:hidden`} onClick={() => setOpen((o) => !o)} aria-label={t("nav.menu")} aria-expanded={open}>
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* The menu: where you are is a blue pill. Signed out: no menu. */}
{session && (
      <div className="hidden border-y border-rule bg-white dark:border-slate-700 dark:bg-[#0c1424] md:block">
        <nav className="mx-auto flex max-w-6xl flex-wrap gap-1.5 px-2 py-2 sm:px-4">
          {links.map((l) => (
            <button
              key={l.to}
              onClick={() => (l.to === "/#how" ? goHow(go) : go(l.to))}
              aria-current={l.on ? "page" : undefined}
              className={`rounded-full px-4 py-2 text-[0.95rem] font-semibold transition-colors ${
                l.on ? "bg-brand-500 text-white shadow-md" : "text-slate-700 hover:bg-brand-50 dark:text-slate-200 dark:hover:bg-slate-800"
              }`}
            >
              {l.label}
            </button>
          ))}
        </nav>
      </div>
      )}
      <div className="h-1 bg-mari-400 md:hidden" />

      {open && session && (
        <div className="border-b-2 border-brand-500 bg-white px-4 py-2 dark:bg-[#0c1424] md:hidden">
          {links.map((l) => (
            <button
              key={l.to}
              onClick={() => (l.to === "/#how" ? goHow(go) : go(l.to))}
              className="block w-full border-b border-rule px-1 py-3 text-left font-semibold text-brand-500 dark:border-slate-700 dark:text-sky-300"
            >
              {l.label}
            </button>
          ))}
          {pwa.canInstall && (
            <button onClick={install} className="flex w-full items-center gap-2 border-b border-rule px-1 py-3 text-left font-semibold text-brand-500 dark:border-slate-700 dark:text-sky-300">
              <Download className="h-4 w-4" />
              {t("pwa.install")}
            </button>
          )}
          {session ? (
            <>
              <button onClick={() => go("/dashboard")} className="block w-full border-b border-rule px-1 py-3 text-left font-semibold text-brand-500 dark:border-slate-700 dark:text-sky-300">
                {t("nav.dashboard")}
              </button>
              <button onClick={doLogout} className="block w-full px-1 py-3 text-left font-semibold text-brand-500 dark:text-sky-300">
                {t("nav.logout")}
              </button>
            </>
          ) : (
            <Button className="my-2 w-full" onClick={() => go("/login")}>
              {t("nav.login")}
            </Button>
          )}
        </div>
      )}
    </header>
  );
}

/** Go home, then scroll to the "how it works" section. */
function goHow(go: (to: string) => void) {
  go("/");
  setTimeout(() => document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }), 80);
}

/** App-style tab bar on phones. Hidden on larger screens, where the top menu has room. */
export function BottomTabs() {
  const { t } = useT();
  const { session } = useApp();
  const { path } = useRoute();
  if (!session) return null;
  const tabs = [
    { to: "/", label: t("tab.home"), icon: Home, on: path === "/" },
    { to: "/services", label: t("tab.services"), icon: LayoutGrid, on: ["/services", "/documents", "/book", "/priority"].includes(path) },
    { to: "/applications", label: t("tab.apps"), icon: FileStack, on: ["/applications", "/application", "/apply", "/track"].includes(path) },
    {
      to: "/dashboard",
      label: t("tab.account"),
      icon: UserRound,
      on: ["/dashboard", "/profile", "/login", "/register", "/verify", "/forgot"].includes(path),
    },
  ];
  return (
    <nav
      aria-label={t("nav.menu")}
      data-testid="bottom-tabs"
      className="print:hidden fixed inset-x-0 bottom-0 z-30 rounded-t-3xl border-t border-rule bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-12px_rgba(27,36,48,0.35)] dark:border-slate-700 dark:bg-[#0c1424] md:hidden"
    >
      <div className="grid grid-cols-4">
        {tabs.map((x) => (
          <button
            key={x.to}
            onClick={() => navigate(x.to)}
            aria-current={x.on ? "page" : undefined}
            className={`m-1 flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-2xl py-2 text-xs font-semibold transition-colors ${
              x.on ? "bg-brand-50 text-brand-500 dark:bg-slate-800 dark:text-white" : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <x.icon className="h-5 w-5" />
            <span className="max-w-full truncate px-1">{x.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

export function OfflineBanner() {
  const { t } = useT();
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="print:hidden flex items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:bg-amber-900/50 dark:text-amber-100">
      <WifiOff className="h-4 w-4 shrink-0" />
      {t("pwa.offline")}
    </div>
  );
}

/** Top bar on every customer and sign-in page: what this site is, text size, language, dark mode. */
export function UtilityBar() {
  const { t, lang, setLang } = useT();
  const { dark, toggleDark } = useApp();
  const [size, setSize] = useTextSize();
  const sizes: { id: Size; label: string; text: string; cls: string }[] = [
    { id: "s", label: t("util.smaller"), text: "A", cls: "text-xs" },
    { id: "m", label: t("util.normal"), text: "A", cls: "text-sm" },
    { id: "l", label: t("util.larger"), text: "A", cls: "text-base" },
  ];

  return (
    <div className="jaali text-white print:hidden">
      <div className="mx-auto flex min-h-[2.25rem] max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4 text-[0.82rem] sm:px-6">
        <span className="hidden sm:block">{t("util.note")}</span>
        <div className="flex flex-1 items-center justify-end gap-1 sm:flex-none sm:gap-3">
          <div className="flex items-center" role="group" aria-label={t("util.textSize")}>
            {sizes.map((z) => (
              <button
                key={z.id}
                onClick={() => setSize(z.id)}
                aria-label={z.label}
                aria-pressed={size === z.id}
                title={z.label}
                data-testid={"size-" + z.id}
                className={`flex h-8 w-8 items-center justify-center rounded-full font-bold ${z.cls} ${size === z.id ? "bg-white text-brand-500" : "hover:bg-white/15"}`}
              >
                {z.text}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5">
            <Globe className="h-4 w-4" />
            <select
              aria-label={t("lang.label")}
              value={lang}
              onChange={(e) => setLang(e.target.value as Lang)}
              className="h-8 border-0 bg-transparent pr-1 text-[0.82rem] font-semibold text-white [&>option]:text-black"
            >
              {LANGS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <button onClick={toggleDark} aria-label={t("theme.toggle")} title={t("theme.toggle")} className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15">
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
