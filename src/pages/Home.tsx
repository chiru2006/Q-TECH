import { useState, type FormEvent } from "react";
import { ArrowRight, CalendarPlus, FileText, FolderOpen, Search, Ticket, Zap, Calculator } from "lucide-react";
import { useT } from "../lib/i18n";
import { navigate } from "../lib/router";
import { BankChips, useBanks } from "../components/BankPicker";
import { fmtNum } from "../lib/format";

export function Home() {
  const { t, lang } = useT();
  const [q, setQ] = useState("");

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    navigate("/services?q=" + encodeURIComponent(q.trim()));
  };

  // Each way in is a line of its own colour, like routes on a metro map. Colours are fixed class names (Tailwind
  // only builds classes it can see written out).
  const dark = "jaali text-white";
  const wants = [
    { to: "/book", k: "book", icon: CalendarPlus, box: dark, ink: "text-white", sub: "text-slate-200", dot: "bg-mari-400 text-brand-500", arrow: "bg-mari-400 text-brand-500", wide: false },
    { to: "/track", k: "track", icon: Ticket, box: "bg-line-orange-soft dark:bg-slate-800", ink: "text-brand-500 dark:text-white", sub: "text-slate-700 dark:text-slate-300", dot: "bg-mari-500 text-white", arrow: "bg-brand-500 text-white" },
    { to: "/priority", k: "prio", icon: Zap, box: "bg-line-pink-soft dark:bg-slate-800", ink: "text-brand-500 dark:text-white", sub: "text-slate-700 dark:text-slate-300", dot: "bg-line-pink text-white", arrow: "bg-brand-500 text-white" },
    { to: "/documents", k: "docs", icon: FolderOpen, box: "bg-line-green-soft dark:bg-slate-800", ink: "text-brand-500 dark:text-white", sub: "text-slate-700 dark:text-slate-300", dot: "bg-line-green text-white", arrow: "bg-brand-500 text-white" },
    { to: "/loan-check", k: "loan", icon: Calculator, box: "bg-line-orange-soft dark:bg-slate-800", ink: "text-brand-500 dark:text-white", sub: "text-slate-700 dark:text-slate-300", dot: "bg-mari-500 text-white", arrow: "bg-brand-500 text-white" },
    { to: "/services", k: "apply", icon: FileText, box: "bg-line-purple-soft dark:bg-slate-800", ink: "text-brand-500 dark:text-white", sub: "text-slate-700 dark:text-slate-300", dot: "bg-line-purple text-white", arrow: "bg-brand-500 text-white" },
  ];
  const banks = useBanks();
  const glance = [
    { value: banks.length ? fmtNum(banks.length, lang) : "…", label: t("home.stat.banks") },
    { value: fmtNum(3, lang), label: t("home.stat.langs") },
    { value: t("home.stat.prioV"), label: t("home.stat.prio") },
    { value: t("home.stat.maskV"), label: t("home.stat.mask"), green: true },
  ];
  const steps = [1, 2, 3].map((n) => ({ t: t(`how.${n}.t`), d: t(`how.${n}.d`) }));

  return (
    <>
      {/* Hero: navy lattice, with a street scene along its foot (people walking to the bank; you are the saffron one). */}
      <section className="jaali relative overflow-hidden text-white">
        <div className="relative mx-auto max-w-6xl px-4 pb-44 pt-10 sm:px-6 lg:pt-14">
          <p className="inline-block rounded-full bg-mari-400 px-3 py-1 text-sm font-bold text-brand-500">{t("hero.badge")}</p>
          <h1 className="mt-4 max-w-3xl text-[2.2rem] font-extrabold leading-[1.1] text-white sm:text-[3.25rem]">
            {t("hero.title1")}
            <br />
            {t("hero.title2")}
          </h1>
          <p className="mt-4 max-w-[38rem] text-lg text-slate-200">{t("hero.sub")}</p>
          <form onSubmit={onSearch} className="mt-6 flex max-w-[38rem] overflow-hidden rounded-2xl bg-white p-1.5 shadow-lg dark:bg-[#111c30]">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("hero.searchPlaceholder")}
              aria-label={t("hero.searchPlaceholder")}
              className="min-w-0 flex-1 bg-transparent px-4 py-3 text-ink outline-none placeholder:text-slate-500 dark:text-white"
            />
            <button type="submit" className="flex items-center gap-2 rounded-xl bg-mari-400 px-5 font-bold text-brand-500 hover:bg-mari-500">
              <Search className="h-4 w-4" />
              {t("hero.search")}
            </button>
          </form>
        </div>
        <Skyline />
      </section>

      {/* At a glance: overlaps the hero. Counts come from the real bank list. */}
      <section className="relative mx-auto -mt-12 max-w-6xl px-4 sm:px-6">
        <dl className="grid grid-cols-2 overflow-hidden rounded-3xl bg-white shadow-lg dark:bg-[#111c30] md:grid-cols-4">
          {glance.map((g, i) => (
            <div key={i} className="flex flex-col border-b border-r border-rule px-5 py-4 dark:border-slate-700 md:border-b-0">
              <dt className="order-2 mt-1 text-sm text-slate-600 dark:text-slate-300">{g.label}</dt>
              <dd className={`nums order-1 text-3xl font-extrabold ${g.green ? "text-line-green" : "text-brand-500 dark:text-white"}`}>
                {g.value}
                <span aria-hidden="true" className={`mt-1 block h-1 w-7 rounded-full ${g.green ? "bg-line-green" : "bg-mari-400"}`} />
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-6 pt-10 sm:px-6">
        <h2 className="rule-head text-2xl font-bold">{t("home.want")}</h2>
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {wants.map((w) => (
            <li key={w.k} className={w.wide ? "sm:col-span-2" : ""}>
              <button
                onClick={() => navigate(w.to)}
                data-testid={"want-" + w.k}
                className={`group flex h-full min-h-[11rem] w-full flex-col gap-3 rounded-3xl p-6 text-left transition hover:-translate-y-1 hover:shadow-lg ${w.box}`}
              >
                <span className={`flex h-14 w-14 items-center justify-center rounded-full ${w.dot}`}>
                  <w.icon className="h-6 w-6" />
                </span>
                <span className="flex-1">
                  <span className={`block text-xl font-extrabold ${w.ink}`}>{t("home.want." + w.k)}</span>
                  <span className={`mt-1 block text-[0.95rem] ${w.sub}`}>{t("home.want." + w.k + "Sub")}</span>
                </span>
                <span className={`flex h-9 w-9 items-center justify-center self-end rounded-full transition group-hover:translate-x-1 ${w.arrow}`}>
                  <ArrowRight className="h-4 w-4" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-12 pt-6 sm:px-6">
        <div className="rounded-3xl border border-rule bg-white p-5 dark:border-slate-700 dark:bg-[#111c30] sm:p-7">
          <h2 className="rule-head text-2xl font-bold">{t("home.banksTitle")}</h2>
          <BankChips tiles value="" onChange={(id) => navigate("/services?bank=" + id)} />
          <p className="mt-4 rounded-2xl border border-mari-100 bg-mari-50 px-4 py-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">{t("home.banksSub")}</p>
        </div>
      </section>

      <section id="how" className="scroll-mt-4 border-t border-rule bg-white dark:border-slate-700 dark:bg-[#0f1a2e]">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <h2 className="rule-head text-2xl font-bold">{t("how.title")}</h2>
          {/* The three steps are three stops on one line. */}
          <ol className="relative mt-6 grid gap-6 md:grid-cols-3">
            <span aria-hidden="true" className="absolute left-[1.15rem] top-4 bottom-4 w-1.5 rounded-full bg-mari-400 md:inset-x-6 md:bottom-auto md:top-[1.05rem] md:h-1.5 md:w-auto" />
            {steps.map((s, i) => (
              <li key={i} className="relative flex gap-3 md:flex-col md:gap-4">
                <span className="nums relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-4 border-white bg-brand-500 text-base font-extrabold text-white shadow-md ring-2 ring-mari-400 dark:border-[#0f1a2e]">{i + 1}</span>
                <div className="rounded-2xl border border-rule bg-[#f5f6f8] p-4 dark:border-slate-700 dark:bg-[#111c30]">
                  <h3 className="text-lg font-extrabold">{s.t}</h3>
                  <p className="mt-0.5 text-[0.95rem] text-slate-700 dark:text-slate-300">{s.d}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}

/** Street scene along the foot of the hero: a pillared bank, trees, and people walking in line toward it. */
function Skyline() {
  const cols = [978, 1012, 1046, 1080, 1114, 1148];
  const people = [640, 680, 720, 800];
  return (
    <svg aria-hidden="true" viewBox="0 0 1280 150" preserveAspectRatio="xMidYMax slice" className="pointer-events-none absolute inset-x-0 bottom-0 h-[150px] w-full">
      <rect x="40" y="80" width="70" height="60" fill="#1d3d6e" />
      <rect x="118" y="60" width="54" height="80" fill="#1a3664" />
      <rect x="180" y="92" width="90" height="48" fill="#1d3d6e" />
      <circle cx="330" cy="92" r="26" fill="#0f7a3d" opacity=".55" />
      <rect x="327" y="110" width="6" height="30" fill="#0d1f3a" />
      <circle cx="392" cy="100" r="18" fill="#0f7a3d" opacity=".45" />
      <rect x="389" y="114" width="6" height="26" fill="#0d1f3a" />
      <circle cx="1070" cy="62" r="48" fill="#f08a24" />
      <polygon points="955,60 1070,22 1185,60" fill="#2a4a7e" />
      <rect x="965" y="60" width="210" height="9" fill="#3a5f99" />
      {cols.map((x) => (
        <rect key={x} x={x} y="72" width="15" height="58" rx="2" fill="#3a5f99" />
      ))}
      <rect x="950" y="130" width="240" height="10" fill="#2a4a7e" />
      <g className="motion-safe:animate-walk">
        {people.map((x) => (
          <g key={x} fill="#5576ad">
            <circle cx={x} cy="98" r="7" />
            <rect x={x - 8} y="108" width="16" height="30" rx="8" />
          </g>
        ))}
        <circle cx="760" cy="96" r="8" fill="#f08a24" />
        <rect x="751" y="107" width="18" height="31" rx="9" fill="#f08a24" />
      </g>
      <path d="M600 140 H950" stroke="#f08a24" strokeWidth="3" strokeDasharray="10 10" />
      <rect x="0" y="140" width="1280" height="10" fill="#0d1f3a" />
    </svg>
  );
}
