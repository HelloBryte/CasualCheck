/**
 * Resolves *which* reference data applies to a date.
 *
 * This is the piece that makes an annual Fair Work increase a data change. The
 * engine never names a financial year; it asks the registry for the rate set
 * in force on the day a shift was worked. Adding next year's rates means
 * dropping a JSON file into `data/awards/MA000003/` — the loader picks it up,
 * the schema validates it, and this resolver starts using it on its effective
 * date.
 */

import { parseAwardRateSet, type AwardRateSet } from "./award/schema.ts";
import { parseHolidayCalendar, type Holiday, type HolidayCalendar } from "./holidays/schema.ts";
import { MINUTES_PER_DAY, parseIsoDate, parseTimeToMinutes, type IsoDate } from "./time.ts";

export type RawDataset = {
  /** Parsed JSON, keyed by a name used in error messages. */
  awards: Array<{ name: string; data: unknown }>;
  holidays: Array<{ name: string; data: unknown }>;
};

/** A public holiday reduced to the minutes of the day it covers. */
export type HolidayWindow = {
  name: string;
  /** Minute of day, inclusive. */
  from: number;
  /** Minute of day, exclusive. */
  to: number;
  partDay: boolean;
};

export type Registry = {
  awardCode: string;
  awardTitle: string;
  /** Rate sets, oldest first. */
  rateSets: readonly AwardRateSet[];
  calendars: readonly HolidayCalendar[];
  /** The rate set in force on `date`. */
  rateSetFor: (date: IsoDate) => AwardRateSet;
  /** Public holiday windows covering `date` in the given jurisdiction. */
  holidayWindowsOn: (jurisdiction: string, date: IsoDate) => HolidayWindow[];
  jurisdictions: () => string[];
  /** Years a jurisdiction has a calendar for, so gaps can be reported. */
  coveredYears: (jurisdiction: string) => number[];
};

function toWindow(holiday: Holiday): HolidayWindow {
  const partDay = holiday.from !== undefined && holiday.to !== undefined;
  return {
    name: holiday.name,
    from: holiday.from === undefined ? 0 : parseTimeToMinutes(holiday.from),
    to: holiday.to === undefined ? MINUTES_PER_DAY : parseTimeToMinutes(holiday.to),
    partDay,
  };
}

export function createRegistry(raw: RawDataset): Registry {
  if (raw.awards.length === 0) {
    throw new Error("No award rate sets were found — data/awards is empty");
  }

  const rateSets = raw.awards
    .map((entry) => parseAwardRateSet(entry.data, entry.name))
    .sort((a, b) => a.version.effectiveFrom.localeCompare(b.version.effectiveFrom));

  const codes = new Set(rateSets.map((set) => set.award.code));
  if (codes.size > 1) {
    throw new Error(
      `Rate sets for more than one award were loaded together: ${[...codes].sort().join(", ")}`,
    );
  }

  for (let index = 1; index < rateSets.length; index += 1) {
    const previous = rateSets[index - 1] as AwardRateSet;
    const current = rateSets[index] as AwardRateSet;

    if (previous.version.effectiveFrom === current.version.effectiveFrom) {
      throw new Error(
        `Two rate sets both take effect on ${current.version.effectiveFrom}`,
      );
    }
    if (previous.version.effectiveTo === null) {
      throw new Error(
        `The ${previous.version.label} rate set is open-ended but ${current.version.label} ` +
          `starts on ${current.version.effectiveFrom} — set its effectiveTo`,
      );
    }
    if (previous.version.effectiveTo >= current.version.effectiveFrom) {
      throw new Error(
        `The ${previous.version.label} and ${current.version.label} rate sets overlap`,
      );
    }
  }

  const calendars = raw.holidays.map((entry) => parseHolidayCalendar(entry.data, entry.name));

  const calendarIndex = new Map<string, HolidayCalendar>();
  for (const calendar of calendars) {
    const key = `${calendar.jurisdiction}:${calendar.year}`;
    if (calendarIndex.has(key)) {
      throw new Error(`Two holiday calendars were loaded for ${key}`);
    }
    calendarIndex.set(key, calendar);
  }

  const first = rateSets[0] as AwardRateSet;

  return {
    awardCode: first.award.code,
    awardTitle: first.award.title,
    rateSets,
    calendars,

    rateSetFor(date: IsoDate): AwardRateSet {
      parseIsoDate(date); // reject a malformed date before it silently misses every range

      const match = rateSets.find(
        (set) =>
          set.version.effectiveFrom <= date &&
          (set.version.effectiveTo === null || date <= set.version.effectiveTo),
      );

      if (!match) {
        const available = rateSets
          .map((set) => `${set.version.label} (from ${set.version.effectiveFrom})`)
          .join(", ");
        throw new Error(
          `No ${first.award.code} rate set covers ${date}. Loaded: ${available}. ` +
            `Add the rate set for that period to data/awards/${first.award.code}/.`,
        );
      }

      return match;
    },

    holidayWindowsOn(jurisdiction: string, date: IsoDate): HolidayWindow[] {
      const { year } = parseIsoDate(date);
      const calendar = calendarIndex.get(`${jurisdiction}:${year}`);

      if (!calendar) {
        throw new Error(
          `No ${jurisdiction} public holiday calendar for ${year}. ` +
            `Add data/holidays/${jurisdiction}-${year}.json.`,
        );
      }

      return calendar.holidays
        .filter((holiday) => holiday.date === date)
        .map(toWindow)
        .sort((a, b) => a.from - b.from);
    },

    jurisdictions(): string[] {
      return [...new Set(calendars.map((calendar) => calendar.jurisdiction))].sort();
    },

    coveredYears(jurisdiction: string): number[] {
      return calendars
        .filter((calendar) => calendar.jurisdiction === jurisdiction)
        .map((calendar) => calendar.year)
        .sort((a, b) => a - b);
    },
  };
}
