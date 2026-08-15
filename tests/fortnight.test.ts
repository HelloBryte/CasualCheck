/**
 * End to end: a real fortnight of shifts, read from CSV, priced from the award
 * and reconciled against what was actually paid.
 *
 * The fortnight in `examples/` is built to exercise the awkward cases at once —
 * a shift over midnight, a public holiday, an unpaid break, and a shift cut
 * short below the minimum engagement.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadRegistry } from "../src/data/load.ts";
import { shiftsFromCsv } from "../src/io/csv.ts";
import { verifyFortnight } from "../src/core/engine/verify.ts";
import { formatCents } from "../src/core/money.ts";
import type { FortnightInput } from "../src/core/engine/types.ts";

const registry = loadRegistry();
const examples = join(dirname(fileURLToPath(import.meta.url)), "..", "examples");

function run(file: string, overrides: Partial<FortnightInput> = {}) {
  const { shifts, issues } = shiftsFromCsv(readFileSync(join(examples, file), "utf8"));
  expect(issues).toEqual([]);

  return verifyFortnight(registry, {
    employee: { classificationId: "level-1", employmentType: "casual" },
    jurisdiction: "AU-VIC",
    shifts,
    ...overrides,
  });
}

describe("a fortnight priced from the award", () => {
  const result = run("fortnight.csv");

  it("uses the rate set in force for the period", () => {
    expect(result.rateSet.label).toBe("2026-27");
    expect(result.employee.baseHourlyCents).toBe(2781);
  });

  it("covers the whole fortnight", () => {
    expect(result.period).toEqual({ start: "2026-11-02", end: "2026-11-15" });
    expect(result.shifts).toHaveLength(8);
  });

  it("counts the hours worked and the hours payable separately", () => {
    expect(result.totals.paidMinutes).toBe(2670); // 44 h 30 m worked
    expect(result.totals.payableMinutes).toBe(2730); // plus the minimum engagement hour
  });

  it("arrives at the award minimum for the period", () => {
    expect(formatCents(result.totals.expectedCents)).toBe("1937.04");
  });

  it("has no actual pay to compare against", () => {
    expect(result.totals.actualCents).toBeNull();
    expect(result.totals.differenceCents).toBeNull();
  });

  it("splits the Friday shift across midnight into three bands", () => {
    const friday = result.shifts.find((shift) => shift.input.date === "2026-11-06");
    expect(friday?.segments.map((segment) => segment.bandId)).toEqual([
      "ordinary",
      "evening",
      "saturday",
    ]);
    expect(friday?.segments.at(-1)?.date).toBe("2026-11-07");
  });

  it("prices Melbourne Cup Day at the public holiday rate", () => {
    const cup = result.shifts.find((shift) => shift.input.date === "2026-11-03");
    expect(cup?.segments).toHaveLength(1);
    expect(cup?.segments[0]?.bandId).toBe("public-holiday");
    expect(cup?.segments[0]?.holidayName).toBe("Melbourne Cup Day");
    expect(formatCents(cup?.segments[0]?.rateCents ?? 0)).toBe("69.53");
  });

  it("removes the unpaid break from the Saturday", () => {
    const saturday = result.shifts.find((shift) => shift.input.date === "2026-11-14");
    expect(saturday?.paidMinutes).toBe(450); // 8 hours less the half-hour break
    expect(saturday?.segments).toHaveLength(2);
  });

  it("tops the short Wednesday shift up to three hours", () => {
    const wednesday = result.shifts.find((shift) => shift.input.date === "2026-11-11");
    expect(wednesday?.paidMinutes).toBe(120);
    expect(wednesday?.payableMinutes).toBe(180);
    expect(wednesday?.findings.map((finding) => finding.code)).toContain(
      "MINIMUM_ENGAGEMENT_TOPUP",
    );
  });

  it("stays inside the ordinary hours limits, so raises no overtime warning", () => {
    const codes = result.findings.map((finding) => finding.code);
    expect(codes).not.toContain("DAILY_HOURS_EXCEEDED");
    expect(codes).not.toContain("WEEKLY_HOURS_EXCEEDED");
  });

  it("adds up to the sum of its shifts", () => {
    const sum = result.shifts.reduce((total, shift) => total + shift.expectedCents, 0);
    expect(sum).toBe(result.totals.expectedCents);
  });

  it("adds each shift up from its own segments", () => {
    for (const shift of result.shifts) {
      const sum = shift.segments.reduce((total, segment) => total + segment.amountCents, 0);
      expect(sum, shift.id).toBe(shift.expectedCents);
    }
  });
});

describe("reconciling against what was actually paid", () => {
  const result = run("fortnight-underpaid.csv");

  it("finds the shortfall for the period", () => {
    expect(formatCents(result.totals.actualCents ?? 0)).toBe("1546.82");
    expect(formatCents(result.totals.expectedCents)).toBe("1937.04");
    expect(formatCents(-(result.totals.differenceCents ?? 0))).toBe("390.22");
  });

  it("raises a period-level underpayment finding", () => {
    const finding = result.findings.find((entry) => entry.code === "PERIOD_UNDERPAID");
    expect(finding?.severity).toBe("underpayment");
    expect(finding?.amountCents).toBe(39022);
  });

  it("attributes the largest gap to the unpaid public holiday loading", () => {
    const cup = result.shifts.find((shift) => shift.input.date === "2026-11-03");
    expect(formatCents(-(cup?.differenceCents ?? 0))).toBe("208.62");
  });

  it("flags every shift that fell short", () => {
    const short = result.shifts.filter(
      (shift) => shift.differenceCents !== null && shift.differenceCents < 0,
    );
    expect(short).toHaveLength(8);
  });

  it("accepts a single gross figure for the period instead of per-shift amounts", () => {
    const viaGross = run("fortnight.csv", { actualGrossPay: "1546.82" });
    expect(viaGross.totals.differenceCents).toBe(result.totals.differenceCents);
    expect(viaGross.findings.some((finding) => finding.code === "PERIOD_UNDERPAID")).toBe(true);
  });

  it("says nothing when the employer paid correctly", () => {
    const correct = run("fortnight.csv", { actualGrossPay: "1937.04" });
    expect(correct.findings.some((finding) => finding.code === "PERIOD_UNDERPAID")).toBe(false);
    expect(correct.totals.differenceCents).toBe(0);
  });

  it("stays quiet about a few cents of rounding", () => {
    const nearly = run("fortnight.csv", { actualGrossPay: "1937.01" });
    expect(nearly.findings.some((finding) => finding.code === "PERIOD_UNDERPAID")).toBe(false);
  });

  it("speaks up once the gap is larger than the tolerance", () => {
    const under = run("fortnight.csv", { actualGrossPay: "1936.00" });
    expect(under.findings.some((finding) => finding.code === "PERIOD_UNDERPAID")).toBe(true);
  });

  it("notes an overpayment without calling it a problem", () => {
    const over = run("fortnight.csv", { actualGrossPay: "2000.00" });
    const finding = over.findings.find((entry) => entry.code === "PERIOD_OVERPAID");
    expect(finding?.severity).toBe("info");
  });
});

describe("hours limits", () => {
  it("warns when a day runs past 11 ordinary hours", () => {
    const result = verifyFortnight(registry, {
      employee: { classificationId: "level-1", employmentType: "casual" },
      jurisdiction: "AU-VIC",
      shifts: [{ date: "2026-11-02", start: "08:00", end: "20:00" }],
    });

    const finding = result.findings.find((entry) => entry.code === "DAILY_HOURS_EXCEEDED");
    expect(finding?.severity).toBe("warning");
    expect(finding?.message).toMatch(/does not price overtime/);
  });

  it("warns when a week runs past 38 ordinary hours", () => {
    const shifts = ["02", "03", "04", "05", "06", "07"].map((day) => ({
      date: `2026-11-${day}`,
      start: "09:00",
      end: "17:00",
    }));

    const result = verifyFortnight(registry, {
      employee: { classificationId: "level-1", employmentType: "casual" },
      jurisdiction: "AU-VIC",
      shifts,
    });

    expect(result.findings.some((finding) => finding.code === "WEEKLY_HOURS_EXCEEDED")).toBe(true);
  });
});

describe("daylight saving", () => {
  it("flags a shift that runs across the transition instead of silently guessing", () => {
    // Daylight saving ends in Melbourne at 3:00 am on Sunday 5 April 2026.
    const result = verifyFortnight(registry, {
      employee: { classificationId: "level-1", employmentType: "casual" },
      jurisdiction: "AU-VIC",
      shifts: [{ date: "2026-04-04", start: "22:00", end: "06:00" }],
    });

    const finding = result.findings.find((entry) => entry.code === "DST_TRANSITION");
    expect(finding?.severity).toBe("warning");
    expect(finding?.message).toMatch(/daylight saving/);
  });

  it("says nothing on an ordinary overnight shift", () => {
    const result = verifyFortnight(registry, {
      employee: { classificationId: "level-1", employmentType: "casual" },
      jurisdiction: "AU-VIC",
      shifts: [{ date: "2026-11-06", start: "22:00", end: "06:00" }],
    });

    expect(result.findings.some((finding) => finding.code === "DST_TRANSITION")).toBe(false);
  });
});
