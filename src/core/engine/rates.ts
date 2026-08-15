/**
 * Turns a classification, an age and a penalty band into a dollar rate.
 *
 * The derivation order matters and is not obvious. The award publishes a
 * *weekly* rate; the hourly rate is that over 38, rounded to the cent; a junior
 * rate is a percentage of the weekly rate, rounded to the cent; and the penalty
 * rate is a percentage of *that already-rounded* hourly figure.
 *
 * Rounding at a different point changes real answers — a 19-year-old level 2
 * comes out at $22.50 instead of the award's published $22.49 if you take the
 * percentage of the hourly rate rather than the weekly one. The published
 * tables in `tests/data-published-tables.test.ts` pin this down.
 */

import {
  applyPercent,
  divRoundHalfUp,
  toBasisPoints,
  toCents,
  type BasisPoints,
  type Cents,
} from "../money.ts";
import { rateColumnFor, type AwardRateSet, type Classification, type EmploymentType } from "../award/schema.ts";

export type BaseRate = {
  hourlyCents: Cents;
  /** Present when a junior percentage was applied. */
  juniorBracket?: string;
  juniorPercent?: BasisPoints;
};

export function findClassification(rateSet: AwardRateSet, classificationId: string): Classification {
  const classification = rateSet.classifications.find((entry) => entry.id === classificationId);
  if (classification) return classification;

  const available = rateSet.classifications.map((entry) => entry.id).join(", ");
  throw new Error(
    `Unknown classification ${JSON.stringify(classificationId)}. Available: ${available}`,
  );
}

/** The employee's ordinary hourly rate, before any penalty. */
export function baseRateFor(
  rateSet: AwardRateSet,
  classification: Classification,
  age?: number,
): BaseRate {
  if (age === undefined || age >= rateSet.juniorRates.adultFromAge) {
    return { hourlyCents: toCents(classification.hourlyRate) };
  }

  if (age < 0 || !Number.isInteger(age)) {
    throw new Error(`Age must be a whole number of years, got ${age}`);
  }

  const bracket = rateSet.juniorRates.brackets.find((entry) => age <= entry.maxAge);
  if (!bracket) {
    throw new Error(
      `No junior bracket covers age ${age}, and it is below the adult age of ${rateSet.juniorRates.adultFromAge}`,
    );
  }

  const percent = toBasisPoints(bracket.percent);
  const hoursPerWeek = toCents(rateSet.ordinaryHoursPerWeek) / 100;

  // Percentage of the *weekly* rate, then over 38 — one rounding, at the end.
  const hourlyCents = divRoundHalfUp(
    toCents(classification.weeklyRate) * percent,
    10_000 * hoursPerWeek,
  );

  return { hourlyCents, juniorBracket: bracket.label, juniorPercent: percent };
}

export type BandRate = {
  multiplier: BasisPoints;
  rateCents: Cents;
};

/** Applies a band's penalty multiplier to a base hourly rate. */
export function bandRateFor(
  classification: Classification,
  bandId: string,
  employmentType: EmploymentType,
  baseHourlyCents: Cents,
): BandRate {
  const multipliers = classification.multipliers[bandId];
  if (!multipliers) {
    throw new Error(`${classification.name} has no multiplier for band ${JSON.stringify(bandId)}`);
  }

  const column = rateColumnFor(employmentType);
  const multiplier = toBasisPoints(multipliers[column]);

  return { multiplier, rateCents: applyPercent(baseHourlyCents, multiplier) };
}
