import type { ParsedStatement } from '@bank-report/shared';
import { buildStatement } from '../extract.js';
import { headerLabelsAt, layoutSignature, scrapeIbans, scrapePans } from '../identity.js';
import { classifyLabel } from '../labels.js';
import { cellAt, nextValueInRow, type RawWorkbook } from '../raw-workbook.js';
import { normalizeText } from '../sanitize.js';
import type { ParseOptions, ProfileMatch, StatementProfile } from '../types.js';

const HEADER_ROW = 7;

/**
 * The account statement that carries its own IBAN in its header block.
 * Sheet 'Movimientos', no OLE author, per-row D:H merges for the concept,
 * English column labels, and rows in descending date order.
 */
export const unknownAccountProfile: StatementProfile = {
  id: 'unknown-account-v1',
  statementKind: 'account',
  dateOrder: 'dmy',
  dateField: 'booked',
  signPolicy: 'signed',
  priority: 100,

  detect(wb: RawWorkbook): ProfileMatch | null {
    if (normalizeText(wb.sheetName) !== 'movimientos') return null;

    const labels = headerLabelsAt(wb, HEADER_ROW);
    const roles = new Map<string, number>();
    labels.forEach((label, col) => {
      const hit = classifyLabel(label);
      if (hit && !roles.has(hit.role)) roles.set(hit.role, col);
    });

    const booked = roles.get('booked');
    const amount = roles.get('amount');
    if (booked === undefined || amount === undefined) return null;

    const reasons = [
      "sheet name is 'Movimientos'",
      `header row ${HEADER_ROW} resolves ${[...roles.keys()].join(', ')}`,
    ];
    let score = 0.7;

    if (!wb.props.author) {
      score += 0.15;
      reasons.push('no OLE author, as expected for this template');
    }
    // The concept is a per-row D:H merge, which is why columns 4-7 read empty.
    if (wb.merges.some((m) => m.startCol === 3 && m.endCol >= 4)) {
      score += 0.15;
      reasons.push('per-row D:H concept merges present');
    }

    return {
      confidence: Math.min(1, score),
      reasons,
      headerRow: HEADER_ROW,
      columnMap: {
        booked,
        value: roles.get('value') ?? null,
        concept: roles.get('concept') ?? null,
        amount,
        debit: roles.get('debit') ?? null,
        credit: roles.get('credit') ?? null,
        balance: roles.get('balance') ?? null,
      },
    };
  },

  parse(wb: RawWorkbook, match: ProfileMatch, options: ParseOptions): ParsedStatement {
    return buildStatement(wb, unknownAccountProfile, match, options, {
      ibans: scrapeIbans(wb),
      pans: scrapePans(wb),
      currency: findCurrency(wb),
      layoutSignature: layoutSignature(wb, match.headerRow, headerLabelsAt(wb, match.headerRow)),
    });
  },
};

/**
 * The header block is merged such that a label has its value two columns over,
 * so this takes the next non-empty cell in the row, never col+1.
 */
function findCurrency(wb: RawWorkbook): string | null {
  for (let r = 0; r < Math.min(8, wb.grid.length); r++) {
    const width = wb.grid[r]?.length ?? 0;
    for (let c = 0; c < width; c++) {
      const label = normalizeText(String(cellAt(wb, r, c) ?? ''));
      if (label === 'moneda' || label === 'moneda:' || label.startsWith('moneda')) {
        const value = nextValueInRow(wb, r, c);
        if (typeof value === 'string' && value.trim() !== '') return value.trim().toUpperCase();
      }
    }
  }
  return null;
}
