import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeActual } from '../src/actual/fake.js';
import { ActualGateway } from '../src/actual/gateway.js';
import type { ActualPort, ActualTransaction, ImportTransaction } from '../src/actual/port.js';
import { addDays, toIsoDate } from '@bank-report/shared';

/**
 * FakeActual reimplements Actual's reconcile algorithm from upstream source, and
 * every other test in this repository trusts that reimplementation. This is the
 * test that checks the reimplementation is still true.
 *
 * It runs the same scenarios through the fake and through the real API and
 * asserts they predict the same outcome for every row. Every call is
 * `dryRun: true`, which upstream maps to `isPreview` and which skips both
 * `createNewPayees` and `batchUpdateTransactions` — so this test cannot write to
 * the budget it is pointed at, whatever that budget turns out to be.
 *
 *   ACTUAL_E2E=1 \
 *   ACTUAL_SERVER_URL=... ACTUAL_PASSWORD=... ACTUAL_E2E_SYNC_ID=<throwaway> \
 *   pnpm vitest run packages/server/test/actual-contract.test.ts
 */
const enabled = process.env['ACTUAL_E2E'] === '1';

const serverURL = process.env['ACTUAL_SERVER_URL'] ?? '';
const password = process.env['ACTUAL_PASSWORD'] ?? '';
const syncId = process.env['ACTUAL_E2E_SYNC_ID'] ?? '';
const productionSyncId = process.env['ACTUAL_SYNC_ID'] ?? '';

/** Windows wide enough to include Actual's +/-7 day fuzzy reach on both sides. */
const WINDOW_DAYS = 60;

describe.skipIf(!enabled)('the fake and the real API agree', () => {
  let gateway: ActualGateway;
  let accountId: string;
  let existing: readonly ActualTransaction[];
  let fake: FakeActual;

  beforeAll(async () => {
    // A test that writes to the production budget is unacceptable, so refuse to
    // run at all rather than trusting dryRun to hold.
    expect(syncId, 'ACTUAL_E2E_SYNC_ID must name a throwaway budget').not.toBe('');
    expect(syncId, 'ACTUAL_E2E_SYNC_ID must not be the production sync id').not.toBe(
      productionSyncId,
    );
    expect(serverURL).not.toBe('');
    expect(password).not.toBe('');

    gateway = new ActualGateway({
      serverURL,
      password,
      syncId,
      dataDir: mkdtempSync(join(tmpdir(), 'bank-report-e2e-')),
    });

    const accounts = await gateway.getAccounts();
    const open = accounts.filter((a) => !a.closed);
    expect(open.length, 'the throwaway budget needs at least one open account').toBeGreaterThan(0);

    const today = toIsoDate(new Date().toISOString().slice(0, 10));
    const from = addDays(today, -WINDOW_DAYS);
    const to = addDays(today, WINDOW_DAYS);

    // Pick the account with the most anchors rather than the first one. "The
    // first open account" is arbitrary, and an empty one makes every fuzzy
    // scenario skip — a green run that proved nothing.
    let best: { id: string; rows: readonly ActualTransaction[]; anchors: number } | null = null;
    for (const account of open) {
      const rows = await gateway.getTransactions(account.id, from, to);
      const anchors = rows.filter((t) => t.importedId === null && !t.reconciled).length;
      if (!best || anchors > best.anchors) best = { id: account.id, rows, anchors };
    }

    accountId = best!.id;
    existing = best!.rows;

    // Counts only: this budget is a copy of a real one, so no account names.

    console.log(
      `[contract] ${open.length} open accounts; richest has ${existing.length} transactions ` +
        `in the window and ${best!.anchors} usable as anchors`,
    );

    // The fake starts as a copy of the real account, so any disagreement is a
    // difference in the algorithm rather than a difference in the data.
    fake = new FakeActual();
    fake.addAccount({ id: accountId, name: 'contract' });
    for (const transaction of existing) fake.addTransaction({ ...transaction });
  }, 180_000);

  afterAll(async () => {
    await gateway?.shutdown();
  }, 60_000);

  /** add | merge per imported id, which is the only prediction the UI shows. */
  async function outcomes(port: ActualPort, rows: readonly ImportTransaction[]) {
    const result = await port.importTransactions(accountId, rows, {
      defaultCleared: true,
      reimportDeleted: false,
      payeeNameNormalization: 'original',
      dryRun: true,
    });
    const merged = new Map(
      result.updatedPreview
        .filter((entry) => entry.existing !== null)
        .map((entry) => [entry.importedId, entry.existing!.id]),
    );
    return rows.map((row) => ({
      importedId: row.importedId,
      outcome: merged.has(row.importedId) ? 'merge' : 'add',
      existingActualId: merged.get(row.importedId) ?? null,
    }));
  }

  function row(overrides: Partial<ImportTransaction> & { importedId: string }): ImportTransaction {
    return {
      date: new Date().toISOString().slice(0, 10),
      amount: -1,
      payeeName: 'CONTRACT TEST',
      importedPayee: 'CONTRACT TEST',
      notes: null,
      cleared: true,
      ...overrides,
    };
  }

  /** A run id keeps the synthetic imported ids from colliding across runs. */
  const run = Math.random().toString(36).slice(2, 8);

  it('agrees that an unseen row is an addition', async () => {
    // An amount no real statement produces, so nothing can fuzzy-match it.
    const rows = [row({ importedId: `contract_${run}_new`, amount: -987_654_321 })];

    expect(await outcomes(fake, rows)).toEqual(await outcomes(gateway, rows));
    expect((await outcomes(gateway, rows))[0]!.outcome).toBe('add');
  }, 60_000);

  it('agrees on the whole scenario table against real data', async (ctx) => {
    const anchor = existing.find((t) => t.importedId === null && !t.reconciled);
    if (!anchor) {
      // Skip loudly rather than return quietly: with no anchor there is nothing
      // for the fuzzy passes to match against, and a green vacuous contract test
      // is worse than no contract test. The beforeAll line reports the count.
      ctx.skip();
      return;
    }

    const rows = [
      // Same day, same amount: Actual's fuzzy pass 2 should claim it.
      row({ importedId: `contract_${run}_exact`, date: anchor.date, amount: anchor.amount }),
      // Five days out, inside Actual's +/-7 but outside our own +/-3.
      row({
        importedId: `contract_${run}_near`,
        date: addDays(toIsoDate(anchor.date), 5),
        amount: anchor.amount,
      }),
      // Twenty days out: beyond every window, so an addition.
      row({
        importedId: `contract_${run}_far`,
        date: addDays(toIsoDate(anchor.date), 20),
        amount: anchor.amount,
      }),
      // Same day, one cent off: amounts must be exactly equal to match.
      row({
        importedId: `contract_${run}_offby1`,
        date: anchor.date,
        amount: anchor.amount + 1,
      }),
    ];

    expect(await outcomes(fake, rows)).toEqual(await outcomes(gateway, rows));
  }, 60_000);

  it('agrees that two rows cannot claim one existing transaction', async (ctx) => {
    const anchor = existing.find((t) => t.importedId === null && !t.reconciled);
    if (!anchor) {
      ctx.skip();
      return;
    }

    // hasMatched stops the second row from claiming what the first took.
    const rows = [
      row({ importedId: `contract_${run}_twin_a`, date: anchor.date, amount: anchor.amount }),
      row({ importedId: `contract_${run}_twin_b`, date: anchor.date, amount: anchor.amount }),
    ];

    const real = await outcomes(gateway, rows);
    expect(await outcomes(fake, rows)).toEqual(real);
    expect(real.filter((r) => r.outcome === 'merge').length).toBeLessThanOrEqual(1);
  }, 60_000);

  it("reads the budget's envelopes and its month note in the shape the report assumes", async () => {
    const month = new Date().toISOString().slice(0, 7);
    const budget = await gateway.getBudgetMonth(month);
    for (const c of budget.groups.filter((g) => !g.isIncome).flatMap((g) => g.categories)) {
      // What the report derives as carried in must be a whole number of cents.
      expect(Number.isInteger(c.balance - c.budgeted - c.activity)).toBe(true);
    }
    const note = await gateway.getBudgetNote(month);
    expect(note === null || typeof note === 'string').toBe(true);
    // Counts only, never the note's text: it can name what money was for.
    const moves = (note ?? '').split('\n').filter((l) => l.includes('Reassigned')).length;
    console.log(`[contract] ${month} budget note has ${moves} movement lines`);
  }, 60_000);

  it('leaves the budget untouched', async () => {
    const today = toIsoDate(new Date().toISOString().slice(0, 10));
    const after = await gateway.getTransactions(
      accountId,
      addDays(today, -WINDOW_DAYS),
      addDays(today, WINDOW_DAYS),
    );
    expect(after.map((t) => t.id).sort()).toEqual(existing.map((t) => t.id).sort());
  }, 60_000);
});
