import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { identifiersIn, scrapeIbans, scrapePans } from './identity.js';
import { readWorkbook } from './raw-workbook.js';

/** A standard test Visa, and the only card number allowed in a tracked file. */
const PAN = '4111111111111111';
const IBAN = 'ES9121000418450200051332';

function sheet(rows: unknown[][]): ReturnType<typeof readWorkbook> {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, 'Hoja1');
  return readWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer);
}

describe('scraping identifiers from a sheet', () => {
  it('finds a card number printed in groups of four', () => {
    // How every card statement prints it, and what the header block of a real
    // export carried: a bare 16-digit run is the exception, not the rule.
    expect(scrapePans(sheet([['Número de tarjeta:', '4111 1111 1111 1111']]))).toEqual([PAN]);
    expect(scrapePans(sheet([['Tarjeta', '4111-1111-1111-1111']]))).toEqual([PAN]);
    expect(scrapePans(sheet([['Tarjeta', PAN]]))).toEqual([PAN]);
  });

  it('does not read a date, an amount or a reference as a card number', () => {
    expect(scrapePans(sheet([['22/06/2026', -89.99, 'REF 1234 5678']]))).toEqual([]);
  });

  it('does not mistake the digits of an IBAN for a card number', () => {
    const wb = sheet([
      ['Cuenta:', IBAN],
      ['Cuenta:', 'ES91 2100 0418 4502 0005 1332'],
    ]);
    expect(scrapeIbans(wb)).toEqual([IBAN]);
    expect(scrapePans(wb)).toEqual([]);
  });

  it('agrees with the single-string scrape a concept line goes through', () => {
    // Compacting the whole line would weld the number to the word before it and
    // lose the match, which is why the grouping lives in the pattern.
    expect(identifiersIn(`TRASPASO A 4111 1111 1111 1111`).pans).toEqual([PAN]);
    expect(identifiersIn(`TRASPASO A ${PAN}`).pans).toEqual([PAN]);
  });
});
