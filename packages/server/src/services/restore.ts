import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { assertMigrationsCompatible } from '../db/migrate.js';
import type { Logger } from '../observability/logging.js';
import { REPLACED_PREFIX } from './backup.js';

/**
 * A restore never touches the database the running process holds open.
 *
 * A candidate is validated and *staged*; confirming it only marks the staging
 * record and stops the process. The swap happens on the next boot, before
 * anything opens SQLite. So the dangerous step is a file rename against a
 * database nobody has a handle on, and an unrelated restart — a node reboot, an
 * OOM kill — can never trigger one, because only `confirmed` is acted upon.
 */
export const PENDING_DB = 'restore-pending.db';
export const PENDING_MARKER = 'restore-pending.json';

export interface CandidateSummary {
  readonly bytes: number;
  readonly files: number;
  readonly transactions: number;
  readonly pushed: number;
  readonly schemaVersion: number;
}

export interface PendingRestore {
  readonly status: 'staged' | 'confirmed';
  readonly source: string;
  readonly stagedAt: string;
  readonly summary: CandidateSummary;
}

export class RestoreRefusedError extends Error {
  constructor(
    readonly code: 'not_a_database' | 'corrupt' | 'wrong_schema' | 'none_staged' | 'not_found',
    message: string,
  ) {
    super(message);
    this.name = 'RestoreRefusedError';
  }
}

/**
 * Everything that can be known about a candidate without applying it, held to
 * exactly the rule boot holds the live database to.
 *
 * Read-only throughout: an uploaded file is never opened writable, so nothing
 * here can migrate, repair or otherwise silently alter what the user sent.
 */
export function inspectCandidate(path: string): CandidateSummary {
  let db: BetterSqlite3.Database;
  try {
    db = new BetterSqlite3(path, { readonly: true, fileMustExist: true });
  } catch {
    throw new RestoreRefusedError('not_a_database', 'that file is not a SQLite database');
  }

  try {
    return read(db);
  } catch (error) {
    if (error instanceof RestoreRefusedError) throw error;
    // SQLite opens lazily, so a file with a wrong header gets this far and
    // fails on the first page it actually has to read.
    throw new RestoreRefusedError(
      'not_a_database',
      `that file is not a SQLite database: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    db.close();
  }
}

function read(db: BetterSqlite3.Database): CandidateSummary {
  {
    const integrity = db.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new RestoreRefusedError(
        'corrupt',
        `SQLite reports the file is damaged: ${String(integrity)}`,
      );
    }

    // A valid SQLite file that is not one of ours fails here rather than at the
    // swap, which would leave the app unable to boot.
    const required = ['migrations', 'source_files', 'transactions', 'push_runs'];
    const present = new Set(
      (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
          name: string;
        }[]
      ).map((r) => r.name),
    );
    const missing = required.filter((name) => !present.has(name));
    if (missing.length > 0) {
      throw new RestoreRefusedError(
        'wrong_schema',
        `not a bank-report database: no ${missing.join(', ')} table`,
      );
    }

    try {
      assertMigrationsCompatible(db);
    } catch (error) {
      throw new RestoreRefusedError(
        'wrong_schema',
        String(error instanceof Error ? error.message : error),
      );
    }

    const count = (sql: string): number => (db.prepare(sql).get() as { c: number }).c;

    return {
      bytes: 0, // filled in by the caller, which has already stat'd the file
      files: count('SELECT count(*) c FROM source_files'),
      transactions: count('SELECT count(*) c FROM transactions'),
      pushed: count("SELECT count(*) c FROM transactions WHERE push_state = 'pushed'"),
      schemaVersion: db.pragma('user_version', { simple: true }) as number,
    };
  }
}

export interface StageOptions {
  readonly dataDir: string;
  readonly source: string;
  readonly log: Logger;
}

/** Moves an already-written temporary file into staging, or rejects it. */
export async function stageCandidate(
  temporaryPath: string,
  options: StageOptions,
): Promise<PendingRestore> {
  const { dataDir, source, log } = options;

  let summary: CandidateSummary;
  try {
    summary = { ...inspectCandidate(temporaryPath), bytes: (await stat(temporaryPath)).size };
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }

  await mkdir(dataDir, { recursive: true });
  await rename(temporaryPath, join(dataDir, PENDING_DB));

  const pending: PendingRestore = {
    status: 'staged',
    source,
    stagedAt: new Date().toISOString(),
    summary,
  };
  await writeMarker(dataDir, pending);

  log.warn({ source, ...summary }, 'a restore is staged and waiting for confirmation');
  return pending;
}

export async function readPending(dataDir: string): Promise<PendingRestore | null> {
  try {
    const raw = await readFile(join(dataDir, PENDING_MARKER), 'utf8');
    return JSON.parse(raw) as PendingRestore;
  } catch {
    return null;
  }
}

export async function cancelPending(dataDir: string, log: Logger): Promise<boolean> {
  const pending = await readPending(dataDir);
  if (!pending) return false;

  await rm(join(dataDir, PENDING_DB), { force: true });
  await rm(join(dataDir, PENDING_MARKER), { force: true });
  log.info({ source: pending.source }, 'staged restore cancelled');
  return true;
}

/**
 * Marks the staged restore to be applied by the next boot. Does not restart
 * anything itself — the caller decides how this process ends, because a test
 * must not take the runner down with it.
 */
export async function confirmPending(dataDir: string, log: Logger): Promise<PendingRestore> {
  const pending = await readPending(dataDir);
  if (!pending || !existsSync(join(dataDir, PENDING_DB))) {
    throw new RestoreRefusedError('none_staged', 'no restore is staged');
  }

  const confirmed: PendingRestore = { ...pending, status: 'confirmed' };
  await writeMarker(dataDir, confirmed);
  log.warn({ source: pending.source }, 'restore confirmed: restarting to apply it');
  return confirmed;
}

export interface AppliedRestore {
  readonly source: string;
  readonly replacedAs: string | null;
  readonly summary: CandidateSummary;
}

/**
 * Called at boot, before the database is opened, and the only place a restore
 * is ever applied.
 *
 * Every step is safe to repeat, because a process that dies halfway through one
 * of these renames will run it again on the way back up: the marker is removed
 * last, and the outgoing database is moved rather than deleted.
 */
export async function applyPendingRestore(
  dataDir: string,
  backupDir: string,
  log: Logger,
): Promise<AppliedRestore | null> {
  const pending = await readPending(dataDir);
  if (!pending) return null;

  if (pending.status !== 'confirmed') {
    // Staged but never confirmed. A restart for any other reason must leave it
    // exactly where it is rather than treating it as an instruction.
    log.info({ source: pending.source }, 'a staged restore is waiting; not applying it unasked');
    return null;
  }

  const candidate = join(dataDir, PENDING_DB);
  const live = join(dataDir, 'app.db');

  if (!existsSync(candidate)) {
    // Applied already, and we died before clearing the marker.
    await rm(join(dataDir, PENDING_MARKER), { force: true });
    log.warn({ source: pending.source }, 'restore marker had no candidate; cleared it');
    return null;
  }

  // The outgoing database is kept, not deleted. A restore is the one operation
  // here that can lose data, so it must itself be undoable.
  let replacedAs: string | null = null;
  if (existsSync(live)) {
    await mkdir(backupDir, { recursive: true });
    replacedAs = `${REPLACED_PREFIX}${new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z')}.db`;
    await rename(live, join(backupDir, replacedAs));
  }

  // A WAL belonging to the database we just moved aside would be replayed into
  // the one we are about to put in its place. That is corruption, not recovery.
  await rm(`${live}-wal`, { force: true });
  await rm(`${live}-shm`, { force: true });

  await rename(candidate, live);
  await rm(join(dataDir, PENDING_MARKER), { force: true });

  log.warn(
    { source: pending.source, replacedAs, ...pending.summary },
    'restored the database from a backup',
  );
  return { source: pending.source, replacedAs, summary: pending.summary };
}

async function writeMarker(dataDir: string, pending: PendingRestore): Promise<void> {
  await writeFile(join(dataDir, PENDING_MARKER), JSON.stringify(pending, null, 2), 'utf8');
}
