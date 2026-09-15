import { describe, expect, it } from 'vitest';
import type { ActualAccountInfo, ActualTransaction } from '../actual/port.js';
import { detectAccount, type DetectionContext, type DetectionInput } from './account-detection.js';

const TEST_IBAN = 'ES9121000418450200051332';
const TEST_PAN = '4111111111111111';

function account(o: Partial<ActualAccountInfo> & { id: string }): ActualAccountInfo {
  return {
    name: o.id,
    officialName: null,
    externalId: null,
    note: null,
    offbudget: false,
    closed: false,
    ...o,
  };
}

function input(o: Partial<DetectionInput> = {}): DetectionInput {
  return {
    ibans: [],
    selfPans: [],
    layoutSignature: 'sig-1',
    profileId: 'canal-financiero-account-v1',
    sheetName: 'Listado',
    statementKind: 'account',
    periodFrom: '2026-08-07',
    periodTo: '2026-09-08',
    openingBalanceCents: 328221,
    balanceChainOk: true,
    currency: 'EUR',
    rows: [],
    ...o,
  };
}

function context(o: Partial<DetectionContext> = {}): DetectionContext {
  return {
    accounts: [account({ id: 'checking' }), account({ id: 'card' })],
    identities: [],
    hints: [],
    balances: new Map(),
    windows: new Map(),
    ...o,
  };
}

function txn(o: Partial<ActualTransaction> & { id: string }): ActualTransaction {
  return {
    account: 'checking',
    date: '2026-08-07',
    amount: -15000,
    payeeName: null,
    importedPayee: null,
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

describe('identity', () => {
  it('resolves instantly from an IBAN in the account note', () => {
    const result = detectAccount(
      input({ ibans: [TEST_IBAN] }),
      context({
        accounts: [account({ id: 'checking', note: `IBAN ${TEST_IBAN}` }), account({ id: 'card' })],
      }),
    );
    expect(result.resolved).toBe(true);
    expect(result.accountId).toBe('checking');
    expect(result.basis).toBe('identity');
  });

  it('resolves from a learned mapping without any API evidence', () => {
    const result = detectAccount(
      input({ ibans: [TEST_IBAN] }),
      context({
        identities: [{ kind: 'iban', value: TEST_IBAN, accountId: 'checking', origin: 'learned' }],
      }),
    );
    expect(result.resolved).toBe(true);
    expect(result.accountId).toBe('checking');
  });

  it('refuses to guess when two accounts claim the same IBAN', () => {
    const result = detectAccount(
      input({ ibans: [TEST_IBAN] }),
      context({
        identities: [
          { kind: 'iban', value: TEST_IBAN, accountId: 'checking', origin: 'user' },
          { kind: 'iban', value: TEST_IBAN, accountId: 'card', origin: 'user' },
        ],
      }),
    );
    expect(result.resolved).toBe(false);
    expect(result.reason).toBe('ambiguous');
  });

  it('treats a bare last-4 card match as too weak to auto-accept', () => {
    const result = detectAccount(
      input({ selfPans: [TEST_PAN], statementKind: 'card', balanceChainOk: null }),
      context({ accounts: [account({ id: 'card', note: 'ending 1111' })] }),
    );
    expect(result.resolved).toBe(false);
    expect(result.candidates[0]?.score).toBeCloseTo(0.72);
  });
});

describe('balance anchor', () => {
  it('resolves a file with no identifier at all from its opening balance', () => {
    // This is the only strong signal available for movimientos-3.xls.
    const result = detectAccount(input(), context({ balances: new Map([['checking', 328221]]) }));
    expect(result.resolved).toBe(true);
    expect(result.accountId).toBe('checking');
    expect(result.basis).toBe('balance_anchor');
  });

  it('does not fire when the balance chain is broken', () => {
    const result = detectAccount(
      input({ balanceChainOk: false }),
      context({ balances: new Map([['checking', 328221]]) }),
    );
    expect(result.resolved).toBe(false);
  });

  it('does not fire for a card statement', () => {
    const result = detectAccount(
      input({ statementKind: 'card' }),
      context({ balances: new Map([['card', 328221]]) }),
    );
    expect(result.resolved).toBe(false);
  });
});

describe('overlap', () => {
  const rows = [
    { postDate: '2026-08-07', amountCents: -15000, conceptRaw: 'OP.NET Orden Permanente' },
    { postDate: '2026-08-08', amountCents: -5783, conceptRaw: 'RECIBO ALARMA' },
    { postDate: '2026-08-09', amountCents: -2299, conceptRaw: 'CARD-APPLE' },
    { postDate: '2026-08-10', amountCents: -1000, conceptRaw: 'OTRO' },
  ];

  it('resolves from three or more signed-cent coincidences', () => {
    const result = detectAccount(
      input({ rows, openingBalanceCents: null, balanceChainOk: null }),
      context({
        windows: new Map([
          [
            'checking',
            [
              txn({ id: 't1', date: '2026-08-07', amount: -15000 }),
              txn({ id: 't2', date: '2026-08-08', amount: -5783 }),
              txn({ id: 't3', date: '2026-08-09', amount: -2299 }),
            ],
          ],
        ]),
      }),
    );
    expect(result.resolved).toBe(true);
    expect(result.basis).toBe('overlap');
    expect(result.candidates[0]!.matchedPairs).toHaveLength(3);
  });

  it('rejects two hits as coincidence', () => {
    const result = detectAccount(
      input({ rows, openingBalanceCents: null, balanceChainOk: null }),
      context({
        windows: new Map([
          [
            'checking',
            [
              txn({ id: 't1', date: '2026-08-07', amount: -15000 }),
              txn({ id: 't2', date: '2026-08-08', amount: -5783 }),
            ],
          ],
        ]),
      }),
    );
    expect(result.resolved).toBe(false);
  });

  it('scores a card statement at zero against the checking account', () => {
    // The transfer pair has opposite signs, so signed matching makes these
    // structurally incapable of colliding.
    const cardRows = [
      { postDate: '2026-08-18', amountCents: 280000, conceptRaw: 'ABONO EN TARJETA' },
      { postDate: '2026-09-01', amountCents: 42075, conceptRaw: 'PAGO RECIBO' },
    ];
    const result = detectAccount(
      input({
        rows: cardRows,
        statementKind: 'card',
        openingBalanceCents: null,
        balanceChainOk: null,
      }),
      context({
        windows: new Map([
          [
            'checking',
            [
              txn({ id: 't1', date: '2026-08-18', amount: -280000 }),
              txn({ id: 't2', date: '2026-09-01', amount: -42075 }),
            ],
          ],
        ]),
      }),
    );
    expect(result.resolved).toBe(false);
    expect(result.candidates).toHaveLength(0);
  });

  it('claims each Actual transaction once, so duplicates cannot inflate recall', () => {
    const result = detectAccount(
      input({
        rows: [
          { postDate: '2026-08-07', amountCents: -15000, conceptRaw: 'A' },
          { postDate: '2026-08-07', amountCents: -15000, conceptRaw: 'A' },
          { postDate: '2026-08-07', amountCents: -15000, conceptRaw: 'A' },
        ],
        openingBalanceCents: null,
        balanceChainOk: null,
      }),
      context({
        windows: new Map([['checking', [txn({ id: 't1' })]]]),
      }),
    );
    expect(result.resolved).toBe(false);
  });
});

describe('no evidence', () => {
  it('stops and waits rather than guessing', () => {
    const result = detectAccount(
      input({ openingBalanceCents: null, balanceChainOk: null }),
      context(),
    );
    expect(result.resolved).toBe(false);
    expect(result.reason).toBe('no_evidence');
    expect(result.accountId).toBeNull();
  });
});
