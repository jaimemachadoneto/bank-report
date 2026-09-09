import { describe, expect, it } from 'vitest';
import {
  inferDateOrder,
  normalizeConcept,
  parseAmountCell,
  parseDateCell,
  serialToIsoDate,
} from './sanitize.js';

describe('parseAmountCell', () => {
  it('never uses float arithmetic for numeric cells', () => {
    // -108.11 * 100 === -10810.999999999998 in IEEE 754.
    expect(parseAmountCell(-108.11)).toBe(-10811);
    expect(parseAmountCell(1617.4)).toBe(161740);
    expect(parseAmountCell(-0.07)).toBe(-7);
  });

  it('reads Spanish grouping and decimal separators', () => {
    expect(parseAmountCell('1.234,56')).toBe(123456);
    expect(parseAmountCell('3.282,21')).toBe(328221);
    expect(parseAmountCell('-2.800,00')).toBe(-280000);
  });

  it('reads English separators', () => {
    expect(parseAmountCell('1,234.56')).toBe(123456);
  });

  it('handles accounting notation and trailing minus', () => {
    expect(parseAmountCell('(1.234,56)')).toBe(-123456);
    expect(parseAmountCell('1.234,56-')).toBe(-123456);
  });

  it('treats a lone separator with three decimals as grouping', () => {
    expect(parseAmountCell('1.234')).toBe(123400);
    expect(parseAmountCell('1,234')).toBe(123400);
  });

  it('strips currency symbols and non-breaking spaces', () => {
    expect(parseAmountCell('1 234,56 €')).toBe(123456);
  });

  it('returns null rather than guessing on junk', () => {
    expect(parseAmountCell('')).toBeNull();
    expect(parseAmountCell(null)).toBeNull();
    expect(parseAmountCell('n/a')).toBeNull();
  });
});

describe('parseDateCell', () => {
  it('reads dd/mm/yyyy text without timezone involvement', () => {
    expect(parseDateCell('07/08/2026', 'dmy', false)).toBe('2026-08-07');
    expect(parseDateCell('24/08/2026', 'dmy', false)).toBe('2026-08-24');
  });

  it('respects the declared order', () => {
    expect(parseDateCell('03/04/2026', 'mdy', false)).toBe('2026-03-04');
    expect(parseDateCell('2026-04-03', 'ymd', false)).toBe('2026-04-03');
  });

  it('rejects impossible calendar days', () => {
    expect(parseDateCell('30/02/2026', 'dmy', false)).toBeNull();
    expect(parseDateCell('32/01/2026', 'dmy', false)).toBeNull();
  });

  it('never returns a Date object', () => {
    const parsed = parseDateCell('07/08/2026', 'dmy', false);
    expect(parsed).not.toBeInstanceOf(Date);
    expect(typeof parsed).toBe('string');
  });
});

describe('serialToIsoDate', () => {
  it('rejects serial 60, the phantom 1900-02-29', () => {
    expect(serialToIsoDate(60, false)).toBeNull();
  });

  it('maps serials on both sides of the phantom day', () => {
    expect(serialToIsoDate(59, false)).toBe('1900-02-28');
    expect(serialToIsoDate(61, false)).toBe('1900-03-01');
  });

  it('handles the 1904 epoch', () => {
    expect(serialToIsoDate(0, true)).toBe('1904-01-01');
  });

  it('maps a modern serial correctly', () => {
    expect(serialToIsoDate(45000, false)).toBe('2023-03-15');
  });
});

describe('inferDateOrder', () => {
  it('self-proves dmy from any day component over 12', () => {
    expect(inferDateOrder(['07/08/2026', '24/08/2026'])).toBe('dmy');
  });

  it('detects mdy when only the second component exceeds 12', () => {
    expect(inferDateOrder(['03/24/2026'])).toBe('mdy');
  });

  it('detects a four-digit leading year as ymd', () => {
    expect(inferDateOrder(['2026-08-07'])).toBe('ymd');
  });
});

describe('normalizeConcept', () => {
  it('folds accents and collapses whitespace', () => {
    expect(normalizeConcept('Información   de  MOVIMIENTOS')).toBe('informacion de movimientos');
  });
});
