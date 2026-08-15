/**
 * Splits a shift into the stretches of time that attract different rates.
 *
 * A Friday 6:00 pm to 1:00 am shift is not one rate. It is ordinary time until
 * 10:00 pm, evening time until midnight, and then — because midnight starts
 * Saturday — Saturday rates for the last hour. Getting this wrong is the most
 * common way a payslip quietly underpays, so the split is done explicitly and
 * every piece carries the reason it was priced the way it was.
 *
 * Boundaries come from the data, not from constants here: whatever times the
 * rate set's bands and the jurisdiction's holidays define become cut points.
 */

import { payForMinutes, type Cents } from "../money.ts";
import type { AwardRateSet, Classification, EmploymentType } from "../award/schema.ts";
import type { Registry } from "../registry.ts";
import {
  MINUTES_PER_DAY,
  addDays,
  parseTimeToMinutes,
  weekdayOf,
  type IsoDate,
} from "../time.ts";
import { bandRateFor } from "./rates.ts";
import type { Segment, SegmentKind, ShiftInput } from "./types.ts";

export type SegmentContext = {
  registry: Registry;
  rateSet: AwardRateSet;
  classification: Classification;
  employmentType: EmploymentType;
  baseHourlyCents: Cents;
  jurisdiction: string;
  /** The calendar date that absolute minute 0 refers to. */
  originDate: IsoDate;
};

export type Interval = { start: number; end: number };

export type ShiftGeometry = {
  /** Minutes from midnight on the shift's start date. */
  startAbs: number;
  endAbs: number;
  spanMinutes: number;
  paidIntervals: Interval[];
  paidMinutes: number;
};

/** Places a HH:MM time on the absolute timeline, at its first occurrence at or after `notBefore`. */
function absoluteTimeAtOrAfter(time: string, notBefore: number): number {
  let minute = parseTimeToMinutes(time);
  while (minute < notBefore) minute += MINUTES_PER_DAY;
  return minute;
}

export function shiftGeometry(shift: ShiftInput): ShiftGeometry {
  const startAbs = parseTimeToMinutes(shift.start);
  const rawEnd = parseTimeToMinutes(shift.end);

  if (rawEnd === startAbs) {
    throw new Error(
      `Shift on ${shift.date} starts and ends at ${shift.start}; a shift needs a positive duration`,
    );
  }

  const endAbs = rawEnd < startAbs ? rawEnd + MINUTES_PER_DAY : rawEnd;
  const spanMinutes = endAbs - startAbs;

  if (spanMinutes > MINUTES_PER_DAY) {
    throw new Error(`Shift on ${shift.date} is longer than 24 hours`);
  }

  const breaks = (shift.unpaidBreaks ?? [])
    .map((entry) => {
      const start = absoluteTimeAtOrAfter(entry.start, startAbs);
      const end = absoluteTimeAtOrAfter(entry.end, start);
      return { start, end };
    })
    .sort((a, b) => a.start - b.start);

  for (const [index, entry] of breaks.entries()) {
    if (entry.end <= entry.start) {
      throw new Error(`Shift on ${shift.date} has a break that ends before it starts`);
    }
    if (entry.start < startAbs || entry.end > endAbs) {
      throw new Error(`Shift on ${shift.date} has a break outside the shift`);
    }
    const previous = breaks[index - 1];
    if (previous && entry.start < previous.end) {
      throw new Error(`Shift on ${shift.date} has overlapping breaks`);
    }
  }

  const paidIntervals: Interval[] = [];
  let cursor = startAbs;
  for (const entry of breaks) {
    if (entry.start > cursor) paidIntervals.push({ start: cursor, end: entry.start });
    cursor = Math.max(cursor, entry.end);
  }
  if (cursor < endAbs) paidIntervals.push({ start: cursor, end: endAbs });

  const paidMinutes = paidIntervals.reduce((total, entry) => total + (entry.end - entry.start), 0);

  if (paidMinutes === 0) {
    throw new Error(`Shift on ${shift.date} is entirely unpaid break`);
  }

  return { startAbs, endAbs, spanMinutes, paidIntervals, paidMinutes };
}

export type ResolvedBand = {
  bandId: string;
  bandLabel: string;
  reason: string;
  holidayName?: string;
};

/**
 * Picks the band that applies at a moment. Highest priority wins, which is how
 * a public holiday overrides the Saturday rate on a Saturday holiday.
 */
export function resolveBand(
  context: SegmentContext,
  date: IsoDate,
  minuteOfDay: number,
): ResolvedBand {
  const holidayWindow = context.registry
    .holidayWindowsOn(context.jurisdiction, date)
    .find((window) => minuteOfDay >= window.from && minuteOfDay < window.to);

  const weekday = weekdayOf(date);

  const matches = context.rateSet.bands.filter((band) => {
    if (band.rule.type === "public-holiday") return holidayWindow !== undefined;
    return (
      band.rule.days.includes(weekday) &&
      minuteOfDay >= parseTimeToMinutes(band.rule.from) &&
      minuteOfDay < parseTimeToMinutes(band.rule.to)
    );
  });

  if (matches.length === 0) {
    throw new Error(
      `The ${context.rateSet.version.label} rate set has no band covering ${date} at minute ${minuteOfDay}. ` +
        `Its bands must cover every hour of every day.`,
    );
  }

  const highestPriority = Math.max(...matches.map((band) => band.priority));
  const winners = matches.filter((band) => band.priority === highestPriority);

  if (winners.length > 1) {
    throw new Error(
      `Bands ${winners.map((band) => band.id).join(" and ")} both apply on ${date} at minute ` +
        `${minuteOfDay} with priority ${highestPriority}; give one of them a higher priority.`,
    );
  }

  const band = winners[0] as (typeof matches)[number];

  return {
    bandId: band.id,
    bandLabel: band.label,
    reason:
      band.rule.type === "public-holiday" && holidayWindow
        ? `${holidayWindow.name}${holidayWindow.partDay ? " (part-day public holiday)" : ""}`
        : band.label,
    ...(band.rule.type === "public-holiday" && holidayWindow
      ? { holidayName: holidayWindow.name }
      : {}),
  };
}

/** Every moment within the interval where the applicable rate could change. */
function cutPoints(context: SegmentContext, from: number, to: number): number[] {
  const cuts = new Set<number>();
  const firstDay = Math.floor(from / MINUTES_PER_DAY);
  const lastDay = Math.floor((to - 1) / MINUTES_PER_DAY);

  for (let day = firstDay; day <= lastDay; day += 1) {
    const dayStart = day * MINUTES_PER_DAY;
    cuts.add(dayStart);
    cuts.add(dayStart + MINUTES_PER_DAY);

    for (const band of context.rateSet.bands) {
      if (band.rule.type !== "day-time") continue;
      cuts.add(dayStart + parseTimeToMinutes(band.rule.from));
      cuts.add(dayStart + parseTimeToMinutes(band.rule.to));
    }

    const date = addDays(context.originDate, day);
    for (const window of context.registry.holidayWindowsOn(context.jurisdiction, date)) {
      cuts.add(dayStart + window.from);
      cuts.add(dayStart + window.to);
    }
  }

  return [...cuts].filter((cut) => cut > from && cut < to).sort((a, b) => a - b);
}

/** Prices one continuous stretch of paid time. */
export function priceInterval(
  context: SegmentContext,
  from: number,
  to: number,
  kind: SegmentKind,
): Segment[] {
  if (to <= from) return [];

  const boundaries = [from, ...cutPoints(context, from, to), to];
  const segments: Segment[] = [];

  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const start = boundaries[index] as number;
    const end = boundaries[index + 1] as number;
    if (end <= start) continue;

    // Classify by the midpoint so a boundary never lands ambiguously in two
    // bands. Every cut point above guarantees the whole piece shares one band.
    const midpoint = Math.floor((start + end) / 2);
    const dayOffset = Math.floor(midpoint / MINUTES_PER_DAY);
    const dayStart = dayOffset * MINUTES_PER_DAY;
    const date = addDays(context.originDate, dayOffset);

    const band = resolveBand(context, date, midpoint - dayStart);
    const { multiplier, rateCents } = bandRateFor(
      context.classification,
      band.bandId,
      context.employmentType,
      context.baseHourlyCents,
    );

    const minutes = end - start;

    segments.push({
      date,
      weekday: weekdayOf(date),
      startMinute: start - dayStart,
      endMinute: end - dayStart,
      minutes,
      kind,
      bandId: band.bandId,
      bandLabel: band.bandLabel,
      reason: band.reason,
      ...(band.holidayName ? { holidayName: band.holidayName } : {}),
      baseHourlyCents: context.baseHourlyCents,
      multiplier,
      rateCents,
      // Rounded per segment, matching how a payslip rounds each line.
      amountCents: payForMinutes(rateCents, minutes),
    });
  }

  return mergeAdjacent(segments);
}

/**
 * Joins neighbouring pieces that ended up on the same rate, so a shift split at
 * a band boundary that turned out not to matter reads as one line.
 */
function mergeAdjacent(segments: Segment[]): Segment[] {
  const merged: Segment[] = [];

  for (const segment of segments) {
    const previous = merged[merged.length - 1];
    const joins =
      previous !== undefined &&
      previous.date === segment.date &&
      previous.endMinute === segment.startMinute &&
      previous.bandId === segment.bandId &&
      previous.kind === segment.kind &&
      previous.rateCents === segment.rateCents &&
      previous.holidayName === segment.holidayName;

    if (joins && previous) {
      const minutes = previous.minutes + segment.minutes;
      merged[merged.length - 1] = {
        ...previous,
        endMinute: segment.endMinute,
        minutes,
        amountCents: payForMinutes(previous.rateCents, minutes),
      };
    } else {
      merged.push(segment);
    }
  }

  return merged;
}
