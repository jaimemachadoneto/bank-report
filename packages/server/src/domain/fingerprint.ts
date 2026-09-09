import { createHash } from 'node:crypto';
import type { Diagnostic, TransactionRow } from '@bank-report/shared';

/** Scheme version. Treat the recipe as a public API from the first push. */
export const FINGERPRINT_SCHEME = 'br1_';

function sha256(parts: readonly (string | number)[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

/**
 * Rows that agree on date, amount and normalized concept form a duplicate
 * group. Two pairs of genuinely identical rows exist in the real data, so the
 * group is a fact about the statement, not an error.
 */
export function dupGroupKey(row: {
  postDate: string;
  amountCents: number;
  conceptNorm: string;
}): string {
  return sha256([row.postDate, row.amountCents, row.conceptNorm]);
}

export interface FingerprintedRow extends TransactionRow {
  readonly dupGroupKey: string;
  readonly fingerprintCore: string;
}

/**
 * Assign the occurrence index and the account-independent fingerprint core.
 *
 * Without `occurrence`, the four real 'OP.NET Orden Permanente -150.00' rows
 * collapse into two and two genuine transactions are silently lost.
 *
 * The index partitions by group key ordered by sheet row, not by absolute row
 * position, so inserting an unrelated row before a duplicate group cannot
 * renumber it. Adding a row *inside* a group makes the new row a new
 * fingerprint and leaves the earlier ones stable — both correct.
 */
export function assignOccurrences(rows: readonly TransactionRow[]): FingerprintedRow[] {
  const seen = new Map<string, number>();
  const ordered = [...rows].sort((a, b) => a.sheetRow - b.sheetRow);
  const byRow = new Map<number, FingerprintedRow>();

  for (const row of ordered) {
    const key = dupGroupKey(row);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    byRow.set(row.sheetRow, {
      ...row,
      occurrence,
      dupGroupKey: key,
      fingerprintCore: sha256([key, occurrence]),
    });
  }

  // Preserve the caller's ordering (chronological), not the sheet ordering.
  return rows.map((r) => byRow.get(r.sheetRow)!).filter(Boolean);
}

/**
 * account_id is inside the fingerprint even though Actual's lookup already
 * scopes by account, so a row pushed to the wrong account never counts as done
 * for the right one. The cost is that changing a file's account invalidates
 * every imported_id, which the recovery flow handles explicitly.
 */
export function fingerprintFor(accountId: string, fingerprintCore: string): string {
  return sha256([accountId, fingerprintCore]);
}

export function importedIdFor(fingerprint: string): string {
  return FINGERPRINT_SCHEME + fingerprint.slice(0, 32);
}

/** Bind staged rows to a resolved account. Called only once the account is known. */
export function bindToAccount(
  rows: readonly FingerprintedRow[],
  accountId: string,
): FingerprintedRow[] {
  return rows.map((row) => {
    const fingerprint = fingerprintFor(accountId, row.fingerprintCore);
    return { ...row, fingerprint, importedId: importedIdFor(fingerprint) };
  });
}

/** Emit a diagnostic for every duplicate group larger than one, so they stay visible. */
export function duplicateGroupDiagnostics(rows: readonly FingerprintedRow[]): Diagnostic[] {
  const groups = new Map<string, FingerprintedRow[]>();
  for (const row of rows) {
    const bucket = groups.get(row.dupGroupKey);
    if (bucket) bucket.push(row);
    else groups.set(row.dupGroupKey, [row]);
  }

  const diagnostics: Diagnostic[] = [];
  for (const bucket of groups.values()) {
    if (bucket.length < 2) continue;
    const first = bucket[0]!;
    diagnostics.push({
      code: 'DUPLICATE_ROW_GROUP',
      message: `${bucket.length} identical rows on ${first.postDate} for ${formatAmount(first.amountCents)}: "${first.conceptRaw}". Each is treated as a distinct transaction.`,
      blocksPush: false,
      detail: {
        count: bucket.length,
        postDate: first.postDate,
        amountCents: first.amountCents,
        sheetRows: bucket.map((r) => r.sheetRow),
      },
    });
  }
  return diagnostics;
}

function formatAmount(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents).toString().padStart(3, '0');
  return `${sign}${abs.slice(0, -2)}.${abs.slice(-2)}`;
}
