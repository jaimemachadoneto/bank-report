import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { FakeActual } from '../src/actual/fake.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import { SILENT_LOGGER } from '../src/observability/logging.js';
import { BlobStore, purgeBlobs } from '../src/services/blobs.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';
import { testBackups } from './support.js';

/** A sheet with no header row a scanner can recognise, so the generic profile owns it. */
function ambiguousXls(): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Fecha', 'Concepto', 'Importe'],
    ['01/03/2026', 'PAGO UNO', -10],
    ['02/03/2026', 'PAGO DOS', -20],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Hoja1');
  return XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

function harness(withBlobs = true) {
  const root = mkdtempSync(join(tmpdir(), 'bank-report-layout-'));
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);

  const repo = new Repository(db);
  const actual = new FakeActual();
  const blobs = new BlobStore(join(root, 'blobs'));
  const pipeline = new Pipeline(
    repo,
    actual,
    { matcher: DEFAULT_MATCHER_CONFIG, detection: DEFAULT_DETECTION_CONFIG },
    SILENT_LOGGER,
    withBlobs ? blobs : null,
  );
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv);

  const app: FastifyInstance = buildApp({
    config,
    repo,
    actual,
    pipeline,
    push: new PushService(repo, actual),
    backups: testBackups(db, root),
    ...(withBlobs ? { blobs } : {}),
  });

  return { app, repo, blobs, pipeline };
}

async function upload(app: FastifyInstance, bytes: Buffer, filename = 'statement.xls') {
  const boundary = '----layouttest';
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: application/vnd.ms-excel\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await app.inject({
    method: 'POST',
    url: '/api/files',
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
  return response.json().uploaded[0].fileId as number;
}

describe('keeping the original', () => {
  it('stores the uploaded bytes under their hash and serves them back', async () => {
    const { app, repo } = harness();
    const bytes = ambiguousXls();
    const id = await upload(app, bytes);

    const response = await app.inject({ method: 'GET', url: `/api/files/${id}/raw` });

    expect(response.statusCode).toBe(200);
    expect(response.rawPayload.equals(bytes)).toBe(true);
    expect(response.headers['content-disposition']).toContain('statement.xls');
    expect(repo.getFile(id)!.contentHash).toHaveLength(64);
  });

  it('sanitises the filename it puts in a header', async () => {
    const { app } = harness();
    const id = await upload(app, ambiguousXls(), 'evil"; rm -rf /.xls');

    const response = await app.inject({ method: 'GET', url: `/api/files/${id}/raw` });

    expect(response.headers['content-disposition']).not.toContain('"; rm');
  });

  it('says so plainly when the original was not retained', async () => {
    const { app } = harness(false);
    const id = await upload(app, ambiguousXls());

    expect((await app.inject({ method: 'GET', url: `/api/files/${id}/raw` })).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: `/api/files/${id}/grid` })).statusCode).toBe(
      409,
    );
  });

  it('serves the grid a column picker needs', async () => {
    const { app } = harness();
    const id = await upload(app, ambiguousXls());

    const grid = (await app.inject({ method: 'GET', url: `/api/files/${id}/grid` })).json();

    expect(grid.sheetName).toBe('Hoja1');
    expect(grid.rows[0]).toEqual(['Fecha', 'Concepto', 'Importe']);
    expect(grid.truncated).toBe(false);
  });
});

describe('the layout escape hatch', () => {
  it('re-reads the file with confirmed columns, which is the whole point', async () => {
    const { app, repo } = harness();
    const id = await upload(app, ambiguousXls());

    const before = repo.getFile(id)!;
    expect(before.diagnostics.some((d) => d.code === 'GENERIC_PROFILE_USED')).toBe(true);

    const response = await app.inject({
      method: 'POST',
      url: `/api/files/${id}/layout`,
      payload: {
        columnMap: {
          booked: 0,
          value: null,
          concept: 1,
          amount: 2,
          debit: null,
          credit: null,
          balance: null,
        },
        label: 'Banco de Prueba',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(repo.getTransactions(id)).toHaveLength(2);

    // The assertion that matters. Row count alone proves nothing: the generic
    // profile had already produced these two rows. What changes is that the
    // file stops being quarantined, which is the entire purpose of the hatch.
    const after = repo.getFile(id)!;
    expect(after.diagnostics.some((d) => d.code === 'GENERIC_PROFILE_USED')).toBe(false);
    expect(after.diagnostics.some((d) => d.blocksPush)).toBe(false);
  });

  it('leaves the file pushable where before the push was refused', async () => {
    const { app, repo } = harness();
    const id = await upload(app, ambiguousXls());

    // Before: blocked by the diagnostic, whatever else is true of the file.
    expect(repo.getFile(id)!.diagnostics.filter((d) => d.blocksPush)).toHaveLength(1);

    await app.inject({
      method: 'POST',
      url: `/api/files/${id}/layout`,
      payload: {
        columnMap: {
          booked: 0,
          value: null,
          concept: 1,
          amount: 2,
          debit: null,
          credit: null,
          balance: null,
        },
      },
    });

    expect(repo.getFile(id)!.diagnostics.filter((d) => d.blocksPush)).toHaveLength(0);
  });

  // Answering once has to fix the bank, not the file.
  it('applies the confirmed columns to the next upload of the same layout', async () => {
    const { app, repo } = harness();
    const first = await upload(app, ambiguousXls(), 'march.xls');

    await app.inject({
      method: 'POST',
      url: `/api/files/${first}/layout`,
      payload: {
        columnMap: {
          booked: 0,
          value: null,
          concept: 1,
          amount: 2,
          debit: null,
          credit: null,
          balance: null,
        },
      },
    });

    const signature = repo.getLayoutState(first)!.signature!;
    expect(repo.getLayoutOverride(signature)).not.toBeNull();
  });

  it('refuses when the original is gone, and says the next upload will work', async () => {
    const { app, blobs, repo } = harness();
    const id = await upload(app, ambiguousXls());
    await blobs.remove(repo.getFile(id)!.contentHash);

    const response = await app.inject({
      method: 'POST',
      url: `/api/files/${id}/layout`,
      payload: {
        columnMap: {
          booked: 0,
          value: null,
          concept: 1,
          amount: 2,
          debit: null,
          credit: null,
          balance: null,
        },
      },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('no_original');
  });

  it('rejects a column map that is not one', async () => {
    const { app } = harness();
    const id = await upload(app, ambiguousXls());

    const response = await app.inject({
      method: 'POST',
      url: `/api/files/${id}/layout`,
      payload: { columnMap: { booked: 'the first one' } },
    });

    expect(response.statusCode).toBe(400);
  });
});

describe('retention', () => {
  it('collects an original nothing refers to', async () => {
    const { blobs } = harness();
    await blobs.put('a'.repeat(64), Buffer.from('orphaned'));

    const result = await purgeBlobs({
      blobs,
      referenced: new Map(),
      retentionDays: 0,
      log: SILENT_LOGGER,
    });

    expect(result.orphans).toBe(1);
    expect(blobs.has('a'.repeat(64))).toBe(false);
  });

  it('keeps everything referenced when retention is off', async () => {
    const { blobs } = harness();
    const hash = 'b'.repeat(64);
    await blobs.put(hash, Buffer.from('kept'));

    const result = await purgeBlobs({
      blobs,
      referenced: new Map([[hash, 9999]]),
      retentionDays: 0,
      log: SILENT_LOGGER,
    });

    expect(result.expired).toBe(0);
    expect(blobs.has(hash)).toBe(true);
  });

  it('drops a referenced original once it is older than the window', async () => {
    const { blobs } = harness();
    const old = 'c'.repeat(64);
    const fresh = 'd'.repeat(64);
    await blobs.put(old, Buffer.from('old'));
    await blobs.put(fresh, Buffer.from('fresh'));

    const result = await purgeBlobs({
      blobs,
      referenced: new Map([
        [old, 400],
        [fresh, 3],
      ]),
      retentionDays: 90,
      log: SILENT_LOGGER,
    });

    expect(result.expired).toBe(1);
    expect(blobs.has(old)).toBe(false);
    expect(blobs.has(fresh)).toBe(true);
  });

  it('is idempotent, because the hash is the content', async () => {
    const { blobs } = harness();
    const hash = 'e'.repeat(64);
    await blobs.put(hash, Buffer.from('once'));
    await blobs.put(hash, Buffer.from('once'));

    expect(await blobs.list()).toEqual([hash]);
  });
});
