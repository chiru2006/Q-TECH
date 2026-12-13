// Q-Tech's own mark: people in a line, the next one (you) in saffron, on a green "served" line.
// (Q-Tech's own identity. Bank names appear only as text; no bank logos anywhere.)
export function LogoMark({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      <rect width="48" height="48" rx="12" fill="#13294b" />
      <circle cx="13" cy="24" r="4" fill="#fff" />
      <circle cx="24" cy="24" r="4" fill="#fff" />
      <circle cx="35" cy="24" r="5.5" fill="#f08a24" />
      <path d="M13 32h22" stroke="#0f7a3d" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** Mark plus name and a line saying which part of the platform this is. */
export function Wordmark({ sub, dark = false }: { sub: string; dark?: boolean }) {
  return (
    <span className="flex items-center gap-3">
      <LogoMark className="h-11 w-11 shrink-0" />
      <span className="text-left">
        <span className={`block text-2xl font-bold leading-none ${dark ? "text-white" : "text-brand-500 dark:text-white"}`}>Q-Tech</span>
        <span className={`mt-1 block text-[0.8rem] font-semibold ${dark ? "text-slate-300" : "text-slate-600 dark:text-slate-300"}`}>{sub}</span>
      </span>
    </span>
  );
}
