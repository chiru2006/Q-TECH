import { useId, useState, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useT } from "../lib/i18n";

export function Button({
  loading,
  variant = "primary",
  className = "",
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean;
  variant?: "primary" | "secondary" | "ghost";
}) {
  const styles = {
    primary: "bg-brand-500 text-white border-2 border-brand-500 shadow-lg hover:bg-brand-700 hover:border-brand-700",
    secondary:
      "bg-white text-brand-500 border-2 border-brand-200 hover:border-brand-500 hover:bg-brand-50 dark:bg-slate-800 dark:text-sky-300 dark:border-slate-700 dark:hover:bg-slate-700",
    ghost: "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
  }[variant];
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-2.5 min-h-[2.75rem] text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${styles} ${className}`}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Field({
  label,
  error,
  hint,
  type,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const { t } = useT();
  const [show, setShow] = useState(false);
  const isPw = type === "password";
  const autoId = useId();
  const id = rest.id ?? autoId;
  return (
    <div className="block">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </label>
      <span className="relative block">
        <input
          {...rest}
          id={id}
          aria-invalid={error ? true : undefined}
          type={isPw && show ? "text" : type}
          className={`w-full rounded-xl border bg-white px-4 py-3 text-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:bg-slate-900 dark:text-slate-100 ${
            error ? "border-red-500" : "border-slate-400 dark:border-slate-600"
          } ${isPw ? "pr-12" : ""}`}
        />
        {isPw && (
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? t("auth.hidePassword") : t("auth.showPassword")}
            className="absolute inset-y-0 right-3 text-slate-400 hover:text-slate-600"
          >
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </span>
      {error ? (
        <span className="mt-1 block text-xs text-red-500">{error}</span>
      ) : hint ? (
        <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>
      ) : null}
    </div>
  );
}

export function Card({
  children,
  className = "",
  ...rest
}: HTMLAttributes<HTMLDivElement> & { children: ReactNode; "data-testid"?: string }) {
  return (
    <div
      {...rest}
      className={`rounded-3xl border border-rule bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-[#111c30] sm:p-8 ${className}`}
    >
      {children}
    </div>
  );
}

export function ErrorBanner({ text }: { text: string }) {
  if (!text) return null;
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
      {text}
    </div>
  );
}

export function Spinner() {
  const { t } = useT();
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin" />
      {t("common.loading")}
    </div>
  );
}
