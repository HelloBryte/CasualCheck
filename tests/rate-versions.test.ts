/**
 * Rate versioning.
 *
 * The design claim this project rests on is that a Fair Work increase is a data
 * change. These tests hold that claim to account: the right rate set is chosen
 * by date, the same shift reprices when the year rolls over, and no source file
 * contains a rate or a financial year in the first place.
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadRegistry, loadRawDataset } from "../src/data/load.ts";
import { createRegistry } from "../src/core/registry.ts";
import { verifyFortnight } from "../src/core/engine/verify.ts";
import { formatCents } from "../src/core/money.ts";
import type { ShiftInput } from "../src/core/engine/types.ts";

const registry = loadRegistry();
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("choosing a rate set by date", () => {
  const cases: Array<[string, string]> = [
    ["2025-07-01", "2025-26"],
    ["2025-12-25", "2025-26"],
    ["2026-06-30", "2025-26"],
    ["2026-07-01", "2026-27"],
    ["2026-08-15", "2026-27"],
    ["2030-01-01", "2026-27"],
  ];

  for (const [date, label] of cases) {
    it(`${date} is priced with the ${label} rates`, () => {
      expect(registry.rateSetFor(date).version.label).toBe(label);
    });
  }

  it("refuses a date before any rate set rather than guessing", () => {
    expect(() => registry.rateSetFor("2025-06-30")).toThrow(/No MA000003 rate set covers/);
  });

  it("names the directory to add data to when a date is not covered", () => {
    expect(() => registry.rateSetFor("2020-01-01")).toThrow(/data\/awards\/MA000003/);
  });
});

describe("an annual increase repricing the same shift", () => {
  const shift = (date: string): ShiftInput => ({ date, start: "09:00", end: "17:00" });

  function total(date: string): string {
    const result = verifyFortnight(registry, {
      employee: { classificationId: "level-1", employmentType: "casual" },
      jurisdiction: "AU-VIC",
      shifts: [shift(date)],
    });
    return formatCents(result.totals.expectedCents);
  }

  it("prices an identical Monday shift higher after 1 July 2026", () => {
    expect(total("2025-09-01")).toBe("265.52"); // 8h at $33.19
    expect(total("2026-09-07")).toBe("278.08"); // 8h at $34.76
  });

  it("reports which rate set was used, and how trustworthy it is", () => {
    const result = verifyFortnight(registry, {
      employee: { classificationId: "level-1", employmentType: "casual" },
      jurisdiction: "AU-VIC",
      shifts: [shift("2026-09-07")],
    });

    expect(result.rateSet.label).toBe("2026-27");
    expect(result.rateSet.effectiveFrom).toBe("2026-07-01");
    expect(result.rateSet.confidence).toBe("derived-cross-checked");
  });
});

describe("adding a year of rates is a data change", () => {
  function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return entry.name.endsWith(".ts") || entry.name.endsWith(".tsx") ? [path] : [];
    });
  }

  const sources = sourceFiles(join(projectRoot, "src")).map((path) => ({
    path: path.slice(projectRoot.length + 1),
    text: readFileSync(path, "utf8"),
  }));

  it("has source files to check", () => {
    expect(sources.length).toBeGreaterThan(5);
  });

  it("contains no award rate anywhere in src/", () => {
    const rates = registry.rateSets.flatMap((rateSet) =>
      rateSet.classifications.flatMap((classification) => [
        classification.weeklyRate,
        classification.hourlyRate,
      ]),
    );

    for (const source of sources) {
      for (const rate of rates) {
        expect(source.text, `${source.path} contains the rate ${rate}`).not.toContain(rate);
      }
    }
  });

  it("contains no financial year label anywhere in src/", () => {
    const labels = registry.rateSets.map((rateSet) => rateSet.version.label);

    for (const source of sources) {
      for (const label of labels) {
        expect(source.text, `${source.path} mentions ${label}`).not.toContain(label);
      }
    }
  });

  it("contains no effective date anywhere in src/", () => {
    const dates = registry.rateSets.map((rateSet) => rateSet.version.effectiveFrom);

    for (const source of sources) {
      for (const date of dates) {
        expect(source.text, `${source.path} mentions ${date}`).not.toContain(date);
      }
    }
  });

  it("picks up a new rate set from the data directory alone", () => {
    // Simulates dropping in next year's file: same shape, later effective date,
    // higher rates. Nothing else changes and the engine starts using it.
    const raw = loadRawDataset();
    const latest = registry.rateSets[registry.rateSets.length - 1];
    if (!latest) throw new Error("expected a rate set");

    const next = structuredClone(latest) as Record<string, unknown>;
    next["version"] = {
      ...latest.version,
      effectiveFrom: "2027-07-01",
      effectiveTo: null,
      label: "2027-28",
    };
    next["classifications"] = latest.classifications.map((classification) => ({
      ...classification,
      weeklyRate: "1140.00",
      hourlyRate: "30.00",
    }));

    const extended = createRegistry({
      awards: [
        ...raw.awards.map((entry) =>
          entry.name.startsWith("2026")
            ? {
                name: entry.name,
                data: {
                  ...(entry.data as Record<string, unknown>),
                  version: { ...latest.version, effectiveTo: "2027-06-30" },
                },
              }
            : entry,
        ),
        { name: "2027-07-01.json", data: next },
      ],
      holidays: raw.holidays,
    });

    expect(extended.rateSetFor("2027-07-01").version.label).toBe("2027-28");
    expect(extended.rateSetFor("2026-07-01").version.label).toBe("2026-27");
  });
});

describe("rate set consistency", () => {
  it("rejects two rate sets that overlap", () => {
    const raw = loadRawDataset();
    const first = registry.rateSets[0];
    if (!first) throw new Error("expected a rate set");

    expect(() =>
      createRegistry({
        awards: [
          ...raw.awards,
          {
            name: "duplicate.json",
            data: {
              ...(raw.awards[0]?.data as Record<string, unknown>),
              version: { ...first.version, effectiveTo: "2027-01-01" },
            },
          },
        ],
        holidays: raw.holidays,
      }),
    ).toThrow(/both take effect on|overlap/);
  });

  it("refuses to leave a gap between an open-ended set and a later one", () => {
    const raw = loadRawDataset();
    const first = registry.rateSets[0];
    if (!first) throw new Error("expected a rate set");

    expect(() =>
      createRegistry({
        awards: raw.awards.map((entry) =>
          entry.name.startsWith("2025")
            ? {
                name: entry.name,
                data: {
                  ...(entry.data as Record<string, unknown>),
                  version: { ...first.version, effectiveTo: null },
                },
              }
            : entry,
        ),
        holidays: raw.holidays,
      }),
    ).toThrow(/open-ended/);
  });
});
