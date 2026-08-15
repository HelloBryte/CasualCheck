/**
 * Loads reference data from disk.
 *
 * Deliberately a directory scan rather than a list of imports: dropping
 * `2027-07-01.json` into `data/awards/MA000003/` is the entire process for next
 * year's Fair Work increase. Nothing here, and nothing in the engine, names a
 * financial year.
 *
 * The web build inlines the same files through `scripts/build-web.mjs`, so the
 * browser and the CLI are always looking at identical data.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRegistry, type RawDataset, type Registry } from "../core/registry.ts";

export const DEFAULT_AWARD_CODE = "MA000003";

export function dataDirectory(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
}

function readJsonFiles(directory: string): Array<{ name: string; data: unknown }> {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    throw new Error(`Reference data directory not found: ${directory}`);
  }

  return entries
    .filter((entry) => entry.endsWith(".json"))
    .sort()
    .map((entry) => {
      const path = join(directory, entry);
      const text = readFileSync(path, "utf8");
      try {
        return { name: entry, data: JSON.parse(text) as unknown };
      } catch (error) {
        throw new Error(`${path} is not valid JSON: ${(error as Error).message}`);
      }
    });
}

export function loadRawDataset(
  awardCode: string = DEFAULT_AWARD_CODE,
  root: string = dataDirectory(),
): RawDataset {
  return {
    awards: readJsonFiles(join(root, "awards", awardCode)),
    holidays: readJsonFiles(join(root, "holidays")),
  };
}

export function loadRegistry(
  awardCode: string = DEFAULT_AWARD_CODE,
  root: string = dataDirectory(),
): Registry {
  return createRegistry(loadRawDataset(awardCode, root));
}
