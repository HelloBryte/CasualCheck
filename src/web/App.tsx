import { useMemo, useState } from "react";
import { awards, holidays } from "virtual:datasets";
import { createRegistry } from "../core/registry.ts";
import { verifyFortnight } from "../core/engine/verify.ts";
import { shiftFromFields, type CsvIssue } from "../io/csv.ts";
import { EMPLOYMENT_TYPES, type EmploymentType } from "../core/award/schema.ts";
import type { ShiftInput, VerificationResult } from "../core/engine/types.ts";
import { ResultsPanel } from "./ResultsPanel.tsx";
import { BLANK_ROW, ShiftEditor } from "./ShiftEditor.tsx";

const registry = createRegistry({ awards, holidays });

export type ShiftRow = {
  date: string;
  start: string;
  end: string;
  breaks: string;
  actualPay: string;
};

/**
 * The same fortnight as `examples/fortnight-underpaid.csv`: a Melbourne Cup Day
 * public holiday, two Friday closes that run past midnight, an unpaid break and
 * a Wednesday cut short below the minimum engagement — paid throughout at a
 * flat base rate with no loadings.
 */
const SAMPLE: ShiftRow[] = [
  { date: "2026-11-02", start: "17:00", end: "22:30", breaks: "", actualPay: "191.18" },
  { date: "2026-11-03", start: "11:00", end: "17:00", breaks: "", actualPay: "208.56" },
  { date: "2026-11-06", start: "18:00", end: "01:00", breaks: "", actualPay: "243.32" },
  { date: "2026-11-08", start: "11:00", end: "17:00", breaks: "", actualPay: "208.56" },
  { date: "2026-11-11", start: "16:00", end: "18:00", breaks: "", actualPay: "69.52" },
  { date: "2026-11-13", start: "18:00", end: "23:30", breaks: "", actualPay: "191.18" },
  { date: "2026-11-14", start: "12:00", end: "20:00", breaks: "15:30-16:00", actualPay: "260.70" },
  { date: "2026-11-15", start: "11:00", end: "16:00", breaks: "", actualPay: "173.80" },
];

const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  casual: "Casual",
  "part-time": "Part-time",
  "full-time": "Full-time",
};

const latestRateSet = registry.rateSets[registry.rateSets.length - 1];

type Outcome =
  | { kind: "ok"; result: VerificationResult; issues: CsvIssue[] }
  | { kind: "issues"; issues: CsvIssue[] }
  | { kind: "error"; message: string; issues: CsvIssue[] }
  | { kind: "empty" };

function isBlank(row: ShiftRow): boolean {
  return !row.date && !row.start && !row.end;
}

function evaluate(
  rows: ShiftRow[],
  classificationId: string,
  employmentType: EmploymentType,
  age: string,
): Outcome {
  const filled = rows.filter((row) => !isBlank(row));
  if (filled.length === 0) return { kind: "empty" };

  const issues: CsvIssue[] = [];
  const shifts: ShiftInput[] = [];

  for (const [index, row] of filled.entries()) {
    const shift = shiftFromFields(
      {
        date: row.date,
        start: row.start,
        end: row.end,
        breaks: row.breaks,
        actual_pay: row.actualPay,
      },
      index + 1,
      issues,
      `row ${index + 1}`,
    );
    if (shift) shifts.push(shift);
  }

  if (shifts.length === 0) return { kind: "issues", issues };

  const parsedAge = age.trim() === "" ? undefined : Number(age);
  if (parsedAge !== undefined && (!Number.isInteger(parsedAge) || parsedAge < 13 || parsedAge > 99)) {
    return { kind: "error", message: "Age must be a whole number of years.", issues };
  }

  try {
    const result = verifyFortnight(registry, {
      employee: {
        classificationId,
        employmentType,
        ...(parsedAge === undefined ? {} : { age: parsedAge }),
      },
      jurisdiction: "AU-VIC",
      shifts,
    });
    return { kind: "ok", result, issues };
  } catch (error) {
    return { kind: "error", message: (error as Error).message, issues };
  }
}

export function App() {
  const [rows, setRows] = useState<ShiftRow[]>(SAMPLE);
  const [classificationId, setClassificationId] = useState("level-1");
  const [employmentType, setEmploymentType] = useState<EmploymentType>("casual");
  const [age, setAge] = useState("");

  const outcome = useMemo(
    () => evaluate(rows, classificationId, employmentType, age),
    [rows, classificationId, employmentType, age],
  );

  const rateSetLabel =
    outcome.kind === "ok" ? outcome.result.rateSet.label : (latestRateSet?.version.label ?? "");

  return (
    <div className="page">
      <header className="masthead">
        <h1>CasualCheck</h1>
        <p>
          Check a fortnight of hospitality shifts against the{" "}
          <strong>{registry.awardTitle}</strong> — evening and weekend loadings, public holiday
          rates and the minimum engagement — and see the gap against what you were actually paid.
        </p>
        <div className="badges">
          <span className="badge accent">{registry.awardCode}</span>
          <span className="badge">Rate set {rateSetLabel}</span>
          <span className="badge">Victorian public holidays</span>
          <span className="badge">Runs entirely in your browser</span>
        </div>
      </header>

      <div className="layout">
        <div>
          <section className="card">
            <h2>Your job</h2>

            <div className="field-row">
              <div className="field">
                <label htmlFor="classification">Classification</label>
                <select
                  id="classification"
                  value={classificationId}
                  onChange={(event) => setClassificationId(event.target.value)}
                >
                  {(latestRateSet?.classifications ?? []).map((classification) => (
                    <option key={classification.id} value={classification.id}>
                      {classification.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="employment">Employment type</label>
                <select
                  id="employment"
                  value={employmentType}
                  onChange={(event) => setEmploymentType(event.target.value as EmploymentType)}
                >
                  {EMPLOYMENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {EMPLOYMENT_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="age">Age (blank if 21 or over)</label>
                <input
                  id="age"
                  type="number"
                  min={13}
                  max={99}
                  value={age}
                  placeholder="adult"
                  onChange={(event) => setAge(event.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="card">
            <h2>Your shifts</h2>

            <ShiftEditor rows={rows} onChange={setRows} />

            <div className="actions">
              <button
                type="button"
                className="primary"
                onClick={() => setRows([...rows, { ...BLANK_ROW }])}
              >
                Add a shift
              </button>
              <button type="button" onClick={() => setRows(SAMPLE)}>
                Load the sample fortnight
              </button>
              <button type="button" onClick={() => setRows([{ ...BLANK_ROW }])}>
                Clear
              </button>
            </div>

            <p className="note" style={{ marginTop: 12 }}>
              An end time earlier than the start time means the shift runs past midnight. Write
              unpaid breaks as <code>12:00-12:30</code>, separating several with a semicolon.
            </p>
          </section>
        </div>

        <div>
          {outcome.kind === "empty" && (
            <section className="card">
              <p className="note">Add a shift to see how it should have been paid.</p>
            </section>
          )}

          {"issues" in outcome && outcome.issues.length > 0 && (
            <section className="card">
              <div className="error">
                <strong>
                  {outcome.issues.length} problem{outcome.issues.length === 1 ? "" : "s"} with the
                  shifts entered
                </strong>
                <ul>
                  {outcome.issues.map((issue, index) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <li key={index}>
                      Row {issue.line}
                      {issue.column ? ` (${issue.column})` : ""}: {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {outcome.kind === "error" && (
            <section className="card">
              <div className="error">{outcome.message}</div>
            </section>
          )}

          {outcome.kind === "ok" && <ResultsPanel result={outcome.result} />}
        </div>
      </div>

      <footer className="disclaimer">
        <p>
          {outcome.kind === "ok" && (
            <>
              Priced from the {outcome.result.rateSet.label} rate set, effective{" "}
              {outcome.result.rateSet.effectiveFrom}
              {outcome.result.rateSet.effectiveTo
                ? ` to ${outcome.result.rateSet.effectiveTo}`
                : ""}{" "}
              ({outcome.result.rateSet.confidence}). Source: {outcome.result.rateSet.source}.
              <br />
            </>
          )}
          CasualCheck is an independent project, not legal or industrial advice, and it does not
          price overtime, allowances, loaded rates or annual leave. Check anything you plan to act
          on with the{" "}
          <a href="https://www.fairwork.gov.au/" target="_blank" rel="noreferrer noopener">
            Fair Work Ombudsman
          </a>{" "}
          on 13 13 94, or with the{" "}
          <a
            href="https://calculate.fairwork.gov.au/"
            target="_blank"
            rel="noreferrer noopener"
          >
            Pay and Conditions Tool
          </a>
          .
        </p>
      </footer>
    </div>
  );
}
