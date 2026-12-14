import { describe, expect, it } from "vitest";
import { ILLUSTRATIVE_MAKEHAM, survivalProbability, type MortalityBasis } from "./mortality";

describe("survivalProbability (Makeham)", () => {
  it("is 1 for a zero-length period", () => {
    expect(survivalProbability(ILLUSTRATIVE_MAKEHAM, 65, 0)).toBe(1);
  });

  it("matches the published Standard Ultimate Survival Model: 10p60 = l70 / l60 ≈ 0.9426", () => {
    // Dickson, Hardy & Waters, "Actuarial Mathematics for Life Contingent Risks":
    // l60 = 96,634.1 and l70 = 91,082.4.
    expect(survivalProbability(ILLUSTRATIVE_MAKEHAM, 60, 10)).toBeCloseTo(91_082.4 / 96_634.1, 3);
  });

  it("falls as the period lengthens and as age rises", () => {
    const p = (age: number, t: number) => survivalProbability(ILLUSTRATIVE_MAKEHAM, age, t);
    expect(p(65, 1)).toBeGreaterThan(p(65, 5));
    expect(p(65, 5)).toBeGreaterThan(p(65, 20));
    expect(p(60, 10)).toBeGreaterThan(p(80, 10));
  });

  it("is zero at and beyond the limiting age", () => {
    expect(survivalProbability(ILLUSTRATIVE_MAKEHAM, 110, 10)).toBe(0);
    expect(survivalProbability(ILLUSTRATIVE_MAKEHAM, 119.5, 1)).toBe(0);
  });

  it("is 1 everywhere before the limiting age when there is no mortality", () => {
    const immortal: MortalityBasis = { ...ILLUSTRATIVE_MAKEHAM, a: 0, b: 0 };
    expect(survivalProbability(immortal, 65, 40)).toBe(1);
  });
});
