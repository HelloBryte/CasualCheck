/**
 * One test per loading case.
 *
 * Each test pins a single penalty band: which stretch of the shift it covers,
 * what it is called, and the dollar rate it produces. Rates are the 2025-26
 * casual level 1 figures unless a test says otherwise.
 *
 * The week of Monday 1 September 2025 is used throughout because it contains
 * no public holidays, so a weekday test cannot pass for the wrong reason.
 */

import { describe, expect, it } from "vitest";
import { loadRegistry } from "../src/data/load.ts";
import { verifyFortnight } from "../src/core/engine/verify.ts";
import { formatCents } from "../src/core/money.ts";
import type { EmployeeInput, ShiftInput } from "../src/core/engine/types.ts";

const registry = loadRegistry();

const CASUAL_LEVEL_1: EmployeeInput = {
  classificationId: "level-1",
  employmentType: "casual",
};

/** A compact view of a shift's breakdown: band, duration, hourly rate. */
function breakdown(shift: ShiftInput, employee: EmployeeInput = CASUAL_LEVEL_1) {
  const result = verifyFortnight(registry, {
    employee,
    jurisdiction: "AU-VIC",
    shifts: [shift],
  });

  const [only] = result.shifts;
  if (!only) throw new Error("expected one shift");

  return {
    segments: only.segments.map((segment) => ({
      band: segment.bandId,
      date: segment.date,
      minutes: segment.minutes,
      rate: formatCents(segment.rateCents),
      amount: formatCents(segment.amountCents),
    })),
    total: formatCents(only.expectedCents),
  };
}

describe("ordinary hours", () => {
  it("prices Monday to Friday 6:00 am to 10:00 pm at the base casual rate", () => {
    const { segments, total } = breakdown({
      date: "2025-09-01", // Monday
      start: "09:00",
      end: "17:00",
    });

    expect(segments).toEqual([
      { band: "ordinary", date: "2025-09-01", minutes: 480, rate: "33.19", amount: "265.52" },
    ]);
    expect(total).toBe("265.52");
  });
});

describe("evening loading — Monday to Friday, 10:00 pm to midnight", () => {
  it("splits at 10:00 pm and lifts only the hours after it", () => {
    const { segments, total } = breakdown({
      date: "2025-09-01", // Monday
      start: "21:00",
      end: "24:00",
    });

    expect(segments).toEqual([
      { band: "ordinary", date: "2025-09-01", minutes: 60, rate: "33.19", amount: "33.19" },
      { band: "evening", date: "2025-09-01", minutes: 120, rate: "35.84", amount: "71.68" },
    ]);
    expect(total).toBe("104.87");
  });
});

describe("after-midnight loading — Monday to Friday, midnight to 6:00 am", () => {
  it("prices the small hours of a weekday at 140% for a casual", () => {
    const { segments, total } = breakdown({
      date: "2025-09-02", // Tuesday
      start: "00:00",
      end: "06:00",
    });

    expect(segments).toEqual([
      { band: "after-midnight", date: "2025-09-02", minutes: 360, rate: "37.17", amount: "223.02" },
    ]);
    expect(total).toBe("223.02");
  });

  it("stops at 6:00 am and reverts to ordinary time", () => {
    const { segments } = breakdown({
      date: "2025-09-02",
      start: "04:00",
      end: "08:00",
    });

    expect(segments).toEqual([
      { band: "after-midnight", date: "2025-09-02", minutes: 120, rate: "37.17", amount: "74.34" },
      { band: "ordinary", date: "2025-09-02", minutes: 120, rate: "33.19", amount: "66.38" },
    ]);
  });
});

describe("Saturday loading", () => {
  it("prices the whole day at 150% for a casual, including before 6:00 am", () => {
    const { segments, total } = breakdown({
      date: "2025-09-06", // Saturday
      start: "03:00",
      end: "11:00",
    });

    // The after-midnight band is Monday to Friday only, so 3:00 am on a
    // Saturday is Saturday rates, not the 140% weekday small-hours rate.
    expect(segments).toEqual([
      { band: "saturday", date: "2025-09-06", minutes: 480, rate: "39.83", amount: "318.64" },
    ]);
    expect(total).toBe("318.64");
  });
});

describe("Sunday loading", () => {
  it("pays a level 1 employee 150% as a casual", () => {
    const { segments, total } = breakdown({
      date: "2025-09-07", // Sunday
      start: "09:00",
      end: "17:00",
    });

    expect(segments).toEqual([
      { band: "sunday", date: "2025-09-07", minutes: 480, rate: "39.83", amount: "318.64" },
    ]);
    expect(total).toBe("318.64");
  });

  it("pays a level 2 employee 175% as a casual — the award splits Sunday by level", () => {
    const { segments, total } = breakdown(
      { date: "2025-09-07", start: "09:00", end: "17:00" },
      { classificationId: "level-2", employmentType: "casual" },
    );

    expect(segments).toEqual([
      { band: "sunday", date: "2025-09-07", minutes: 480, rate: "49.21", amount: "393.68" },
    ]);
    expect(total).toBe("393.68");
  });

  it("pays a level 1 employee less on Sunday than a level 2 employee", () => {
    const levelOne = breakdown({ date: "2025-09-07", start: "09:00", end: "17:00" });
    const levelTwo = breakdown(
      { date: "2025-09-07", start: "09:00", end: "17:00" },
      { classificationId: "level-2", employmentType: "casual" },
    );

    expect(Number(levelOne.total)).toBeLessThan(Number(levelTwo.total));
  });
});

describe("public holiday rates", () => {
  it("pays 250% for a casual on a full-day public holiday", () => {
    const { segments, total } = breakdown({
      date: "2025-12-25", // Christmas Day, a Thursday
      start: "09:00",
      end: "17:00",
    });

    expect(segments).toEqual([
      {
        band: "public-holiday",
        date: "2025-12-25",
        minutes: 480,
        rate: "66.38",
        amount: "531.04",
      },
    ]);
    expect(total).toBe("531.04");
  });

  it("overrides the Saturday rate when a public holiday falls on a Saturday", () => {
    // Anzac Day 2026 is a Saturday, and Victoria does not move it to a weekday.
    // Both bands match, so this is decided by the public holiday band's higher
    // priority rather than by the order the bands happen to be listed in.
    const { segments } = breakdown({
      date: "2026-04-25",
      start: "09:00",
      end: "17:00",
    });

    expect(segments).toEqual([
      {
        band: "public-holiday",
        date: "2026-04-25",
        minutes: 480,
        rate: "66.38", // 250% of the 2025-26 base — April 2026 is still the 2025-26 rate year
        amount: "531.04",
      },
    ]);

    const saturdayRate = breakdown({ date: "2025-09-06", start: "09:00", end: "17:00" });
    expect(Number(segments[0]?.rate)).toBeGreaterThan(Number(saturdayRate.segments[0]?.rate));
  });

  it("applies a part-day public holiday only for the hours it covers", () => {
    // Christmas Eve is a public holiday in Victoria from 7:00 pm to midnight.
    const { segments, total } = breakdown({
      date: "2025-12-24", // Wednesday
      start: "17:00",
      end: "23:00",
    });

    expect(segments).toEqual([
      { band: "ordinary", date: "2025-12-24", minutes: 120, rate: "33.19", amount: "66.38" },
      {
        band: "public-holiday",
        date: "2025-12-24",
        minutes: 240,
        rate: "66.38",
        amount: "265.52",
      },
    ]);
    expect(total).toBe("331.90");
  });

  it("lets the public holiday band outrank the evening band after 10:00 pm", () => {
    const { segments } = breakdown({
      date: "2025-12-24",
      start: "21:00",
      end: "23:00",
    });

    // 9:00 pm to 10:00 pm would be ordinary and 10:00 pm to 11:00 pm would be
    // the evening loading, but the part-day holiday started at 7:00 pm.
    expect(segments.every((segment) => segment.band === "public-holiday")).toBe(true);
  });
});

describe("junior rates", () => {
  it("prices a 17-year-old casual on a Saturday from the junior percentage", () => {
    const { segments, total } = breakdown(
      { date: "2025-09-06", start: "09:00", end: "17:00" },
      { classificationId: "level-1", employmentType: "casual", age: 17 },
    );

    expect(segments).toEqual([
      { band: "saturday", date: "2025-09-06", minutes: 480, rate: "23.90", amount: "191.20" },
    ]);
    expect(total).toBe("191.20");
  });
});

describe("permanent versus casual", () => {
  it("pays a casual 25 percentage points more than a full-time employee in every band", () => {
    const bands: Array<[string, ShiftInput]> = [
      ["ordinary", { date: "2025-09-01", start: "09:00", end: "17:00" }],
      ["evening", { date: "2025-09-01", start: "22:00", end: "24:00" }],
      ["after-midnight", { date: "2025-09-02", start: "00:00", end: "06:00" }],
      ["saturday", { date: "2025-09-06", start: "09:00", end: "17:00" }],
      ["sunday", { date: "2025-09-07", start: "09:00", end: "17:00" }],
      ["public-holiday", { date: "2025-12-25", start: "09:00", end: "17:00" }],
    ];

    for (const [band, shift] of bands) {
      const casual = breakdown(shift, { classificationId: "level-1", employmentType: "casual" });
      const permanent = breakdown(shift, {
        classificationId: "level-1",
        employmentType: "full-time",
      });

      const casualSegment = casual.segments.find((segment) => segment.band === band);
      const permanentSegment = permanent.segments.find((segment) => segment.band === band);

      expect(casualSegment, `casual ${band}`).toBeDefined();
      expect(permanentSegment, `permanent ${band}`).toBeDefined();

      // 25% of the $26.55 base is $6.6375, which rounds to $6.64 in some bands
      // and $6.63 in others — so this checks the gap, not an exact constant.
      const gap = Number(casualSegment?.rate) - Number(permanentSegment?.rate);
      expect(gap, `casual loading on ${band}`).toBeCloseTo(6.64, 1);
    }
  });
});
