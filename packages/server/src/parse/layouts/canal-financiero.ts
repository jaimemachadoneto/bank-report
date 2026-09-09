import type { ParsedStatement, StatementKind } from '@bank-report/shared';
import { buildStatement } from '../extract.js';
import { headerLabelsAt, layoutSignature, scrapeIbans, scrapePans } from '../identity.js';
import { classifyLabel } from '../labels.js';
import { cellAt, type RawWorkbook } from '../raw-workbook.js';
import { normalizeText } from '../sanitize.js';
import type { ParseOptions, ProfileMatch, StatementProfile } from '../types.js';

const HEADER_ROW = 6;
const TITLE_ROW = 4;

/**
 * Both Canal Financiero exports share one template: sheet 'Listado', OLE author
 * 'Canal Financiero', a title cell at A5 and Spanish column labels at row 6,
 * with a blank row 7 before the data. They differ only in the title text and in
 * whether a running-balance column exists.
 *
 * The card variant's signs already follow Actual's credit-card liability
 * convention (purchases negative, settlements positive), so signPolicy stays
 * 'signed' for both — no flip.
 */
function buildCanalProfile(spec: {
  id: string;
  statementKind: StatementKind;
  titleFragment: string;
  requiresBalance: boolean;
}): StatementProfile {
  const profile: StatementProfile = {
    id: spec.id,
    statementKind: spec.statementKind,
    dateOrder: 'dmy',
    dateField: 'booked',
    signPolicy: 'signed',
    priority: 100,

    detect(wb: RawWorkbook): ProfileMatch | null {
      if (normalizeText(wb.sheetName) !== 'listado') return null;
      if (normalizeText(wb.props.author ?? '') !== 'canal financiero') return null;

      // Accent-folded, because the card title carries 'Informacion'.
      const title = normalizeText(String(cellAt(wb, TITLE_ROW, 0) ?? ''));
      if (!title.includes(spec.titleFragment)) return null;

      const labels = headerLabelsAt(wb, HEADER_ROW);
      const roles = new Map<string, number>();
      labels.forEach((label, col) => {
        const hit = classifyLabel(label);
        if (hit && !roles.has(hit.role)) roles.set(hit.role, col);
      });

      const booked = roles.get('booked');
      const amount = roles.get('amount');
      if (booked === undefined || amount === undefined) return null;

      const balance = roles.get('balance') ?? null;
      if (spec.requiresBalance && balance === null) return null;
      if (!spec.requiresBalance && balance !== null) return null;

      const reasons = [
        "sheet name is 'Listado'",
        "OLE author is 'Canal Financiero'",
        `title cell A${TITLE_ROW + 1} matches '${spec.titleFragment}'`,
        `header row ${HEADER_ROW} resolves ${[...roles.keys()].join(', ')}`,
      ];
      if (wb.props.company) reasons.push(`OLE company is '${wb.props.company}'`);

      return {
        confidence: 1,
        reasons,
        headerRow: HEADER_ROW,
        columnMap: {
          booked,
          value: roles.get('value') ?? null,
          concept: roles.get('concept') ?? null,
          amount,
          debit: roles.get('debit') ?? null,
          credit: roles.get('credit') ?? null,
          balance,
        },
      };
    },

    parse(wb: RawWorkbook, match: ProfileMatch, options: ParseOptions): ParsedStatement {
      return buildStatement(wb, profile, match, options, {
        ibans: scrapeIbans(wb),
        pans: scrapePans(wb),
        currency: null,
        layoutSignature: layoutSignature(wb, match.headerRow, headerLabelsAt(wb, match.headerRow)),
      });
    },
  };
  return profile;
}

/** 'Movimientos de cuenta' - an account statement with no account identifier at all. */
export const canalAccountProfile = buildCanalProfile({
  id: 'canal-financiero-account-v1',
  statementKind: 'account',
  titleFragment: 'movimientos de cuenta',
  requiresBalance: true,
});

/** 'Informacion de movimientos de tarjetas' - a credit-card movement listing. */
export const canalCardProfile = buildCanalProfile({
  id: 'canal-financiero-card-v1',
  statementKind: 'card',
  titleFragment: 'movimientos de tarjeta',
  requiresBalance: false,
});
