import { useEffect, useState, type FormEvent } from "react";
import { useT } from "../lib/i18n";
import { errText, useApp } from "../lib/context";
import { navigate, useRoute } from "../lib/router";
import { useCountdown } from "../lib/useCountdown";
import {
  login,
  register,
  requestPasswordReset,
  resendOtp,
  resetPassword,
  verifyRegisterOtp,
  BACKEND,
} from "../lib/api";
import { ApiError } from "../lib/types";
import { Button, Card, ErrorBanner, Field } from "../components/ui";

/** Only allow in-app paths as a redirect target. */
function safeNext(n: string | null): string | null {
  return n && n.startsWith("/") && !n.startsWith("//") ? n : null;
}
const nextQs = (n: string | null) => (n ? "next=" + encodeURIComponent(n) : "");

const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** The card inside the sign-in portal (components/Portal.tsx supplies the page around it). */
function Shell({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <Card className="w-full !p-6 sm:!p-8">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{sub}</p>
      <div className="mt-6">{children}</div>
    </Card>
  );
}

export function LoginPage() {
  const { t } = useT();
  const next = safeNext(useRoute().query.get("next"));
  const { setSession, toast } = useApp();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const errs: typeof errors = {};
    if (!emailOk(email)) errs.email = t("err.email_invalid");
    if (!password) errs.password = t("err.required");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const s = await login(email, password);
      setSession(s);
      toast(t("toast.welcome", { name: s.user.name }), "success");
      navigate(next ?? "/");
    } catch (err) {
      if (err instanceof ApiError && err.key === "err.not_verified") {
        try {
          await resendOtp(email, "register");
        } catch {
          /* a code may already be recent; the verify page still works */
        }
        navigate("/verify?email=" + encodeURIComponent(email.trim()) + (next ? "&" + nextQs(next) : ""));
        return;
      }
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t("auth.welcomeTitle")} sub={t("auth.welcomeSub")}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorBanner text={error} />
        <Field label={t("auth.email")} type="email" autoComplete="email" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
        <Field label={t("auth.password")} type="password" autoComplete="current-password" value={password} error={errors.password} onChange={(e) => setPassword(e.target.value)} />
        <div className="text-right">
          <a href="#/forgot" className="text-sm font-medium text-brand-600 hover:underline">
            {t("auth.forgot")}
          </a>
        </div>
        <Button type="submit" loading={busy} className="w-full">
          {t("auth.login")}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-300">
        {t("auth.noAccount")}{" "}
        <a href={"#/register" + (next ? "?" + nextQs(next) : "")} className="font-semibold text-brand-600 hover:underline">
          {t("auth.register")}
        </a>
      </p>
    </Shell>
  );
}

export function RegisterPage() {
  const { t } = useT();
  const next = safeNext(useRoute().query.get("next"));
  const [f, setF] = useState({ name: "", email: "", phone: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const errs: Record<string, string> = {};
    if (f.name.trim().length < 2) errs.name = t("err.name_required");
    if (!emailOk(f.email)) errs.email = t("err.email_invalid");
    if (!/^\d{10}$/.test(f.phone.trim())) errs.phone = t("err.phone_invalid");
    if (f.password.length < 8 || !/\d/.test(f.password)) errs.password = t("err.password_weak");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await register(f);
      navigate("/verify?email=" + encodeURIComponent(f.email.trim()) + (next ? "&" + nextQs(next) : ""));
    } catch (err) {
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t("auth.registerTitle")} sub={t("auth.registerSub")}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorBanner text={error} />
        <Field label={t("auth.name")} autoComplete="name" value={f.name} error={errors.name} onChange={set("name")} />
        <Field label={t("auth.email")} type="email" autoComplete="email" value={f.email} error={errors.email} onChange={set("email")} />
        <Field label={t("auth.phone")} inputMode="numeric" maxLength={10} autoComplete="tel" value={f.phone} error={errors.phone} onChange={set("phone")} />
        <Field label={t("auth.password")} type="password" autoComplete="new-password" value={f.password} error={errors.password} hint={t("auth.passwordHint")} onChange={set("password")} />
        <Button type="submit" loading={busy} className="w-full">
          {t("auth.register")}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-300">
        {t("auth.haveAccount")}{" "}
        <a href={"#/login" + (next ? "?" + nextQs(next) : "")} className="font-semibold text-brand-600 hover:underline">
          {t("auth.login")}
        </a>
      </p>
    </Shell>
  );
}

/** Reusable code box with a resend countdown. */
function CodeEntry({
  email,
  purpose,
  code,
  setCode,
  error,
}: {
  email: string;
  purpose: "register" | "reset";
  code: string;
  setCode: (v: string) => void;
  error?: string;
}) {
  const { t } = useT();
  const { toast } = useApp();
  const [left, restart] = useCountdown(30);
  const [busy, setBusy] = useState(false);

  const resend = async () => {
    setBusy(true);
    try {
      const r = await resendOtp(email, purpose);
      restart(r.resendAfterSeconds);
      toast(t("otp.sent"), "success");
    } catch (err) {
      toast(errText(err, t), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {BACKEND !== "local" && (
        <p className="border-l-4 border-brand-500 bg-brand-50 p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200" data-testid="check-mail">
          {t("otp.checkMail")}
        </p>
      )}
      <Field
        label={t("otp.code")}
        inputMode="numeric"
        maxLength={6}
        autoComplete="one-time-code"
        value={code}
        error={error}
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
    </div>
  );
}

export function VerifyPage({ email }: { email: string }) {
  const { t } = useT();
  const next = safeNext(useRoute().query.get("next"));
  const { setSession, toast } = useApp();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!email) navigate("/register");
  }, [email]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const s = await verifyRegisterOtp(email, code);
      setSession(s);
      toast(t("toast.verified"), "success");
      navigate(next ?? "/");
    } catch (err) {
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t("otp.title")} sub={t("otp.sub", { email })}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorBanner text={error} />
        <CodeEntry email={email} purpose="register" code={code} setCode={setCode} />
        <Button type="submit" loading={busy} className="w-full">
          {t("otp.verify")}
        </Button>
      </form>
    </Shell>
  );
}

export function ForgotPage() {
  const { t } = useT();
  const { toast } = useApp();
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!emailOk(email)) {
      setErrors({ email: t("err.email_invalid") });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await requestPasswordReset(email);
      setStep(2);
    } catch (err) {
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const doReset = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const errs: Record<string, string> = {};
    if (!/^\d{6}$/.test(code)) errs.code = t("err.otp_format");
    if (pw.length < 8 || !/\d/.test(pw)) errs.pw = t("err.password_weak");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await resetPassword(email, code, pw);
      toast(t("toast.passwordReset"), "success");
      navigate("/login");
    } catch (err) {
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t("auth.forgotTitle")} sub={step === 1 ? t("auth.forgotSub") : t("otp.sub", { email })}>
      {step === 1 ? (
        <form onSubmit={sendCode} className="space-y-4" noValidate>
          <ErrorBanner text={error} />
          <Field label={t("auth.email")} type="email" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit" loading={busy} className="w-full">
            {t("auth.sendCode")}
          </Button>
        </form>
      ) : (
        <form onSubmit={doReset} className="space-y-4" noValidate>
          <ErrorBanner text={error} />
          <CodeEntry email={email.trim().toLowerCase()} purpose="reset" code={code} setCode={setCode} error={errors.code} />
          <Field label={t("auth.newPassword")} type="password" autoComplete="new-password" value={pw} error={errors.pw} hint={t("auth.passwordHint")} onChange={(e) => setPw(e.target.value)} />
          <Button type="submit" loading={busy} className="w-full">
            {t("auth.reset")}
          </Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm">
        <a href="#/login" className="font-medium text-brand-600 hover:underline">
          {t("auth.backToLogin")}
        </a>
      </p>
    </Shell>
  );
}
