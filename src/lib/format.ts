import type { Lang } from "./i18n";

const LOC: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", kn: "kn-IN" };

export function fmtDate(date: string, lang: Lang, opts?: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(LOC[lang], opts ?? { weekday: "short", day: "numeric", month: "short" }).format(
    new Date(y, m - 1, d),
  );
}

export function fmtTime(time: string, lang: Lang): string {
  const [h, m] = time.split(":").map(Number);
  return new Intl.DateTimeFormat(LOC[lang], { hour: "numeric", minute: "2-digit", hour12: true }).format(
    new Date(2000, 0, 1, h, m),
  );
}

export const fmtNum = (n: number, lang: Lang) => new Intl.NumberFormat(LOC[lang]).format(n);

export const fmtMoney = (n: number, lang: Lang) =>
  new Intl.NumberFormat(LOC[lang], { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

export function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A moment in time (ms), in the viewer's local time zone. */
export function fmtStamp(ms: number, lang: Lang, withTime = true): string {
  return new Intl.DateTimeFormat(
    LOC[lang],
    withTime
      ? { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }
      : { day: "numeric", month: "short", year: "numeric" },
  ).format(new Date(ms));
}
