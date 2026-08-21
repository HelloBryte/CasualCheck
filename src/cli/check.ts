/**
 * Command line entry point.
 *
 *   npm run check -- examples/fortnight-underpaid.csv --employment casual --classification level-1
 */

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadRegistry } from "../data/load.ts";
import { shiftsFromCsv, type CsvIssue } from "../io/csv.ts";
import { verifyFortnight } from "../core/engine/verify.ts";
import { formatCents, formatMoney } from "../core/money.ts";
import { formatDuration, formatMinutes, minutesToHours, weekdayOf } from "../core/time.ts";
import { EMPLOYMENT_TYPES, type EmploymentType } from "../core/award/schema.ts";
import type { Finding, VerificationResult } from "../core/engine/types.ts";

const USAGE = `
CasualCheck — verify a fortnight of shifts against the Fast Food Industry Award (MA000003)

  npm run check -- <timesheet.csv> [options]

Options
  --classification <id>   Award classification (default: level-1)
  --employment <type>     ${EMPLOYMENT_TYPES.join(" | ")} (default: casual)
  --age <years>           Age during the period; omit for an adult
  --jurisdiction <code>   Public holiday calendar (default: AU-VIC)
  --gross <amount>        Gross actually paid for the whole period
  --tolerance <cents>     Rounding slack before a gap is reported (default: 5)
  --json                  Emit the full result as JSON
  --list                  List the available classifications and rate sets
  --help                  Show this message

CSV columns
  date,start,end[,breaks,actual_pay,note]
  breaks are HH:MM-HH:MM, separated by ";"
`.trim();

const BOLD = "[1m";
const DIM = "[2m";
const RED = "[31m";
const YELLOW = "[33m";
const GREEN = "[32m";
const RESET = "[0m";

const useColour = process.stdout.isTTY === true && process.env["NO_COLOR"] === undefined;
const paint = (code: string, text: string): string => (useColour ? `${code}${text}${RESET}` : text);

function reportIssues(issues: CsvIssue[]): void {
  if (issues.length === 0) return;

  process.stderr.write(paint(YELLOW, `\n${issues.length} problem(s) in the timesheet:\n`));
  for (const issue of issues) {
    const where = issue.column ? `line ${issue.line}, column "${issue.column}"` : `line ${issue.line}`;
    process.stderr.write(`  ${where}: ${issue.message}\n`);
  }
  process.stderr.write("\n");
}

const SEVERITY_STYLE = {
  underpayment: { colour: RED, marker: "!" },
  warning: { colour: YELLOW, marker: "~" },
  info: { colour: DIM, marker: "-" },
} as const;

function renderFinding(finding: Finding): string {
  const style = SEVERITY_STYLE[finding.severity];
  const clause = finding.clause ? paint(DIM, ` [clause ${finding.clause}]`) : "";
  return `  ${paint(style.colour, style.marker)} ${finding.message}${clause}`;
}

function render(result: VerificationResult): string {
  const lines: string[] = [];

  lines.push("");
  lines.push(paint(BOLD, `CasualCheck — ${result.award.title} (${result.award.code})`));
  lines.push(
    paint(
      DIM,
      `Rate set ${result.rateSet.label}, effective ${result.rateSet.effectiveFrom}` +
        `${result.rateSet.effectiveTo ? ` to ${result.rateSet.effectiveTo}` : ""} · ${result.rateSet.confidence}`,
    ),
  );

  const who = [
    result.employee.classificationName,
    result.employee.employmentType,
    result.employee.juniorBracket ?? "adult",
  ].join(", ");
  lines.push(
    paint(DIM, `${who} · base $${formatCents(result.employee.baseHourlyCents)}/h`),
  );
  lines.push(paint(DIM, `Period ${result.period.start} to ${result.period.end}`));
  lines.push("");

  for (const shift of result.shifts) {
    const weekday = weekdayOf(shift.input.date);
    const label = `${weekday.toUpperCase()} ${shift.input.date}  ${shift.input.start}–${shift.input.end}`;
    lines.push(paint(BOLD, label));

    for (const segment of shift.segments) {
      const window = `${formatMinutes(segment.startMinute)}–${formatMinutes(segment.endMinute)}`;
      const topUp = segment.kind === "minimum-engagement-topup" ? paint(YELLOW, " (minimum engagement)") : "";
      lines.push(
        `  ${window}  ${formatDuration(segment.minutes).padEnd(9)} ` +
          `${segment.reason}${topUp}\n` +
          `${" ".repeat(16)}${paint(DIM, `${minutesToHours(segment.minutes)} h × $${formatCents(segment.rateCents)}`)} = ${formatMoney(segment.amountCents)}`,
      );
    }

    const paid =
      shift.actualCents === null
        ? ""
        : `   paid ${formatMoney(shift.actualCents)}${
            shift.differenceCents !== null && shift.differenceCents < 0
              ? paint(RED, `  short ${formatMoney(-shift.differenceCents)}`)
              : ""
          }`;
    lines.push(paint(DIM, `  → shift total ${formatMoney(shift.expectedCents)}${paid}`));
    lines.push("");
  }

  const underpayments = result.findings.filter((finding) => finding.severity === "underpayment");
  const warnings = result.findings.filter((finding) => finding.severity === "warning");
  const info = result.findings.filter((finding) => finding.severity === "info");

  if (result.findings.length > 0) {
    lines.push(paint(BOLD, "Findings"));
    for (const finding of [...underpayments, ...warnings, ...info]) {
      lines.push(renderFinding(finding));
    }
    lines.push("");
  }

  lines.push(paint(BOLD, "Summary"));
  lines.push(`  Hours worked      ${formatDuration(result.totals.paidMinutes)}`);
  if (result.totals.payableMinutes !== result.totals.paidMinutes) {
    lines.push(`  Hours payable     ${formatDuration(result.totals.payableMinutes)}`);
  }
  lines.push(`  Award minimum     ${formatMoney(result.totals.expectedCents)}`);

  if (result.totals.actualCents !== null) {
    lines.push(`  Actually paid     ${formatMoney(result.totals.actualCents)}`);
    const difference = result.totals.differenceCents ?? 0;
    if (difference < 0) {
      lines.push(paint(RED, `  Short             ${formatMoney(-difference)}`));
    } else {
      lines.push(paint(GREEN, `  No shortfall     ${difference > 0 ? ` (+${formatMoney(difference)})` : ""}`));
    }
  } else {
    lines.push(paint(DIM, "  Actually paid     not supplied — add an actual_pay column or --gross"));
  }

  lines.push("");
  lines.push(
    paint(
      DIM,
      "CasualCheck is an independent tool, not legal advice. Confirm anything you plan to act on\n" +
        "with the Fair Work Ombudsman (fairwork.gov.au, 13 13 94).",
    ),
  );
  lines.push("");

  return lines.join("\n");
}

function main(): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        classification: { type: "string", default: "level-1" },
        employment: { type: "string", default: "casual" },
        age: { type: "string" },
        jurisdiction: { type: "string", default: "AU-VIC" },
        gross: { type: "string" },
        tolerance: { type: "string" },
        json: { type: "boolean", default: false },
        list: { type: "boolean", default: false },
        help: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n\n${USAGE}\n`);
    return 2;
  }

  const { values, positionals } = parsed;

  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  const registry = loadRegistry();

  if (values.list) {
    process.stdout.write(`\n${registry.awardTitle} (${registry.awardCode})\n\nRate sets\n`);
    for (const rateSet of registry.rateSets) {
      process.stdout.write(
        `  ${rateSet.version.label.padEnd(9)} from ${rateSet.version.effectiveFrom}` +
          `${rateSet.version.effectiveTo ? ` to ${rateSet.version.effectiveTo}` : " (current)"}` +
          `  ${rateSet.version.confidence}\n`,
      );
    }

    const latest = registry.rateSets[registry.rateSets.length - 1];
    process.stdout.write(`\nClassifications (${latest?.version.label} hourly rates)\n`);
    for (const classification of latest?.classifications ?? []) {
      process.stdout.write(
        `  ${classification.id.padEnd(34)} $${classification.hourlyRate}  ${classification.name}\n`,
      );
    }

    process.stdout.write(`\nPublic holiday calendars\n`);
    for (const jurisdiction of registry.jurisdictions()) {
      process.stdout.write(`  ${jurisdiction}  ${registry.coveredYears(jurisdiction).join(", ")}\n`);
    }
    process.stdout.write("\n");
    return 0;
  }

  const [path] = positionals;
  if (!path) {
    process.stderr.write(`No timesheet given.\n\n${USAGE}\n`);
    return 2;
  }

  if (!EMPLOYMENT_TYPES.includes(values.employment as EmploymentType)) {
    process.stderr.write(
      `--employment must be one of ${EMPLOYMENT_TYPES.join(", ")}, got "${values.employment}"\n`,
    );
    return 2;
  }

  // Parsed eagerly and checked here, rather than left as `Number(...)` inline
  // below: a non-numeric --tolerance would otherwise become NaN, and every
  // `difference < -tolerance` comparison in the engine is silently false for
  // NaN — so a typo would make every underpayment go unreported instead of
  // failing loudly.
  let age: number | undefined;
  if (values.age !== undefined) {
    age = Number(values.age);
    if (!Number.isInteger(age) || age < 0) {
      process.stderr.write(`--age must be a whole, non-negative number of years, got "${values.age}"\n`);
      return 2;
    }
  }

  let toleranceCents: number | undefined;
  if (values.tolerance !== undefined) {
    toleranceCents = Number(values.tolerance);
    if (!Number.isInteger(toleranceCents) || toleranceCents < 0) {
      process.stderr.write(
        `--tolerance must be a whole, non-negative number of cents, got "${values.tolerance}"\n`,
      );
      return 2;
    }
  }

  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    process.stderr.write(`Could not read ${path}\n`);
    return 2;
  }

  const { shifts, issues } = shiftsFromCsv(text);
  reportIssues(issues);

  if (shifts.length === 0) {
    process.stderr.write("No usable shifts — nothing to check.\n");
    return 1;
  }

  let result: VerificationResult;
  try {
    result = verifyFortnight(registry, {
      employee: {
        classificationId: values.classification as string,
        employmentType: values.employment as EmploymentType,
        ...(age === undefined ? {} : { age }),
      },
      jurisdiction: values.jurisdiction as string,
      shifts,
      ...(values.gross === undefined ? {} : { actualGrossPay: values.gross }),
      ...(toleranceCents === undefined ? {} : { toleranceCents }),
    });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  }

  if (values.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(render(result));
  }

  // Exit 1 when the award was not met, so this can gate a script.
  return result.findings.some((finding) => finding.severity === "underpayment") ? 1 : 0;
}

process.exitCode = main();
