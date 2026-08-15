import { describe, expect, it } from "vitest";
import {
  applyPercent,
  divRoundHalfUp,
  formatCents,
  formatMoney,
  formatPercent,
  parseScaled,
  payForMinutes,
  toBasisPoints,
  toCents,
} from "../src/core/money.ts";

describe("parsing decimals", () => {
  it("reads money as an exact integer number of cents", () => {
    expect(toCents("1008.90")).toBe(100890);
    expect(toCents("26.55")).toBe(2655);
    expect(toCents("0.01")).toBe(1);
    expect(toCents("38")).toBe(3800);
  });

  it("reads percentages scaled by 100", () => {
    expect(toBasisPoints("125")).toBe(12500);
    expect(toBasisPoints("112.5")).toBe(11250);
  });

  it("refuses precision it would have to throw away", () => {
    expect(() => toCents("26.555")).toThrow(/more than 2 decimal place/);
  });

  it("refuses anything that is not a number", () => {
    for (const value of ["", "abc", "26.5.5", "$26.55", "26,55", "1e3"]) {
      expect(() => toCents(value), value).toThrow(/Not a decimal number/);
    }
  });

  it("keeps values exact where floating point would not", () => {
    // 0.1 + 0.2 !== 0.3 in binary floating point; in cents it is exact.
    expect(toCents("0.1") + toCents("0.2")).toBe(toCents("0.3"));
  });

  it("handles an arbitrary scale", () => {
    expect(parseScaled("1.5", 3)).toBe(1500);
    expect(parseScaled("-2.25", 2)).toBe(-225);
  });
});

describe("rounding", () => {
  it("rounds half away from zero", () => {
    expect(divRoundHalfUp(5, 2)).toBe(3); // 2.5 -> 3, not 2
    expect(divRoundHalfUp(7, 2)).toBe(4); // 3.5 -> 4
    expect(divRoundHalfUp(-5, 2)).toBe(-3);
    expect(divRoundHalfUp(1, 3)).toBe(0);
    expect(divRoundHalfUp(2, 3)).toBe(1);
  });

  it("rounds the award's own edge case the way the award does", () => {
    // 110% of $26.55 is $29.205, and the award publishes $29.21.
    expect(applyPercent(2655, 11000)).toBe(2921);
    // Half-even would give $29.20 and disagree with the published table.
    expect(applyPercent(2655, 11000)).not.toBe(2920);
  });

  it("refuses to divide by zero", () => {
    expect(() => divRoundHalfUp(1, 0)).toThrow(/Division by zero/);
  });
});

describe("pay for a duration", () => {
  it("prices whole hours exactly", () => {
    expect(payForMinutes(3319, 480)).toBe(26552); // 8h at $33.19
  });

  it("prices part hours to the nearest cent", () => {
    expect(payForMinutes(3319, 270)).toBe(14936); // 4.5h at $33.19 = $149.355
    expect(payForMinutes(3319, 30)).toBe(1660); // half an hour = $16.595
  });

  it("is linear across a split, to the cent", () => {
    const whole = payForMinutes(3584, 120);
    const halves = payForMinutes(3584, 60) + payForMinutes(3584, 60);
    expect(halves).toBe(whole);
  });
});

describe("formatting", () => {
  it("renders cents as a plain decimal", () => {
    expect(formatCents(100890)).toBe("1008.90");
    expect(formatCents(5)).toBe("0.05");
    expect(formatCents(-250)).toBe("-2.50");
  });

  it("renders money with a symbol and thousands separators", () => {
    expect(formatMoney(100890)).toBe("$1,008.90");
    expect(formatMoney(123456789)).toBe("$1,234,567.89");
    expect(formatMoney(-1250)).toBe("-$12.50");
  });

  it("renders percentages without trailing zeros", () => {
    expect(formatPercent(12500)).toBe("125%");
    expect(formatPercent(11250)).toBe("112.5%");
  });
});
