// Stage 21: the "what if" simulator for managers. An M/M/c queue (Erlang C):
// people arrive at random at a steady rate, each visit takes a random time with a known average,
// and c counters serve one person each. It gives the average wait and the chance of waiting at all.

export interface QueueResult {
  counters: number;
  /** How busy the counters are, 0 to 1. At 1 or more the line keeps growing. */
  utilisation: number;
  stable: boolean;
  /** Chance that a person has to wait at all (Erlang C). */
  pWait: number;
  /** Average minutes in the line before reaching a counter. */
  waitMinutes: number;
  /** Chance of waiting more than `limit` minutes. */
  pOver: number;
}

/** Erlang C: chance that an arriving person waits, with offered load a = λ/μ and c servers. */
export function erlangC(a: number, c: number): number {
  if (a <= 0) return 0;
  if (a >= c) return 1;
  // Sum a^k/k! for k < c, computed by recurrence to avoid overflow.
  let term = 1, sum = 1;
  for (let k = 1; k < c; k++) {
    term *= a / k;
    sum += term;
  }
  const last = (term * a) / c; // a^c / c!
  const top = last * (c / (c - a));
  return top / (sum + top);
}

/**
 * @param perHour people arriving in an hour (λ)
 * @param minutesEach average minutes a visit takes at the counter (1/μ)
 * @param counters counters open (c)
 * @param limit minutes for the "waits longer than" figure
 */
export function mmc(perHour: number, minutesEach: number, counters: number, limit = 10): QueueResult {
  const c = Math.max(1, Math.floor(counters));
  const mu = 60 / Math.max(0.1, minutesEach); // people per hour one counter can serve
  const lambda = Math.max(0, perHour);
  const a = lambda / mu;
  const utilisation = a / c;
  if (utilisation >= 1) return { counters: c, utilisation, stable: false, pWait: 1, waitMinutes: Infinity, pOver: 1 };
  const pWait = erlangC(a, c);
  const gap = c * mu - lambda; // per hour
  const waitMinutes = (pWait / gap) * 60;
  const pOver = pWait * Math.exp(-gap * (limit / 60));
  return { counters: c, utilisation, stable: true, pWait, waitMinutes, pOver };
}

/** Fewest counters that keep the average wait at or below `target` minutes (up to `max`). */
export function countersFor(perHour: number, minutesEach: number, target = 10, max = 12): number {
  if (perHour <= 0) return 0;
  for (let c = 1; c <= max; c++) {
    const r = mmc(perHour, minutesEach, c);
    if (r.stable && r.waitMinutes <= target) return c;
  }
  return max;
}
