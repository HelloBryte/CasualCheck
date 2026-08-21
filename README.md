# CasualCheck

Verifies a fortnight of hospitality shifts against the **Fast Food Industry Award 2020 (MA000003)** — evening and weekend loadings, public holiday rates and the minimum engagement — and flags the gap against what was actually paid.

[![CI](https://github.com/HelloBryte/CasualCheck/actions/workflows/ci.yml/badge.svg)](https://github.com/HelloBryte/CasualCheck/actions/workflows/ci.yml)

**[Try it in your browser →](https://hellobryte.github.io/CasualCheck/)** · no sign-up, nothing leaves your machine.

---

## Why

A casual shift at a Melbourne takeaway is not paid at one rate. A Friday 6:00 pm to 1:00 am close is ordinary time until 10:00 pm, evening time until midnight, and Saturday rates after that — three rates in one shift, before anyone mentions Melbourne Cup Day. The rates change every 1 July, Victoria has two public holidays that move with a football fixture, and Christmas Eve is a public holiday for five hours rather than a day.

Almost nobody working a register can check that by hand, and the mistakes go one way. On the sample fortnight in `examples/`, an employer who pays the correct casual base rate for every hour worked but applies no loadings underpays by **$390.22 across two weeks** — 20% of the total.

CasualCheck prices the fortnight from the award and shows the working, line by line.

## What it checks

| | |
|---|---|
| **Ordinary hours** | Monday to Friday, 6:00 am to 10:00 pm |
| **Evening loading** | Monday to Friday, 10:00 pm to midnight |
| **After-midnight loading** | Monday to Friday, midnight to 6:00 am |
| **Saturday** and **Sunday** | including the award's split between level 1 and levels 2–3 on Sundays |
| **Public holidays** | full-day and part-day, from a versioned Victorian calendar |
| **Minimum engagement** | 3 hours for casuals and part-timers, topped up at the band the extra time falls in |
| **Junior rates** | percentage of the weekly rate by age |
| **Ordinary hours limits** | flags days over 11 hours and weeks over 38 |
| **Daylight saving** | flags shifts that cross a transition rather than silently miscounting them |

## Quick start

```bash
npm install
npm test
```

Check a timesheet:

```bash
npm run check -- examples/fortnight-underpaid.csv
```

```
FRI 2026-11-06  18:00–01:00
  18:00–22:00  4 h       Ordinary hours
                4 h × $34.76 = $139.04
  22:00–24:00  2 h       Evening work — Monday to Friday, 10:00 pm to midnight
                2 h × $37.54 = $75.08
  00:00–01:00  1 h       Saturday
                1 h × $41.72 = $41.72
  → shift total $255.84   paid $243.32  short $12.52

Findings
  ! Paid $208.56 for the 2026-11-03 shift; the award requires $417.18 — short $208.62.
  ! 2 h worked on 2026-11-11 is below the 3-hour minimum engagement, so 1 h must
    still be paid ($34.76). [clause 11.3]
  ! Across the period the award requires $1,937.04 but $1,546.82 was paid — short $390.22.

Summary
  Hours worked      44 h 30 m
  Hours payable     45 h 30 m
  Award minimum     $1,937.04
  Actually paid     $1,546.82
  Short             $390.22
```

The CSV needs `date,start,end` and optionally `breaks,actual_pay,note`. An end time earlier than the start means the shift runs past midnight. Bad rows are reported with line and column numbers, and every problem in the file is listed at once rather than one per run.

```bash
npm run check -- --list          # available rate sets and classifications
npm run check -- --help
npm run dev                      # the web version at http://localhost:5173
```

## The design decision: rates are data, not code

Award rates change every 1 July. The obvious implementation puts them in a `RATES` constant and edits it once a year, which means the code cannot price last year's shift and every increase is a deployment.

Here, a rate set is a JSON file named after the day it takes effect:

```
data/awards/MA000003/
├── 2025-07-01.json     2025-26, transcribed from FWC determination PR786541
└── 2026-07-01.json     2026-27, +4.75% Annual Wage Review
```

The loader scans the directory, the schema validates each file, and the engine asks for *the rate set in force on the day a shift was worked*:

```ts
const rateSet = registry.rateSetFor(shift.date);
```

Adding next year is one file. No code changes, no release. Three tests hold that claim honest by asserting that no file under `src/` contains an award rate, a financial-year label, or an effective date — so the claim cannot quietly stop being true.

The same JSON is read from disk by the CLI and inlined into the browser bundle at build time by the same directory scan, so the two can never disagree about what the rates are.

Public holidays work the same way (`data/holidays/AU-VIC-2026.json`), which is what makes part-day holidays and Victoria's not-substituted Anzac Day a data question rather than a special case in the engine.

## How a rate is derived

The award publishes a weekly rate, and everything else follows from it — but *where you round* changes real answers:

```
weekly rate                         $1,068.40   (in the data)
  ÷ 38, to the nearest cent      →     $28.12   adult hourly
  × 80%, from the weekly rate    →     $22.49   19-year-old hourly
  × 150% Sunday, level 2         →     $33.74   the rate actually paid
```

Taking 80% of the *hourly* rate instead of the weekly rate gives $22.50, and the award's own published table says $22.49. Rounding half-even instead of half-up turns $29.21 into $29.20.

Rather than argue about it, `tests/data-published-tables.test.ts` reproduces **all 244 cells** of the Commission's published rate tables — every classification × age × employment type × penalty band — from the four weekly rates in the data. A mistyped rate or a misplaced rounding step fails the build and names the cell.

All money is integer cents. Nothing in the pricing path touches a float.

## Testing

418 tests, run on Node 22 and 24 in CI.

| Suite | What it holds down |
|---|---|
| `data-published-tables` | reproduces the FWC's 244 published rate cells from the base weekly rates |
| `loadings` | one test per penalty band — the rate, and the exact minutes it covers |
| `segments` | midnight crossings, unpaid breaks, and rejection of impossible shifts |
| `minimum-engagement` | top-up amount, the band it is priced at, and who it applies to |
| `rate-versions` | version selection by date, and that no rate appears in `src/` |
| `data-integrity` | schemas, provenance, band coverage of every minute of the week |
| `fortnight` | end to end from CSV, including reconciliation and tolerance |
| `money` / `time` | half-up rounding, and civil dates that no timezone can shift |
| `csv` | quoting, CRLF, and row-level error reporting |
| `check-cli` | the CLI as a subprocess — exit codes, and that a bad `--age`/`--tolerance` fails loudly instead of silently being ignored |

## Layout

```
data/            Versioned award rates and public holiday calendars (JSON)
src/core/        The engine — pure TypeScript, no framework, no I/O
  money.ts         Integer-cent arithmetic and half-up rounding
  time.ts          Civil dates, wall-clock minutes, DST detection
  award/schema.ts  Zod schema and cross-field checks for a rate set
  registry.ts      Resolves which rate set applies to a date
  engine/          Segmentation, rate resolution, rules, reconciliation
src/io/csv.ts    CSV parsing and row validation
src/cli/         Command line entry point
src/web/         React UI, bundled to a static page by esbuild
tests/           Vitest
```

The engine takes its reference data as an argument and performs no I/O, so the same code runs in Node and in the browser with no adapter layer.

## Deliberately out of scope

Named here because a pay tool that quietly guesses is worse than one that says it does not know.

- **Overtime is flagged, not priced.** Days over 11 hours and weeks over 38 raise a warning. The award's casual overtime interaction with penalty rates is genuinely ambiguous and the roster-averaging provisions need facts this tool does not have.
- **Allowances, annual leave, superannuation and termination pay** are not modelled.
- **Annualised or loaded rates** — an employer paying above the award to absorb penalties — will read as an overpayment on some shifts and tell you nothing about whether the arrangement is valid.
- **Weeks are counted from the first shift** in the period, not from the employer's pay cycle.
- **Only Victoria** has a holiday calendar, and only 2025 and 2026. Any other jurisdiction is a JSON file away.

## Data provenance

| Rate set | Source | Confidence |
|---|---|---|
| 2025-26 | [FWC determination PR786541](https://www.fwc.gov.au/documents/sites/wage-reviews/2024-25/ma000003-wages-draft-2025.pdf), Annual Wage Review 2024-25 | transcribed from the determination |
| 2026-27 | Annual Wage Review 2025-26, +4.75% applied to the above | **derived**, cross-checked against two independent published sources |

The 2026-27 figures were not read off the official determination, which was not retrievable when the file was written; the derivation and the sources checked against are recorded in the file itself, and the schema requires that. Confirm them against the [Fair Work Pay and Conditions Tool](https://calculate.fairwork.gov.au/) before relying on them.

See [docs/DATA.md](docs/DATA.md) for the data model and how to add a financial year.

## Disclaimer

CasualCheck is an independent project, not legal or industrial advice, and it is not affiliated with the Fair Work Ombudsman or the Fair Work Commission. It can be wrong — about the rates, about the rules, or about your circumstances. Check anything you intend to act on with the [Fair Work Ombudsman](https://www.fairwork.gov.au/) on 13 13 94.

## Licence

[MIT](LICENSE). The award rates are facts published by the Fair Work Commission; the transcription and everything else here is covered by the licence.
