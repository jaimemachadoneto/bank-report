import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeActual } from '../src/actual/fake.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import { SILENT_LOGGER } from '../src/observability/logging.js';
import { BackupService } from '../src/services/backup.js';
import {
  applyPendingRestore,
  inspectCandidate,
  RestoreRefusedError,
} from '../src/services/restore.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';

const open: Db[] = [];
afterEach(() => {
  while (open.length > 0) open.pop()!.close();
});

function database(path: string): Db {
  const db = new BetterSqlite3(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  open.push(db);
  return db;
}

/** A real on-disk app.db, because a restore is entirely about files. */
function harness() {
  const root = mkdtempSync(join(tmpdir(), 'bank-report-restore-'));
  const dataDir = join(root, 'data');
  const backupDir = join(dataDir, 'backups');
  mkdirSync(dataDir, { recursive: true });

  const db = database(join(dataDir, 'app.db'));
  const repo = new Repository(db);
  const actual = new FakeActual();
  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const backups = new BackupService({
    db,
    actualDataDir: null,
    dataDir,
    backupDir,
    keep: 2,
    log: SILENT_LOGGER,
    intervalMs: 0,
    firstRunDelayMs: 0,
  });
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'fatal',
    DATA_DIR: dataDir,
  } as NodeJS.ProcessEnv);

  const app: FastifyInstance = buildApp({
    config,
    repo,
    actual,
    pipeline,
    push: new PushService(repo, actual),
    backups,
  });

  return { app, db, repo, backups, dataDir, backupDir };
}

function multipart(bytes: Buffer, filename: string) {
  const boundary = '----restoretest';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, bytes, tail]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('listing and downloading', () => {
  it('lists newest first and says what is restorable', async () => {
    const { app, backups } = harness();
    await backups.run();

    const body = (await app.inject({ method: 'GET', url: '/api/backups' })).json();
    expect(body.backups).toHaveLength(1);
    expect(body.backups[0].kind).toBe('database');
    expect(body.backups[0].restorable).toBe(true);
    expect(body.pending).toBeNull();
    expect(body.current.schemaVersion).toBeGreaterThan(0);
  });

  it('downloads a backup as bytes that open as SQLite', async () => {
    const { app, backups } = harness();
    const result = await backups.run();
    const name = result.db.path.split('/').pop()!;

    const response = await app.inject({ method: 'GET', url: `/api/backups/${name}` });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe(`attachment; filename="${name}"`);
    expect(response.rawPayload.subarray(0, 15).toString()).toBe('SQLite format 3');
  });

  // The name is joined onto a path, so it is treated as hostile input.
  it.each([
    ['traversal', '..%2f..%2fetc%2fpasswd'],
    ['a name we never generate', 'evil.db'],
    ['a backup that is not there', 'app-20200101T000000Z.db'],
  ])('refuses to download %s', async (_name, candidate) => {
    const { app } = harness();
    const response = await app.inject({ method: 'GET', url: `/api/backups/${candidate}` });
    expect(response.statusCode).toBe(404);
  });

  it('takes a backup on demand', async () => {
    const { app, backupDir } = harness();
    const response = await app.inject({ method: 'POST', url: '/api/backups' });

    expect(response.statusCode).toBe(200);
    expect(readdirSync(backupDir).filter((n) => n.startsWith('app-'))).toHaveLength(1);
  });
});

describe('validating a candidate', () => {
  it('rejects a file that is not SQLite at all', async () => {
    const { app } = harness();
    const response = await app.inject({
      method: 'POST',
      url: '/api/backups/upload',
      ...multipart(Buffer.from('this is not a database'), 'notes.txt'),
    });

    expect(response.statusCode).toBe(415);
    expect(response.json().code).toBe('not_a_database');
  });

  it('rejects a valid SQLite file that is not ours', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bank-report-foreign-'));
    const foreign = new BetterSqlite3(join(root, 'other.db'));
    foreign.exec('CREATE TABLE cats (name TEXT)');
    foreign.close();

    const { app } = harness();
    const response = await app.inject({
      method: 'POST',
      url: '/api/backups/upload',
      ...multipart(readFileSync(join(root, 'other.db')), 'other.db'),
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().code).toBe('wrong_schema');
  });

  it('rejects a database carrying a migration this build does not ship', () => {
    const root = mkdtempSync(join(tmpdir(), 'bank-report-future-'));
    const future = database(join(root, 'future.db'));
    future
      .prepare('INSERT INTO migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)')
      .run(999, '999_from_the_future.sql', 'deadbeef', new Date().toISOString());
    future.close();

    expect(() => inspectCandidate(join(root, 'future.db'))).toThrow(RestoreRefusedError);
  });

  it('leaves nothing staged when a candidate is rejected', async () => {
    const { app, dataDir } = harness();
    await app.inject({
      method: 'POST',
      url: '/api/backups/upload',
      ...multipart(Buffer.from('rubbish'), 'x.db'),
    });

    expect(existsSync(join(dataDir, 'restore-pending.db'))).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/api/backups' })).json().pending).toBeNull();
  });
});

describe('staging and applying', () => {
  /** A backup taken before a change, so restoring it is observably a rollback. */
  async function backupThenDiverge(h: ReturnType<typeof harness>) {
    h.db.exec("INSERT INTO accounts (id, name) VALUES ('a1', 'Before')");
    const result = await h.backups.run();
    h.db.exec("INSERT INTO accounts (id, name) VALUES ('a2', 'After')");
    return result.db.path.split('/').pop()!;
  }

  it('stages an existing backup without touching the live database', async () => {
    const h = harness();
    const name = await backupThenDiverge(h);

    const response = await h.app.inject({
      method: 'POST',
      url: '/api/backups/restore',
      payload: { name },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().pending.status).toBe('staged');
    expect(response.json().pending.source).toBe(name);
    // Still two accounts: staging changed nothing.
    expect(h.db.prepare('SELECT count(*) c FROM accounts').get()).toEqual({ c: 2 });
    // And the backup survives being staged.
    expect(existsSync(join(h.backupDir, name))).toBe(true);
  });

  // The whole safety argument: an unrelated restart must not restore anything.
  it('does not apply a merely staged restore at boot', async () => {
    const h = harness();
    const name = await backupThenDiverge(h);
    await h.app.inject({ method: 'POST', url: '/api/backups/restore', payload: { name } });
    h.db.close();

    const applied = await applyPendingRestore(h.dataDir, h.backupDir, SILENT_LOGGER);

    expect(applied).toBeNull();
    expect(existsSync(join(h.dataDir, 'restore-pending.db'))).toBe(true);
    const after = database(join(h.dataDir, 'app.db'));
    expect(after.prepare('SELECT count(*) c FROM accounts').get()).toEqual({ c: 2 });
  });

  it('applies a confirmed restore at boot and keeps what it replaced', async () => {
    const h = harness();
    const name = await backupThenDiverge(h);
    await h.app.inject({ method: 'POST', url: '/api/backups/restore', payload: { name } });
    await h.app.inject({ method: 'POST', url: '/api/backups/restore/confirm' });
    h.db.close();

    const applied = await applyPendingRestore(h.dataDir, h.backupDir, SILENT_LOGGER);

    expect(applied).not.toBeNull();
    expect(applied!.replacedAs).toMatch(/^replaced-/);

    const after = database(join(h.dataDir, 'app.db'));
    expect(after.prepare('SELECT name FROM accounts').all()).toEqual([{ name: 'Before' }]);

    // The database that was replaced is still there to go back to.
    const replaced = new BetterSqlite3(join(h.backupDir, applied!.replacedAs!), { readonly: true });
    open.push(replaced);
    expect(replaced.prepare('SELECT count(*) c FROM accounts').get()).toEqual({ c: 2 });

    // And the marker is gone, so the next boot is an ordinary one.
    expect(existsSync(join(h.dataDir, 'restore-pending.json'))).toBe(false);
    expect(await applyPendingRestore(h.dataDir, h.backupDir, SILENT_LOGGER)).toBeNull();
  });

  it('deletes a stale WAL, which would otherwise be replayed into the restored file', async () => {
    const h = harness();
    const name = await backupThenDiverge(h);
    await h.app.inject({ method: 'POST', url: '/api/backups/restore', payload: { name } });
    await h.app.inject({ method: 'POST', url: '/api/backups/restore/confirm' });
    // Leave a WAL behind exactly as a killed process would.
    writeFileSync(join(h.dataDir, 'app.db-wal'), 'stale');
    h.db.close();

    await applyPendingRestore(h.dataDir, h.backupDir, SILENT_LOGGER);

    expect(existsSync(join(h.dataDir, 'app.db-wal'))).toBe(false);
  });

  it('cancels a staged restore', async () => {
    const h = harness();
    const name = await backupThenDiverge(h);
    await h.app.inject({ method: 'POST', url: '/api/backups/restore', payload: { name } });

    const response = await h.app.inject({ method: 'DELETE', url: '/api/backups/restore' });

    expect(response.json()).toEqual({ cancelled: true });
    expect(existsSync(join(h.dataDir, 'restore-pending.db'))).toBe(false);
  });

  it('refuses to confirm when nothing is staged', async () => {
    const { app } = harness();
    const response = await app.inject({ method: 'POST', url: '/api/backups/restore/confirm' });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('none_staged');
  });

  it('round-trips an uploaded database', async () => {
    const h = harness();
    const name = await backupThenDiverge(h);
    const bytes = readFileSync(join(h.backupDir, name));

    const response = await h.app.inject({
      method: 'POST',
      url: '/api/backups/upload',
      ...multipart(bytes, 'from-my-laptop.db'),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().pending.source).toBe('upload: from-my-laptop.db');
    expect(response.json().pending.summary.schemaVersion).toBeGreaterThan(0);
  });

  it('will not restore the Actual cache archive', async () => {
    const h = harness();
    const { app } = h;
    // Name-shaped like an archive, which the service refuses on principle.
    const response = await app.inject({
      method: 'POST',
      url: '/api/backups/restore',
      payload: { name: 'actual-20260101T000000Z.tar' },
    });

    expect(response.statusCode).toBe(404);
  });
});
