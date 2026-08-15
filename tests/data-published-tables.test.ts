/**
 * Reproduces the award's own published rate tables from the base weekly rates.
 *
 * The reference data stores four weekly rates and a set of percentages. The
 * Fair Work Commission publishes the resulting dollar figure for every
 * combination of classification, age, employment type and penalty band — about
 * 250 numbers. If the engine's derivation is right, it reproduces all of them
 * exactly; if a rate was mistyped, or the rounding happens at the wrong step,
 * this test says which cell disagrees.
 *
 * Expected values are transcribed from:
 *   Fair Work Commission determination PR786541, Annual Wage Review 2024-25,
 *   varying Fast Food Industry Award 2020 [MA000003] clauses A.1.1, A.2.1,
 *   A.3.2 and A.3.4, operative 1 July 2025.
 *   https://www.fwc.gov.au/documents/sites/wage-reviews/2024-25/ma000003-wages-draft-2025.pdf
 */

import { describe, expect, it } from "vitest";
import { loadRegistry } from "../src/data/load.ts";
import { baseRateFor, bandRateFor, findClassification } from "../src/core/engine/rates.ts";
import { formatCents } from "../src/core/money.ts";
import type { EmploymentType } from "../src/core/award/schema.ts";

const registry = loadRegistry();
const rateSet = registry.rateSetFor("2025-07-01");

/** Column order of every table below. */
const BANDS = [
  "ordinary",
  "evening",
  "after-midnight",
  "saturday",
  "sunday",
  "public-holiday",
] as const;

const LEVEL_1 = "level-1";
const LEVEL_2 = "level-2";
const LEVEL_3A = "level-3-in-charge-of-one-or-none";
const LEVEL_3B = "level-3-in-charge-of-two-or-more";

/**
 * The award prints Sunday as two columns — "Sunday level 1" and "Sunday levels
 * 2 and 3" — with a dash in whichever does not apply. The reference data folds
 * that into a per-classification multiplier, so the tables below carry one
 * Sunday value per row: the one the award actually prints for that level.
 */

// Clause A.1.1 — full-time and part-time, adult.
const ADULT_PERMANENT: Record<string, string[]> = {
  [LEVEL_1]: ["26.55", "29.21", "30.53", "33.19", "33.19", "59.74"],
  [LEVEL_2]: ["28.12", "30.93", "32.34", "35.15", "42.18", "63.27"],
  [LEVEL_3A]: ["28.55", "31.41", "32.83", "35.69", "42.83", "64.24"],
  [LEVEL_3B]: ["28.90", "31.79", "33.24", "36.13", "43.35", "65.03"],
};

// Clause A.2.1 — casual, adult (inclusive of the 25% casual loading).
const ADULT_CASUAL: Record<string, string[]> = {
  [LEVEL_1]: ["33.19", "35.84", "37.17", "39.83", "39.83", "66.38"],
  [LEVEL_2]: ["35.15", "37.96", "39.37", "42.18", "49.21", "70.30"],
  [LEVEL_3A]: ["35.69", "38.54", "39.97", "42.83", "49.96", "71.38"],
  [LEVEL_3B]: ["36.13", "39.02", "40.46", "43.35", "50.58", "72.25"],
};

// Clause A.3.2 — full-time and part-time juniors. Age 15 stands for "under 16".
const JUNIOR_PERMANENT: Record<string, Record<number, string[]>> = {
  [LEVEL_1]: {
    15: ["10.62", "11.68", "12.21", "13.28", "13.28", "23.90"],
    16: ["13.28", "14.61", "15.27", "16.60", "16.60", "29.88"],
    17: ["15.93", "17.52", "18.32", "19.91", "19.91", "35.84"],
    18: ["18.59", "20.45", "21.38", "23.24", "23.24", "41.83"],
    19: ["21.24", "23.36", "24.43", "26.55", "26.55", "47.79"],
    20: ["23.90", "26.29", "27.49", "29.88", "29.88", "53.78"],
  },
  [LEVEL_2]: {
    15: ["11.25", "12.38", "12.94", "14.06", "16.88", "25.31"],
    16: ["14.06", "15.47", "16.17", "17.58", "21.09", "31.64"],
    17: ["16.87", "18.56", "19.40", "21.09", "25.31", "37.96"],
    18: ["19.68", "21.65", "22.63", "24.60", "29.52", "44.28"],
    19: ["22.49", "24.74", "25.86", "28.11", "33.74", "50.60"],
    20: ["25.30", "27.83", "29.10", "31.63", "37.95", "56.93"],
  },
  [LEVEL_3A]: {
    15: ["11.42", "12.56", "13.13", "14.28", "17.13", "25.70"],
    16: ["14.28", "15.71", "16.42", "17.85", "21.42", "32.13"],
    17: ["17.13", "18.84", "19.70", "21.41", "25.70", "38.54"],
    18: ["19.99", "21.99", "22.99", "24.99", "29.99", "44.98"],
    19: ["22.84", "25.12", "26.27", "28.55", "34.26", "51.39"],
    20: ["25.70", "28.27", "29.56", "32.13", "38.55", "57.83"],
  },
  [LEVEL_3B]: {
    15: ["11.56", "12.72", "13.29", "14.45", "17.34", "26.01"],
    16: ["14.45", "15.90", "16.62", "18.06", "21.68", "32.51"],
    17: ["17.34", "19.07", "19.94", "21.68", "26.01", "39.02"],
    18: ["20.23", "22.25", "23.26", "25.29", "30.35", "45.52"],
    19: ["23.12", "25.43", "26.59", "28.90", "34.68", "52.02"],
    20: ["26.01", "28.61", "29.91", "32.51", "39.02", "58.52"],
  },
};

// Clause A.3.4 — casual juniors. Level 1 in full, plus the level 2 rows
// transcribed from the determination.
const JUNIOR_CASUAL: Record<string, Record<number, string[]>> = {
  [LEVEL_1]: {
    15: ["13.28", "14.34", "14.87", "15.93", "15.93", "26.55"],
    16: ["16.60", "17.93", "18.59", "19.92", "19.92", "33.20"],
    17: ["19.91", "21.51", "22.30", "23.90", "23.90", "39.83"],
    18: ["23.24", "25.10", "26.03", "27.89", "27.89", "46.48"],
    19: ["26.55", "28.67", "29.74", "31.86", "31.86", "53.10"],
    20: ["29.88", "32.27", "33.46", "35.85", "35.85", "59.75"],
  },
  [LEVEL_2]: {
    15: ["14.06", "15.19", "15.75", "16.88", "19.69", "28.13"],
    16: ["17.58", "18.98", "19.68", "21.09", "24.61", "35.15"],
  },
};

function rateFor(
  classificationId: string,
  bandId: string,
  employmentType: EmploymentType,
  age?: number,
): string {
  const classification = findClassification(rateSet, classificationId);
  const base = baseRateFor(rateSet, classification, age);
  const { rateCents } = bandRateFor(classification, bandId, employmentType, base.hourlyCents);
  return formatCents(rateCents);
}

function checkTable(
  label: string,
  table: Record<string, string[]>,
  employmentType: EmploymentType,
  age?: number,
): void {
  describe(label, () => {
    for (const [classificationId, expected] of Object.entries(table)) {
      describe(classificationId, () => {
        for (const [index, bandId] of BANDS.entries()) {
          it(`${bandId} is $${expected[index]}`, () => {
            expect(rateFor(classificationId, bandId, employmentType, age)).toBe(expected[index]);
          });
        }
      });
    }
  });
}

describe("MA000003 published rate tables, operative 1 July 2025", () => {
  it("uses the rate set that was in force", () => {
    expect(rateSet.version.label).toBe("2025-26");
    expect(rateSet.version.confidence).toBe("published-determination");
  });

  checkTable("clause A.1.1 — adult, full-time and part-time", ADULT_PERMANENT, "full-time");
  checkTable("clause A.2.1 — adult, casual", ADULT_CASUAL, "casual");

  it("prices part-time employees from the same column as full-time", () => {
    for (const classificationId of Object.keys(ADULT_PERMANENT)) {
      for (const bandId of BANDS) {
        expect(rateFor(classificationId, bandId, "part-time")).toBe(
          rateFor(classificationId, bandId, "full-time"),
        );
      }
    }
  });

  describe("clause A.3.2 — junior, full-time and part-time", () => {
    for (const [classificationId, byAge] of Object.entries(JUNIOR_PERMANENT)) {
      describe(classificationId, () => {
        for (const [age, expected] of Object.entries(byAge)) {
          for (const [index, bandId] of BANDS.entries()) {
            it(`age ${age}, ${bandId} is $${expected[index]}`, () => {
              expect(rateFor(classificationId, bandId, "full-time", Number(age))).toBe(
                expected[index],
              );
            });
          }
        }
      });
    }
  });

  describe("clause A.3.4 — junior, casual", () => {
    for (const [classificationId, byAge] of Object.entries(JUNIOR_CASUAL)) {
      describe(classificationId, () => {
        for (const [age, expected] of Object.entries(byAge)) {
          for (const [index, bandId] of BANDS.entries()) {
            it(`age ${age}, ${bandId} is $${expected[index]}`, () => {
              expect(rateFor(classificationId, bandId, "casual", Number(age))).toBe(
                expected[index],
              );
            });
          }
        }
      });
    }
  });

  it("treats 21 and over as an adult", () => {
    expect(rateFor(LEVEL_1, "ordinary", "casual", 21)).toBe(
      rateFor(LEVEL_1, "ordinary", "casual"),
    );
    expect(rateFor(LEVEL_1, "ordinary", "casual", 20)).not.toBe(
      rateFor(LEVEL_1, "ordinary", "casual"),
    );
  });

  it("derives the junior rate from the weekly rate, not the hourly rate", () => {
    // A level 2 19-year-old is $22.49. Taking 80% of the $28.12 hourly rate
    // gives $22.50 — the award's own table says otherwise, and this is the
    // rounding step that decides it.
    expect(rateFor(LEVEL_2, "ordinary", "full-time", 19)).toBe("22.49");
  });
});
