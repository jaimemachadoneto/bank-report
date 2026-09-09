/**
 * Branded primitives. These are the values a bug corrupts, so they are enforced
 * at the boundary rather than trusted.
 */

/** Exactly 'YYYY-MM-DD'. No time, no zone. */
export type IsoDate = string & { readonly __iso: unique symbol };

/** Signed minor units. Never a float. */
export type Cents = number & { readonly __cents: unique symbol };

/** UTC ISO-8601. Audit timestamps only. */
export type Instant = string & { readonly __instant: unique symbol };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): value is IsoDate {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  // Reject impossible days (e.g. 2026-02-30) without constructing a local Date.
  return d <= daysInMonth(y, m);
}

export function toIsoDate(value: string): IsoDate {
  if (!isIsoDate(value)) throw new Error(`not an ISO date: ${JSON.stringify(value)}`);
  return value;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function toCents(value: number): Cents {
  if (!Number.isInteger(value)) throw new Error(`cents must be an integer, got ${value}`);
  return value as Cents;
}

export function nowInstant(): Instant {
  return new Date().toISOString() as Instant;
}

/**
 * Parse a numeric cell into cents without float arithmetic.
 * `-108.11 * 100 === -10810.999999999998` in IEEE 754, so the value routes
 * through toFixed and a textual digit shift instead.
 */
export function numberToCents(value: number, minorUnit = 2): Cents {
  if (!Number.isFinite(value)) throw new Error(`not a finite number: ${value}`);
  return decimalStringToCents(value.toFixed(minorUnit), minorUnit);
}

/** Shift a plain decimal string (already normalized, '.' separator) by minorUnit places. */
export function decimalStringToCents(text: string, minorUnit = 2): Cents {
  const trimmed = text.trim();
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(trimmed);
  if (!match) throw new Error(`not a decimal string: ${JSON.stringify(text)}`);
  const [, sign, wholeRaw, fracRaw = ''] = match;
  const whole = wholeRaw || '0';
  const frac = (fracRaw ?? '').padEnd(minorUnit, '0').slice(0, minorUnit);
  const magnitude = Number(`${whole}${frac}`);
  if (!Number.isSafeInteger(magnitude)) throw new Error(`amount out of safe range: ${text}`);
  return toCents(sign === '-' ? -magnitude : magnitude);
}

/** Render cents for display, e.g. -10811 -> '-108.11'. */
export function centsToDecimalString(cents: Cents, minorUnit = 2): string {
  const negative = cents < 0;
  const digits = Math.abs(cents)
    .toString()
    .padStart(minorUnit + 1, '0');
  const whole = digits.slice(0, digits.length - minorUnit);
  const frac = digits.slice(digits.length - minorUnit);
  return `${negative ? '-' : ''}${whole}${minorUnit > 0 ? `.${frac}` : ''}`;
}

/** Whole days between two ISO dates, computed without timezone involvement. */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return toEpochDay(b) - toEpochDay(a);
}

/** Days since 1970-01-01, from the calendar fields only. */
export function toEpochDay(date: IsoDate): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  // Howard Hinnant's civil-from-days, inverted. Pure integer arithmetic.
  const shiftedYear = m <= 2 ? y - 1 : y;
  const era = Math.floor(shiftedYear / 400);
  const yearOfEra = shiftedYear - era * 400;
  const dayOfYear = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

export function fromEpochDay(days: number): IsoDate {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  );
  const year = yearOfEra + era * 400;
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const mp = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const finalYear = month <= 2 ? year + 1 : year;
  return `${String(finalYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as IsoDate;
}

export function addDays(date: IsoDate, delta: number): IsoDate {
  return fromEpochDay(toEpochDay(date) + delta);
}
