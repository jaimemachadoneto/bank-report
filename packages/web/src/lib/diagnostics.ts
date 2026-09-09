import type { Diagnostic } from '@bank-report/shared';
import { formatCents, formatDate } from './format.js';
import type { Messages } from './i18n/index.js';

/**
 * The server emits a stable code plus structured detail and stays
 * language-neutral; all user-facing wording lives in the message catalogues.
 */
export function diagnosticText(diagnostic: Diagnostic, t: Messages): string {
  const detail = (diagnostic.detail ?? {}) as Record<string, unknown>;
  const n = (key: string) => Number(detail[key] ?? 0);
  const d = t.diagnostics;

  switch (diagnostic.code) {
    case 'PHANTOM_ROWS_TRIMMED':
      return d.PHANTOM_ROWS_TRIMMED(n('declared'), n('actual'));
    case 'DUPLICATE_ROW_GROUP':
      return d.DUPLICATE_ROW_GROUP(
        n('count'),
        formatDate(String(detail['postDate'] ?? ''), t.locale),
        formatCents(n('amountCents'), t.locale),
      );
    case 'BALANCE_CHAIN_BROKEN':
      return d.BALANCE_CHAIN_BROKEN(n('mismatches'), n('links'));
    case 'NO_BALANCE_COLUMN':
      return d.NO_BALANCE_COLUMN;
    case 'GENERIC_PROFILE_USED':
      return d.GENERIC_PROFILE_USED;
    case 'CARD_INTO_ACCOUNT_WARNING':
      return d.CARD_INTO_ACCOUNT_WARNING;
    case 'AMBIGUOUS_ACCOUNT':
      return d.AMBIGUOUS_ACCOUNT;
    default:
      return diagnostic.message;
  }
}
