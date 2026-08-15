/**
 * Verifies a pay period end to end: prices every shift from the award, applies
 * the rules that top up or flag it, and reconciles the total against what was
 * actually paid.
 */

import { formatCents, formatMoney, toCents, type Cents } from "../money.ts";
import type { Registry } from "../registry.ts";
import { findClassification, baseRateFor } from "./rates.ts";
import { priceInterval, shiftGeometry, type SegmentContext } from "./segments.ts";
import {
  addDays,
  daysBetween,
  formatDuration,
  formatMinutes,
  hasOffsetChange,
  MINUTES_PER_DAY,
  type IsoDate,
} from "../time.ts";
import type {
  Finding,
  FortnightInput,
  Segment,
  ShiftInput,
  ShiftResult,
  VerificationResult,
} from "./types.ts";

/** The jurisdiction this tool ships holiday data for. */
export const DEFAULT_TIME_ZONE = "Australia/Melbourne";

/** Cents of rounding slack before a difference is reported. */
export const DEFAULT_TOLERANCE_CENTS = 5;

function shiftIdFor(shift: ShiftInput, index: number): string {
  return shift.id ?? `${shift.date} ${shift.start}-${shift.end}#${index + 1}`;
}

function sumAmounts(segments: Segment[]): Cents {
  return segments.reduce((total, segment) => total + segment.amountCents, 0);
}

export function verifyFortnight(registry: Registry, input: FortnightInput): VerificationResult {
  if (input.shifts.length === 0) {
    throw new Error("A pay period needs at least one shift");
  }

  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const tolerance = input.toleranceCents ?? DEFAULT_TOLERANCE_CENTS;

  const shifts = [...input.shifts].sort(
    (a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start),
  );

  const periodStart = (shifts[0] as ShiftInput).date;
  const rateSet = registry.rateSetFor(periodStart);
  const classification = findClassification(rateSet, input.employee.classificationId);
  const baseRate = baseRateFor(rateSet, classification, input.employee.age);

  const context: SegmentContext = {
    registry,
    rateSet,
    classification,
    employmentType: input.employee.employmentType,
    baseHourlyCents: baseRate.hourlyCents,
    jurisdiction: input.jurisdiction,
    originDate: periodStart, // rebased per shift below
  };

  const minimumEngagement = rateSet.minimumEngagement.find((rule) =>
    rule.employmentTypes.includes(input.employee.employmentType),
  );
  const minimumMinutes = minimumEngagement
    ? Math.round((toCents(minimumEngagement.hours) / 100) * 60)
    : 0;

  const periodFindings: Finding[] = [];
  const results: ShiftResult[] = [];

  for (const [index, shift] of shifts.entries()) {
    const id = shiftIdFor(shift, index);
    const findings: Finding[] = [];
    const geometry = shiftGeometry(shift);
    const shiftContext: SegmentContext = { ...context, originDate: shift.date };

    const worked = geometry.paidIntervals.flatMap((interval) =>
      priceInterval(shiftContext, interval.start, interval.end, "worked"),
    );

    // A shift shorter than the minimum engagement is still paid for the
    // minimum. The top-up is priced as if the employee had stayed on, which is
    // an assumption — see README "Assumptions the engine makes".
    let topUp: Segment[] = [];
    if (minimumMinutes > 0 && geometry.paidMinutes < minimumMinutes) {
      const shortfall = minimumMinutes - geometry.paidMinutes;
      topUp = priceInterval(
        shiftContext,
        geometry.endAbs,
        geometry.endAbs + shortfall,
        "minimum-engagement-topup",
      );

      findings.push({
        code: "MINIMUM_ENGAGEMENT_TOPUP",
        severity: "underpayment",
        message:
          `${formatDuration(geometry.paidMinutes)} worked on ${shift.date} is below the ` +
          `${minimumEngagement?.hours}-hour minimum engagement, so ${formatDuration(shortfall)} ` +
          `must still be paid (${formatMoney(sumAmounts(topUp))}).`,
        shiftId: id,
        date: shift.date,
        amountCents: sumAmounts(topUp),
        ...(minimumEngagement ? { clause: minimumEngagement.clause } : {}),
      });
    }

    const segments = [...worked, ...topUp];
    const expectedCents = sumAmounts(segments);

    const actualCents = shift.actualPay === undefined ? null : toCents(shift.actualPay);
    const differenceCents = actualCents === null ? null : actualCents - expectedCents;

    if (differenceCents !== null && differenceCents < -tolerance) {
      findings.push({
        code: "SHIFT_UNDERPAID",
        severity: "underpayment",
        message:
          `Paid ${formatMoney(actualCents as Cents)} for the ${shift.date} shift; the award ` +
          `requires ${formatMoney(expectedCents)} — short ${formatMoney(-differenceCents)}.`,
        shiftId: id,
        date: shift.date,
        amountCents: -differenceCents,
      });
    } else if (differenceCents !== null && differenceCents > tolerance) {
      findings.push({
        code: "SHIFT_OVERPAID",
        severity: "info",
        message:
          `Paid ${formatMoney(actualCents as Cents)} for the ${shift.date} shift, which is ` +
          `${formatMoney(differenceCents)} above the award minimum of ${formatMoney(expectedCents)}.`,
        shiftId: id,
        date: shift.date,
        amountCents: differenceCents,
      });
    }

    for (const holidayName of new Set(
      segments.filter((segment) => segment.holidayName).map((segment) => segment.holidayName),
    )) {
      const holidaySegments = segments.filter((segment) => segment.holidayName === holidayName);
      const minutes = holidaySegments.reduce((total, segment) => total + segment.minutes, 0);
      findings.push({
        code: "PUBLIC_HOLIDAY_WORKED",
        severity: "info",
        message:
          `${formatDuration(minutes)} of this shift fell on ${holidayName} and attracts the ` +
          `public holiday rate of ${formatMoney((holidaySegments[0] as Segment).rateCents)} an hour.`,
        shiftId: id,
        date: shift.date,
      });
    }

    const endDate = addDays(shift.date, geometry.endAbs > MINUTES_PER_DAY ? 1 : 0);
    if (hasOffsetChange(timeZone, shift.date, endDate)) {
      findings.push({
        code: "DST_TRANSITION",
        severity: "warning",
        message:
          `This shift runs across a daylight saving change in ${timeZone}. CasualCheck has ` +
          `counted ${formatDuration(geometry.paidMinutes)} of clock time; the hours actually ` +
          `worked differ by an hour. Check this shift by hand.`,
        shiftId: id,
        date: shift.date,
      });
    }

    if (
      rateSet.version.effectiveTo !== null &&
      (shift.date > rateSet.version.effectiveTo || shift.date < rateSet.version.effectiveFrom)
    ) {
      periodFindings.push({
        code: "RATE_VERSION_BOUNDARY",
        severity: "warning",
        message:
          `The ${shift.date} shift falls outside the ${rateSet.version.label} rate set ` +
          `(${rateSet.version.effectiveFrom} to ${rateSet.version.effectiveTo}). The whole period ` +
          `was priced with ${rateSet.version.label} because an award increase applies from the ` +
          `first full pay period on or after its start date. Confirm which period your employer used.`,
        shiftId: id,
        date: shift.date,
      });
    }

    results.push({
      id,
      input: shift,
      segments,
      paidMinutes: geometry.paidMinutes,
      payableMinutes: segments.reduce((total, segment) => total + segment.minutes, 0),
      expectedCents,
      actualCents,
      differenceCents,
      findings,
    });
  }

  // --- Hours limits ------------------------------------------------------
  // Measured on time actually worked, so a minimum-engagement top-up never
  // pushes a day over the limit.

  const workedSegments = results.flatMap((result) =>
    result.segments.filter((segment) => segment.kind === "worked"),
  );

  const maxDailyMinutes = (toCents(rateSet.ordinaryHoursLimits.maxHoursPerDay) / 100) * 60;
  const dailyMinutes = new Map<IsoDate, number>();
  for (const segment of workedSegments) {
    dailyMinutes.set(segment.date, (dailyMinutes.get(segment.date) ?? 0) + segment.minutes);
  }

  for (const [date, minutes] of [...dailyMinutes].sort()) {
    if (minutes > maxDailyMinutes) {
      periodFindings.push({
        code: "DAILY_HOURS_EXCEEDED",
        severity: "warning",
        message:
          `${formatDuration(minutes)} worked on ${date} exceeds the ${rateSet.ordinaryHoursLimits.maxHoursPerDay}-hour ` +
          `limit on ordinary hours in a day. Overtime rates may apply — CasualCheck does not price overtime.`,
        date,
        clause: rateSet.ordinaryHoursLimits.clause,
      });
    }
  }

  const maxWeeklyMinutes = (toCents(rateSet.ordinaryHoursLimits.maxHoursPerWeek) / 100) * 60;
  const weeklyMinutes = new Map<number, number>();
  for (const segment of workedSegments) {
    const week = Math.floor(daysBetween(periodStart, segment.date) / 7);
    weeklyMinutes.set(week, (weeklyMinutes.get(week) ?? 0) + segment.minutes);
  }

  for (const [week, minutes] of [...weeklyMinutes].sort((a, b) => a[0] - b[0])) {
    if (minutes > maxWeeklyMinutes) {
      const weekStart = addDays(periodStart, week * 7);
      periodFindings.push({
        code: "WEEKLY_HOURS_EXCEEDED",
        severity: "warning",
        message:
          `${formatDuration(minutes)} worked in the week from ${weekStart} exceeds ` +
          `${rateSet.ordinaryHoursLimits.maxHoursPerWeek} ordinary hours. Overtime rates may apply — ` +
          `CasualCheck does not price overtime. Weeks are counted from the first shift in the period.`,
        date: weekStart,
        clause: rateSet.ordinaryHoursLimits.clause,
      });
    }
  }

  // --- Totals ------------------------------------------------------------

  const expectedCents = results.reduce((total, result) => total + result.expectedCents, 0);

  const itemisedActuals = results.filter((result) => result.actualCents !== null);
  const actualCents =
    input.actualGrossPay !== undefined
      ? toCents(input.actualGrossPay)
      : itemisedActuals.length === results.length && results.length > 0
        ? itemisedActuals.reduce((total, result) => total + (result.actualCents as Cents), 0)
        : null;

  const differenceCents = actualCents === null ? null : actualCents - expectedCents;

  if (differenceCents !== null && differenceCents < -tolerance) {
    periodFindings.push({
      code: "PERIOD_UNDERPAID",
      severity: "underpayment",
      message:
        `Across the period the award requires ${formatMoney(expectedCents)} but ` +
        `${formatMoney(actualCents as Cents)} was paid — short ${formatMoney(-differenceCents)}.`,
      amountCents: -differenceCents,
    });
  } else if (differenceCents !== null && differenceCents > tolerance) {
    periodFindings.push({
      code: "PERIOD_OVERPAID",
      severity: "info",
      message:
        `Across the period ${formatMoney(actualCents as Cents)} was paid against an award ` +
        `minimum of ${formatMoney(expectedCents)} — ${formatMoney(differenceCents)} above.`,
      amountCents: differenceCents,
    });
  }

  const lastShift = shifts[shifts.length - 1] as ShiftInput;
  const lastGeometry = shiftGeometry(lastShift);
  const periodEnd = addDays(lastShift.date, lastGeometry.endAbs > MINUTES_PER_DAY ? 1 : 0);

  const severityRank = { underpayment: 0, warning: 1, info: 2 } as const;
  const findings = [...results.flatMap((result) => result.findings), ...periodFindings].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );

  return {
    award: { code: rateSet.award.code, title: rateSet.award.title },
    rateSet: {
      label: rateSet.version.label,
      effectiveFrom: rateSet.version.effectiveFrom,
      effectiveTo: rateSet.version.effectiveTo,
      confidence: rateSet.version.confidence,
      source: rateSet.version.source.instrument,
    },
    employee: {
      classificationId: classification.id,
      classificationName: classification.name,
      employmentType: input.employee.employmentType,
      ...(input.employee.age === undefined ? {} : { age: input.employee.age }),
      ...(baseRate.juniorBracket ? { juniorBracket: baseRate.juniorBracket } : {}),
      baseHourlyCents: baseRate.hourlyCents,
    },
    period: { start: periodStart, end: periodEnd },
    shifts: results,
    totals: {
      paidMinutes: results.reduce((total, result) => total + result.paidMinutes, 0),
      payableMinutes: results.reduce((total, result) => total + result.payableMinutes, 0),
      expectedCents,
      actualCents,
      differenceCents,
    },
    findings,
  };
}

/** A one-line summary of a segment, used by the CLI and the web breakdown. */
export function describeSegment(segment: Segment): string {
  const window = `${formatMinutes(segment.startMinute)}–${formatMinutes(segment.endMinute)}`;
  return (
    `${segment.date} ${window} ${formatDuration(segment.minutes).padEnd(9)} ` +
    `${segment.reason} @ $${formatCents(segment.rateCents)}/h = ${formatMoney(segment.amountCents)}`
  );
}
