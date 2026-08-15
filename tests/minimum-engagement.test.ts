/**
 * Minimum engagement — the rule that a casual sent home after two hours must
 * still be paid for three.
 */

import { describe, expect, it } from "vitest";
import { loadRegistry } from "../src/data/load.ts";
import { verifyFortnight } from "../src/core/engine/verify.ts";
import { formatCents } from "../src/core/money.ts";
import type { EmploymentType } from "../src/core/award/schema.ts";
import type { ShiftInput } from "../src/core/engine/types.ts";

const registry = loadRegistry();

function check(shift: ShiftInput, employmentType: EmploymentType) {
  const result = verifyFortnight(registry, {
    employee: { classificationId: "level-1", employmentType },
    jurisdiction: "AU-VIC",
    shifts: [shift],
  });

  const [only] = result.shifts;
  if (!only) throw new Error("expected one shift");

  return {
    workedMinutes: only.paidMinutes,
    payableMinutes: only.payableMinutes,
    total: formatCents(only.expectedCents),
    topUp: only.segments
      .filter((segment) => segment.kind === "minimum-engagement-topup")
      .map((segment) => ({
        band: segment.bandId,
        minutes: segment.minutes,
        amount: formatCents(segment.amountCents),
      })),
    findings: only.findings.map((finding) => finding.code),
  };
}

const TWO_HOUR_SHIFT: ShiftInput = { date: "2025-09-01", start: "09:00", end: "11:00" };

describe("casual employees", () => {
  it("tops a two-hour shift up to the three-hour minimum", () => {
    const result = check(TWO_HOUR_SHIFT, "casual");

    expect(result.workedMinutes).toBe(120);
    expect(result.payableMinutes).toBe(180);
    expect(result.topUp).toEqual([{ band: "ordinary", minutes: 60, amount: "33.19" }]);
    expect(result.total).toBe("99.57"); // three hours at $33.19
    expect(result.findings).toContain("MINIMUM_ENGAGEMENT_TOPUP");
  });

  it("leaves a shift at exactly the minimum alone", () => {
    const result = check({ date: "2025-09-01", start: "09:00", end: "12:00" }, "casual");

    expect(result.payableMinutes).toBe(180);
    expect(result.topUp).toEqual([]);
    expect(result.findings).not.toContain("MINIMUM_ENGAGEMENT_TOPUP");
  });

  it("leaves a long shift alone", () => {
    const result = check({ date: "2025-09-01", start: "09:00", end: "17:00" }, "casual");
    expect(result.topUp).toEqual([]);
    expect(result.findings).not.toContain("MINIMUM_ENGAGEMENT_TOPUP");
  });

  it("prices the top-up at the band the extra time would have fallen in", () => {
    // Worked 8:00 pm to 10:00 pm; the third hour runs from 10:00 pm, so it is
    // paid at the evening loading rather than the ordinary rate.
    const result = check({ date: "2025-09-01", start: "20:00", end: "22:00" }, "casual");

    expect(result.topUp).toEqual([{ band: "evening", minutes: 60, amount: "35.84" }]);
    expect(result.total).toBe("102.22"); // 2h ordinary + 1h evening
  });

  it("counts paid time rather than elapsed time when a break is involved", () => {
    // Three hours on site, but half an hour of it unpaid, so only 2.5 hours
    // were paid and the minimum still bites.
    const result = check(
      {
        date: "2025-09-01",
        start: "09:00",
        end: "12:00",
        unpaidBreaks: [{ start: "10:00", end: "10:30" }],
      },
      "casual",
    );

    expect(result.workedMinutes).toBe(150);
    expect(result.payableMinutes).toBe(180);

    // $99.58, not the $99.57 that three hours at $33.19 would give. The break
    // splits the shift into 60, 90 and 30-minute pieces, and each is rounded to
    // the cent on its own — the same way a payslip rounds each line. That half
    // cent is why `toleranceCents` exists.
    expect(result.total).toBe("99.58");
  });
});

describe("part-time employees", () => {
  it("gets the same three-hour minimum under a different clause", () => {
    const result = check(TWO_HOUR_SHIFT, "part-time");
    expect(result.payableMinutes).toBe(180);
    expect(result.findings).toContain("MINIMUM_ENGAGEMENT_TOPUP");
  });
});

describe("full-time employees", () => {
  it("has no minimum engagement rule, so a short shift is paid as worked", () => {
    const result = check(TWO_HOUR_SHIFT, "full-time");

    expect(result.payableMinutes).toBe(120);
    expect(result.topUp).toEqual([]);
    expect(result.findings).not.toContain("MINIMUM_ENGAGEMENT_TOPUP");
  });
});

describe("the finding", () => {
  it("quotes the award clause and the amount owed", () => {
    const result = verifyFortnight(registry, {
      employee: { classificationId: "level-1", employmentType: "casual" },
      jurisdiction: "AU-VIC",
      shifts: [TWO_HOUR_SHIFT],
    });

    const finding = result.findings.find((entry) => entry.code === "MINIMUM_ENGAGEMENT_TOPUP");

    expect(finding?.severity).toBe("underpayment");
    expect(finding?.clause).toBe("11.3");
    expect(finding?.amountCents).toBe(3319);
    expect(finding?.message).toMatch(/minimum engagement/);
  });
});
