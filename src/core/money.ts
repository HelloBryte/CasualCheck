/**
 * Exact money and percentage arithmetic.
 *
 * Award rates are money, so nothing here is allowed to touch a float. Every
 * value in the reference data is stored as a decimal *string* ("1234.50",
 * "112.5") and parsed into a scaled integer. `0.1 + 0.2 !== 0.3` is not an
 * acceptable failure mode when the output is somebody's wages.
 */

/** An integer number of cents. */
export type Cents = number;

/** An integer percentage scaled by 100, so 112.5% is stored as 11250. */
export type BasisPoints = number;

const DECIMAL_PATTERN = /^-?\d+(?:\.\d+)?$/;

/**
 * Parses a decimal string into an integer scaled by 10^scale.
 * Rejects anything with more precision than the scale allows, rather than
 * silently rounding away a digit that someone meant to type.
 */
export function parseScaled(value: string, scale: number): number {
  if (!DECIMAL_PATTERN.test(value)) {
    throw new Error(`Not a decimal number: ${JSON.stringify(value)}`);
  }

  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole = "0", fraction = ""] = unsigned.split(".");

  if (fraction.length > scale) {
    throw new Error(
      `${JSON.stringify(value)} has more than ${scale} decimal place(s), which would lose precision`,
    );
  }

  const padded = fraction.padEnd(scale, "0");
  const magnitude = Number(whole) * 10 ** scale + Number(padded || "0");

  if (!Number.isSafeInteger(magnitude)) {
    throw new Error(`${JSON.stringify(value)} is out of range`);
  }

  return negative ? -magnitude : magnitude;
}

/** "1234.50" -> 123450 */
export function toCents(value: string): Cents {
  return parseScaled(value, 2);
}

/** "112.5" -> 11250 (i.e. 112.5%) */
export function toBasisPoints(value: string): BasisPoints {
  return parseScaled(value, 2);
}

/**
 * Divides and rounds half away from zero.
 *
 * Half-up is the rounding the Fair Work Commission's published rate tables
 * use; `tests/data-published-tables.test.ts` reproduces those tables from the
 * base weekly rates, which would fail under half-even.
 */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error("Division by zero");

  const sign = Math.sign(numerator) * Math.sign(denominator) || 1;
  const absNumerator = Math.abs(numerator);
  const absDenominator = Math.abs(denominator);

  const quotient = Math.floor(absNumerator / absDenominator);
  const remainder = absNumerator - quotient * absDenominator;
  const rounded = remainder * 2 >= absDenominator ? quotient + 1 : quotient;

  return sign * rounded;
}

/** Applies a percentage to a cent amount, rounding to the nearest cent. */
export function applyPercent(amount: Cents, percent: BasisPoints): Cents {
  return divRoundHalfUp(amount * percent, 10_000);
}

/** Pay for `minutes` worked at `hourlyRate`, rounded to the nearest cent. */
export function payForMinutes(hourlyRate: Cents, minutes: number): Cents {
  return divRoundHalfUp(hourlyRate * minutes, 60);
}

/** 123450 -> "1234.50" */
export function formatCents(amount: Cents): string {
  const negative = amount < 0;
  const magnitude = Math.abs(amount);
  const whole = Math.floor(magnitude / 100);
  const fraction = String(magnitude % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

/** 123450 -> "$1,234.50" */
export function formatMoney(amount: Cents): string {
  const negative = amount < 0;
  const magnitude = Math.abs(amount);
  const whole = Math.floor(magnitude / 100);
  const fraction = String(magnitude % 100).padStart(2, "0");
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${grouped}.${fraction}`;
}

/** 11250 -> "112.5%" */
export function formatPercent(percent: BasisPoints): string {
  const whole = Math.floor(Math.abs(percent) / 100);
  const fraction = Math.abs(percent) % 100;
  const sign = percent < 0 ? "-" : "";
  if (fraction === 0) return `${sign}${whole}%`;
  const decimals = String(fraction).padStart(2, "0").replace(/0$/, "");
  return `${sign}${whole}.${decimals}%`;
}
