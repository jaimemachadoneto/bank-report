import type { ColumnMap, ParsedStatement } from '@bank-report/shared';
import { buildStatement } from '../extract.js';
import { headerLabelsAt, layoutSignature, scrapeIbans, scrapePans } from '../identity.js';
import { classifyLabel, type ColumnRole } from '../labels.js';
import { rowIsBlank, type RawWorkbook } from '../raw-workbook.js';
import type { ParseOptions, ProfileMatch, StatementProfile } from '../types.js';

/** How many leading rows to consider as a possible header. */
const SCAN_DEPTH = 40;

/**
 * Confidence ceiling. The fallback must never outrank a real profile, and it
 * always emits GENERIC_PROFILE_USED with blocksPush until the user confirms the
 * column map once — after which the confirmation is stored in layout_overrides
 * keyed by layout_signature, and this bank becomes a permanently silent path.
 */
const CONFIDENCE_CAP = 0.49;

/** Below this from every profile, the file goes to parse_failed with the trace. */
export const MIN_VIABLE_CONFIDENCE = 0.2;

export interface HeaderScanRow {
  readonly row: number;
  readonly score: number;
  readonly roles: Readonly<Record<string, number>>;
  readonly labels: readonly string[];
}

/**
 * Scores every row in the first SCAN_DEPTH by fuzzy-matching normalized labels
 * against the synonym table. This is the path a brand-new bank takes: no code,
 * no profile, just a header row that names its columns in Spanish or English.
 */
export function scanForHeader(wb: RawWorkbook): HeaderScanRow[] {
  const results: HeaderScanRow[] = [];
  const depth = Math.min(SCAN_DEPTH, wb.grid.length);

  for (let r = 0; r < depth; r++) {
    if (rowIsBlank(wb, r)) continue;
    const labels = headerLabelsAt(wb, r);
    const roles: Record<string, number> = {};
    let strength = 0;
    let hits = 0;

    labels.forEach((label, col) => {
      const hit = classifyLabel(label);
      if (!hit) return;
      // First column to claim a role keeps it, and ROLE_ORDER puts the more
      // specific labels first, so 'fecha valor' cannot be stolen by 'fecha'.
      if (roles[hit.role] !== undefined) return;
      roles[hit.role] = col;
      strength += hit.strength;
      hits++;
    });

    const hasDate = roles['booked'] !== undefined || roles['value'] !== undefined;
    const hasMoney =
      roles['amount'] !== undefined ||
      roles['debit'] !== undefined ||
      roles['credit'] !== undefined;
    if (!hasDate || !hasMoney) continue;

    // Prefer rows where a high proportion of the non-empty cells are known labels:
    // a data row occasionally matches a synonym, a header row matches most of them.
    const nonEmpty = labels.filter((l) => l.trim() !== '').length || 1;
    const density = hits / nonEmpty;
    results.push({ row: r, score: strength * density, roles, labels });
  }

  return results.sort((a, b) => b.score - a.score);
}

export const genericProfile: StatementProfile = {
  id: 'generic-header-scan-v1',
  statementKind: 'account',
  dateOrder: 'dmy',
  dateField: 'booked',
  signPolicy: 'signed',
  priority: 0,

  detect(wb: RawWorkbook): ProfileMatch | null {
    const candidates = scanForHeader(wb);
    const best = candidates[0];
    if (!best) return null;

    const columnMap: ColumnMap = {
      booked: pick(best.roles, 'booked') ?? pick(best.roles, 'value'),
      value: pick(best.roles, 'value'),
      concept: pick(best.roles, 'concept'),
      amount: pick(best.roles, 'amount'),
      debit: pick(best.roles, 'debit'),
      credit: pick(best.roles, 'credit'),
      balance: pick(best.roles, 'balance'),
    };

    // Normalize the score into 0..CONFIDENCE_CAP. Four resolved roles is a
    // confident header; fewer degrades smoothly.
    const resolved = Object.keys(best.roles).length;
    const confidence = Math.min(CONFIDENCE_CAP, (resolved / 5) * CONFIDENCE_CAP);

    return {
      confidence,
      reasons: [
        `generic header scan chose row ${best.row}`,
        `resolved columns: ${Object.entries(best.roles)
          .map(([role, col]) => `${role}=${col}`)
          .join(', ')}`,
        `header labels: ${best.labels.filter((l) => l.trim() !== '').join(' | ')}`,
      ],
      headerRow: best.row,
      columnMap,
    };
  },

  parse(wb: RawWorkbook, match: ProfileMatch, options: ParseOptions): ParsedStatement {
    const statement = buildStatement(wb, genericProfile, match, options, {
      ibans: scrapeIbans(wb),
      pans: scrapePans(wb),
      currency: null,
      layoutSignature: layoutSignature(wb, match.headerRow, headerLabelsAt(wb, match.headerRow)),
    });

    // A confirmed override means the user has already vouched for this column
    // map, so the file stops being quarantined.
    if (options.columnOverride) return statement;

    return {
      ...statement,
      diagnostics: [
        ...statement.diagnostics,
        {
          code: 'GENERIC_PROFILE_USED' as const,
          message:
            'No bank-specific layout matched. Columns were inferred from the header labels — confirm the mapping once and it will be remembered for this layout.',
          blocksPush: true,
          detail: { columnMap: statement.columnMap, headerRow: match.headerRow },
        },
      ],
    };
  },
};

function pick(roles: Readonly<Record<string, number>>, role: ColumnRole): number | null {
  const value = roles[role];
  return value === undefined ? null : value;
}
