import { useEffect, useState } from "react";
import { CheckCircle2, MapPin, XCircle } from "lucide-react";
import { useT } from "../lib/i18n";
import { errText } from "../lib/context";
import { checkIn } from "../lib/api";
import { fmtNum } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import type { Token } from "../lib/types";
import { Button, Card, Spinner } from "../components/ui";

/**
 * Stage 16: the page the QR at the branch door opens (#/checkin?b=<branch>&k=<today's code>).
 * Marks the customer as "here", so they are called before people who have not arrived yet.
 */
export function CheckinPage() {
  const { t, lang } = useT();
  const { query } = useRoute();
  const branchId = query.get("b") ?? "";
  const code = query.get("k") ?? "";
  const [tok, setTok] = useState<Token | null>(null);
  const [error, setError] = useState(branchId && code ? "" : t("ci.noCode"));

  useEffect(() => {
    if (!branchId || !code) return;
    let alive = true;
    checkIn({ branchId, code })
      .then((x) => alive && setTok(x))
      .catch((e) => alive && setError(errText(e, t)));
    return () => {
      alive = false;
    };
  }, [branchId, code, t]);

  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:px-6">
      <h1 className="rule-head text-2xl font-bold">{t("ci.title")}</h1>
      <Card className="mt-6" data-testid="checkin">
        {!tok && !error && (
          <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
            <Spinner />
            {t("ci.working")}
          </div>
        )}
        {tok && (
          <div className="flex flex-col items-center gap-3 text-center" data-testid="checkin-done">
            <CheckCircle2 className="h-14 w-14 text-line-green" />
            <p className="text-2xl font-extrabold text-ink dark:text-white">{t("ci.done")}</p>
            <p className="rounded-2xl border-2 border-dashed border-mari-400 bg-mari-50 px-6 py-3 text-4xl font-extrabold text-ink dark:bg-slate-800 dark:text-white">{tok.number}</p>
            <p className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <MapPin className="h-4 w-4" />
              {t("ci.ahead", { n: fmtNum(tok.peopleAhead, lang) })}
            </p>
            <p className="text-slate-700 dark:text-slate-300">{t("ci.doneSub")}</p>
            <Button className="mt-2" onClick={() => navigate("/dashboard")}>
              {t("ci.toDash")}
            </Button>
          </div>
        )}
        {error && (
          <div className="flex flex-col items-center gap-3 text-center" role="alert" data-testid="checkin-error">
            <XCircle className="h-12 w-12 text-red-600" />
            <p className="text-xl font-bold">{t("ci.fail")}</p>
            <p className="text-slate-700 dark:text-slate-300">{error}</p>
            <Button variant="secondary" onClick={() => navigate("/dashboard")}>
              {t("ci.toDash")}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
