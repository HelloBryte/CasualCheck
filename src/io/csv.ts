/**
 * Reads a fortnight of shifts from CSV.
 *
 * A timesheet exported from a roster app is the realistic input, so this
 * collects every problem in the file and reports them together with line
 * numbers, rather than throwing on the first bad row. Someone fixing a
 * timesheet wants the whole list, not one error at a time.
 */

import { z } from "zod";
import { parseIsoDate, parseTimeToMinutes } from "../core/time.ts";
import { toCents } from "../core/money.ts";
import type { ShiftInput } from "../core/engine/types.ts";

export type CsvIssue = {
  line: number;
  column?: string;
  message: string;
};

export type CsvRow = {
  line: number;
  values: Record<string, string>;
};

/** RFC 4180-style parse: quoted fields, doubled quotes, CR/LF or LF. */
export function parseCsv(text: string): {
  header: string[];
  /** The line the header was found on, so column errors point at the real row. */
  headerLine: number;
  rows: Array<{ line: number; cells: string[] }>;
} {
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;
  let sawContent = false;

  const endField = (): void => {
    cells.push(field);
    field = "";
  };

  const endRow = (): void => {
    endField();
    const isBlank = cells.length === 1 && cells[0]?.trim() === "";
    if (!isBlank) rows.push({ line: rowStartLine, cells });
    cells = [];
    rowStartLine = line;
    sawContent = false;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] as string;

    if (!sawContent && character !== "\n" && character !== "\r") {
      rowStartLine = line;
      sawContent = true;
    }

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (character === "\n") line += 1;
        field += character;
      }
      continue;
    }

    if (character === '"' && field === "") {
      inQuotes = true;
    } else if (character === ",") {
      endField();
    } else if (character === "\n") {
      line += 1;
      endRow();
    } else if (character === "\r") {
      // handled by the \n that follows, or ends the row on a lone CR
      if (text[index + 1] !== "\n") {
        line += 1;
        endRow();
      }
    } else {
      field += character;
    }
  }

  if (field !== "" || cells.length > 0) endRow();

  // Drop comment rows before deciding which row is the header.
  const meaningful = rows.filter((row) => !(row.cells[0] ?? "").trimStart().startsWith("#"));
  const [headerRow, ...dataRows] = meaningful;

  if (!headerRow) return { header: [], headerLine: 1, rows: [] };

  return {
    header: headerRow.cells.map((cell) => normaliseHeader(cell)),
    headerLine: headerRow.line,
    rows: dataRows,
  };
}

function normaliseHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

const BREAK_PATTERN = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/;

const optionalText = z
  .string()
  .transform((value) => value.trim())
  .optional();

const RowSchema = z.object({
  date: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => {
      try {
        parseIsoDate(value);
        return true;
      } catch {
        return false;
      }
    }, "must be a real date as YYYY-MM-DD"),
  start: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => {
      try {
        parseTimeToMinutes(value);
        return true;
      } catch {
        return false;
      }
    }, "must be a time as HH:MM"),
  end: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => {
      try {
        parseTimeToMinutes(value);
        return true;
      } catch {
        return false;
      }
    }, "must be a time as HH:MM"),
  breaks: optionalText,
  actual_pay: optionalText,
  note: optionalText,
});

export const REQUIRED_COLUMNS = ["date", "start", "end"] as const;
export const OPTIONAL_COLUMNS = ["breaks", "actual_pay", "note"] as const;

export type CsvParseResult = {
  shifts: ShiftInput[];
  issues: CsvIssue[];
};

function parseBreaks(value: string, line: number, issues: CsvIssue[]): ShiftInput["unpaidBreaks"] {
  const windows = value
    .split(";")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  const parsed: Array<{ start: string; end: string }> = [];

  for (const window of windows) {
    const match = BREAK_PATTERN.exec(window);
    if (!match) {
      issues.push({
        line,
        column: "breaks",
        message: `"${window}" is not a break window — write it as HH:MM-HH:MM, separating multiple breaks with ";"`,
      });
      continue;
    }

    const [, start, end] = match;
    try {
      parseTimeToMinutes(start as string);
      parseTimeToMinutes(end as string);
    } catch (error) {
      issues.push({ line, column: "breaks", message: (error as Error).message });
      continue;
    }

    parsed.push({ start: start as string, end: end as string });
  }

  return parsed.length > 0 ? parsed : undefined;
}

/**
 * Validates one row's worth of fields into a shift, appending anything wrong to
 * `issues` and returning null if the row cannot be used.
 *
 * Shared by the CSV reader and the web form so both apply the same rules and
 * produce the same messages.
 */
export function shiftFromFields(
  values: Record<string, string>,
  line: number,
  issues: CsvIssue[],
  id?: string,
): ShiftInput | null {
  const parsed = RowSchema.safeParse(values);

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        line,
        column: String(issue.path[0] ?? ""),
        message: `${String(issue.path[0] ?? "value")} ${issue.message}`,
      });
    }
    return null;
  }

  const data = parsed.data;

  // If a break window could not be read, drop the whole row. Keeping it with
  // the break silently discarded would price the shift as though it were never
  // taken, and overstate what the employer owes.
  const issuesBefore = issues.length;
  const unpaidBreaks = data.breaks ? parseBreaks(data.breaks, line, issues) : undefined;
  if (issues.length !== issuesBefore) return null;

  if (data.actual_pay) {
    try {
      toCents(data.actual_pay);
    } catch (error) {
      issues.push({ line, column: "actual_pay", message: (error as Error).message });
      return null;
    }
  }

  return {
    ...(id ? { id } : {}),
    date: data.date,
    start: data.start,
    end: data.end,
    ...(unpaidBreaks ? { unpaidBreaks } : {}),
    ...(data.actual_pay ? { actualPay: data.actual_pay } : {}),
    ...(data.note ? { note: data.note } : {}),
  };
}

export function shiftsFromCsv(text: string): CsvParseResult {
  const { header, headerLine, rows } = parseCsv(text);
  const issues: CsvIssue[] = [];

  if (header.length === 0) {
    return { shifts: [], issues: [{ line: 1, message: "The file is empty" }] };
  }

  for (const column of REQUIRED_COLUMNS) {
    if (!header.includes(column)) {
      issues.push({
        line: headerLine,
        column,
        message: `Missing required column "${column}". Expected: ${[...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS].join(", ")}`,
      });
    }
  }

  const unknown = header.filter(
    (column) =>
      column.length > 0 &&
      !REQUIRED_COLUMNS.includes(column as (typeof REQUIRED_COLUMNS)[number]) &&
      !OPTIONAL_COLUMNS.includes(column as (typeof OPTIONAL_COLUMNS)[number]),
  );
  for (const column of unknown) {
    issues.push({ line: headerLine, column, message: `Unrecognised column "${column}" was ignored` });
  }

  // A repeated column name is ambiguous about which value should win. Silently
  // keeping one (last-in-wins, from overwriting a Record by key) would let a
  // duplicated "date" or "start" column quietly substitute the wrong value
  // into every row, which is exactly the kind of silent misread this reader
  // exists to avoid.
  const duplicates = [...new Set(header.filter((column, index) => column.length > 0 && header.indexOf(column) !== index))];
  for (const column of duplicates) {
    issues.push({
      line: headerLine,
      column,
      message: `Column "${column}" appears more than once — the first occurrence is used, the rest are ignored`,
    });
  }

  if (issues.some((issue) => issue.message.startsWith("Missing required column"))) {
    return { shifts: [], issues };
  }

  const shifts: ShiftInput[] = [];

  for (const row of rows) {
    if (row.cells.length !== header.length) {
      issues.push({
        line: row.line,
        message: `Row has ${row.cells.length} field(s) but the header has ${header.length}`,
      });
      continue;
    }

    const values: Record<string, string> = {};
    for (const [index, column] of header.entries()) {
      if (column in values) continue; // first occurrence of a duplicate column wins
      values[column] = row.cells[index] ?? "";
    }

    const shift = shiftFromFields(values, row.line, issues, `line ${row.line}`);
    if (shift) shifts.push(shift);
  }

  if (shifts.length === 0 && issues.length === 0) {
    issues.push({ line: 1, message: "No shifts were found in the file" });
  }

  return { shifts, issues };
}
