// Gold loan arithmetic, following the RBI (Lending Against Gold and Silver Collateral) Directions, 2025,
// in force from 1 April 2026. Pure functions, so the same rules run on the customer's estimate,
// the clerk's appraisal and the tests.

export type GoldType = "ornament" | "coin";
export type Karat = 24 | 22 | 20 | 18;

/** What the customer says they will bring. The branch tests and weighs it. */
export interface GoldItem {
  id: string;
  type: GoldType;
  description: string;
  pieces: number;
  grams: number; // approximate gross weight
  karat: Karat;
}

/** Limits per borrower (all gold loans together): 1 kg of ornaments, 50 g of coins. */
export const MAX_ORNAMENT_GRAMS = 1000;
export const MAX_COIN_GRAMS = 50;
/** Bars and biscuits are not accepted; ornaments are 22, 20 or 18 carat, bank-sold coins may be 24. */
export const KARATS: Record<GoldType, Karat[]> = { ornament: [22, 20, 18], coin: [24, 22] };

/** Loan-to-value slabs: the loan may be at most this share of the gold's value. */
export const LTV_SLABS = [
  { upTo: 250000, ltv: 0.85 },
  { upTo: 500000, ltv: 0.8 },
  { upTo: Infinity, ltv: 0.75 },
] as const;

/** Value of gold of a given purity, from a rate per gram of 22 carat gold (stones excluded by the weight). */
export function goldValue(grams: number, karat: Karat, ratePer22k: number): number {
  return Math.floor(grams * (karat / 22) * ratePer22k);
}

/**
 * The most that can be lent against gold worth `value`.
 * Each slab allows ltv × value, but only up to the slab's ceiling; the best allowed amount wins.
 * Example: worth ₹3,20,000 → 85% would be ₹2,72,000 (over ₹2.5 lakh, so not allowed),
 * 80% is ₹2,56,000 (within ₹5 lakh) → ₹2,56,000.
 */
export function maxLoan(value: number): { amount: number; ltv: number } {
  let best = { amount: 0, ltv: 0 };
  for (const s of LTV_SLABS) {
    const amount = Math.floor(Math.min(value * s.ltv, s.upTo));
    if (amount > best.amount) best = { amount, ltv: s.ltv };
  }
  return best;
}

export interface GoldEstimate {
  ornamentGrams: number;
  coinGrams: number;
  value: number;
  loan: number;
  ltv: number;
}

export function estimate(items: GoldItem[], ratePer22k: number): GoldEstimate {
  let value = 0, ornamentGrams = 0, coinGrams = 0;
  for (const it of items) {
    value += goldValue(it.grams, it.karat, ratePer22k);
    if (it.type === "coin") coinGrams += it.grams;
    else ornamentGrams += it.grams;
  }
  const { amount, ltv } = maxLoan(value);
  return { ornamentGrams: round1(ornamentGrams), coinGrams: round1(coinGrams), value, loan: amount, ltv };
}

/** Problems with a declared list, as i18n keys with the field to point at. Empty = fine. */
export function checkItems(items: GoldItem[]): { key: string; vars?: Record<string, string | number> }[] {
  const out: { key: string; vars?: Record<string, string | number> }[] = [];
  if (items.length === 0) out.push({ key: "err.gold_items_required" });
  if (items.length > 20) out.push({ key: "err.gold_too_many" });
  items.forEach((it, i) => {
    const n = i + 1;
    if (it.type !== "ornament" && it.type !== "coin") out.push({ key: "err.gold_type", vars: { n } });
    else if (!KARATS[it.type].includes(it.karat)) out.push({ key: "err.gold_karat", vars: { n } });
    if (it.description.trim().length < 2 || it.description.length > 60) out.push({ key: "err.gold_desc", vars: { n } });
    if (!Number.isInteger(it.pieces) || it.pieces < 1 || it.pieces > 50) out.push({ key: "err.gold_pieces", vars: { n } });
    if (!(it.grams > 0) || it.grams > 1000) out.push({ key: "err.gold_grams", vars: { n } });
  });
  const e = estimate(items.filter((x) => x.grams > 0), 1);
  if (e.ornamentGrams > MAX_ORNAMENT_GRAMS) out.push({ key: "err.gold_ornament_limit", vars: { g: MAX_ORNAMENT_GRAMS } });
  if (e.coinGrams > MAX_COIN_GRAMS) out.push({ key: "err.gold_coin_limit", vars: { g: MAX_COIN_GRAMS } });
  return out;
}

const round1 = (x: number) => Math.round(x * 10) / 10;
