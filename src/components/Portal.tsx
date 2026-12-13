import { useState, type ReactNode } from "react";
import { CalendarCheck, ClipboardCheck, FileCheck2, History, KeyRound, Landmark, Lock, MonitorPlay, Moon, Scale, Smartphone, Sun, Timer, Users } from "lucide-react";
import { LANGS, useT, type Lang } from "../lib/i18n";
import { BACKEND, resetDemoData } from "../lib/api";
import { useApp } from "../lib/context";
import { UtilityBar } from "./Navbar";
import { LogoMark, Wordmark } from "./Brand";

export type PortalTab = "customer" | "staff" | "admin";

const SIDE: Record<PortalTab, { title: string; sub: string; points: [typeof Lock, string][] }> = {
  customer: {
    title: "portal.c.title",
    sub: "portal.c.sub",
    points: [
      [CalendarCheck, "portal.c.p1"],
      [FileCheck2, "portal.c.p2"],
      [Smartphone, "portal.c.p3"],
    ],
  },
  staff: {
    title: "portal.s.title",
    sub: "portal.s.sub",
    points: [
      [MonitorPlay, "portal.s.p1"],
      [ClipboardCheck, "portal.s.p2"],
      [Scale, "portal.s.p3"],
    ],
  },
  admin: {
    title: "portal.a.title",
    sub: "portal.a.sub",
    points: [
      [Landmark, "portal.a.p1"],
      [Users, "portal.a.p2"],
      [History, "portal.a.p3"],
    ],
  },
};

/**
 * The customer's front door (sign in, register, verify, forgot password). Bank staff and administrators
 * have their own sites at their own addresses (/staff, /admin), as real banks do: nothing here links there.
 */
export function Portal({ children }: { children: ReactNode }) {
  const { t } = useT();
  const side = SIDE.customer;
  return (
    <div className="flex min-h-screen flex-col bg-slate-100 dark:bg-slate-950" data-testid="portal" data-tab="customer">
      <UtilityBar />
      <header className="border-b-4 border-mari-400 bg-white dark:bg-[#0c1424]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <a href="#/login" aria-label="Q-Tech">
            <Wordmark sub={t("portal.tagline")} />
          </a>
          <span className="hidden items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 sm:flex">
            <Lock className="h-3.5 w-3.5 text-emerald-600" />
            {t("portal.secure")}
          </span>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-6 px-4 py-6 sm:px-6 md:py-10 lg:grid-cols-[1fr_minmax(0,28rem)] lg:gap-10">
        <section className="order-2 rounded-2xl bg-brand-500 p-6 text-white shadow-sm lg:order-1 lg:p-9" data-testid="portal-side">
          <h2 className="serif text-2xl font-bold leading-tight lg:text-3xl">{t(side.title)}</h2>
          <p className="mt-2 max-w-prose text-brand-100">{t(side.sub)}</p>
          <Points points={side.points} />
          <div className="mt-8 grid gap-3 border-t border-white/15 pt-6 text-sm sm:grid-cols-3">
            <Trust icon={<Lock className="h-4 w-4" />} text={t("portal.trust.enc")} />
            <Trust icon={<FileCheck2 className="h-4 w-4" />} text={t("portal.trust.check")} />
            <Trust icon={<History className="h-4 w-4" />} text={t("portal.trust.track")} />
          </div>
        </section>
        <section className="order-1 lg:order-2">{children}</section>
      </main>

      <PortalFooter />
    </div>
  );
}

function Points({ points }: { points: [typeof Lock, string][] }) {
  const { t } = useT();
  return (
    <ul className="mt-6 space-y-4">
      {points.map(([Icon, k]) => (
        <li key={k} className="flex gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10">
            <Icon className="h-5 w-5 text-mari-100" />
          </span>
          <span className="pt-1.5 text-[0.95rem]">{t(k)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The bank's internal sites: "Q-Tech Branch Operations" (/staff) and "Q-Tech Administration" (/admin).
 * Their own dark, restricted look, their own address, no customer menus or links.
 */
export function OfficePortal({ kind, children }: { kind: "staff" | "admin"; children: ReactNode }) {
  const { t } = useT();
  const { dark, toggleDark } = useApp();
  const side = SIDE[kind];
  return (
    <div className="jaali flex min-h-screen flex-col text-slate-100" data-testid="office-portal" data-kind={kind}>
      <div className="bg-amber-400 px-4 py-1.5 text-center text-xs font-bold text-slate-950">
        {t("office.ribbon")}
      </div>
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <span className="flex items-center gap-3">
            <LogoMark className="h-10 w-10 shrink-0" />
            <span>
              <span className="serif block text-xl font-bold leading-none text-white">Q-Tech</span>
              <span className="mt-1 block text-sm text-slate-300">{t(kind === "staff" ? "stf.brand" : "adm.brand")}</span>
            </span>
          </span>
          <span className="flex items-center gap-2">
            <OfficeLang />
            <button onClick={toggleDark} aria-label={t("theme.toggle")} className="rounded-lg p-2 text-slate-300 hover:bg-white/10">
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </span>
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-5xl flex-1 items-start gap-8 px-4 py-8 sm:px-6 md:py-14 lg:grid-cols-[1fr_minmax(0,26rem)]">
        <section className="order-2 lg:order-1 lg:pt-4" data-testid="portal-side">
          <h2 className="serif text-3xl font-bold leading-tight text-white">{t(side.title)}</h2>
          <p className="mt-2 max-w-prose text-slate-300">{t(side.sub)}</p>
          <Points points={side.points} />
          <div className="mt-8 grid gap-3 border-t border-white/10 pt-6 text-sm sm:grid-cols-3">
            <Trust icon={<KeyRound className="h-4 w-4" />} text={t("portal.trust.2fa")} />
            <Trust icon={<Timer className="h-4 w-4" />} text={t("office.trust.idle")} />
            <Trust icon={<History className="h-4 w-4" />} text={t("portal.trust.log")} />
          </div>
        </section>
        <section className="order-1 text-slate-900 dark:text-slate-100 lg:order-2">{children}</section>
      </main>
      <footer className="border-t border-white/10 px-4 py-5 text-center text-xs text-slate-400">
        <p>{t("office.foot")}</p>
        <p className="mt-1">
          <a href="#/security" className="underline-offset-2 hover:underline">
            {t("legal.security.title")}
          </a>
          {" · "}
          <a href="#/privacy" className="underline-offset-2 hover:underline">
            {t("legal.privacy.title")}
          </a>
        </p>
      </footer>
    </div>
  );
}

function OfficeLang() {
  const { t, lang, setLang } = useT();
  return (
    <select
      aria-label={t("lang.label")}
      value={lang}
      onChange={(e) => setLang(e.target.value as Lang)}
      className="rounded-lg border border-white/20 bg-white/5 px-2 py-1.5 text-sm text-slate-100 [&>option]:text-black"
    >
      {LANGS.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
}

function Trust({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <span className="flex items-start gap-2 text-brand-100">
      <span className="mt-0.5 text-mari-100">{icon}</span>
      {text}
    </span>
  );
}

export const LEGAL = ["/privacy", "/terms", "/security", "/contact"] as const;

/** Links every official site carries; also under the customer site. */
export function LegalLinks({ className = "" }: { className?: string }) {
  const { t } = useT();
  return (
    <nav aria-label={t("legal.nav")} className={`flex flex-wrap justify-center gap-x-5 gap-y-1 ${className}`} data-testid="legal-links">
      {LEGAL.map((p) => (
        <a key={p} href={"#" + p} className="underline-offset-2 hover:underline">
          {t("legal." + p.slice(1) + ".title")}
        </a>
      ))}
    </nav>
  );
}

export function PortalFooter() {
  const { t } = useT();
  const { toast } = useApp();
  const [dev] = useState(() => location.search.includes("dev=1") || location.hash.includes("dev=1"));
  return (
    <footer className="border-t-4 border-mari-400 bg-[#1b1b1b] px-4 py-6 text-center text-sm text-slate-300">
      <LegalLinks className="mb-3 font-medium text-slate-100" />
      <p>{t("portal.foot")}</p>
      <p className="mt-1 text-xs text-slate-400">{t(BACKEND === "local" ? "portal.footDemo" : "portal.footShared")}</p>
      {/* Only the offline demo can be wiped; the shared database never is. */}
      {dev && BACKEND === "local" && (
        <button
          className="mt-3 rounded-lg border border-dashed border-slate-400 px-3 py-1.5 font-medium"
          onClick={async () => {
            await resetDemoData();
            toast(t("dev.resetDone"), "success");
            setTimeout(() => location.reload(), 600);
          }}
        >
          {t("dev.reset")}
        </button>
      )}
    </footer>
  );
}
