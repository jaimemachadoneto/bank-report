import { describe, expect, it } from 'vitest';
import type { ActualTransaction } from '../actual/port.js';
import { DEFAULT_MATCHER_CONFIG, matchRows, type MatchableRow } from './matcher.js';

function row(o: Partial<MatchableRow> & { id: number }): MatchableRow {
  return {
    postDate: '2026-08-07',
    amountCents: -15000,
    conceptRaw: 'OP.NET Orden Permanente',
    payeeName: 'Orden Permanente',
    importedId: null,
    fingerprint: null,
    alreadyPushed: false,
    ...o,
  };
}

function actual(o: Partial<ActualTransaction> & { id: string }): ActualTransaction {
  return {
    account: 'acct',
    date: '2026-08-07',
    amount: -15000,
    payeeName: 'Orden Permanente',
    importedPayee: 'OP.NET Orden Permanente',
    importedId: null,
    notes: null,
    cleared: true,
    reconciled: false,
    isChild: false,
    tombstone: false,
    transferId: null,
    ...o,
  };
}

describe('matchRows', () => {
  it('matches on exact imported_id first', () => {
    const result = matchRows(
      [row({ id: 1, importedId: 'br1_abc' })],
      [actual({ id: 'a1', importedId: 'br1_abc', date: '2026-01-01', amount: 1 })],
    );
    expect(result[0]!.state).toBe('matched');
    expect(result[0]!.score).toBe(1);
    expect(result[0]!.actualTxnId).toBe('a1');
  });

  it('reports our own ledger without consulting Actual', () => {
    const result = matchRows([row({ id: 1, alreadyPushed: true })], []);
    expect(result[0]!.state).toBe('already_pushed');
  });

  it('never matches across a sign difference', () => {
    // The card file and the account file are two sides of the same transfers.
    // Under absolute matching these would collide.
    const result = matchRows(
      [row({ id: 1, amountCents: -280000, conceptRaw: 'TRASPASO A TARJETA' })],
      [actual({ id: 'a1', amount: 280000, payeeName: 'ABONO EN TARJETA DE CREDITO' })],
    );
    expect(result[0]!.state).toBe('unmatched');
  });

  it('claims each Actual transaction only once', () => {
    // Two identical rows, one present in Actual: one matches, one does not.
    const result = matchRows([row({ id: 1 }), row({ id: 2 })], [actual({ id: 'a1' })]);
    const states = result.map((r) => r.state).sort();
    expect(states).toEqual(['matched', 'unmatched']);
    expect(result.filter((r) => r.actualTxnId === 'a1')).toHaveLength(1);
  });

  it('takes either of two indistinguishable candidates rather than asking', () => {
    // Same amount, same day, same payee: the two are interchangeable, so
    // choosing one is arbitrary, not a guess.
    const result = matchRows([row({ id: 1 })], [actual({ id: 'a1' }), actual({ id: 'a2' })]);
    expect(result[0]!.state).toBe('matched');
    expect(['a1', 'a2']).toContain(result[0]!.actualTxnId);
  });

  it('pairs identical rows one-to-one with identical Actual transactions', () => {
    // The real 'OP.NET Orden Permanente -150.00' pair. Both are in the budget
    // and both should say so, each claiming a different transaction.
    const result = matchRows(
      [row({ id: 1 }), row({ id: 2 })],
      [actual({ id: 'a1' }), actual({ id: 'a2' })],
    );

    expect(result.map((r) => r.state)).toEqual(['matched', 'matched']);
    expect(new Set(result.map((r) => r.actualTxnId))).toEqual(new Set(['a1', 'a2']));
  });

  it('still calls it ambiguous when the tied candidates differ from each other', () => {
    // Same amount and day, different payees: now the choice decides which
    // transaction gets our imported_id, so it is a real question.
    const result = matchRows(
      [row({ id: 1, conceptRaw: 'PAGO', payeeName: 'PAGO' })],
      [
        actual({ id: 'a1', payeeName: 'LIDL', importedPayee: 'COMPRA EN LIDL' }),
        actual({ id: 'a2', payeeName: 'ALDI', importedPayee: 'COMPRA EN ALDI' }),
      ],
    );
    expect(result[0]!.state).toBe('ambiguous');
    expect(result[0]!.actualTxnId).toBeNull();
  });

  it('does not cross-match recurring charges a month apart', () => {
    const result = matchRows(
      [row({ id: 1, postDate: '2026-09-07' })],
      [actual({ id: 'a1', date: '2026-08-07' })],
    );
    expect(result[0]!.state).toBe('unmatched');
  });

  it('absorbs the observed booked-vs-value drift', () => {
    const result = matchRows(
      [row({ id: 1, postDate: '2026-08-07' })],
      [actual({ id: 'a1', date: '2026-08-09' })],
    );
    expect(result[0]!.state).toBe('matched');
  });

  it('tolerates the truncation present in the real concepts', () => {
    const result = matchRows(
      [row({ id: 1, conceptRaw: 'RECIBO ASOCIACION ESPANOLA CONTRA EL CANCER', payeeName: 'x' })],
      [
        actual({
          id: 'a1',
          payeeName: null,
          importedPayee: 'RECIBO ASOCIACION ESPANOLA CONTRA',
        }),
      ],
    );
    expect(result[0]!.state).toBe('matched');
  });

  it('tolerates the bank mangling an accented character away', () => {
    const result = matchRows(
      [row({ id: 1, conceptRaw: 'RECIBO MINA PUBLICA D AI', payeeName: 'x' })],
      [actual({ id: 'a1', payeeName: null, importedPayee: 'RECIBO MINA P BLICA D AI' })],
    );
    expect(result[0]!.state).toBe('matched');
  });

  it('ignores split children so a split does not double-count', () => {
    const result = matchRows(
      [row({ id: 1, amountCents: -10000, conceptRaw: 'COMPRA', payeeName: 'COMPRA' })],
      [
        actual({ id: 'parent', amount: -10000, payeeName: 'COMPRA', importedPayee: 'COMPRA' }),
        actual({ id: 'child', amount: -10000, isChild: true, payeeName: 'COMPRA' }),
      ],
    );
    expect(result[0]!.actualTxnId).toBe('parent');
  });

  it('ignores deleted transactions', () => {
    const result = matchRows([row({ id: 1 })], [actual({ id: 'a1', tombstone: true })]);
    expect(result[0]!.state).toBe('unmatched');
  });

  it('attaches weak candidates to an unmatched row as evidence', () => {
    // Far enough out on both legs to fall under the 0.45 floor.
    const result = matchRows(
      [row({ id: 1, postDate: '2026-08-04', conceptRaw: 'ZZZ QQQ', payeeName: 'zzz' })],
      [actual({ id: 'a1', payeeName: 'OTHER THING', importedPayee: 'OTHER THING' })],
    );
    expect(result[0]!.state).toBe('unmatched');
    expect(result[0]!.candidates.length).toBeGreaterThan(0);
  });

  it('surfaces an exact amount on the exact date for review, never silently', () => {
    // Same day and same cents but unrelated text is genuinely worth a human
    // look, so it lands as ambiguous rather than being dropped as unmatched.
    const result = matchRows(
      [row({ id: 1, conceptRaw: 'COMPLETELY DIFFERENT TEXT', payeeName: 'zzz' })],
      [actual({ id: 'a1', payeeName: 'OTHER THING', importedPayee: 'OTHER THING' })],
    );
    expect(result[0]!.state).toBe('ambiguous');
    expect(result[0]!.actualTxnId).toBeNull();
  });

  it('honours a widened tolerance', () => {
    const result = matchRows(
      [row({ id: 1, postDate: '2026-08-07' })],
      [actual({ id: 'a1', date: '2026-08-12' })],
      { ...DEFAULT_MATCHER_CONFIG, toleranceDays: 7 },
    );
    expect(result[0]!.state).toBe('matched');
  });
});
