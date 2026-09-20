import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { readWorkbook } from './raw-workbook.js';
import { ParseFailedError, parseWorkbook, selectProfile } from './registry.js';

/** Build a real .xls in memory, so tests exercise the SheetJS path end to end. */
function xls(rows: unknown[][], sheetName = 'Hoja1'): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  return XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

describe('generic header scan', () => {
  it('imports an unseen bank with no bank-specific code', () => {
    const bytes = xls([
      ['Extracto de la cuenta'],
      [],
      ['Fecha', 'Concepto', 'Importe', 'Saldo'],
      ['01/03/2026', 'PAGO SUPERMERCADO', -25.5, 974.5],
      ['02/03/2026', 'NOMINA MARZO', 1500, 2474.5],
    ]);

    const statement = parseWorkbook(readWorkbook(bytes));

    expect(statement.profileId).toBe('generic-header-scan-v1');
    expect(statement.rows).toHaveLength(2);
    expect(statement.rows[0]!.amountCents).toBe(-2550);
    expect(statement.rows[1]!.amountCents).toBe(150000);
    expect(statement.balanceChainOk).toBe(true);
  });

  it('reads a card export that names the merchant instead of a concept', () => {
    // The shape a real card statement arrives in: a header block naming the
    // card, no balance column, and a counterparty column called 'Comercio /
    // Entidad' rather than 'Concepto'. Without the merchant synonyms the scan
    // resolved only two roles, scored 0.196, and the file went to parse_failed
    // just under MIN_VIABLE_CONFIDENCE.
    const bytes = xls(
      [
        [],
        ['', 'Número de tarjeta:', '4111 1111 1111 1111'],
        [],
        ['', 'Fecha inicio:', '22/06/2026', 'Fecha Fin:', '20/09/2026'],
        [],
        [],
        ['', 'Fecha', 'Comercio / Entidad', 'Importe', 'Tipo'],
        ['', '25/08/2026', 'TIENDA ONLINE', -89.99, 'Credit'],
        ['', '24/08/2026', 'GASOLINERA', -99.99, 'Credit'],
      ],
      'MovimientosTarjeta',
    );

    const statement = parseWorkbook(readWorkbook(bytes));

    expect(statement.profileId).toBe('generic-header-scan-v1');
    expect(statement.columnMap.concept).toBe(2);
    expect(statement.rows).toHaveLength(2);
    expect(statement.rows[0]!.amountCents).toBe(-8999);
    expect(statement.rows[0]!.postDate).toBe('2026-08-25');
    expect(statement.rows[0]!.payeeName).toBe('TIENDA ONLINE');
    // The card number in the header block is found even though it is printed
    // in groups, which is what a manual account assignment then learns from.
    expect(statement.pans).toEqual(['4111111111111111']);
  });

  it('quarantines its own output until the column map is confirmed', () => {
    const bytes = xls([
      ['Fecha', 'Concepto', 'Importe'],
      ['01/03/2026', 'PAGO', -10],
      ['02/03/2026', 'PAGO', -20],
    ]);

    const statement = parseWorkbook(readWorkbook(bytes));
    const generic = statement.diagnostics.find((d) => d.code === 'GENERIC_PROFILE_USED');
    expect(generic?.blocksPush).toBe(true);
  });

  it('stops quarantining once a confirmed column map is supplied', () => {
    const bytes = xls([
      ['Fecha', 'Concepto', 'Importe'],
      ['01/03/2026', 'PAGO', -10],
      ['02/03/2026', 'PAGO', -20],
    ]);
    const wb = readWorkbook(bytes);
    const { profile, match } = selectProfile(wb);

    const statement = profile.parse(wb, match, { columnOverride: match.columnMap });
    expect(statement.diagnostics.some((d) => d.code === 'GENERIC_PROFILE_USED')).toBe(false);
  });

  it('reads English headers', () => {
    const bytes = xls([
      ['Date', 'Description', 'Amount', 'Balance'],
      ['01/03/2026', 'GROCERIES', -25.5, 974.5],
      ['02/03/2026', 'SALARY', 1500, 2474.5],
    ]);
    const statement = parseWorkbook(readWorkbook(bytes));
    expect(statement.rows).toHaveLength(2);
  });

  it('resolves fecha valor by label specificity, not position', () => {
    // 'fecha valor' sits in the third column, after 'concepto'.
    const bytes = xls([
      ['fecha', 'concepto', 'fecha valor', 'importe'],
      ['01/03/2026', 'PAGO', '03/03/2026', -10],
    ]);
    const { match } = selectProfile(readWorkbook(bytes));
    expect(match.columnMap.booked).toBe(0);
    expect(match.columnMap.value).toBe(2);
    expect(match.columnMap.concept).toBe(1);
  });

  it('combines separate Debe and Haber columns into signed cents', () => {
    const bytes = xls([
      ['Fecha', 'Concepto', 'Debe', 'Haber'],
      ['01/03/2026', 'PAGO', 25.5, ''],
      ['02/03/2026', 'INGRESO', '', 100],
    ]);
    const statement = parseWorkbook(readWorkbook(bytes));
    expect(statement.rows.map((r) => r.amountCents)).toEqual([-2550, 10000]);
  });
});

describe('row hygiene', () => {
  it('drops a repeated mid-table header and a footer total', () => {
    const bytes = xls([
      ['Fecha', 'Concepto', 'Importe'],
      ['01/03/2026', 'PAGO A', -10],
      ['Fecha', 'Concepto', 'Importe'],
      ['02/03/2026', 'PAGO B', -20],
      ['', 'Total', -30],
    ]);
    const statement = parseWorkbook(readWorkbook(bytes));

    expect(statement.rows).toHaveLength(2);
    expect(statement.discarded.map((d) => d.reason)).toContain('REPEATED_HEADER');
    expect(statement.discarded.map((d) => d.reason)).toContain('FOOTER_TOTAL');
  });

  it('skips blank rows between the header and the data', () => {
    const bytes = xls([['Fecha', 'Concepto', 'Importe'], [], ['01/03/2026', 'PAGO', -10]]);
    expect(parseWorkbook(readWorkbook(bytes)).rows).toHaveLength(1);
  });

  it('never reports a row as vanished without a reason', () => {
    const bytes = xls([
      ['Fecha', 'Concepto', 'Importe'],
      ['01/03/2026', 'PAGO', -10],
      ['sin fecha', 'ROTO', -20],
    ]);
    const statement = parseWorkbook(readWorkbook(bytes));
    expect(statement.rows).toHaveLength(1);
    expect(statement.discarded).toHaveLength(1);
    expect(statement.discarded[0]!.reason).toBe('NO_DATE');
  });
});

describe('balance chain', () => {
  it('detects descending sheets and still closes the chain', () => {
    const bytes = xls([
      ['Fecha', 'Concepto', 'Importe', 'Saldo'],
      ['03/03/2026', 'C', -10, 80],
      ['02/03/2026', 'B', -5, 90],
      ['01/03/2026', 'A', -5, 95],
    ]);
    const statement = parseWorkbook(readWorkbook(bytes));

    expect(statement.balanceChainOk).toBe(true);
    expect(statement.openingBalanceCents).toBe(10000);
    expect(statement.closingBalanceCents).toBe(8000);
    // Output is chronological regardless of sheet direction.
    expect(statement.rows.map((r) => r.postDate)).toEqual([
      '2026-03-01',
      '2026-03-02',
      '2026-03-03',
    ]);
  });

  it('blocks the push when the running balance does not reconcile', () => {
    const bytes = xls([
      ['Fecha', 'Concepto', 'Importe', 'Saldo'],
      ['01/03/2026', 'A', -5, 95],
      ['02/03/2026', 'B', -5, 80],
    ]);
    const statement = parseWorkbook(readWorkbook(bytes));

    const broken = statement.diagnostics.find((d) => d.code === 'BALANCE_CHAIN_BROKEN');
    expect(broken?.blocksPush).toBe(true);
    expect(statement.balanceChainOk).toBe(false);
  });
});

describe('failure reporting', () => {
  it('explains what was examined rather than guessing', () => {
    const bytes = xls([
      ['this', 'is', 'not'],
      ['a', 'bank', 'export'],
    ]);
    expect(() => parseWorkbook(readWorkbook(bytes))).toThrow(ParseFailedError);
  });
});
