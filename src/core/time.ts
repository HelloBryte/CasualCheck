/**
 * Civil (wall-clock) date and time handling.
 *
 * Penalty rates are defined in wall-clock terms: "Saturday", "after 10:00 pm".
 * Converting those to instants and back is how payroll code grows off-by-one
 * bugs, because `new Date("2026-04-05")` is parsed as UTC midnight and lands on
 * the previous day for anyone west of Greenwich — and Melbourne is not.
 *
 * So this module never constructs a `Date` for date arithmetic. Dates are
 * calendar triples, times are minutes since local midnight, and the two are
 * combined into "minutes since midnight on the shift's start date". The single
 * place a real timezone matters — detecting a daylight-saving transition, where
 * wall-clock duration and elapsed duration genuinely differ — is isolated at
 * the bottom of this file and only ever produces a warning.
 */

export type IsoDate = string; // YYYY-MM-DD

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const MINUTES_PER_DAY = 1440;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

export type CivilDate = { year: number; month: number; day: number };

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  const lengths = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return lengths[month - 1] ?? 0;
}

export function parseIsoDate(value: string): CivilDate {
  const match = DATE_PATTERN.exec(value);
  if (!match) throw new Error(`Expected a date as YYYY-MM-DD, got ${JSON.stringify(value)}`);

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12) throw new Error(`${value} has an invalid month`);
  if (day < 1 || day > daysInMonth(year, month)) throw new Error(`${value} is not a real date`);

  return { year, month, day };
}

export function formatIsoDate(date: CivilDate): IsoDate {
  const month = String(date.month).padStart(2, "0");
  const day = String(date.day).padStart(2, "0");
  return `${date.year}-${month}-${day}`;
}

/**
 * Days since 1970-01-01, by Howard Hinnant's `days_from_civil`. Exact for any
 * year in range and, unlike `Date`, entirely free of timezone influence.
 */
export function daysFromCivil({ year, month, day }: CivilDate): number {
  const shiftedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(shiftedYear / 400);
  const yearOfEra = shiftedYear - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/** The inverse of {@link daysFromCivil}. */
export function civilFromDays(days: number): CivilDate {
  const shifted = days + 719468;
  const era = Math.floor(shifted / 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  );
  const year = yearOfEra + era * 400;
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime + (monthPrime < 10 ? 3 : -9);
  return { year: year + (month <= 2 ? 1 : 0), month, day };
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return formatIsoDate(civilFromDays(daysFromCivil(parseIsoDate(date)) + days));
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return daysFromCivil(parseIsoDate(to)) - daysFromCivil(parseIsoDate(from));
}

export function weekdayOf(date: IsoDate): Weekday {
  const days = daysFromCivil(parseIsoDate(date));
  const index = (((days + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
  return WEEKDAYS[index] as Weekday;
}

/**
 * Minutes since midnight. Accepts "24:00" for an end-of-day boundary, which the
 * award uses when it says a band runs "to midnight".
 */
export function parseTimeToMinutes(value: string): number {
  const match = TIME_PATTERN.exec(value);
  if (!match) throw new Error(`Expected a time as HH:MM, got ${JSON.stringify(value)}`);

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (minutes > 59) throw new Error(`${value} has an invalid minute`);
  if (hours > 24 || (hours === 24 && minutes !== 0)) throw new Error(`${value} is not a valid time`);

  return hours * 60 + minutes;
}

export function formatMinutes(minuteOfDay: number): string {
  const hours = Math.floor(minuteOfDay / 60);
  const minutes = minuteOfDay % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** "7 h 45 m", for humans reading a breakdown. */
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours === 0) return `${remainder} m`;
  if (remainder === 0) return `${hours} h`;
  return `${hours} h ${remainder} m`;
}

/** Decimal hours, for display only — never for pay arithmetic. */
export function minutesToHours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

// --- Daylight saving detection -------------------------------------------
//
// The only part of this file that needs a real timezone. A shift running
// across a DST transition has a wall-clock duration that differs from the
// hours actually worked by an hour. CasualCheck does not silently adjust for
// that; it flags the shift so a human decides.

/** UTC offset in minutes for a zone at a given instant. */
function zoneOffsetMinutes(timeZone: string, instant: number): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const parts = formatter.formatToParts(new Date(instant));
  const field = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  const asUtc = Date.UTC(
    field("year"),
    field("month") - 1,
    field("day"),
    field("hour"),
    field("minute"),
    field("second"),
  );

  return Math.round((asUtc - instant) / 60_000);
}

/**
 * True if the zone's UTC offset differs between two calendar dates — i.e. a
 * daylight-saving transition falls between them.
 */
export function hasOffsetChange(timeZone: string, from: IsoDate, to: IsoDate): boolean {
  if (from === to) return false;
  const at = (date: IsoDate): number => {
    const { year, month, day } = parseIsoDate(date);
    return zoneOffsetMinutes(timeZone, Date.UTC(year, month - 1, day, 12));
  };
  return at(from) !== at(to);
}
