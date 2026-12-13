import { useEffect } from "react";
import { ArrowLeft } from "lucide-react";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/context";
import { useRoute } from "../lib/router";
import { UtilityBar } from "../components/Navbar";
import { Wordmark } from "../components/Brand";
import { LEGAL, PortalFooter } from "../components/Portal";

/** How many sections each page has (texts: legal.<page>.s<n>h / .s<n>). */
const SECTIONS: Record<string, number> = { privacy: 6, terms: 5, security: 6, contact: 4 };

/** Privacy policy, terms of use, security, contact & grievance: open to everyone, in all three languages. */
export function LegalPage() {
  const { t } = useT();
  const { session } = useApp();
  const { path } = useRoute();
  const page = path.slice(1);
  const n = SECTIONS[page] ?? 0;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-100 dark:bg-slate-950" data-testid="legal-page" data-page={page}>
      <UtilityBar />
      <header className="border-b-4 border-mari-400 bg-white dark:bg-[#0c1424]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <a href={session ? "#/" : "#/login"} aria-label="Q-Tech">
            <Wordmark sub={t("portal.tagline")} />
          </a>
          <a href={session ? "#/" : "#/login"} className="flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline dark:text-sky-300">
            <ArrowLeft className="h-4 w-4" />
            {session ? t("legal.backHome") : t("legal.backSignIn")}
          </a>
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-6 px-4 py-8 sm:px-6 md:grid-cols-[13rem_1fr]">
        <nav aria-label={t("legal.nav")} className="md:sticky md:top-6 md:self-start">
          <ul className="flex flex-wrap gap-2 md:flex-col md:gap-1">
            {LEGAL.map((p) => (
              <li key={p}>
                <a
                  href={"#" + p}
                  aria-current={p === path ? "page" : undefined}
                  className={`block rounded-lg px-3 py-2 text-sm font-semibold ${p === path ? "bg-brand-500 text-white" : "text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-900"}`}
                >
                  {t("legal." + p.slice(1) + ".title")}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-9">
          <h1 className="serif text-3xl font-bold text-brand-500 dark:text-white">{t("legal." + page + ".title")}</h1>
          <p className="mt-1 text-xs text-slate-500">{t("legal.updated")}</p>
          <p className="mt-4 max-w-prose text-slate-700 dark:text-slate-200">{t("legal." + page + ".intro")}</p>
          {Array.from({ length: n }, (_, i) => (
            <section key={i} className="mt-6 max-w-prose">
              <h2 className="text-lg font-bold">{t(`legal.${page}.s${i + 1}h`)}</h2>
              <p className="mt-1 leading-relaxed text-slate-700 dark:text-slate-300">{t(`legal.${page}.s${i + 1}`)}</p>
            </section>
          ))}
        </article>
      </main>
      <PortalFooter />
    </div>
  );
}
