import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { create as createTar } from 'tar';
import type { Db } from '../db/index.js';
import { newCorrelationId, runWithCorrelationId, type Logger } from '../observability/logging.js';
import { purgeBlobs, type BlobStore } from './blobs.js';
import {
  cancelPending,
  confirmPending,
  readPending,
  RestoreRefusedError,
  stageCandidate,
  type PendingRestore,
} from './restore.js';

export interface BackupOptions {
  readonly db: Db;
  /** The local Actual budget cache. Absent when running on the in-memory port. */
  readonly actualDataDir: string | null;
  readonly backupDir: string;
  /** How many of each artefact to keep. Older ones are deleted after a success. */
  readonly keep: number;
  /**
   * Runs the copy with no Actual call of ours in flight. Supplied by the
   * gateway; absent means there is nothing writing the cache anyway.
   */
  readonly quiesce?: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly log: Logger;
  /** A seam for the retention tests, which need runs a day apart in one second. */
  readonly now?: () => Date;
}

export interface BackupArtifact {
  readonly path: string;
  readonly bytes: number;
}

export interface BackupResult {
  readonly db: BackupArtifact;
  readonly actual: BackupArtifact | null;
  readonly pruned: readonly string[];
}

const DB_PREFIX = 'app-';
const ACTUAL_PREFIX = 'actual-';
/** Written by a restore, not by a backup run, so the pruner leaves it alone. */
export const REPLACED_PREFIX = 'replaced-';

export type BackupKind = 'database' | 'actual-cache' | 'replaced';

export interface BackupListing {
  readonly name: string;
  readonly kind: BackupKind;
  readonly bytes: number;
  readonly modified: string;
  /** Only a database copy can be restored; the cache archive is unpacked by hand. */
  readonly restorable: boolean;
}

/**
 * Names are generated, but they are also about to be joined onto a path from an
 * HTTP parameter. Anything that is not one of ours is not a backup.
 */
const NAME = new RegExp(
  `^(?:${DB_PREFIX}|${ACTUAL_PREFIX}|${REPLACED_PREFIX})[0-9TZ-]{1,32}\\.(?:db|tar)$`,
);

export function isBackupName(name: string): boolean {
  return NAME.test(name);
}

function kindOf(name: string): BackupKind {
  if (name.startsWith(REPLACED_PREFIX)) return 'replaced';
  return name.startsWith(ACTUAL_PREFIX) ? 'actual-cache' : 'database';
}

/** Newest first, because that is the one anybody is looking for. */
export async function listBackups(backupDir: string): Promise<readonly BackupListing[]> {
  let names: string[];
  try {
    names = await readdir(backupDir);
  } catch {
    return []; // No backup has run yet. Not an error.
  }

  const listings: BackupListing[] = [];
  for (const name of names.filter(isBackupName)) {
    const info = await stat(join(backupDir, name));
    const kind = kindOf(name);
    listings.push({
      name,
      kind,
      bytes: info.size,
      modified: info.mtime.toISOString(),
      restorable: kind !== 'actual-cache',
    });
  }

  // By mtime, not by name: a same-second collision is disambiguated with a
  // "-2" suffix, and "-" sorts before "." — so the newer file has the
  // lexicographically smaller name. Age is a property of the file.
  return listings.sort((a, b) => b.modified.localeCompare(a.modified));
}

/**
 * Two artefacts, for two different failures.
 *
 * `app.db` is the only irreplaceable state this app holds — the ingestion
 * history, the learned account identities, the push ledger. `VACUUM INTO` is
 * what makes the copy worth having: it takes a read lock and writes a single
 * compacted file, so the result is consistent, where the live database is three
 * files mid-WAL that a volume snapshot can easily catch torn.
 *
 * That is also why this runs *alongside* the cluster's volume backups rather
 * than instead of them. Backups written here sit on the same volume as the data
 * and protect against nothing that destroys the volume. What they do is give
 * volsync something consistent to capture.
 */
export async function runBackup(options: BackupOptions): Promise<BackupResult> {
  const { backupDir, log } = options;
  await mkdir(backupDir, { recursive: true });

  const stamp = timestamp(options.now?.() ?? new Date());
  const db = await backupDatabase(options, stamp);
  const actual = await backupActualCache(options, stamp);

  // Pruning only after both copies land, so a run that fails halfway cannot
  // delete the last good backup on its way out.
  const pruned = [
    ...(await prune(backupDir, DB_PREFIX, options.keep)),
    ...(await prune(backupDir, ACTUAL_PREFIX, options.keep)),
  ];

  log.info(
    { db: db.path, dbBytes: db.bytes, actual: actual?.path ?? null, pruned: pruned.length },
    'backup written',
  );
  return { db, actual, pruned };
}

async function backupDatabase(options: BackupOptions, stamp: string): Promise<BackupArtifact> {
  const path = await freeName(options.backupDir, DB_PREFIX, stamp, 'db');
  // VACUUM INTO refuses to overwrite, so a crashed previous run must not leave
  // the name taken. The temporary name also keeps a half-written file from
  // looking like a backup to the pruner.
  const temp = `${path}.partial`;
  await rm(temp, { force: true });

  options.db.prepare('VACUUM INTO ?').run(temp);
  await rename(temp, path);

  return { path, bytes: (await stat(path)).size };
}

async function backupActualCache(
  options: BackupOptions,
  stamp: string,
): Promise<BackupArtifact | null> {
  const { actualDataDir } = options;
  if (actualDataDir === null || !existsSync(actualDataDir)) return null;

  const path = await freeName(options.backupDir, ACTUAL_PREFIX, stamp, 'tar');
  const temp = `${path}.partial`;
  await rm(temp, { force: true });

  // Deliberately not gzipped. These files exist to be picked up by the hourly
  // volsync snapshot, and kopia chunks by content and compresses with zstd on
  // its own: a gzip stream changes wholesale on any input change, so every
  // archive would land in the repository as a new full-size blob instead of a
  // delta against yesterday's.
  const write = async () => {
    await createTar({ gzip: false, file: temp, cwd: actualDataDir }, await topLevel(actualDataDir));
  };

  try {
    await (options.quiesce ? options.quiesce(write) : write());
  } catch (error) {
    // A failed cache copy must not cost us the database copy, which is the one
    // that matters: the budget itself can be re-downloaded from Actual.
    await rm(temp, { force: true });
    options.log.warn(
      { actualDataDir, error: String(error) },
      'could not archive the Actual cache; the database backup still went through',
    );
    return null;
  }

  await rename(temp, path);
  return { path, bytes: (await stat(path)).size };
}

/**
 * The stamp is per-second, and "back up now" twice in one second is one click
 * away. Without this the second run renames over the first and a backup the
 * user just took disappears.
 */
async function freeName(
  dir: string,
  prefix: string,
  stamp: string,
  extension: string,
): Promise<string> {
  for (let suffix = 1; ; suffix++) {
    const path = join(dir, `${prefix}${stamp}${suffix === 1 ? '' : `-${suffix}`}.${extension}`);
    if (!existsSync(path)) return path;
  }
}

/** tar's own recursion, given the directory's entries rather than '.', keeps paths relative. */
async function topLevel(dir: string): Promise<string[]> {
  return (await readdir(dir)).sort();
}

/**
 * Keeps the newest `keep` by modification time. Not by name — a same-second
 * collision gets a "-2" suffix, and "-" sorts before ".", so name order would
 * delete the newer of the two first. `.partial` files are ignored here and
 * cleaned up by the run that reuses the name.
 */
async function prune(dir: string, prefix: string, keep: number): Promise<string[]> {
  const names = (await readdir(dir)).filter(
    (name) => name.startsWith(prefix) && !name.endsWith('.partial'),
  );

  const dated = await Promise.all(
    names.map(async (name) => ({ name, at: (await stat(join(dir, name))).mtimeMs })),
  );
  dated.sort((a, b) => a.at - b.at);

  const doomed = dated.slice(0, Math.max(0, dated.length - keep)).map((e) => e.name);
  for (const name of doomed) await rm(join(dir, name), { force: true });
  return doomed;
}

/** Sorts lexicographically in the same order it sorts chronologically. */
function timestamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
}

export interface BackupScheduleOptions extends BackupOptions {
  /** Housekeeping that should follow a successful backup, never precede one. */
  readonly onBackupComplete?: () => Promise<void>;
  readonly intervalMs: number;
  /**
   * The first run happens soon after boot rather than a full interval later, so
   * a deploy that broke the backup path says so today instead of tomorrow.
   */
  readonly firstRunDelayMs: number;
}

/** Returns a stop function; the timers are unref'd so they never hold the process open. */
export function scheduleBackups(options: BackupScheduleOptions): () => void {
  const { intervalMs, firstRunDelayMs, log } = options;

  const once = () =>
    void runWithCorrelationId(newCorrelationId('backup'), async () => {
      try {
        await runBackup(options);
        await options.onBackupComplete?.();
      } catch (error: unknown) {
        log.error({ error: String(error) }, 'backup failed');
      }
    });

  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    once();
    interval = setInterval(once, intervalMs);
    interval.unref();
  }, firstRunDelayMs);
  first.unref();

  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}

export interface BackupServiceOptions extends BackupScheduleOptions {
  /** Where a staged restore and the live database live. */
  readonly dataDir: string;
  /**
   * Collected on the same schedule as the backup, because both are periodic
   * housekeeping over the same volume and a second timer would earn nothing.
   */
  readonly blobs?: BlobStore;
  readonly referencedBlobs?: () => ReadonlyMap<string, number>;
  readonly blobRetentionDays?: number;
}

/**
 * The backup and restore surface the HTTP layer talks to, so no route has to
 * know a path. Everything it can do is either read-only or staged: nothing here
 * replaces the running database, by construction.
 */
export class BackupService {
  private stop: (() => void) | null = null;

  constructor(private readonly options: BackupServiceOptions) {}

  /** No-op when the interval is 0, so callers need no conditional. */
  start(): void {
    if (this.options.intervalMs <= 0 || this.stop !== null) return;
    this.stop = scheduleBackups(this.options);
  }

  shutdown(): void {
    this.stop?.();
    this.stop = null;
  }

  list(): Promise<readonly BackupListing[]> {
    return listBackups(this.options.backupDir);
  }

  run(): Promise<BackupResult> {
    return runBackup(this.options);
  }

  /**
   * Deliberately after the backup rather than before: the backup that just ran
   * is the last chance to have captured an original this is about to delete.
   */
  async purge(): Promise<void> {
    const { blobs, referencedBlobs, blobRetentionDays, log } = this.options;
    if (!blobs || !referencedBlobs) return;

    await purgeBlobs({
      blobs,
      referenced: referencedBlobs(),
      retentionDays: blobRetentionDays ?? 0,
      log,
    });
  }

  /** Rejects anything that is not a name this service generated. */
  resolve(name: string): string {
    if (!isBackupName(name)) {
      throw new RestoreRefusedError('not_found', `no backup named ${name}`);
    }
    const path = join(this.options.backupDir, name);
    if (!existsSync(path)) {
      throw new RestoreRefusedError('not_found', `no backup named ${name}`);
    }
    return path;
  }

  pending(): Promise<PendingRestore | null> {
    return readPending(this.options.dataDir);
  }

  cancel(): Promise<boolean> {
    return cancelPending(this.options.dataDir, this.options.log);
  }

  confirm(): Promise<PendingRestore> {
    return confirmPending(this.options.dataDir, this.options.log);
  }

  /** An uploaded file, already written to a temporary path by the route. */
  stageUpload(temporaryPath: string, filename: string): Promise<PendingRestore> {
    return stageCandidate(temporaryPath, {
      dataDir: this.options.dataDir,
      source: `upload: ${filename}`,
      log: this.options.log,
    });
  }

  /**
   * Staging an existing backup copies it rather than moving it: the backup has
   * to survive being staged, cancelled, and staged again.
   */
  async stageExisting(name: string): Promise<PendingRestore> {
    const source = this.resolve(name);
    if (name.startsWith(ACTUAL_PREFIX)) {
      throw new RestoreRefusedError(
        'wrong_schema',
        'that is the Actual cache archive, not a database. Deleting /data/actual re-downloads the budget instead.',
      );
    }

    const temporary = join(this.options.dataDir, 'restore-staging.tmp');
    await rm(temporary, { force: true });
    await copyFile(source, temporary);
    return stageCandidate(temporary, {
      dataDir: this.options.dataDir,
      source: name,
      log: this.options.log,
    });
  }
}
