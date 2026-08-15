/** Public API. */

export { createRegistry, type Registry, type RawDataset, type HolidayWindow } from "./core/registry.ts";
export { verifyFortnight, describeSegment, DEFAULT_TIME_ZONE, DEFAULT_TOLERANCE_CENTS } from "./core/engine/verify.ts";
export { shiftGeometry, resolveBand, priceInterval } from "./core/engine/segments.ts";
export { baseRateFor, bandRateFor, findClassification } from "./core/engine/rates.ts";

export {
  AwardRateSetSchema,
  parseAwardRateSet,
  rateColumnFor,
  EMPLOYMENT_TYPES,
  type AwardRateSet,
  type Classification,
  type Band,
  type EmploymentType,
} from "./core/award/schema.ts";

export {
  HolidayCalendarSchema,
  parseHolidayCalendar,
  type HolidayCalendar,
  type Holiday,
} from "./core/holidays/schema.ts";

export type {
  ShiftInput,
  EmployeeInput,
  FortnightInput,
  Segment,
  Finding,
  FindingCode,
  FindingSeverity,
  ShiftResult,
  VerificationResult,
} from "./core/engine/types.ts";

export * from "./core/money.ts";
export * from "./core/time.ts";
