import type { TransactionRow } from '@bank-report/shared';
import { describe, expect, it } from 'vitest';
import {
  assignOccurrences,
  bindToAccount,
  duplicateGroupDiagnostics,
  importedIdFor,
} from './fingerprint.js';

function row(overrides: Partial<TransactionRow> & { sheetRow: number }): TransactionRow {
  return {
    bookedDate: '2026-08-07',
    valueDate: '2026-08-07',
    postDate: '2026-08-07',
    amountCents: -15000,
    balanceCents: null,
    conceptRaw: 'OP.NET Orden Permanente',
    conceptNorm: 'op net orden permanente',
    payeeName: 'Orden Permanente',
    notes: null,
    occurrence: 0,
    fingerprint: null,
    importedId: null,
    matchState: 'pending',
    matchScore: null,
    actualTxnId: null,
    pushState: 'pending',
    include: true,
    skipReason: null,
    ...overrides,
  };
}

describe('assignOccurrences', () => {
  it('keeps genuinely identical rows distinct', () => {
    // The real data has two pairs of identical rows. A naive
    // hash(date, amount, concept) collapses each pair and loses a transaction.
    const rows = assignOccurrences([row({ sheetRow: 8 }), row({ sheetRow: 9 })]);
    expect(rows.map((r) => r.occurrence)).toEqual([1, 2]);
    expect(rows[0]!.fingerprintCore).not.toBe(rows[1]!.fingerprintCore);
  });

  it('is stable when an unrelated row is inserted before a duplicate group', () => {
    const before = assignOccurrences([row({ sheetRow: 8 }), row({ sheetRow: 9 })]);
    const after = assignOccurrences([
      row({ sheetRow: 5, amountCents: -5783, conceptNorm: 'recibo otro' }),
      row({ sheetRow: 8 }),
      row({ sheetRow: 9 }),
    ]);
    const afterGroup = after.filter((r) => r.amountCents === -15000);
    expect(afterGroup.map((r) => r.fingerprintCore)).toEqual(before.map((r) => r.fingerprintCore));
  });

  it('leaves earlier members stable when a row joins a duplicate group', () => {
    const two = assignOccurrences([row({ sheetRow: 8 }), row({ sheetRow: 9 })]);
    const three = assignOccurrences([
      row({ sheetRow: 8 }),
      row({ sheetRow: 9 }),
      row({ sheetRow: 10 }),
    ]);
    expect(three.slice(0, 2).map((r) => r.fingerprintCore)).toEqual(
      two.map((r) => r.fingerprintCore),
    );
    expect(three[2]!.fingerprintCore).not.toBe(three[1]!.fingerprintCore);
  });

  it('is invariant under re-parse', () => {
    const input = [row({ sheetRow: 8 }), row({ sheetRow: 9 })];
    expect(assignOccurrences(input).map((r) => r.fingerprintCore)).toEqual(
      assignOccurrences(input).map((r) => r.fingerprintCore),
    );
  });

  it('preserves the caller ordering rather than the sheet ordering', () => {
    const rows = assignOccurrences([row({ sheetRow: 9 }), row({ sheetRow: 8 })]);
    expect(rows.map((r) => r.sheetRow)).toEqual([9, 8]);
    // Occurrence still follows sheet order, so it does not depend on presentation.
    expect(rows.map((r) => r.occurrence)).toEqual([2, 1]);
  });
});

describe('bindToAccount', () => {
  it('produces a different fingerprint per account', () => {
    const rows = assignOccurrences([row({ sheetRow: 8 })]);
    const a = bindToAccount(rows, 'account-a')[0]!;
    const b = bindToAccount(rows, 'account-b')[0]!;
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });

  it('stamps a scheme-versioned imported_id', () => {
    const rows = bindToAccount(assignOccurrences([row({ sheetRow: 8 })]), 'acct');
    expect(rows[0]!.importedId).toMatch(/^br1_[0-9a-f]{32}$/);
  });

  it('is deterministic', () => {
    const rows = assignOccurrences([row({ sheetRow: 8 })]);
    expect(bindToAccount(rows, 'acct')[0]!.importedId).toBe(
      bindToAccount(rows, 'acct')[0]!.importedId,
    );
  });
});

describe('duplicateGroupDiagnostics', () => {
  it('surfaces every group larger than one', () => {
    const rows = assignOccurrences([row({ sheetRow: 8 }), row({ sheetRow: 9 })]);
    const diagnostics = duplicateGroupDiagnostics(rows);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.code).toBe('DUPLICATE_ROW_GROUP');
    expect(diagnostics[0]!.blocksPush).toBe(false);
    expect(diagnostics[0]!.message).toContain('2 identical rows');
  });

  it('stays quiet when every row is unique', () => {
    const rows = assignOccurrences([
      row({ sheetRow: 8 }),
      row({ sheetRow: 9, amountCents: -5783, conceptNorm: 'otro' }),
    ]);
    expect(duplicateGroupDiagnostics(rows)).toHaveLength(0);
  });
});

describe('importedIdFor', () => {
  it('is 32 hex chars behind the scheme prefix', () => {
    expect(importedIdFor('a'.repeat(64))).toBe(`br1_${'a'.repeat(32)}`);
  });
});
