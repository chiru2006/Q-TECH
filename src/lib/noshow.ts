// Stage 21: who is likely not to come. A small, explainable model learned from the branch's own history.
//
// Each past booking is described by a few plain facts (the hour, the weekday, how far ahead it was booked,
// priority, booked for family, the person's own record) and whether the person came. For every value of every
// fact we measure the no-show rate, pulled toward the branch's overall rate when there are few examples
// (smoothing). A new booking's chance is the overall rate, moved up or down by each fact on the log-odds scale
// (the same idea as naive Bayes). The facts that move it most are shown as reasons.

export interface NoShowFacts {
  hour: number;
  /** 0 = Monday … 6 = Sunday */
  weekday: number;
  /** Days between booking and the visit (0 = same day). */
  leadDays: number;
  priority: boolean;
  family: boolean;
  /** The person's earlier finished visits at this bank, and how many of them they missed. */
  pastVisits: number;
  pastMissed: number;
}
export interface NoShowRow extends NoShowFacts {
  noShow: boolean;
  /** When the visit was (ms), for the time-ordered quality check. */
  at: number;
}

export type Feature = "hour" | "weekday" | "lead" | "priority" | "family" | "record";
export const FEATURES: Feature[] = ["hour", "weekday", "lead", "priority", "family", "record"];

export function valueOf(f: Feature, x: NoShowFacts): string {
  switch (f) {
    case "hour": return x.hour < 12 ? "morning" : x.hour < 15 ? "midday" : "late";
    case "weekday": return String(x.weekday);
    case "lead": return x.leadDays <= 0 ? "same" : x.leadDays <= 2 ? "short" : "long";
    case "priority": return x.priority ? "yes" : "no";
    case "family": return x.family ? "yes" : "no";
    case "record": return x.pastVisits === 0 ? "new" : x.pastMissed > 0 ? "missed" : "came";
  }
}

export interface NoShowModel {
  n: number;
  base: number;
  /** feature → value → smoothed no-show rate and how many examples. */
  rates: Record<string, Record<string, { rate: number; n: number }>>;
}

const SMOOTH = 10; // examples' worth of pull toward the overall rate
const logit = (p: number) => Math.log(p / (1 - p));
const clamp = (p: number) => Math.min(0.98, Math.max(0.02, p));

export function train(rows: NoShowRow[]): NoShowModel {
  const n = rows.length;
  const misses = rows.filter((r) => r.noShow).length;
  const base = clamp((misses + 1) / (n + 2));
  const rates: NoShowModel["rates"] = {};
  for (const f of FEATURES) {
    const cnt: Record<string, { n: number; k: number }> = {};
    for (const r of rows) {
      const v = valueOf(f, r);
      cnt[v] ??= { n: 0, k: 0 };
      cnt[v].n++;
      if (r.noShow) cnt[v].k++;
    }
    rates[f] = {};
    for (const [v, c] of Object.entries(cnt)) rates[f][v] = { rate: clamp((c.k + SMOOTH * base) / (c.n + SMOOTH)), n: c.n };
  }
  return { n, base, rates };
}

export interface Reason { feature: Feature; value: string; /** change in log-odds; > 0 raises the chance */ lift: number }
export interface Score { p: number; level: "low" | "medium" | "high"; reasons: Reason[] }

export function score(m: NoShowModel, x: NoShowFacts): Score {
  let z = logit(m.base);
  const reasons: Reason[] = [];
  for (const f of FEATURES) {
    const v = valueOf(f, x);
    const r = m.rates[f]?.[v];
    if (!r) continue;
    const lift = logit(r.rate) - logit(m.base);
    z += lift;
    reasons.push({ feature: f, value: v, lift });
  }
  const p = 1 / (1 + Math.exp(-z));
  const level = p >= Math.max(0.25, m.base * 1.6) ? "high" : p >= Math.max(0.1, m.base * 1.15) ? "medium" : "low";
  reasons.sort((a, b) => b.lift - a.lift);
  return { p, level, reasons: reasons.filter((r) => r.lift > 0.15).slice(0, 2) };
}

/** Area under the ROC curve: the chance a real no-show is scored above a real visit (0.5 = guessing). */
export function auc(m: NoShowModel, rows: NoShowRow[]): number | null {
  const pos = rows.filter((r) => r.noShow).map((r) => score(m, r).p);
  const neg = rows.filter((r) => !r.noShow).map((r) => score(m, r).p);
  if (!pos.length || !neg.length) return null;
  let win = 0;
  for (const a of pos) for (const b of neg) win += a > b ? 1 : a === b ? 0.5 : 0;
  return win / (pos.length * neg.length);
}

/** Learn on the older 75% of visits, check on the newest 25%, then learn again on everything. */
export function fitAndCheck(rows: NoShowRow[]): { model: NoShowModel; quality: number | null; enough: boolean } {
  const sorted = [...rows].sort((a, b) => a.at - b.at);
  const enough = sorted.length >= 40 && sorted.some((r) => r.noShow);
  const cut = Math.floor(sorted.length * 0.75);
  const quality = enough ? auc(train(sorted.slice(0, cut)), sorted.slice(cut)) : null;
  return { model: train(sorted), quality, enough };
}
