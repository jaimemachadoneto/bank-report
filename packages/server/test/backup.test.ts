import { mkdtempSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { list as listTar } from 'tar';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { SILENT_LOGGER, type Logger } from '../src/observability/logging.js';
import { runBackup, type BackupOptions } from '../src/services/backup.js';

const open: Db[] = [];

afterEach(() => {
  while (open.length > 0) open.pop()!.close();
});

/** On disk, not :memory: — VACUUM INTO of an in-memory database proves nothing. */
function database(dir: string): Db {
  const db = new BetterSqlite3(join(dir, 'app.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  open.push(db);
  return db;
}

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'bank-report-backup-'));
  return { root, backupDir: join(root, 'backups') };
}

function options(overrides: Partial<BackupOptions> = {}): BackupOptions {
  const { root, backupDir } = workspace();
  return {
    db: database(root),
    actualDataDir: null,
    backupDir,
    keep: 3,
    log: SILENT_LOGGER,
    ...overrides,
  };
}

describe('runBackup', () => {
  it('writes a database copy that opens and holds the schema', async () => {
    const base = options();
    base.db.exec("INSERT INTO accounts (id, name) VALUES ('a1', 'Checking')");

    const result = await runBackup(base);

    expect(result.db.bytes).toBeGreaterThan(0);
    const restored = new BetterSqlite3(result.db.path, { readonly: true });
    open.push(restored);
    expect(restored.prepare('SELECT name FROM accounts WHERE id = ?').get('a1')).toEqual({
      name: 'Checking',
    });
  });

  it('leaves no .partial behind, so the pruner only ever sees whole backups', async () => {
    const base = options();
    await runBackup(base);

    expect(readdirSync(base.backupDir).some((n) => n.endsWith('.partial'))).toBe(false);
  });

  it('archives the Actual cache through the quiesce gate', async () => {
    const { root, backupDir } = workspace();
    const actualDataDir = join(root, 'actual');
    mkdirSync(join(actualDataDir, 'budget-1'), { recursive: true });
    writeFileSync(join(actualDataDir, 'budget-1', 'db.sqlite'), 'not really sqlite');

    let quiesced = false;
    const base: BackupOptions = {
      db: database(root),
      actualDataDir,
      backupDir,
      keep: 3,
      log: SILENT_LOGGER,
      quiesce: async (fn) => {
        quiesced = true;
        return fn();
      },
    };

    const result = await runBackup(base);

    expect(quiesced).toBe(true);
    expect(result.actual).not.toBeNull();

    const entries: string[] = [];
    await listTar({ file: result.actual!.path, onReadEntry: (e) => entries.push(e.path) });
    expect(entries).toContain('budget-1/db.sqlite');
  });

  it('skips the archive when there is no cache, rather than failing the run', async () => {
    const result = await runBackup(
      options({ actualDataDir: join(tmpdir(), 'does-not-exist-here') }),
    );
    expect(result.actual).toBeNull();
  });

  // The database copy is the one that cannot be recreated; the budget can be
  // downloaded from Actual again.
  it('still writes the database when the archive throws', async () => {
    const { root, backupDir } = workspace();
    const actualDataDir = join(root, 'actual');
    mkdirSync(actualDataDir, { recursive: true });
    writeFileSync(join(actualDataDir, 'x'), 'x');

    const warnings: string[] = [];
    const log: Logger = { info: () => {}, warn: (_d, m) => warnings.push(m), error: () => {} };

    const result = await runBackup({
      db: database(root),
      actualDataDir,
      backupDir,
      keep: 3,
      log,
      quiesce: () => Promise.reject(new Error('budget busy')),
    });

    expect(result.db.bytes).toBeGreaterThan(0);
    expect(result.actual).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(readdirSync(backupDir).some((n) => n.endsWith('.partial'))).toBe(false);
  });

  // One click away: the stamp is per-second, so two runs can share it.
  it('does not let a second backup in the same second overwrite the first', async () => {
    const base = options({ keep: 5 });
    const at = () => new Date('2026-01-01T00:00:00Z');

    const first = await runBackup({ ...base, now: at });
    const second = await runBackup({ ...base, now: at });

    expect(second.db.path).not.toBe(first.db.path);
    expect(
      readdirSync(base.backupDir)
        .filter((n) => n.startsWith('app-'))
        .sort(),
    ).toEqual(['app-20260101T000000Z-2.db', 'app-20260101T000000Z.db']);
  });

  // "-" sorts before ".", so the collision suffix makes the newer file look
  // older by name. Retention has to go by modification time or it deletes the
  // wrong one.
  it('keeps the newer of two same-second backups', async () => {
    const base = options({ keep: 1 });
    const at = () => new Date('2026-01-01T00:00:00Z');

    await runBackup({ ...base, now: at });
    const second = await runBackup({ ...base, now: at });

    expect(readdirSync(base.backupDir).filter((n) => n.startsWith('app-'))).toEqual([
      second.db.path.split('/').pop(),
    ]);
  });

  it('keeps the newest N and deletes the rest', async () => {
    const base = options({ keep: 2 });

    for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) {
      await runBackup({ ...base, now: () => new Date(`${day}T00:00:00Z`) });
    }

    expect(readdirSync(base.backupDir).filter((n) => n.startsWith('app-'))).toEqual([
      'app-20260102T000000Z.db',
      'app-20260103T000000Z.db',
    ]);
  });

  it('prunes only after both copies land, so a failed run cannot eat the last good one', async () => {
    const base = options({ keep: 1 });
    await runBackup({ ...base, now: () => new Date('2026-01-01T00:00:00Z') });

    // A closed handle is the cheapest way to make VACUUM INTO throw.
    base.db.close();
    await expect(
      runBackup({ ...base, now: () => new Date('2026-01-02T00:00:00Z') }),
    ).rejects.toThrow();

    expect(readdirSync(base.backupDir).filter((n) => n.startsWith('app-'))).toEqual([
      'app-20260101T000000Z.db',
    ]);
  });
});
