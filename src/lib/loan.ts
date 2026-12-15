// Stage 21: a rough loan eligibility check before applying. Banks decide; this only shows the order of size.
//
// EMI for a loan P at a yearly rate r for n months: EMI = P × i × (1+i)^n / ((1+i)^n − 1), with i = r / 12.
// Banks usually keep all EMIs, old and new, under a share of take-home income (FOIR). The largest loan
// is the one whose EMI fills the room left: P = room × ((1+i)^n − 1) / (i × (1+i)^n).

export type LoanKind = "personal" | "home" | "education";

export const LOAN_DEFAULTS: Record<LoanKind, { rate: number; years: number; maxYears: number; foir: number }> = {
  personal: { rate: 11, years: 5, maxYears: 7, foir: 0.5 },
  home: { rate: 8.5, years: 20, maxYears: 30, foir: 0.55 },
  education: { rate: 9.5, years: 10, maxYears: 15, foir: 0.5 },
};

export function emi(principal: number, yearlyRate: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0;
  const i = yearlyRate / 12 / 100;
  if (i === 0) return principal / months;
  const f = Math.pow(1 + i, months);
  return (principal * i * f) / (f - 1);
}

export function principalFor(monthlyEmi: number, yearlyRate: number, months: number): number {
  if (monthlyEmi <= 0 || months <= 0) return 0;
  const i = yearlyRate / 12 / 100;
  if (i === 0) return monthlyEmi * months;
  const f = Math.pow(1 + i, months);
  return (monthlyEmi * (f - 1)) / (i * f);
}

/** RBI's loan-to-value limits for housing loans: 90% up to ₹30 lakh, 80% up to ₹75 lakh, 75% above. */
export function homeLtv(propertyValue: number): number {
  return propertyValue <= 30_00_000 ? 0.9 : propertyValue <= 75_00_000 ? 0.8 : 0.75;
}

export interface LoanInput {
  kind: LoanKind;
  /** Take-home pay per month (for education loans, the co-borrower's). */
  income: number;
  /** EMIs already being paid each month. */
  existingEmi: number;
  years: number;
  rate: number;
  /** Home loans: price of the property. */
  propertyValue?: number;
  /** Education loans: total course cost. */
  courseCost?: number;
}
export interface LoanResult {
  ok: boolean;
  /** Most the bank might lend. */
  maxLoan: number;
  emiAtMax: number;
  /** Room left for a new EMI each month. */
  room: number;
  /** What limits the amount. */
  limitedBy: "income" | "ltv" | "course" | "none";
  foir: number;
}

export function checkLoan(x: LoanInput): LoanResult {
  const d = LOAN_DEFAULTS[x.kind];
  const months = Math.round(Math.min(d.maxYears, Math.max(1, x.years)) * 12);
  const room = Math.max(0, x.income * d.foir - Math.max(0, x.existingEmi));
  let maxLoan = principalFor(room, x.rate, months);
  let limitedBy: LoanResult["limitedBy"] = room > 0 ? "income" : "none";
  if (x.kind === "home" && x.propertyValue && x.propertyValue > 0) {
    const cap = x.propertyValue * homeLtv(x.propertyValue);
    if (cap < maxLoan) { maxLoan = cap; limitedBy = "ltv"; }
  }
  if (x.kind === "education" && x.courseCost && x.courseCost > 0 && x.courseCost < maxLoan) {
    maxLoan = x.courseCost;
    limitedBy = "course";
  }
  maxLoan = Math.floor(maxLoan / 1000) * 1000;
  return { ok: maxLoan > 0, maxLoan, emiAtMax: Math.round(emi(maxLoan, x.rate, months)), room: Math.round(room), limitedBy, foir: d.foir };
}
