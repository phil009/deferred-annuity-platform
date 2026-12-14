import { describe, expect, it } from "vitest";
import { assertMinorUnits, formatNaira, parseNairaToKobo } from "./money";

describe("parseNairaToKobo", () => {
  it.each([
    ["1000000", 100_000_000],
    ["1,000,000", 100_000_000],
    ["₦ 2,500.50", 250_050],
    ["0", 0],
    ["0.5", 50],
    ["  12.05 ", 1_205],
  ])("parses %j as %i kobo", (input, expected) => {
    expect(parseNairaToKobo(input)).toBe(expected);
  });

  it.each(["", "abc", "-5", "1.234", "1e6", "1,00,0.5.5", "999999999999999"])("rejects %j", (input) => {
    expect(parseNairaToKobo(input)).toBeNull();
  });

  it("never goes through floating point (0.29 naira is exactly 29 kobo)", () => {
    // 0.29 * 100 === 28.999999999999996 in IEEE-754.
    expect(parseNairaToKobo("0.29")).toBe(29);
  });
});

describe("formatNaira", () => {
  it("formats kobo as naira with two decimals and grouping", () => {
    expect(formatNaira(100_000_000)).toBe("₦1,000,000.00");
    expect(formatNaira(250_050)).toBe("₦2,500.50");
    expect(formatNaira(0)).toBe("₦0.00");
  });

  it("can drop the kobo for headline figures", () => {
    expect(formatNaira(123_456_789, { wholeNaira: true })).toBe("₦1,234,568");
  });
});

describe("assertMinorUnits", () => {
  it("accepts non-negative safe integers", () => {
    expect(() => assertMinorUnits(0)).not.toThrow();
    expect(() => assertMinorUnits(Number.MAX_SAFE_INTEGER)).not.toThrow();
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 2])("rejects %d", (v) => {
    expect(() => assertMinorUnits(v)).toThrow(RangeError);
  });
});
