/**
 * CSV ingest: parsing, and the row-level validation that has to survive a real
 * timesheet exported from a roster app.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCsv, shiftsFromCsv } from "../src/io/csv.ts";

const examples = join(dirname(fileURLToPath(import.meta.url)), "..", "examples");
const readExample = (name: string): string => readFileSync(join(examples, name), "utf8");

describe("the CSV parser", () => {
  it("reads a header and rows", () => {
    const { header, rows } = parseCsv("date,start,end\n2026-11-02,17:00,22:30\n");
    expect(header).toEqual(["date", "start", "end"]);
    expect(rows).toEqual([{ line: 2, cells: ["2026-11-02", "17:00", "22:30"] }]);
  });

  it("normalises header spelling", () => {
    const { header } = parseCsv("Date, Start Time ,actual-pay\n");
    expect(header).toEqual(["date", "start_time", "actual_pay"]);
  });

  it("handles quoted fields containing commas and quotes", () => {
    const { rows } = parseCsv('date,note\n2026-11-02,"Closed early, boss said ""go home"""\n');
    expect(rows[0]?.cells).toEqual(["2026-11-02", 'Closed early, boss said "go home"']);
  });

  it("handles CRLF line endings", () => {
    const { header, rows } = parseCsv("date,start\r\n2026-11-02,17:00\r\n");
    expect(header).toEqual(["date", "start"]);
    expect(rows).toHaveLength(1);
  });

  it("skips comment and blank lines, and reports the header's real line number", () => {
    const { header, headerLine, rows } = parseCsv("# a note\n\ndate,start\n2026-11-02,17:00\n");
    expect(header).toEqual(["date", "start"]);
    expect(headerLine).toBe(3);
    expect(rows[0]?.line).toBe(4);
  });

  it("tolerates a missing trailing newline", () => {
    const { rows } = parseCsv("date,start\n2026-11-02,17:00");
    expect(rows).toHaveLength(1);
  });

  it("returns nothing for an empty file", () => {
    expect(parseCsv("").rows).toEqual([]);
  });
});

describe("reading shifts", () => {
  it("reads the sample fortnight without complaint", () => {
    const { shifts, issues } = shiftsFromCsv(readExample("fortnight.csv"));
    expect(issues).toEqual([]);
    expect(shifts).toHaveLength(8);
  });

  it("reads a break window", () => {
    const { shifts } = shiftsFromCsv(readExample("fortnight.csv"));
    const saturday = shifts.find((shift) => shift.date === "2026-11-14");
    expect(saturday?.unpaidBreaks).toEqual([{ start: "15:30", end: "16:00" }]);
  });

  it("reads several breaks separated by semicolons", () => {
    const { shifts, issues } = shiftsFromCsv(
      "date,start,end,breaks\n2026-11-02,09:00,20:00,12:00-12:30;16:00-16:15\n",
    );
    expect(issues).toEqual([]);
    expect(shifts[0]?.unpaidBreaks).toEqual([
      { start: "12:00", end: "12:30" },
      { start: "16:00", end: "16:15" },
    ]);
  });

  it("carries actual pay and notes through", () => {
    const { shifts } = shiftsFromCsv(readExample("fortnight-underpaid.csv"));
    expect(shifts[0]?.actualPay).toBe("191.18");
    expect(shifts[0]?.note).toBe("Monday close");
  });

  it("labels each shift with the line it came from", () => {
    const { shifts } = shiftsFromCsv(readExample("fortnight.csv"));
    expect(shifts[0]?.id).toBe("line 5");
  });
});

describe("reporting bad rows", () => {
  const { shifts, issues } = shiftsFromCsv(readExample("timesheet-with-errors.csv"));

  it("keeps the rows it can use and drops the ones it cannot", () => {
    expect(shifts).toHaveLength(1);
    expect(shifts[0]?.date).toBe("2026-11-02");
  });

  it("reports every problem rather than stopping at the first", () => {
    expect(issues.length).toBeGreaterThanOrEqual(5);
  });

  it("points at the line and column of each problem", () => {
    const at = (line: number) => issues.find((issue) => issue.line === line);

    expect(at(5)).toMatchObject({ column: "date" });
    expect(at(6)).toMatchObject({ column: "start" });
    expect(at(7)).toMatchObject({ column: "breaks" });
    expect(at(8)).toMatchObject({ column: "actual_pay" });
  });

  it("flags an unknown column against the header row, not line 1", () => {
    const unknown = issues.find((issue) => issue.column === "hourly_rate");
    expect(unknown?.line).toBe(3);
    expect(unknown?.message).toMatch(/Unrecognised column/);
  });

  it("rejects money it cannot read exactly", () => {
    expect(issues.some((issue) => /\$150\.00/.test(issue.message))).toBe(true);
    expect(issues.some((issue) => /150\.005/.test(issue.message))).toBe(true);
  });
});

describe("missing columns", () => {
  it("names the column that is missing and what was expected", () => {
    const { shifts, issues } = shiftsFromCsv("date,start\n2026-11-02,17:00\n");
    expect(shifts).toEqual([]);
    expect(issues[0]?.message).toMatch(/Missing required column "end"/);
    expect(issues[0]?.message).toMatch(/date, start, end/);
  });

  it("reports a row with the wrong number of fields", () => {
    const { issues } = shiftsFromCsv("date,start,end\n2026-11-02,17:00\n");
    expect(issues[0]?.message).toMatch(/2 field\(s\) but the header has 3/);
  });

  it("reports an empty file", () => {
    expect(shiftsFromCsv("").issues[0]?.message).toMatch(/empty/);
  });

  it("reports a file with a header but no rows", () => {
    expect(shiftsFromCsv("date,start,end\n").issues[0]?.message).toMatch(/No shifts/);
  });
});

describe("duplicate columns", () => {
  it("flags a repeated column instead of silently letting the last one win", () => {
    const { shifts, issues } = shiftsFromCsv("date,start,end,start\n2026-11-02,09:00,10:00,17:00\n");
    expect(issues.some((issue) => issue.column === "start" && /appears more than once/.test(issue.message))).toBe(
      true,
    );
    // The first "start" column is authoritative, not the last.
    expect(shifts[0]?.start).toBe("09:00");
  });
});
