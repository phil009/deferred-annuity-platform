/**
 * Mortality basis: Makeham's law, μ(x) = A + B·cˣ.
 *
 * The parameters are those of the "Standard Ultimate Survival Model" from Dickson, Hardy
 * & Waters, "Actuarial Mathematics for Life Contingent Risks": a published, illustrative
 * table, used here so the engine's numbers can be checked against a textbook. A real
 * insurer would price with its own experience-based table; this basis is not one.
 */
export interface MortalityBasis {
  /** Stored on every quote and payout schedule so a price can always be reproduced. */
  name: string;
  a: number;
  b: number;
  c: number;
  /** Nobody survives to this age; annuity payments stop here. */
  limitingAge: number;
}

export const ILLUSTRATIVE_MAKEHAM: MortalityBasis = {
  name: "LC-ILLUSTRATIVE-MAKEHAM-2026",
  a: 0.00022,
  b: 2.7e-6,
  c: 1.124,
  limitingAge: 120,
};

/** ₜpₓ: the probability that someone aged `age` is still alive `t` years later. */
export function survivalProbability(basis: MortalityBasis, age: number, t: number): number {
  if (t <= 0) return 1;
  if (age + t >= basis.limitingAge) return 0;
  const { a, b, c } = basis;
  const gompertzTerm = b === 0 ? 0 : (b * c ** age * (c ** t - 1)) / Math.log(c);
  return Math.exp(-a * t - gompertzTerm);
}
