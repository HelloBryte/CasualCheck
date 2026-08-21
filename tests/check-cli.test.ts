/**
 * Exercises the CLI entry point as a subprocess, rather than importing
 * `check.ts` — its `main()` is not exported and runs at module load, so a real
 * process is the only way to see its exit code and stderr.
 *
 * This is deliberately narrow: it holds down the numeric option validation
 * (`--age`, `--tolerance`), because a value that fails to parse there must
 * fail loudly. `Number("garbage")` is `NaN`, and every `difference < -tolerance`
 * comparison downstream is silently `false` for `NaN` — so an unvalidated typo
 * would make every underpayment go unreported instead of erroring out.
 */

import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "src", "cli", "check.ts");
const fixture = join(root, "examples", "fortnight-underpaid.csv");

function run(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("node", ["--experimental-strip-types", cli, ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    const failure = error as { status: number | null; stdout: string; stderr: string };
    return { status: failure.status ?? 1, stdout: failure.stdout, stderr: failure.stderr };
  }
}

describe("check CLI option validation", () => {
  it("rejects a non-numeric --tolerance instead of silently dropping it", () => {
    const result = run([fixture, "--tolerance", "abc"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('--tolerance must be a whole, non-negative number of cents, got "abc"');
  });

  it("rejects a negative --tolerance", () => {
    const result = run([fixture, "--tolerance=-5"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--tolerance must be a whole, non-negative number");
  });

  it("rejects a non-numeric --age", () => {
    const result = run([fixture, "--age", "abc"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('--age must be a whole, non-negative number of years, got "abc"');
  });

  it("still reports the known shortfall with a valid --tolerance", () => {
    const result = run([fixture, "--tolerance", "10"]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("short $390.22");
  });

  it("exits 0 and prints usage for --help", () => {
    const result = run(["--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Options");
  });
});
