import type { BasisPoints, Cents } from "../money.ts";
import type { EmploymentType } from "../award/schema.ts";
import type { IsoDate, Weekday } from "../time.ts";

export type ShiftInput = {
  /** Optional label; the date and start time are used if absent. */
  id?: string;
  /** The calendar date the shift *starts* on. */
  date: IsoDate;
  /** HH:MM local. */
  start: string;
  /** HH:MM local. Earlier than `start` means the shift runs past midnight. */
  end: string;
  /**
   * Unpaid breaks as explicit windows rather than a total, because a total
   * cannot say which penalty band the break came out of — and on a shift that
   * straddles 10:00 pm that changes the answer.
   */
  unpaidBreaks?: Array<{ start: string; end: string }>;
  /** Dollars actually paid for this shift, if the payslip itemises it. */
  actualPay?: string;
  note?: string;
};

export type EmployeeInput = {
  classificationId: string;
  employmentType: EmploymentType;
  /** Age during the pay period. Omit for an adult (21 or over). */
  age?: number;
};

export type FortnightInput = {
  employee: EmployeeInput;
  /** Public holiday jurisdiction, e.g. "AU-VIC". */
  jurisdiction: string;
  /** IANA zone, used only to detect daylight-saving transitions. */
  timeZone?: string;
  shifts: ShiftInput[];
  /** Gross for the whole period, if the payslip only gives a total. */
  actualGrossPay?: string;
  /**
   * Rounding slack before a difference is called an underpayment. Payroll
   * systems round each payslip line, so a few cents across a fortnight is
   * noise rather than a finding.
   */
  toleranceCents?: number;
};

export type SegmentKind = "worked" | "minimum-engagement-topup";

/** A stretch of time that attracts a single rate. */
export type Segment = {
  date: IsoDate;
  weekday: Weekday;
  /** Minute of day, inclusive. */
  startMinute: number;
  /** Minute of day, exclusive. 1440 means midnight at the end of the day. */
  endMinute: number;
  minutes: number;
  kind: SegmentKind;
  bandId: string;
  bandLabel: string;
  /** Why this band applied, in words a person can check against their payslip. */
  reason: string;
  holidayName?: string;
  /** Adult or junior hourly rate for the classification, before the penalty. */
  baseHourlyCents: Cents;
  multiplier: BasisPoints;
  rateCents: Cents;
  amountCents: Cents;
};

export type FindingSeverity = "underpayment" | "warning" | "info";

export type Finding = {
  code: FindingCode;
  severity: FindingSeverity;
  message: string;
  shiftId?: string;
  date?: IsoDate;
  amountCents?: Cents;
  clause?: string;
};

export const FINDING_CODES = [
  "SHIFT_UNDERPAID",
  "SHIFT_OVERPAID",
  "PERIOD_UNDERPAID",
  "PERIOD_OVERPAID",
  "MINIMUM_ENGAGEMENT_TOPUP",
  "PUBLIC_HOLIDAY_WORKED",
  "DAILY_HOURS_EXCEEDED",
  "WEEKLY_HOURS_EXCEEDED",
  "DST_TRANSITION",
  "RATE_VERSION_BOUNDARY",
] as const;

export type FindingCode = (typeof FINDING_CODES)[number];

export type ShiftResult = {
  id: string;
  input: ShiftInput;
  segments: Segment[];
  /** Paid minutes actually worked, breaks excluded. */
  paidMinutes: number;
  /** Paid minutes after any minimum-engagement top-up. */
  payableMinutes: number;
  expectedCents: Cents;
  actualCents: Cents | null;
  differenceCents: Cents | null;
  findings: Finding[];
};

export type VerificationResult = {
  award: { code: string; title: string };
  rateSet: {
    label: string;
    effectiveFrom: IsoDate;
    effectiveTo: IsoDate | null;
    confidence: string;
    source: string;
  };
  employee: {
    classificationId: string;
    classificationName: string;
    employmentType: EmploymentType;
    age?: number;
    /** Junior bracket label, when one applies. */
    juniorBracket?: string;
    baseHourlyCents: Cents;
  };
  period: { start: IsoDate; end: IsoDate };
  shifts: ShiftResult[];
  totals: {
    paidMinutes: number;
    payableMinutes: number;
    expectedCents: Cents;
    actualCents: Cents | null;
    differenceCents: Cents | null;
  };
  findings: Finding[];
};
