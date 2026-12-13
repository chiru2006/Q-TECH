import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CalendarCheck, FilePen, Ticket, UserRound } from "lucide-react";
import { useT } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { navigate } from "../lib/router";
import { getMyToken, getProfile, listMyApplications, updateProfile } from "../lib/api";
import { AppRow } from "./Applications";
import type { Application, Token } from "../lib/types";
import { Button, Card, ErrorBanner, Field, Spinner } from "../components/ui";
import { TokenCard } from "../components/TokenCard";
import { FeedbackBox } from "../components/FeedbackBox";

export function DashboardPage() {
  const { t } = useT();
  const { session } = useApp();
  const [token, setToken] = useState<Token | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [apps, setApps] = useState<Application[] | null>(null);

  useEffect(() => {
    listMyApplications()
      .then(setApps)
      .catch(() => setApps([]));
  }, []);

  const load = useCallback(() => {
    getMyToken()
      .then((tk) => {
        setToken(tk);
        setError("");
      })
      .catch((e) => setError(errText(e, t)))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => {
    load();
    const id = setInterval(load, 10000); // keep people-ahead and wait time fresh
    return () => clearInterval(id);
  }, [load]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-bold">{t("dash.title")}</h1>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{t("dash.welcome", { name: session?.user.name ?? "" })}</p>

      <div className="mt-8 space-y-5">
        <ErrorBanner text={error} />
        {loading ? (
          <Spinner />
        ) : token ? (
          <TokenCard token={token} onChanged={load} />
        ) : (
          <Card className="text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-100 text-brand-600 dark:bg-brand-700/30 dark:text-sky-200">
              <Ticket className="h-7 w-7" />
            </span>
            <h2 className="mt-4 text-xl font-semibold">{t("dash.noToken")}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("dash.noTokenSub")}</p>
            <Button className="mt-5" onClick={() => navigate("/book")}>
              <CalendarCheck className="h-4 w-4" />
              {t("dash.book")}
            </Button>
          </Card>
        )}
        <FeedbackBox />
        <section data-testid="dash-apps">
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 className="text-xl font-bold">{t("app.myApps")}</h2>
            {apps && apps.length > 3 && (
              <button className="text-sm font-medium text-brand-600 hover:underline dark:text-sky-300" onClick={() => navigate("/applications")}>
                {t("dash.allApps")}
              </button>
            )}
          </div>
          {apps === null ? (
            <Spinner />
          ) : apps.length === 0 ? (
            <Card className="!p-5 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-300">{t("apps.emptySub")}</p>
              <Button className="mt-3" onClick={() => navigate("/services")}>
                <FilePen className="h-4 w-4" />
                {t("svc.apply")}
              </Button>
            </Card>
          ) : (
            <div className="space-y-2">
              {apps.slice(0, 3).map((a) => (
                <AppRow key={a.id} a={a} />
              ))}
            </div>
          )}
        </section>
        <Button variant="secondary" onClick={() => navigate("/profile")}>
          <UserRound className="h-4 w-4" />
          {t("nav.profile")}
        </Button>
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { t } = useT();
  const { setSession, session, toast } = useApp();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    getProfile()
      .then((u) => {
        setName(u.name);
        setPhone(u.phone);
        setEmail(u.email);
      })
      .catch((e) => setError(errText(e, t)))
      .finally(() => setLoading(false));
  }, [t]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const errs: Record<string, string> = {};
    if (name.trim().length < 2) errs.name = t("err.name_required");
    if (!/^\d{10}$/.test(phone.trim())) errs.phone = t("err.phone_invalid");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const u = await updateProfile({ name, phone });
      if (session) setSession({ ...session, user: u });
      toast(t("profile.saved"), "success");
    } catch (err) {
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <Card>
        <h1 className="text-2xl font-bold">{t("profile.title")}</h1>
        {loading ? (
          <Spinner />
        ) : (
          <form onSubmit={save} className="mt-6 space-y-4" noValidate>
            <ErrorBanner text={error} />
            <Field label={t("auth.name")} value={name} error={errors.name} onChange={(e) => setName(e.target.value)} />
            <Field label={t("auth.email")} value={email} disabled hint={t("profile.emailLocked")} readOnly />
            <Field label={t("auth.phone")} inputMode="numeric" maxLength={10} value={phone} error={errors.phone} onChange={(e) => setPhone(e.target.value)} />
            <Button type="submit" loading={busy} className="w-full">
              {t("profile.save")}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

export function NotFoundPage() {
  const { t } = useT();
  return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <h1 className="text-3xl font-bold">{t("nf.title")}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-300">{t("nf.sub")}</p>
      <Button className="mt-6" onClick={() => navigate("/")}>
        {t("nf.back")}
      </Button>
    </div>
  );
}
