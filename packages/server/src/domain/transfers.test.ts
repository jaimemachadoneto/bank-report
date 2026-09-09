import { describe, expect, it } from 'vitest';
import {
  detectTransfers,
  type CounterpartRow,
  type KnownIdentity,
  type TransferRow,
} from './transfers.js';

const CARD_PAN = '4111111111111111';

const identities: KnownIdentity[] = [
  { value: CARD_PAN, accountId: 'card', accountName: 'Tarjeta' },
];

function row(o: Partial<TransferRow> & { id: number }): TransferRow {
  return {
    postDate: '2026-08-18',
    amountCents: -280000,
    conceptRaw: `TRASPASO A ${CARD_PAN}`,
    ...o,
  };
}

function counterpart(o: Partial<CounterpartRow> & { id: number }): CounterpartRow {
  return {
    postDate: '2026-08-19',
    amountCents: 280000,
    conceptRaw: 'ABONO EN TARJETA DE CREDITO',
    accountId: 'card',
    accountName: 'Tarjeta',
    fileId: 2,
    filename: 'movimientos-4.xls',
    ...o,
  };
}

describe('detectTransfers', () => {
  it('pairs the two legs of the real 2800 transfer', () => {
    const found = detectTransfers({
      accountId: 'checking',
      rows: [row({ id: 1 })],
      identities,
      counterparts: [counterpart({ id: 9 })],
    });

    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      rowId: 1,
      counterpartAccountId: 'card',
      counterpartRowId: 9,
      deltaDays: 1,
      token: CARD_PAN,
      beyondMergeWindow: false,
    });
  });

  it('reports a leg whose counterpart file has not arrived yet', () => {
    // Nothing is held back waiting for it — the row is reported and still sent.
    const found = detectTransfers({
      accountId: 'checking',
      rows: [row({ id: 1 })],
      identities,
      counterparts: [],
    });

    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ counterpartRowId: null, counterpartAccountId: 'card' });
  });

  it('finds the leg from the side that names nothing', () => {
    // The card side says only 'ABONO EN TARJETA DE CREDITO'; the identifier is
    // on the other leg, so detection has to work in that direction too.
    const found = detectTransfers({
      accountId: 'card',
      rows: [row({ id: 5, amountCents: 280000, conceptRaw: 'ABONO EN TARJETA DE CREDITO' })],
      identities,
      counterparts: [
        counterpart({
          id: 1,
          accountId: 'checking',
          accountName: 'Cuenta',
          amountCents: -280000,
          conceptRaw: `TRASPASO A ${CARD_PAN}`,
          filename: 'movimientos-3.xls',
        }),
      ],
    });

    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ rowId: 5, counterpartRowId: 1, token: CARD_PAN });
  });

  it('does not pair on amount alone', () => {
    // Two unrelated accounts routinely both see the same amount in a week.
    // Without an identifier naming the other account this is a coincidence.
    const found = detectTransfers({
      accountId: 'checking',
      rows: [row({ id: 1, conceptRaw: 'COMPRA EN LIDL' })],
      identities,
      counterparts: [counterpart({ id: 9, conceptRaw: 'DEVOLUCION' })],
    });

    expect(found).toEqual([]);
  });

  it('ignores a same-sign row in another account', () => {
    const found = detectTransfers({
      accountId: 'checking',
      rows: [row({ id: 1 })],
      identities,
      counterparts: [counterpart({ id: 9, amountCents: -280000 })],
    });

    expect(found[0]?.counterpartRowId).toBeNull();
  });

  it('never pairs a row with one in its own account', () => {
    const found = detectTransfers({
      accountId: 'checking',
      rows: [row({ id: 1 })],
      identities,
      counterparts: [counterpart({ id: 9, accountId: 'checking', accountName: 'Cuenta' })],
    });

    expect(found[0]?.counterpartRowId).toBeNull();
  });

  it('flags a pair Actual will not merge', () => {
    // Beyond +/-7 days the two legs become two transactions, not one transfer.
    const found = detectTransfers({
      accountId: 'checking',
      rows: [row({ id: 1, postDate: '2026-08-01' })],
      identities,
      counterparts: [counterpart({ id: 9, postDate: '2026-08-12' })],
    });

    expect(found[0]).toMatchObject({ deltaDays: 11, beyondMergeWindow: true });
  });

  it('claims each counterpart once, so monthly transfers do not cross-link', () => {
    const found = detectTransfers({
      accountId: 'checking',
      rows: [row({ id: 1, postDate: '2026-08-18' }), row({ id: 2, postDate: '2026-09-18' })],
      identities,
      counterparts: [
        counterpart({ id: 9, postDate: '2026-08-19' }),
        counterpart({ id: 10, postDate: '2026-09-19' }),
      ],
    });

    expect(found.map((f) => [f.rowId, f.counterpartRowId])).toEqual([
      [1, 9],
      [2, 10],
    ]);
  });
});
