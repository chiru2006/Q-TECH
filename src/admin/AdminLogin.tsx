import { useState, type FormEvent } from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { useT } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { useCountdown } from "../lib/useCountdown";
import { adminLogin, adminResendOtp, adminVerifyOtp, staffLogin, staffResendOtp, staffVerifyOtp, BACKEND } from "../lib/api";
import { ApiError, type StaffSession } from "../lib/types";
import { Button, ErrorBanner, Field } from "../components/ui";
import { OfficePortal } from "../components/Portal";

const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

const FNS = {
  admin: { login: adminLogin, resend: adminResendOtp, verify: adminVerifyOtp, brand: "adm.brand", title: "adm.loginTitle", sub: "adm.loginSub" },
  staff: { login: staffLogin, resend: staffResendOtp, verify: staffVerifyOtp, brand: "stf.brand", title: "stf.loginTitle", sub: "stf.loginSub" },
};

/** Two steps: password, then a one-time code. Nothing on the customer site links here. */
export function AdminLogin({ kind, onSignedIn }: { kind: "admin" | "staff"; onSignedIn: (s: StaffSession) => void }) {
  const { t } = useT();
  const f = FNS[kind];
  const { toast } = useApp();
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [left, restart] = useCountdown(0);

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const errs: Record<string, string> = {};
    if (!emailOk(email)) errs.email = t("err.email_invalid");
    if (!password) errs.password = t("err.required");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const ch = await f.login(email, password);
      setEmail(ch.email);
      setPassword(""); // do not keep the password in memory once it has been checked
      setCode("");
      restart(ch.otp.resendAfterSeconds);
      setStep(2);
    } catch (err) {
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const backToStart = (msg?: string) => {
    setStep(1);
    setCode("");
    setError(msg ?? "");
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!/^\d{6}$/.test(code)) {
      setErrors({ code: t("err.otp_format") });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const s = await f.verify(email, code);
      toast(t("adm.welcome", { name: s.user.name }), "success");
      onSignedIn(s);
    } catch (err) {
      // These two mean the password step must be repeated.
      if (err instanceof ApiError && (err.key === "err.admin_otp_locked" || err.key === "err.login_again"))
        backToStart(errText(err, t));
      else setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    try {
      const r = await f.resend(email);
      restart(r.resendAfterSeconds);
      toast(t("otp.sent"), "success");
    } catch (err) {
      if (err instanceof ApiError && err.key === "err.login_again") backToStart(errText(err, t));
      else toast(errText(err, t), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <OfficePortal kind={kind}>
        <div className="rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-white/10 dark:bg-slate-900 sm:p-8" data-testid="console-login">
          <p className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-400">
            <ShieldCheck className="h-4 w-4" />
            {t("adm.restricted")}
          </p>
          <h1 className="mt-1 text-2xl font-bold">{step === 1 ? t(f.title) : t("adm.otpTitle")}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {step === 1 ? t(f.sub) : t("adm.otpSub", { email })}
          </p>
          {step !== 1 && BACKEND !== "local" && (
            <p className="mt-3 border-l-4 border-amber-500 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-slate-800 dark:text-amber-200" data-testid="check-mail">
              {t("otp.checkMail")} {/@(qtech\.in|demo\.com)$/i.test(email) ? t("otp.demoAccount") : ""}
            </p>
          )}

          {step === 1 ? (
            <form onSubmit={start} className="mt-6 space-y-4" noValidate>
              <ErrorBanner text={error} />
              <Field label={t("adm.email")} type="email" autoComplete="username" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
              <Field label={t("adm.password")} type="password" autoComplete="current-password" value={password} error={errors.password} onChange={(e) => setPassword(e.target.value)} />
              <Button type="submit" loading={busy} className="w-full !bg-slate-900 hover:!bg-slate-800 dark:!bg-amber-500 dark:!text-slate-950">
                {t("adm.continue")}
              </Button>
            </form>
          ) : (
            <form onSubmit={verify} className="mt-6 space-y-4" noValidate>
              <ErrorBanner text={error} />
              <Field
                label={t("otp.code")}
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                value={code}
                error={errors.code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
              <button
                type="button"
                onClick={resend}
                disabled={left > 0 || busy}
                className="text-sm font-medium text-brand-600 hover:underline disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline"
              >
                {left > 0 ? t("otp.resendIn", { s: left }) : t("otp.resend")}
              </button>
              <Button type="submit" loading={busy} className="w-full !bg-slate-900 hover:!bg-slate-800 dark:!bg-amber-500 dark:!text-slate-950">
                {t("adm.verify")}
              </Button>
              <button type="button" onClick={() => backToStart()} className="block w-full text-center text-sm font-medium text-slate-600 hover:underline dark:text-slate-300">
                {t("adm.other")}
              </button>
            </form>
          )}

          <div className="mt-6 space-y-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="console-warning">
            <p className="flex gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {t("portal.authorised")}
            </p>
            <p>{t("adm.warning")}</p>
            <p>{t("portal.neverShare")}</p>
          </div>
          {kind === "staff" && step === 1 && <p className="mt-4 text-center text-xs text-slate-500">{t("portal.staffHelp")}</p>}
        </div>
    </OfficePortal>
  );
}
