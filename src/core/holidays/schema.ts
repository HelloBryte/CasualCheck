/**
 * Schema for a jurisdiction's public holiday calendar.
 *
 * Holidays are reference data for the same reason rates are: they move every
 * year, two of Victoria's move with a football fixture, and Christmas Eve is a
 * holiday for five hours rather than a day. Part-day holidays are the reason
 * `from`/`to` exist — a 4:00 pm to midnight shift on 24 December is partly
 * ordinary time and partly public holiday time.
 */

import { z } from "zod";
import { parseIsoDate, parseTimeToMinutes } from "../time.ts";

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

const HolidaySchema = z
  .object({
    date: isoDate,
    name: z.string().min(1),
    /** Omit both for a full-day holiday. */
    from: time.optional(),
    to: time.optional(),
    note: z.string().optional(),
  })
  .refine((holiday) => (holiday.from === undefined) === (holiday.to === undefined), {
    message: "A part-day holiday needs both from and to",
  })
  .refine(
    (holiday) =>
      holiday.from === undefined ||
      holiday.to === undefined ||
      parseTimeToMinutes(holiday.to) > parseTimeToMinutes(holiday.from),
    { message: "A part-day holiday must end after it starts" },
  );

export const HolidayCalendarSchema = z
  .object({
    jurisdiction: z.string().min(1),
    jurisdictionName: z.string().min(1),
    year: z.number().int().min(1900).max(2200),
    source: z.object({
      authority: z.string().min(1),
      url: z.string().url().optional(),
      retrieved: isoDate,
      notes: z.string().optional(),
    }),
    holidays: z.array(HolidaySchema).min(1),
  })
  .superRefine((data, ctx) => {
    for (const [index, holiday] of data.holidays.entries()) {
      if (parseIsoDate(holiday.date).year !== data.year) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["holidays", index, "date"],
          message: `${holiday.date} is not in ${data.year}`,
        });
      }
    }

    const dates = data.holidays.map((holiday) => holiday.date);
    const sorted = [...dates].sort();
    if (dates.join() !== sorted.join()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["holidays"],
        message: "Holidays must be listed in date order",
      });
    }
  });

export type HolidayCalendar = z.infer<typeof HolidayCalendarSchema>;
export type Holiday = HolidayCalendar["holidays"][number];

export function parseHolidayCalendar(input: unknown, sourceName: string): HolidayCalendar {
  const result = HolidayCalendarSchema.safeParse(input);
  if (result.success) return result.data;

  const issues = result.error.issues
    .map((issue) => `  • ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n");
  throw new Error(`${sourceName} is not a valid holiday calendar:\n${issues}`);
}
