/**
 * Shift segmentation: midnight crossings, unpaid breaks, and the input
 * validation that stops a nonsensical shift being priced as if it made sense.
 */

import { describe, expect, it } from "vitest";
import { loadRegistry } from "../src/data/load.ts";
import { verifyFortnight } from "../src/core/engine/verify.ts";
import { shiftGeometry } from "../src/core/engine/segments.ts";
import { formatCents } from "../src/core/money.ts";
import type { EmployeeInput, ShiftInput } from "../src/core/engine/types.ts";

const registry = loadRegistry();
const CASUAL_LEVEL_1: EmployeeInput = { classificationId: "level-1", employmentType: "casual" };

function breakdown(shift: ShiftInput) {
  const result = verifyFortnight(registry, {
    employee: CASUAL_LEVEL_1,
    jurisdiction: "AU-VIC",
    shifts: [shift],
  });

  const [only] = result.shifts;
  if (!only) throw new Error("expected one shift");

  return {
    segments: only.segments.map((segment) => ({
      band: segment.bandId,
      date: segment.date,
      from: segment.startMinute,
      to: segment.endMinute,
      minutes: segment.minutes,
      amount: formatCents(segment.amountCents),
    })),
    total: formatCents(only.expectedCents),
  };
}

describe("shifts that run past midnight", () => {
  it("splits a Friday night into ordinary, evening and Saturday", () => {
    const { segments, total } = breakdown({
      date: "2025-09-05", // Friday
      start: "18:00",
      end: "01:00",
    });

    expect(segments).toEqual([
      { band: "ordinary", date: "2025-09-05", from: 1080, to: 1320, minutes: 240, amount: "132.76" },
      { band: "evening", date: "2025-09-05", from: 1320, to: 1440, minutes: 120, amount: "71.68" },
      { band: "saturday", date: "2025-09-06", from: 0, to: 60, minutes: 60, amount: "39.83" },
    ]);
    expect(total).toBe("244.27");
  });

  it("moves from Saturday to Sunday rates at midnight, not to the weekday small-hours rate", () => {
    const { segments, total } = breakdown({
      date: "2025-09-06", // Saturday
      start: "20:00",
      end: "02:00",
    });

    expect(segments).toEqual([
      { band: "saturday", date: "2025-09-06", from: 1200, to: 1440, minutes: 240, amount: "159.32" },
      { band: "sunday", date: "2025-09-07", from: 0, to: 120, minutes: 120, amount: "79.66" },
    ]);
    expect(total).toBe("238.98");
  });

  it("moves from Sunday into the Monday after-midnight band", () => {
    const { segments, total } = breakdown({
      date: "2025-09-07", // Sunday
      start: "20:00",
      end: "02:00",
    });

    expect(segments).toEqual([
      { band: "sunday", date: "2025-09-07", from: 1200, to: 1440, minutes: 240, amount: "159.32" },
      {
        band: "after-midnight",
        date: "2025-09-08",
        from: 0,
        to: 120,
        minutes: 120,
        amount: "74.34",
      },
    ]);
    expect(total).toBe("233.66");
  });

  it("treats an end time of 24:00 as midnight at the end of the same day", () => {
    const midnight = breakdown({ date: "2025-09-01", start: "22:00", end: "24:00" });
    const zero = breakdown({ date: "2025-09-01", start: "22:00", end: "00:00" });
    expect(midnight).toEqual(zero);
  });
});

describe("unpaid breaks", () => {
  it("removes the break from the paid time and leaves the rest untouched", () => {
    const { segments, total } = breakdown({
      date: "2025-09-01", // Monday
      start: "09:00",
      end: "17:00",
      unpaidBreaks: [{ start: "12:00", end: "12:30" }],
    });

    expect(segments).toEqual([
      { band: "ordinary", date: "2025-09-01", from: 540, to: 720, minutes: 180, amount: "99.57" },
      { band: "ordinary", date: "2025-09-01", from: 750, to: 1020, minutes: 270, amount: "149.36" },
    ]);
    expect(total).toBe("248.93");
  });

  it("takes the break out of the band it actually falls in", () => {
    // The break lands after 10:00 pm, so it comes out of the evening loading —
    // which is exactly what a single "30 minutes unpaid" figure could not say.
    const { segments, total } = breakdown({
      date: "2025-09-05", // Friday
      start: "18:00",
      end: "01:00",
      unpaidBreaks: [{ start: "22:00", end: "22:30" }],
    });

    expect(segments).toEqual([
      { band: "ordinary", date: "2025-09-05", from: 1080, to: 1320, minutes: 240, amount: "132.76" },
      { band: "evening", date: "2025-09-05", from: 1350, to: 1440, minutes: 90, amount: "53.76" },
      { band: "saturday", date: "2025-09-06", from: 0, to: 60, minutes: 60, amount: "39.83" },
    ]);
    expect(total).toBe("226.35");
  });

  it("places a break correctly on the far side of midnight", () => {
    const geometry = shiftGeometry({
      date: "2025-09-05",
      start: "22:00",
      end: "06:00",
      unpaidBreaks: [{ start: "02:00", end: "02:30" }],
    });

    expect(geometry.paidMinutes).toBe(450); // 8 hours less 30 minutes
    expect(geometry.paidIntervals).toEqual([
      { start: 1320, end: 1560 }, // 10:00 pm to 2:00 am
      { start: 1590, end: 1800 }, // 2:30 am to 6:00 am
    ]);
  });
});

describe("input validation", () => {
  const cases: Array<[string, ShiftInput, RegExp]> = [
    [
      "a shift with no duration",
      { date: "2025-09-01", start: "09:00", end: "09:00" },
      /positive duration/,
    ],
    [
      "a break that runs outside the shift",
      {
        date: "2025-09-01",
        start: "09:00",
        end: "12:00",
        unpaidBreaks: [{ start: "13:00", end: "13:30" }],
      },
      /outside the shift/,
    ],
    [
      "overlapping breaks",
      {
        date: "2025-09-01",
        start: "09:00",
        end: "17:00",
        unpaidBreaks: [
          { start: "12:00", end: "13:00" },
          { start: "12:30", end: "13:30" },
        ],
      },
      /overlapping breaks/,
    ],
    [
      "a shift that is entirely break",
      {
        date: "2025-09-01",
        start: "09:00",
        end: "10:00",
        unpaidBreaks: [{ start: "09:00", end: "10:00" }],
      },
      /entirely unpaid break/,
    ],
    ["an impossible time", { date: "2025-09-01", start: "25:00", end: "26:00" }, /valid time/],
    ["an impossible date", { date: "2025-02-30", start: "09:00", end: "17:00" }, /not a real date/],
  ];

  for (const [label, shift, message] of cases) {
    it(`rejects ${label}`, () => {
      expect(() => breakdown(shift)).toThrow(message);
    });
  }
});
