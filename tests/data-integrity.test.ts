/**
 * Guards on the reference data itself.
 *
 * These are the tests that make it safe for someone to open a JSON file next
 * July, change some numbers, and trust the result.
 */

import { describe, expect, it } from "vitest";
import { loadRawDataset, loadRegistry } from "../src/data/load.ts";
import { parseAwardRateSet } from "../src/core/award/schema.ts";
import { parseHolidayCalendar } from "../src/core/holidays/schema.ts";
import { createRegistry } from "../src/core/registry.ts";
import { weekdayOf } from "../src/core/time.ts";

const raw = loadRawDataset();
const registry = loadRegistry();

describe("everything on disk is valid", () => {
  it("finds award rate sets and holiday calendars", () => {
    expect(raw.awards.length).toBeGreaterThanOrEqual(2);
    expect(raw.holidays.length).toBeGreaterThanOrEqual(2);
  });

  for (const entry of raw.awards) {
    it(`data/awards/MA000003/${entry.name} matches the schema`, () => {
      expect(() => parseAwardRateSet(entry.data, entry.name)).not.toThrow();
    });
  }

  for (const entry of raw.holidays) {
    it(`data/holidays/${entry.name} matches the schema`, () => {
      expect(() => parseHolidayCalendar(entry.data, entry.name)).not.toThrow();
    });
  }

  it("names each file after the date it takes effect", () => {
    for (const entry of raw.awards) {
      const rateSet = parseAwardRateSet(entry.data, entry.name);
      expect(entry.name).toBe(`${rateSet.version.effectiveFrom}.json`);
    }
  });
});

describe("every rate set records where it came from", () => {
  for (const rateSet of registry.rateSets) {
    describe(rateSet.version.label, () => {
      it("cites an instrument and a retrieval date", () => {
        expect(rateSet.version.source.instrument.length).toBeGreaterThan(20);
        expect(rateSet.version.source.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      });

      it("says how far it can be trusted", () => {
        expect(["published-determination", "derived-cross-checked"]).toContain(
          rateSet.version.confidence,
        );
      });

      it("shows its working if it was derived rather than read off a determination", () => {
        if (rateSet.version.confidence === "derived-cross-checked") {
          expect(rateSet.version.source.derivation).toBeTruthy();
          expect(rateSet.version.source.crossCheckedAgainst?.length ?? 0).toBeGreaterThanOrEqual(2);
          expect(rateSet.version.notes).toMatch(/[Cc]onfirm/);
        }
      });
    });
  }
});

describe("bands cover every hour of every week", () => {
  for (const rateSet of registry.rateSets) {
    it(`${rateSet.version.label} leaves no gap and no tie`, () => {
      // A shift can start at any minute, so every minute of every weekday must
      // resolve to exactly one highest-priority band.
      const weekdays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

      for (const weekday of weekdays) {
        for (let minute = 0; minute < 1440; minute += 1) {
          const matches = rateSet.bands.filter((band) => {
            if (band.rule.type !== "day-time") return false;
            const from = Number(band.rule.from.slice(0, 2)) * 60 + Number(band.rule.from.slice(3));
            const to = Number(band.rule.to.slice(0, 2)) * 60 + Number(band.rule.to.slice(3));
            return band.rule.days.includes(weekday) && minute >= from && minute < to;
          });

          expect(matches.length, `${weekday} minute ${minute}`).toBe(1);
        }
      }
    });
  }
});

describe("holiday calendars", () => {
  it("covers Victoria for every year the rate sets can price", () => {
    expect(registry.jurisdictions()).toContain("AU-VIC");
    expect(registry.coveredYears("AU-VIC")).toEqual([2025, 2026]);
  });

  it("says clearly which file is missing when a year is not covered", () => {
    expect(() => registry.holidayWindowsOn("AU-VIC", "2030-01-01")).toThrow(
      /data\/holidays\/AU-VIC-2030\.json/,
    );
  });

  it("puts Christmas Day on the right weekday in each year", () => {
    expect(weekdayOf("2025-12-25")).toBe("thu");
    expect(weekdayOf("2026-12-25")).toBe("fri");
  });

  it("gives Boxing Day 2026 a substitute holiday because it falls on a Saturday", () => {
    const substitute = registry.holidayWindowsOn("AU-VIC", "2026-12-28");
    expect(substitute).toHaveLength(1);
    expect(substitute[0]?.name).toMatch(/Boxing Day/);
  });

  it("does not substitute Anzac Day, which Victoria leaves on the weekend", () => {
    expect(registry.holidayWindowsOn("AU-VIC", "2026-04-25")).toHaveLength(1);
    expect(registry.holidayWindowsOn("AU-VIC", "2026-04-27")).toHaveLength(0);
  });

  it("models Christmas Eve as a part-day holiday from 7:00 pm", () => {
    const [christmasEve] = registry.holidayWindowsOn("AU-VIC", "2025-12-24");
    expect(christmasEve?.partDay).toBe(true);
    expect(christmasEve?.from).toBe(19 * 60);
    expect(christmasEve?.to).toBe(24 * 60);
  });

  it("models Christmas Day as a full day", () => {
    const [christmas] = registry.holidayWindowsOn("AU-VIC", "2025-12-25");
    expect(christmas?.partDay).toBe(false);
    expect(christmas?.from).toBe(0);
    expect(christmas?.to).toBe(1440);
  });
});

describe("the schema catches a bad edit", () => {
  const base = () => structuredClone(raw.awards[0]?.data) as Record<string, unknown>;

  it("catches an hourly rate that does not match the weekly rate", () => {
    const broken = base();
    const classifications = broken["classifications"] as Array<Record<string, unknown>>;
    (classifications[0] as Record<string, unknown>)["hourlyRate"] = "99.99";

    expect(() => parseAwardRateSet(broken, "broken.json")).toThrow(/hourlyRate says 99\.99/);
  });

  it("catches a classification that is missing a band", () => {
    const broken = base();
    const classifications = broken["classifications"] as Array<Record<string, unknown>>;
    const multipliers = (classifications[0] as Record<string, unknown>)["multipliers"] as Record<
      string,
      unknown
    >;
    delete multipliers["saturday"];

    expect(() => parseAwardRateSet(broken, "broken.json")).toThrow(/no multiplier for band/);
  });

  it("catches a rate written as a number instead of a quoted decimal", () => {
    const broken = base();
    const classifications = broken["classifications"] as Array<Record<string, unknown>>;
    (classifications[0] as Record<string, unknown>)["weeklyRate"] = 1008.9;

    expect(() => parseAwardRateSet(broken, "broken.json")).toThrow();
  });

  it("catches a rate with sub-cent precision", () => {
    const broken = base();
    const classifications = broken["classifications"] as Array<Record<string, unknown>>;
    (classifications[0] as Record<string, unknown>)["weeklyRate"] = "1008.905";

    expect(() => parseAwardRateSet(broken, "broken.json")).toThrow(/2 decimal places/);
  });

  it("names the file that is wrong", () => {
    const broken = base();
    delete broken["classifications"];

    expect(() => parseAwardRateSet(broken, "2027-07-01.json")).toThrow(/2027-07-01\.json/);
  });

  it("catches two rate sets for different awards loaded together", () => {
    const other = base();
    other["award"] = { code: "MA000004", title: "General Retail Industry Award 2020" };

    expect(() =>
      createRegistry({ awards: [...raw.awards, { name: "other.json", data: other }], holidays: raw.holidays }),
    ).toThrow(/more than one award/);
  });
});

describe("the holiday schema catches a bad edit", () => {
  const base = () => structuredClone(raw.holidays[0]?.data) as Record<string, unknown>;

  it("catches a holiday in the wrong year", () => {
    const broken = base();
    const holidays = broken["holidays"] as Array<Record<string, unknown>>;
    (holidays[0] as Record<string, unknown>)["date"] = "2099-01-01";

    expect(() => parseHolidayCalendar(broken, "broken.json")).toThrow(/is not in 20\d\d/);
  });

  it("catches a part-day holiday with only one end of the window", () => {
    const broken = base();
    const holidays = broken["holidays"] as Array<Record<string, unknown>>;
    (holidays[0] as Record<string, unknown>)["from"] = "19:00";

    expect(() => parseHolidayCalendar(broken, "broken.json")).toThrow(/both from and to/);
  });

  it("catches holidays listed out of order", () => {
    const broken = base();
    const holidays = broken["holidays"] as Array<Record<string, unknown>>;
    broken["holidays"] = [...holidays].reverse();

    expect(() => parseHolidayCalendar(broken, "broken.json")).toThrow(/date order/);
  });
});
