/**
 * Schema for a versioned award rate set.
 *
 * This is the contract that lets `data/awards/**` be edited once a year by
 * someone who is not going to run the test suite first. Everything that would
 * otherwise be an assumption buried in the engine — that every classification
 * prices every band, that the published hourly rate really is the weekly rate
 * over 38 — is asserted here, so a bad transcription fails at load with a
 * message that says which field is wrong.
 */

import { z } from "zod";
import { divRoundHalfUp, toCents } from "../money.ts";
import { parseIsoDate, parseTimeToMinutes } from "../time.ts";

/**
 * Parses a decimal, or null if it is malformed.
 *
 * The cross-field checks below run even when a field-level check has already
 * failed — Zod collects issues rather than stopping at the first — so they have
 * to cope with a value that never parsed, instead of throwing a raw error over
 * the top of the validation message that explains the actual problem.
 */
function safeCents(value: string): number | null {
  try {
    return toCents(value);
  } catch {
    return null;
  }
}

const decimal = (description: string) =>
  z
    .string()
    .refine((value) => /^\d+(?:\.\d+)?$/.test(value), {
      message: `${description} must be a decimal string such as "12.34" — quoted, so no precision is lost to floating point`,
    })
    .refine(
      (value) => {
        try {
          toCents(value);
          return true;
        } catch {
          return false;
        }
      },
      { message: `${description} must have at most 2 decimal places` },
    );

const isoDate = z.string().refine(
  (value) => {
    try {
      parseIsoDate(value);
      return true;
    } catch {
      return false;
    }
  },
  { message: "must be a real calendar date as YYYY-MM-DD" },
);

const time = z.string().refine(
  (value) => {
    try {
      parseTimeToMinutes(value);
      return true;
    } catch {
      return false;
    }
  },
  { message: 'must be a time as HH:MM (use "24:00" for midnight at the end of a day)' },
);

export const WeekdaySchema = z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);

export const EMPLOYMENT_TYPES = ["casual", "part-time", "full-time"] as const;
export const EmploymentTypeSchema = z.enum(EMPLOYMENT_TYPES);
export type EmploymentType = z.infer<typeof EmploymentTypeSchema>;

/** Casuals have their own column in the award's rate tables; everyone else shares one. */
export type RateColumn = "permanent" | "casual";

export function rateColumnFor(employmentType: EmploymentType): RateColumn {
  return employmentType === "casual" ? "casual" : "permanent";
}

const BandRuleSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("day-time"),
    days: z.array(WeekdaySchema).min(1),
    from: time,
    to: time,
  }),
  z.object({
    type: z.literal("public-holiday"),
  }),
]);

const BandSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** Highest priority among the matching bands wins. Public holidays sit above everything. */
  priority: z.number().int().nonnegative(),
  rule: BandRuleSchema,
});

const MultiplierSchema = z.object({
  permanent: decimal("A penalty multiplier"),
  casual: decimal("A penalty multiplier"),
});

const ClassificationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  weeklyRate: decimal("A weekly rate"),
  hourlyRate: decimal("An hourly rate"),
  multipliers: z.record(z.string(), MultiplierSchema),
});

const JuniorBracketSchema = z.object({
  label: z.string().min(1),
  maxAge: z.number().int().min(0).max(120),
  percent: decimal("A junior percentage"),
});

const MinimumEngagementSchema = z.object({
  employmentTypes: z.array(EmploymentTypeSchema).min(1),
  hours: decimal("A minimum engagement"),
  clause: z.string().min(1),
  description: z.string().min(1),
});

export const AwardRateSetSchema = z
  .object({
    award: z.object({
      code: z.string().min(1),
      title: z.string().min(1),
    }),
    version: z.object({
      effectiveFrom: isoDate,
      effectiveTo: isoDate.nullable(),
      label: z.string().min(1),
      confidence: z.enum(["published-determination", "derived-cross-checked"]),
      source: z.object({
        instrument: z.string().min(1),
        url: z.string().url().optional(),
        derivation: z.string().optional(),
        crossCheckedAgainst: z.array(z.string().url()).optional(),
        clauses: z.string().optional(),
        retrieved: isoDate,
      }),
      notes: z.string().optional(),
    }),
    ordinaryHoursPerWeek: decimal("Ordinary hours per week"),
    casualLoadingPercent: decimal("The casual loading"),
    bands: z.array(BandSchema).min(1),
    classifications: z.array(ClassificationSchema).min(1),
    juniorRates: z.object({
      clause: z.string().min(1),
      adultFromAge: z.number().int().min(1).max(120),
      brackets: z.array(JuniorBracketSchema).min(1),
    }),
    minimumEngagement: z.array(MinimumEngagementSchema),
    ordinaryHoursLimits: z.object({
      maxHoursPerDay: decimal("Maximum ordinary hours per day"),
      maxHoursPerWeek: decimal("Maximum ordinary hours per week"),
      clause: z.string().min(1),
    }),
    overtime: z.object({
      clause: z.string().min(1),
      enginePricing: z.literal("flag-only"),
      note: z.string().min(1),
      multipliers: z.record(z.string(), MultiplierSchema),
    }),
  })
  .superRefine((data, ctx) => {
    const bandIds = data.bands.map((band) => band.id);

    const duplicateBand = bandIds.find((id, index) => bandIds.indexOf(id) !== index);
    if (duplicateBand) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bands"],
        message: `Duplicate band id ${JSON.stringify(duplicateBand)}`,
      });
    }

    // A band nothing can be priced against is a silent underpayment waiting to
    // happen, so every classification must quote every band.
    for (const [index, classification] of data.classifications.entries()) {
      for (const bandId of bandIds) {
        if (!classification.multipliers[bandId]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["classifications", index, "multipliers", bandId],
            message: `${classification.name} has no multiplier for band ${JSON.stringify(bandId)}`,
          });
        }
      }

      for (const bandId of Object.keys(classification.multipliers)) {
        if (!bandIds.includes(bandId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["classifications", index, "multipliers", bandId],
            message: `${classification.name} quotes unknown band ${JSON.stringify(bandId)}`,
          });
        }
      }

      // The award publishes both the weekly and the hourly rate. If they
      // disagree, one of them was mistyped.
      const hoursPerWeek = safeCents(data.ordinaryHoursPerWeek);
      const weekly = safeCents(classification.weeklyRate);
      const hourly = safeCents(classification.hourlyRate);

      if (hoursPerWeek !== null && hoursPerWeek > 0 && weekly !== null && hourly !== null) {
        const weeklyPerHour = divRoundHalfUp(weekly, hoursPerWeek / 100);
        if (weeklyPerHour !== hourly) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["classifications", index, "hourlyRate"],
            message:
              `${classification.name}: weekly rate ${classification.weeklyRate} over ` +
              `${data.ordinaryHoursPerWeek} hours is ${(weeklyPerHour / 100).toFixed(2)}, ` +
              `but hourlyRate says ${classification.hourlyRate}`,
          });
        }
      }
    }

    const classificationIds = data.classifications.map((c) => c.id);
    const duplicateClassification = classificationIds.find(
      (id, index) => classificationIds.indexOf(id) !== index,
    );
    if (duplicateClassification) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["classifications"],
        message: `Duplicate classification id ${JSON.stringify(duplicateClassification)}`,
      });
    }

    for (const [index, band] of data.bands.entries()) {
      if (band.rule.type === "day-time") {
        const from = parseTimeToMinutes(band.rule.from);
        const to = parseTimeToMinutes(band.rule.to);
        if (to <= from) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["bands", index, "rule"],
            message: `Band ${band.id} ends at or before it starts; split a band that wraps midnight into two`,
          });
        }
      }
    }

    const ages = data.juniorRates.brackets.map((bracket) => bracket.maxAge);
    if (ages.some((age, index) => index > 0 && age <= (ages[index - 1] as number))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["juniorRates", "brackets"],
        message: "Junior brackets must be listed in ascending order of maxAge",
      });
    }
    if (data.juniorRates.brackets.some((bracket) => bracket.maxAge >= data.juniorRates.adultFromAge)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["juniorRates", "brackets"],
        message: `A junior bracket covers an age at or above adultFromAge (${data.juniorRates.adultFromAge})`,
      });
    }

    if (data.version.effectiveTo && data.version.effectiveTo <= data.version.effectiveFrom) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["version", "effectiveTo"],
        message: "effectiveTo must be after effectiveFrom",
      });
    }
  });

export type AwardRateSet = z.infer<typeof AwardRateSetSchema>;
export type Classification = AwardRateSet["classifications"][number];
export type Band = AwardRateSet["bands"][number];

/**
 * Parses and validates a rate set, throwing with the offending field path.
 * The file name is included because the usual way to reach this error is
 * having just added next year's rates.
 */
export function parseAwardRateSet(input: unknown, sourceName: string): AwardRateSet {
  const result = AwardRateSetSchema.safeParse(input);
  if (result.success) return result.data;

  const issues = result.error.issues
    .map((issue) => `  • ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n");
  throw new Error(`${sourceName} is not a valid award rate set:\n${issues}`);
}
