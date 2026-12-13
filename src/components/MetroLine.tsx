import { Flag } from "lucide-react";

export type LineColor = "blue" | "green" | "orange" | "purple" | "pink";

// Plain hex values, so the line and the dots look the same in light and dark mode.
const HEX: Record<LineColor, string> = {
  blue: "#1d4e89",
  green: "#0f7a3d",
  orange: "#f08a24",
  purple: "#7c5cfc",
  pink: "#b4234f",
};

export interface MetroStop {
  id: string;
  /** Short text under the dot, for example a token number. */
  label: string;
  /** The dot that belongs to the person looking at the screen: bigger, filled, pulsing. */
  you?: boolean;
  /** Text inside a bigger dot, for example "P1". */
  inner?: string;
}

/**
 * A metro line: stops in order, the last stop (the counter) on the right.
 * The queue is drawn the way a rider thinks about it: how many stops until mine.
 * Pure display; it never reads or changes any data.
 */
export function MetroLine({
  stops,
  end,
  color = "blue",
  more = 0,
  label,
  "data-testid": testId = "metro-line",
}: {
  stops: MetroStop[];
  /** Name of the last stop, for example "Counter 4". */
  end: string;
  color?: LineColor;
  /** People further back that are not drawn. */
  more?: number;
  /** Screen-reader summary of the whole line. */
  label: string;
  "data-testid"?: string;
}) {
  const hex = HEX[color];
  return (
    <div className="overflow-x-auto pb-1" data-testid={testId}>
      <div role="img" aria-label={label} className="relative min-w-fit px-2 pt-1">
        {/* the line itself, behind the dots */}
        <div aria-hidden="true" className="absolute left-6 right-6 top-[1.1rem] h-2 rounded-full transition-colors" style={{ background: hex }} />
        <ol className="relative flex items-start justify-between gap-1">
          {more > 0 && (
            <li className="flex w-12 shrink-0 flex-col items-center gap-1.5">
              <span aria-hidden="true" className="mt-[0.15rem] flex h-7 items-center rounded-full bg-white px-2 text-xs font-extrabold text-slate-700 ring-2 dark:bg-slate-900 dark:text-slate-200" style={{ ["--tw-ring-color" as string]: hex }}>
                +{more}
              </span>
              <span className="text-xs font-semibold text-slate-500">&nbsp;</span>
            </li>
          )}
          {stops.map((s) => (
            <li key={s.id} className="flex min-w-[3.25rem] shrink-0 flex-col items-center gap-1.5" data-you={s.you ? "1" : undefined}>
              <span className="relative flex h-9 w-9 items-center justify-center">
                {s.you && <span aria-hidden="true" className="absolute inset-0 animate-ping2 rounded-full motion-reduce:hidden" style={{ background: hex }} />}
                <span
                  aria-hidden="true"
                  className={`relative flex items-center justify-center rounded-full border-4 border-white text-[0.65rem] font-extrabold text-white shadow-md transition-all duration-500 dark:border-[#0c1424] ${s.you ? "h-9 w-9" : "h-6 w-6"}`}
                  style={{ background: s.you ? hex : "#fff", boxShadow: `0 0 0 3px ${hex}` }}
                >
                  {s.you ? s.inner : ""}
                </span>
              </span>
              <span className={`max-w-[4.5rem] truncate text-xs ${s.you ? "font-extrabold text-slate-900 dark:text-white" : "font-semibold text-slate-600 dark:text-slate-300"}`}>{s.label}</span>
            </li>
          ))}
          <li className="flex min-w-[3.5rem] shrink-0 flex-col items-center gap-1.5">
            <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white shadow-md ring-4 ring-white dark:ring-[#0c1424]">
              <Flag className="h-4 w-4" />
            </span>
            <span className="max-w-[5rem] truncate text-xs font-bold text-slate-800 dark:text-slate-100">{end}</span>
          </li>
        </ol>
      </div>
    </div>
  );
}
