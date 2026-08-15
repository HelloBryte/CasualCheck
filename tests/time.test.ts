import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  formatDuration,
  formatMinutes,
  hasOffsetChange,
  parseIsoDate,
  parseTimeToMinutes,
  weekdayOf,
} from "../src/core/time.ts";

describe("weekdays", () => {
  const cases: Array<[string, string]> = [
    ["1970-01-01", "thu"], // the epoch
    ["2000-01-01", "sat"],
    ["2024-02-29", "thu"], // leap day
    ["2025-09-01", "mon"],
    ["2025-09-06", "sat"],
    ["2025-09-07", "sun"],
    ["2026-01-01", "thu"],
    ["2026-04-25", "sat"], // Anzac Day 2026
    ["2026-12-26", "sat"], // Boxing Day 2026
  ];

  for (const [date, weekday] of cases) {
    it(`${date} is a ${weekday}`, () => {
      expect(weekdayOf(date)).toBe(weekday);
    });
  }

  it("is not shifted by the host timezone", () => {
    // `new Date("2026-04-05")` is UTC midnight, which is 4 April in the
    // Americas. Easter Sunday 2026 must be a Sunday no matter where this runs.
    expect(weekdayOf("2026-04-05")).toBe("sun");
    expect(weekdayOf("2026-01-01")).toBe("thu");
  });
});

describe("date arithmetic", () => {
  it("crosses month and year boundaries", () => {
    expect(addDays("2025-01-31", 1)).toBe("2025-02-01");
    expect(addDays("2025-12-31", 1)).toBe("2026-01-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("handles leap years", () => {
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2024-02-29", 1)).toBe("2024-03-01");
    expect(addDays("2025-02-28", 1)).toBe("2025-03-01");
    expect(addDays("2000-02-28", 1)).toBe("2000-02-29"); // 2000 is a leap year
    expect(addDays("1900-02-28", 1)).toBe("1900-03-01"); // 1900 is not
  });

  it("round-trips", () => {
    for (const date of ["2025-07-01", "2026-02-28", "2026-12-31"]) {
      expect(addDays(addDays(date, 37), -37)).toBe(date);
    }
  });

  it("measures a fortnight", () => {
    expect(daysBetween("2026-08-03", "2026-08-16")).toBe(13);
    expect(daysBetween("2025-12-25", "2026-01-01")).toBe(7);
  });
});

describe("date validation", () => {
  it("rejects days that do not exist", () => {
    expect(() => parseIsoDate("2025-02-30")).toThrow(/not a real date/);
    expect(() => parseIsoDate("2025-04-31")).toThrow(/not a real date/);
    expect(() => parseIsoDate("2025-02-29")).toThrow(/not a real date/); // 2025 is not a leap year
  });

  it("rejects malformed dates", () => {
    for (const value of ["2025-13-01", "2025-00-10", "25-01-01", "2025/01/01", ""]) {
      expect(() => parseIsoDate(value), value).toThrow();
    }
  });

  it("accepts a real leap day", () => {
    expect(() => parseIsoDate("2024-02-29")).not.toThrow();
  });
});

describe("times", () => {
  it("reads minutes since midnight", () => {
    expect(parseTimeToMinutes("00:00")).toBe(0);
    expect(parseTimeToMinutes("09:30")).toBe(570);
    expect(parseTimeToMinutes("22:00")).toBe(1320);
  });

  it('accepts "24:00" as midnight at the end of a day', () => {
    expect(parseTimeToMinutes("24:00")).toBe(1440);
  });

  it("rejects impossible times", () => {
    for (const value of ["25:00", "12:60", "24:01", "9:5", "noon"]) {
      expect(() => parseTimeToMinutes(value), value).toThrow();
    }
  });

  it("formats back", () => {
    expect(formatMinutes(0)).toBe("00:00");
    expect(formatMinutes(1320)).toBe("22:00");
    expect(formatMinutes(1440)).toBe("24:00");
  });

  it("describes durations for humans", () => {
    expect(formatDuration(480)).toBe("8 h");
    expect(formatDuration(450)).toBe("7 h 30 m");
    expect(formatDuration(45)).toBe("45 m");
  });
});

describe("daylight saving detection", () => {
  it("spots the April transition in Melbourne", () => {
    // Daylight saving ends on the first Sunday in April: 5 April 2026.
    expect(hasOffsetChange("Australia/Melbourne", "2026-04-04", "2026-04-05")).toBe(true);
  });

  it("spots the October transition in Melbourne", () => {
    // Daylight saving starts on the first Sunday in October: 4 October 2026.
    expect(hasOffsetChange("Australia/Melbourne", "2026-10-03", "2026-10-04")).toBe(true);
  });

  it("stays quiet on an ordinary night", () => {
    expect(hasOffsetChange("Australia/Melbourne", "2025-09-05", "2025-09-06")).toBe(false);
    expect(hasOffsetChange("Australia/Melbourne", "2025-12-24", "2025-12-25")).toBe(false);
  });

  it("stays quiet for a zone without daylight saving", () => {
    expect(hasOffsetChange("Australia/Brisbane", "2026-04-04", "2026-04-05")).toBe(false);
  });
});
