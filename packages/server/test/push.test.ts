import BetterSqlite3 from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { FakeActual } from '../src/actual/fake.js';
import type { ImportOptions, ImportResult, ImportTransaction } from '../src/actual/port.js';
import { buildApp } from '../src/app.js';
import { testBackups } from './support.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';

const TEST_IBAN = 'ES9121000418450200051332';

/**
 * Fails the real import *after* applying it, which is the case reconcile exists
 * for: the write landed and the process never found out.
 */
class FlakyActual extends FakeActual {
  failRealImportOnCall: number | null = null;
  private realCalls = 0;

  override async importTransactions(
    accountId: string,
    incoming: readonly ImportTransaction[],
    options: ImportOptions = {},
  ): Promise<ImportResult> {
    const result = await super.importTransactions(accountId, incoming, options);
    if (options.dryRun !== true && this.realCalls++ === this.failRealImportOnCall) {
      throw new Error('connection reset by peer');
    }
    return result;
  }
}

function statementBytes(rows: unknown[][], sheetName = 'Movimientos'): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  return XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

/**
 * The 'unknown-account' layout: sheet 'Movimientos', header block carrying the
 * IBAN, labels at row 7. A generic-header-scan file would be quarantined by
 * GENERIC_PROFILE_USED and could not be pushed at all, which is the point of
 * that diagnostic — so the push tests need a recognised layout.
 */
const SAMPLE = [
  ['Movimientos de la cuenta'],
  [],
  [],
  ['Cuenta:', '', TEST_IBAN],
  ['Moneda:', '', 'EUR'],
  [],
  [],
  ['Fecha', 'Fecha valor', 'Concepto', 'Importe', 'Saldo'],
  ['07/08/2026', '07/08/2026', 'OP.NET Orden Permanente', -150, 3132.21],
  ['07/08/2026', '07/08/2026', 'OP.NET Orden Permanente', -150, 2982.21],
  ['07/08/2026', '07/08/2026', 'RECIBO SECURITAS', -57.83, 2924.38],
  ['17/08/2026', '17/08/2026', 'NOMINA ACME', 1617.4, 4541.78],
];

interface Harness {
  app: FastifyInstance;
  actual: FlakyActual;
  repo: Repository;
  push: PushService;
  /** For the one test that has to forge a database an older build wrote. */
  db: BetterSqlite3.Database;
}

/** batchSize 2 against a four-row statement, so multi-batch is the normal path. */
function harness(batchSize = 2): Harness {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  const repo = new Repository(db);

  const actual = new FlakyActual();
  actual.addAccount({ id: 'checking', name: 'Cuenta corriente', note: `IBAN ${TEST_IBAN}` });
  actual.addAccount({ id: 'card', name: 'Tarjeta' });

  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const push = new PushService(repo, actual, { batchSize, leaseMs: 60_000 });
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv);

  return {
    app: buildApp({ config, repo, actual, pipeline, push, backups: testBackups(db) }),
    actual,
    repo,
    push,
    db,
  };
}

async function upload(app: FastifyInstance, bytes: Buffer, filename = 'statement.xls') {
  const boundary = '----test';
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/vnd.ms-excel\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await app.inject({
    method: 'POST',
    url: '/api/files',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
  return (response.json() as { uploaded: { fileId: number; status: string }[] }).uploaded[0]!;
}

describe('pushing to Actual', () => {
  let h: Harness;
  let fileId: number;

  beforeEach(async () => {
    h = harness();
    const uploaded = await upload(h.app, statementBytes(SAMPLE));
    expect(uploaded.status).toBe('matched');
    fileId = uploaded.fileId;
  });

  const preview = async () =>
    (await h.app.inject({ url: `/api/files/${fileId}/push/preview` })).json<{
      willAdd: number;
      willMerge: number;
      rows: { outcome: string; existingActualId: string | null }[];
    }>();

  const pushOnce = async () =>
    await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/push` });

  it('previews four additions and changes nothing', async () => {
    const result = await preview();

    expect(result.willAdd).toBe(4);
    expect(result.willMerge).toBe(0);
    expect(h.actual.live('checking')).toHaveLength(0);
  });

  it('says "merge", not "add", for a row Actual will absorb', async () => {
    h.actual.addTransaction({
      account: 'checking',
      date: '2026-08-17',
      amount: 161740,
      payeeName: 'NOMINA ACME',
    });

    const result = await preview();
    expect(result.willAdd).toBe(3);
    expect(result.willMerge).toBe(1);
    expect(result.rows.find((r) => r.outcome === 'merge')?.existingActualId).toBeTruthy();
  });

  it('sends every included row and consolidates the file', async () => {
    const response = await pushOnce();
    expect(response.statusCode).toBe(200);

    const result = response.json<{ requested: number; added: number; status: string }>();
    expect(result).toMatchObject({ requested: 4, added: 4, status: 'consolidated' });
    expect(h.actual.live('checking')).toHaveLength(4);
    expect(h.actual.syncCount).toBe(1);
  });

  it('keeps the two identical rows as two transactions in Actual', async () => {
    await pushOnce();
    expect(h.actual.live('checking').filter((t) => t.amount === -15000)).toHaveLength(2);
  });

  it('leaves the payees uncased and the raw concept on imported_payee', async () => {
    await pushOnce();
    const salary = h.actual.live('checking').find((t) => t.amount === 161740)!;

    expect(salary.payeeName).toBe('ACME');
    expect(salary.importedPayee).toBe('NOMINA ACME');
    expect(salary.cleared).toBe(true);
  });

  it('is inert on replay', async () => {
    await pushOnce();
    const second = (await pushOnce()).json<{ requested: number; added: number }>();

    expect(second).toMatchObject({ requested: 0, added: 0 });
    expect(h.actual.live('checking')).toHaveLength(4);
  });

  it('never sends a row the user excluded', async () => {
    const rows = (await h.app.inject({ url: `/api/files/${fileId}` })).json<{
      transactions: { id: number; amountCents: number }[];
    }>().transactions;
    const salary = rows.find((r) => r.amountCents === 161740)!;

    await h.app.inject({
      method: 'POST',
      url: `/api/transactions/${salary.id}/include`,
      payload: { include: false, reason: 'not mine' },
    });

    const result = (await pushOnce()).json<{ requested: number; status: string }>();
    expect(result.requested).toBe(3);
    expect(result.status).toBe('consolidated');
    expect(h.actual.live('checking').some((t) => t.amount === 161740)).toBe(false);
  });

  it('refuses a second push while one holds the lease', async () => {
    expect(h.repo.takePushLease(fileId, new Date(Date.now() + 60_000).toISOString())).toBe(true);

    const response = await pushOnce();
    expect(response.statusCode).toBe(409);
    expect(response.json<{ code: string }>().code).toBe('push_in_progress');
  });

  it('refuses to push a file with no account', async () => {
    const orphan = await upload(
      h.app,
      statementBytes([
        ['Fecha', 'Concepto', 'Importe'],
        ['07/08/2026', 'COMPRA TIENDA', -20],
      ]),
      'orphan.xls',
    );
    expect(orphan.status).toBe('needs_account');

    const response = await h.app.inject({
      method: 'POST',
      url: `/api/files/${orphan.fileId}/push`,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json<{ code: string }>().code).toBe('no_account');
  });

  it('confirms every sent row when the file is checked after a replay', async () => {
    await pushOnce();
    await pushOnce(); // A no-op run must not shadow the run that sent something.

    const result = (
      await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/reconcile` })
    ).json<{ confirmed: number; reopened: number; status: string }>();

    expect(result).toMatchObject({ confirmed: 4, reopened: 0, status: 'consolidated' });
  });

  it('leaves a row the user deleted inside Actual deleted', async () => {
    await pushOnce();
    const salary = h.actual.live('checking').find((t) => t.amount === 161740)!;
    await h.actual.deleteTransaction(salary.id);

    // Absence is not evidence the send failed: reimportDeleted is false, so the
    // row is gone because the user meant it to be.
    const verified = (
      await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/reconcile` })
    ).json<{ confirmed: number; reopened: number; status: string }>();
    expect(verified).toMatchObject({ confirmed: 3, reopened: 0, status: 'consolidated' });

    const retry = (await pushOnce()).json<{ requested: number }>();
    expect(retry.requested).toBe(0);
    expect(h.actual.live('checking').some((t) => t.amount === 161740)).toBe(false);
  });

  describe('after a write that landed but never reported back', () => {
    beforeEach(async () => {
      h.actual.failRealImportOnCall = 1; // the second batch
      const result = (await pushOnce()).json<{ status: string; failed: number }>();

      expect(result.status).toBe('partially_pushed');
      expect(result.failed).toBe(2);
      // Actual holds all four; our ledger only believes in two.
      expect(h.actual.live('checking')).toHaveLength(4);
    });

    it('reconciles our state from what Actual actually holds', async () => {
      const result = (
        await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/reconcile` })
      ).json<{ confirmed: number; reopened: number; status: string }>();

      expect(result).toMatchObject({ confirmed: 4, reopened: 0, status: 'consolidated' });
    });

    it('adds nothing when the push is retried after reconciling', async () => {
      await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/reconcile` });
      const retry = (await pushOnce()).json<{ requested: number; added: number }>();

      expect(retry).toMatchObject({ requested: 0, added: 0 });
      expect(h.actual.live('checking')).toHaveLength(4);
    });

    it('adds nothing even when the push is retried without reconciling', async () => {
      // imported_id is content-derived, so the resend hits reconcile pass 1.
      const retry = (await pushOnce()).json<{ requested: number; added: number }>();

      expect(retry).toMatchObject({ requested: 2, added: 0 });
      expect(h.actual.live('checking')).toHaveLength(4);
    });

    it('recovers on boot once the lease has expired', async () => {
      h.repo.takePushLease(fileId, new Date(Date.now() - 1000).toISOString());
      h.repo.setStatus(fileId, 'pushing');

      const recovered = await h.push.recoverInterruptedPushes();
      expect(recovered).toHaveLength(1);
      expect(recovered[0]).toMatchObject({ fileId, confirmed: 4, status: 'consolidated' });
    });
  });

  it('does not walk a sent file back to "ready to send" when re-checked', async () => {
    await pushOnce();
    expect(
      (await h.app.inject({ url: `/api/files/${fileId}` })).json<{ file: { status: string } }>()
        .file.status,
    ).toBe('consolidated');

    // "Check again" re-runs matching, which used to end in a hardcoded
    // 'matched' — showing "ready to send" on a file with nothing left to send.
    const rechecked = await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/recheck` });

    expect(rechecked.json<{ file: { status: string } }>().file.status).toBe('consolidated');
  });

  it('counts what a send would actually put on the wire', async () => {
    // Put one of the four rows in Actual already, so 'new' and 'to send' differ.
    h.actual.addTransaction({
      account: 'checking',
      date: '2026-08-17',
      amount: 161740,
      payeeName: 'NOMINA ACME',
      importedPayee: 'NOMINA ACME',
    });
    await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/recheck` });

    const before = (await h.app.inject({ url: `/api/files/${fileId}` })).json<{
      file: { pendingCount: number; newCount: number; matchedCount: number };
    }>().file;

    // Every row is sent, not only the new ones: a matched row is pushed so
    // Actual stamps our imported_id on it and the match becomes permanent.
    expect(before.matchedCount).toBe(1);
    expect(before.newCount).toBe(3);
    expect(before.pendingCount).toBe(4);

    await pushOnce();
    const after = (await h.app.inject({ url: `/api/files/${fileId}` })).json<{
      file: { pendingCount: number };
    }>().file;
    expect(after.pendingCount).toBe(0);
  });

  describe('the audit ledger', () => {
    it('records the exact payload of every batch before the call', async () => {
      await pushOnce();
      const run = h.repo.latestPushRun(fileId)!;

      expect(h.repo.pushRunImportedIds(run.id)).toHaveLength(4);
      expect(h.repo.getPushRun(run.id)?.status).toBe('done');
    });
  });
});

/**
 * The bug this covers: uq_txn_pushed_fp allows one 'pushed' row per fingerprint,
 * so the twin an overlapping statement brings in can never be marked pushed —
 * and before 'superseded' existed it had nowhere else to go either. It stayed
 * 'pending', counted as outstanding forever, and pinned its file on
 * 'partially_pushed' with nothing left that a send could put on the wire.
 */
describe('a statement that overlaps one already sent', () => {
  let h: Harness;
  let firstId: number;

  const header = [
    ['Movimientos de la cuenta'],
    [],
    [],
    ['Cuenta:', '', TEST_IBAN],
    ['Moneda:', '', 'EUR'],
    [],
    [],
    ['Fecha', 'Fecha valor', 'Concepto', 'Importe', 'Saldo'],
  ];
  const SECURITAS = ['07/08/2026', '07/08/2026', 'RECIBO SECURITAS', -57.83, 2924.38];
  const NOMINA = ['17/08/2026', '17/08/2026', 'NOMINA ACME', 1617.4, 4541.78];
  const IBERDROLA = ['02/09/2026', '02/09/2026', 'RECIBO IBERDROLA', -64.2, 4477.58];

  /** Two rows the first statement already carried, plus one genuinely new one. */
  const OVERLAP = [...header, SECURITAS, NOMINA, IBERDROLA];
  /** Nothing this account has not already seen. */
  const CONTAINED = [...header, SECURITAS, NOMINA];

  const file = async (id: number) =>
    (await h.app.inject({ url: `/api/files/${id}` })).json<{
      file: { status: string; pendingCount: number };
      transactions: { conceptRaw: string; pushState: string; matchState: string }[];
    }>();

  beforeEach(async () => {
    h = harness();
    firstId = (await upload(h.app, statementBytes(SAMPLE), 'august.xls')).fileId;
    const first = await h.app.inject({ method: 'POST', url: `/api/files/${firstId}/push` });
    expect(first.json<{ status: string }>().status).toBe('consolidated');
  });

  it('retires the rows the first statement already sent, on upload', async () => {
    const { fileId } = await upload(h.app, statementBytes(OVERLAP), 'september.xls');
    const { file: f, transactions } = await file(fileId);

    const shared = transactions.filter((t) => t.conceptRaw !== 'RECIBO IBERDROLA');
    expect(shared).toHaveLength(2);
    expect(shared.every((t) => t.pushState === 'superseded')).toBe(true);
    // The match side already said this; now the push side agrees with it.
    expect(shared.every((t) => t.matchState === 'already_pushed')).toBe(true);

    // Only the row that is genuinely new is still owed to Actual.
    expect(f.pendingCount).toBe(1);
    expect(f.status).toBe('matched');
  });

  it('sends only the new row and consolidates, rather than sticking on partially sent', async () => {
    const { fileId } = await upload(h.app, statementBytes(OVERLAP), 'september.xls');

    const result = (await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/push` })).json<{
      requested: number;
      added: number;
      status: string;
    }>();

    expect(result).toMatchObject({ requested: 1, added: 1, status: 'consolidated' });
    // The overlap was not sent a second time: four rows plus the one new one.
    expect(h.actual.live('checking')).toHaveLength(5);
    expect((await file(fileId)).file.pendingCount).toBe(0);
  });

  it('calls a statement that adds nothing consolidated, with no send to offer', async () => {
    const { fileId } = await upload(h.app, statementBytes(CONTAINED), 'nothing-new.xls');
    const { file: f } = await file(fileId);

    expect(f.status).toBe('consolidated');
    expect(f.pendingCount).toBe(0);
  });

  it('unsticks a file left in the old state, at boot', async () => {
    const { fileId } = await upload(h.app, statementBytes(OVERLAP), 'september.xls');
    await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/push` });

    // Exactly what a database written by the previous build holds: the twins
    // back on 'pending', and a status computed while counting them.
    h.db.exec(`UPDATE transactions SET push_state = 'pending' WHERE push_state = 'superseded'`);
    h.repo.setStatus(fileId, 'partially_pushed');
    expect((await file(fileId)).file.status).toBe('partially_pushed');

    const settled = h.push.settleSuperseded();

    expect(settled).toEqual([{ fileId, from: 'partially_pushed', to: 'consolidated' }]);
    expect((await file(fileId)).file.status).toBe('consolidated');
    // Idempotent: a second boot finds nothing to change.
    expect(h.push.settleSuperseded()).toEqual([]);
  });
});
