import BetterSqlite3 from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { FakeActual } from '../src/actual/fake.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';

const TEST_IBAN = 'ES9121000418450200051332';

function statementBytes(rows: unknown[][]): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Listado');
  return XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

const SAMPLE = [
  [`Cuenta: ${TEST_IBAN}`],
  [],
  ['Fecha', 'Concepto', 'Importe', 'Saldo'],
  ['07/08/2026', 'OP.NET Orden Permanente', -150, 3132.21],
  ['07/08/2026', 'OP.NET Orden Permanente', -150, 2982.21],
  ['07/08/2026', 'RECIBO SECURITAS', -57.83, 2924.38],
  ['17/08/2026', 'NOMINA ACME', 1617.4, 4541.78],
];

interface Harness {
  app: FastifyInstance;
  actual: FakeActual;
  repo: Repository;
}

function harness(seed?: (a: FakeActual) => void): Harness {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  const repo = new Repository(db);
  const actual = new FakeActual();
  seed?.(actual);

  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv);
  const push = new PushService(repo, actual);
  return { app: buildApp({ config, repo, actual, pipeline, push }), actual, repo };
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
  return app.inject({
    method: 'POST',
    url: '/api/files',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
}

describe('upload pipeline', () => {
  let h: Harness;
  beforeEach(() => {
    h = harness((a) => {
      a.addAccount({ id: 'checking', name: 'Cuenta corriente' });
      a.addAccount({ id: 'card', name: 'Tarjeta' });
    });
  });

  it('parses an upload and stops for input when the account is unknown', async () => {
    const res = await upload(h.app, statementBytes(SAMPLE));
    expect(res.statusCode).toBe(200);

    const body = res.json() as { uploaded: { fileId: number; status: string }[] };
    expect(body.uploaded[0]!.status).toBe('needs_account');
  });

  it('treats a re-upload of identical bytes as a no-op', async () => {
    const bytes = statementBytes(SAMPLE);
    const first = (await upload(h.app, bytes)).json() as { uploaded: { fileId: number }[] };
    const second = (await upload(h.app, bytes)).json() as {
      uploaded: { fileId: number; duplicate: boolean }[];
    };

    expect(second.uploaded[0]!.duplicate).toBe(true);
    expect(second.uploaded[0]!.fileId).toBe(first.uploaded[0]!.fileId);
    expect(
      (await h.app.inject({ url: '/api/files' })).json<{ files: unknown[] }>().files,
    ).toHaveLength(1);
  });

  it('keeps the two identical rows as two distinct transactions', async () => {
    const res = (await upload(h.app, statementBytes(SAMPLE))).json() as {
      uploaded: { fileId: number }[];
    };
    const detail = (
      await h.app.inject({ url: `/api/files/${res.uploaded[0]!.fileId}` })
    ).json() as { transactions: { amountCents: number; occurrence: number }[] };

    const hundredFifties = detail.transactions.filter((t) => t.amountCents === -15000);
    expect(hundredFifties).toHaveLength(2);
    expect(hundredFifties.map((t) => t.occurrence).sort()).toEqual([1, 2]);
  });

  it('assigns an account by hand, then remembers the layout for next time', async () => {
    const bytes = statementBytes(SAMPLE);
    const first = (await upload(h.app, bytes)).json() as { uploaded: { fileId: number }[] };

    const assigned = await h.app.inject({
      method: 'POST',
      url: `/api/files/${first.uploaded[0]!.fileId}/account`,
      payload: { accountId: 'checking', remember: true },
    });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json<{ file: { accountId: string } }>().file.accountId).toBe('checking');

    // A different export of the same layout now resolves with no user input.
    const nextMonth = (
      await upload(
        h.app,
        statementBytes([...SAMPLE, ['18/08/2026', 'COMPRA TIENDA', -20, 4521.78]]),
        'next.xls',
      )
    ).json() as { uploaded: { status: string }[] };

    expect(nextMonth.uploaded[0]!.status).not.toBe('needs_account');
  });

  it('stamps a stable imported_id on every row once the account is known', async () => {
    const first = (await upload(h.app, statementBytes(SAMPLE))).json() as {
      uploaded: { fileId: number }[];
    };
    const fileId = first.uploaded[0]!.fileId;

    await h.app.inject({
      method: 'POST',
      url: `/api/files/${fileId}/account`,
      payload: { accountId: 'checking', remember: false },
    });

    const detail = (await h.app.inject({ url: `/api/files/${fileId}` })).json() as {
      transactions: { importedId: string | null }[];
    };
    const ids = detail.transactions.map((t) => t.importedId);
    expect(ids.every((id) => typeof id === 'string' && id.startsWith('br1_'))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('flags rows that already exist in the budget', async () => {
    h = harness((a) => {
      a.addAccount({ id: 'checking', name: 'Cuenta corriente' });
      a.addTransaction({
        account: 'checking',
        date: '2026-08-17',
        amount: 161740,
        payeeName: 'NOMINA ACME',
        importedPayee: 'NOMINA ACME',
      });
    });

    const res = (await upload(h.app, statementBytes(SAMPLE))).json() as {
      uploaded: { fileId: number }[];
    };
    const fileId = res.uploaded[0]!.fileId;
    await h.app.inject({
      method: 'POST',
      url: `/api/files/${fileId}/account`,
      payload: { accountId: 'checking', remember: false },
    });

    const detail = (await h.app.inject({ url: `/api/files/${fileId}` })).json() as {
      transactions: { amountCents: number; matchState: string }[];
    };
    const salary = detail.transactions.find((t) => t.amountCents === 161740);
    expect(salary?.matchState).toBe('matched');
  });

  it('resolves automatically when the IBAN is in the account note', async () => {
    h = harness((a) => {
      a.addAccount({ id: 'checking', name: 'Cuenta corriente', note: `IBAN ${TEST_IBAN}` });
      a.addAccount({ id: 'card', name: 'Tarjeta' });
    });

    const res = (await upload(h.app, statementBytes(SAMPLE))).json() as {
      uploaded: { status: string }[];
    };
    expect(res.uploaded[0]!.status).toBe('matched');
  });

  it('records a parse failure with a trace instead of throwing', async () => {
    const res = await upload(h.app, statementBytes([['not'], ['a bank export']]), 'junk.xls');
    const body = res.json() as { uploaded: { fileId: number; status: string }[] };
    expect(body.uploaded[0]!.status).toBe('parse_failed');
  });

  it('serves liveness without touching the database', async () => {
    expect((await h.app.inject({ url: '/healthz' })).statusCode).toBe(200);
    expect((await h.app.inject({ url: '/readyz' })).statusCode).toBe(200);
  });
});
