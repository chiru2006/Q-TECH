import { useEffect, useState } from "react";
import { BACKEND, getBoard } from "../lib/api";
import { ApiError, type Board } from "../lib/types";
import { useT, pick } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import { useRoute } from "../lib/router";
import { Qr } from "../components/Qr";

/** The link the QR at the door opens: this site's check-in page with the branch and today's code. */
const checkinUrl = (branchId: string, code: string) =>
  location.origin + location.pathname + "#/checkin?b=" + encodeURIComponent(branchId) + "&k=" + encodeURIComponent(code);

/**
 * The branch's public screen (#/board?branch=...), made for a TV in the waiting hall.
 * Token numbers and counters only: no names, no services. It refreshes itself.
 */
export function BoardPage() {
  const { t, lang } = useT();
  const branchId = useRoute().query.get("branch") ?? "";
  const [board, setBoard] = useState<Board | null>(null);
  const [bad, setBad] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    const load = () =>
      getBoard(branchId)
        .then((b) => {
          if (!alive) return;
          setBoard(b);
          setBad(false);
          setNow(Date.now());
        })
        .catch((e) => alive && e instanceof ApiError && e.code === 404 && setBad(true)); // a network hiccup keeps the last picture
    load();
    const id = setInterval(load, BACKEND === "local" ? 2000 : 4000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [branchId]);

  const clock = new Date(now).toLocaleTimeString(lang === "en" ? "en-IN" : lang + "-IN", { hour: "2-digit", minute: "2-digit" });

  if (bad)
    return (
      <div className="flex min-h-screen items-center justify-center jaali p-8 text-center text-2xl text-white" data-testid="board-missing">
        {t("board.notFound")}
      </div>
    );

  return (
    <div className="flex min-h-screen flex-col jaali text-white" data-testid="board">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b-4 border-mari-400 px-6 py-4 sm:px-10">
        <div>
          <p className="font-serif text-3xl font-bold sm:text-4xl">{board ? pick(board.bankName, lang) : "Q-Tech"}</p>
          <p className="text-lg text-blue-100 sm:text-xl">{board ? pick(board.branchName, lang) : ""}</p>
        </div>
        <p className="text-3xl font-semibold tabular-nums sm:text-4xl" aria-hidden="true">
          {clock}
        </p>
      </header>

      <main className="grid flex-1 gap-6 p-6 sm:p-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-live="polite">
          <h1 className="font-serif text-2xl font-bold text-[#ffb870] sm:text-3xl">{t("board.title")}</h1>
          {board && board.serving.length === 0 && <p className="mt-6 text-2xl text-blue-100">{t("board.none")}</p>}
          <ul className="mt-5 grid gap-4 sm:grid-cols-2">
            {board?.serving.map((s) => {
              const fresh = now - s.calledAt < 20000; // just called (or called again): make it stand out
              return (
                <li
                  key={s.number + s.counter}
                  data-testid="board-serving"
                  data-fresh={fresh ? "1" : undefined}
                  className={`border-l-8 p-5 ${fresh ? "animate-pulse border-mari-400 bg-white text-[#0b1f47]" : "border-white/40 bg-white/10"}`}
                >
                  <p className="text-lg font-semibold opacity-80">{t("board.token")}</p>
                  <p className="font-mono text-6xl font-extrabold leading-none sm:text-7xl">{s.number}</p>
                  <p className="mt-3 text-2xl font-bold sm:text-3xl">
                    {t("board.counter")} {fmtNum(s.counter, lang)}
                  </p>
                  {s.priority && <p className={`mt-1 text-base font-semibold ${fresh ? "text-mari-700" : "text-[#ffb870]"}`}>{t("board.priority")}</p>}
                </li>
              );
            })}
          </ul>
        </section>

        <aside className="border-t-2 border-white/20 pt-6 lg:border-l-2 lg:border-t-0 lg:pl-8 lg:pt-0">
          <h2 className="font-serif text-2xl font-bold text-[#ffb870] sm:text-3xl">{t("board.next")}</h2>
          {board && board.next.length === 0 && <p className="mt-6 text-xl text-blue-100">{t("board.nextNone")}</p>}
          <ol className="mt-4 space-y-2">
            {board?.next.map((n) => (
              <li key={n.number} data-testid="board-next" className="flex items-baseline justify-between border-b border-white/15 pb-2">
                <span className="font-mono text-3xl font-bold sm:text-4xl">{n.number}</span>
                {n.priority && <span className="text-base font-semibold text-[#ffb870]">{t("board.priority")}</span>}
              </li>
            ))}
          </ol>
          {board && board.waiting > 0 && (
            <p className="mt-4 text-lg text-blue-100" data-testid="board-waiting">
              {t("board.waiting", { n: fmtNum(board.waiting, lang) })}
            </p>
          )}
          {board?.paused.map((c) => (
            <p key={c} className="mt-2 text-base text-blue-200" data-testid="board-paused">
              {t("board.paused", { n: fmtNum(c, lang) })}
            </p>
          ))}
          {board?.checkinCode && (
            <div className="mt-8 flex items-center gap-4 rounded-2xl bg-white p-4 text-ink" data-testid="board-checkin" data-url={checkinUrl(branchId, board.checkinCode)}>
              <Qr value={checkinUrl(branchId, board.checkinCode)} size={120} />
              <div>
                <p className="text-xl font-extrabold">{t("board.checkin")}</p>
                <p className="mt-1 text-base text-slate-700">{t("board.checkinSub")}</p>
              </div>
            </div>
          )}
        </aside>
      </main>

      <footer className="border-t border-white/20 px-6 py-3 text-center text-lg text-blue-100 sm:px-10">{t("board.note")}</footer>
    </div>
  );
}
