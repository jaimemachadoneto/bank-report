import {
  decimalStringToCents,
  numberToCents,
  toIsoDate,
  type Cents,
  type IsoDate,
} from '@bank-report/shared';

export type DateOrder = 'dmy' | 'mdy' | 'ymd';

/** Strip accents and collapse whitespace, for label and concept comparison. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Excel serial -> ISO date, without ever constructing a Date.
 * Serial 60 is the phantom 1900-02-29 that Lotus 1-2-3 bequeathed to Excel;
 * serials above it are off by one against the real calendar.
 */
export function serialToIsoDate(serial: number, date1904: boolean): IsoDate | null {
  if (!Number.isFinite(serial)) return null;
  const whole = Math.floor(serial);
  if (date1904) return epochDayToIso(whole - 24107); // 1904-01-01 is epoch day -24107
  if (whole === 60) return null; // 1900-02-29 does not exist
  const adjusted = whole > 60 ? whole - 1 : whole;
  return epochDayToIso(adjusted - 25569 + 1);
}

function epochDayToIso(days: number): IsoDate {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  const year = m <= 2 ? y + 1 : y;
  return toIsoDate(
    `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
  );
}

const TEXT_DATE_RE = /^(\d{1,4})[/\-.](\d{1,2})[/\-.](\d{1,4})$/;

export function parseDateCell(value: unknown, order: DateOrder, date1904: boolean): IsoDate | null {
  if (value === null || value === undefined) return null;

  if (typeof value === 'number') return serialToIsoDate(value, date1904);

  const text = String(value).trim();
  if (text === '') return null;

  const m = TEXT_DATE_RE.exec(text);
  if (!m) return null;
  const [, aRaw, bRaw, cRaw] = m as unknown as [string, string, string, string];
  const a = Number(aRaw);
  const b = Number(bRaw);
  const c = Number(cRaw);

  let year: number;
  let month: number;
  let day: number;
  if (order === 'ymd') {
    [year, month, day] = [a, b, c];
  } else if (order === 'mdy') {
    [month, day, year] = [a, b, c];
  } else {
    [day, month, year] = [a, b, c];
  }

  if (year < 100) year += year < 70 ? 2000 : 1900;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  try {
    return toIsoDate(iso);
  } catch {
    return null;
  }
}

/**
 * Does a column of text dates prove dmy on its own? Any day component > 12
 * settles it. All three real files contain one.
 */
export function inferDateOrder(samples: readonly unknown[]): DateOrder {
  let firstOver12 = false;
  let secondOver12 = false;
  for (const s of samples) {
    if (typeof s !== 'string') continue;
    const m = TEXT_DATE_RE.exec(s.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (String(m[1]).length === 4) return 'ymd';
    if (a > 12) firstOver12 = true;
    if (b > 12) secondOver12 = true;
  }
  if (firstOver12) return 'dmy';
  if (secondOver12) return 'mdy';
  return 'dmy'; // Spanish banks; the ambiguous case is flagged by the caller
}

/**
 * Amount cell -> signed cents. Numeric cells go through a textual digit shift
 * (never `v * 100`). Text cells handle Spanish grouping, trailing minus and
 * accounting parentheses.
 */
export function parseAmountCell(value: unknown, minorUnit = 2): Cents | null {
  if (value === null || value === undefined) return null;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return numberToCents(value, minorUnit);
  }

  let text = String(value).trim();
  if (text === '') return null;

  // Strip currency symbols and any flavour of space, including NBSP/thin space.
  text = text.replace(/[€$£]/g, '').replace(/[\s\u00a0\u202f]/g, '');
  if (text === '') return null;

  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.endsWith('-')) {
    negative = true;
    text = text.slice(0, -1);
  }
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }

  const normalized = normalizeDecimalSeparators(text);
  if (normalized === null) return null;

  try {
    const magnitude = decimalStringToCents(normalized, minorUnit);
    return (negative ? -magnitude : magnitude) as Cents;
  } catch {
    return null;
  }
}

/**
 * Resolve '.' and ',' into a plain decimal string.
 * The genuinely ambiguous case is a lone separator with exactly 3 following
 * digits ('1.234'), which is read as grouping — the Spanish reading.
 */
function normalizeDecimalSeparators(text: string): string | null {
  if (!/^[\d.,]+$/.test(text)) return null;

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');

  if (lastDot === -1 && lastComma === -1) return text;

  if (lastDot !== -1 && lastComma !== -1) {
    // Whichever comes last is the decimal separator.
    const decimalAt = Math.max(lastDot, lastComma);
    const groupChar = decimalAt === lastDot ? ',' : '.';
    return text.split(groupChar).join('').replace(/,/g, '.');
  }

  const sep = lastDot !== -1 ? '.' : ',';
  const at = lastDot !== -1 ? lastDot : lastComma;
  const decimals = text.length - at - 1;
  const occurrences = text.split(sep).length - 1;

  // Multiple identical separators can only be grouping: 1.234.567
  if (occurrences > 1) return text.split(sep).join('');
  // A single separator with exactly 3 trailing digits reads as grouping.
  if (decimals === 3) return text.split(sep).join('');
  return text.replace(sep, '.');
}

/** Concept text as stored for comparison: accent-folded, collapsed, upper-trimmed. */
export function normalizeConcept(raw: string): string {
  return normalizeText(raw)
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
