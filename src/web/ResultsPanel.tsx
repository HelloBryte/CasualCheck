import { formatCents, formatMoney } from "../core/money.ts";
import { formatDuration, formatMinutes, minutesToHours, weekdayOf } from "../core/time.ts";
import type { Finding, ShiftResult, VerificationResult } from "../core/engine/types.ts";

const WEEKDAY_NAMES: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const MARKERS = { underpayment: "!", warning: "~", info: "·" } as const;

export function ResultsPanel({ result }: { result: VerificationResult }) {
  const { totals } = result;
  const shortfall = totals.differenceCents !== null && totals.differenceCents < 0;

  return (
    <>
      <section className="card">
        <h2>Summary</h2>

        <div className="totals">
          <div className="total">
            <div className="label">Hours worked</div>
            <div className="value">{minutesToHours(totals.paidMinutes)}</div>
          </div>

          {totals.payableMinutes !== totals.paidMinutes && (
            <div className="total">
              <div className="label">Hours payable</div>
              <div className="value">{minutesToHours(totals.payableMinutes)}</div>
            </div>
          )}

          <div className="total">
            <div className="label">Award minimum</div>
            <div className="value">{formatMoney(totals.expectedCents)}</div>
          </div>

          {totals.actualCents !== null && (
            <div className="total">
              <div className="label">Actually paid</div>
              <div className="value">{formatMoney(totals.actualCents)}</div>
            </div>
          )}

          {totals.differenceCents !== null && (
            <div className={`total ${shortfall ? "short" : "ok"}`}>
              <div className="label">{shortfall ? "Short" : "Difference"}</div>
              <div className="value">
                {shortfall
                  ? formatMoney(-totals.differenceCents)
                  : formatMoney(totals.differenceCents)}
              </div>
            </div>
          )}
        </div>

        {totals.actualCents === null && (
          <p className="note">
            Fill in the “Paid” column to compare this against what you were actually paid.
          </p>
        )}
      </section>

      {result.findings.length > 0 && (
        <section className="card">
          <h2>
            Findings <span className="badge">{result.findings.length}</span>
          </h2>
          {result.findings.map((finding, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <FindingRow key={`${finding.code}-${index}`} finding={finding} />
          ))}
        </section>
      )}

      <section className="card">
        <h2>Shift by shift</h2>
        {result.shifts.map((shift) => (
          <ShiftBreakdown key={shift.id} shift={shift} />
        ))}
      </section>
    </>
  );
}

function FindingRow({ finding }: { finding: Finding }) {
  return (
    <div className={`finding ${finding.severity}`}>
      <span className="marker" aria-hidden="true">
        {MARKERS[finding.severity]}
      </span>
      <span>
        <span className="visually-hidden">{finding.severity}: </span>
        {finding.message}
        {finding.clause && <span className="clause"> (clause {finding.clause})</span>}
      </span>
    </div>
  );
}

function ShiftBreakdown({ shift }: { shift: ShiftResult }) {
  const weekday = WEEKDAY_NAMES[weekdayOf(shift.input.date)] ?? "";
  const short = shift.differenceCents !== null && shift.differenceCents < 0;

  return (
    <div className="shift">
      <div className="shift-head">
        <span className="when">
          {weekday} {shift.input.date} · {shift.input.start}–{shift.input.end}
        </span>
        <span className="amount">
          {formatMoney(shift.expectedCents)}
          {shift.actualCents !== null && (
            <span className="paid">paid {formatMoney(shift.actualCents)}</span>
          )}
          {short && shift.differenceCents !== null && (
            <span className="gap">short {formatMoney(-shift.differenceCents)}</span>
          )}
        </span>
      </div>

      <div className="segments">
        {shift.segments.map((segment, index) => (
          // eslint-disable-next-line react/no-array-index-key
          <Segment key={index} segment={segment} />
        ))}
      </div>
    </div>
  );
}

function Segment({ segment }: { segment: ShiftResult["segments"][number] }) {
  const topUp = segment.kind === "minimum-engagement-topup";

  return (
    <>
      <span>
        {formatMinutes(segment.startMinute)}–{formatMinutes(segment.endMinute)}
      </span>
      <span>{formatDuration(segment.minutes)}</span>
      <span className={`band ${topUp ? "topup" : ""}`} title={segment.reason}>
        {segment.reason}
        {topUp && " · minimum engagement"}
      </span>
      <span>${formatCents(segment.rateCents)}/h</span>
      <span className="money">{formatMoney(segment.amountCents)}</span>
    </>
  );
}
