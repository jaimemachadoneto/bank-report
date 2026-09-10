import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '../observability/logging.js';

/**
 * The original uploaded bytes, kept content-addressed under their sha256.
 *
 * Two things need this. A generic-layout file is refused a push until someone
 * confirms its columns, and confirming them is worthless unless the file can be
 * parsed again afterwards — `source_files` keeps a hash and a size, not the
 * bytes. And when a fourth bank breaks the parser, the only useful bug report
 * is the file that broke it.
 *
 * Content addressing makes `put` idempotent for free: identical bytes are the
 * same path, so a re-upload writes nothing.
 *
 * This is the most sensitive thing the app stores — a bank statement in full,
 * not the subset we parse out of it. It lives on the same volume as everything
 * else, and `BLOB_RETENTION_DAYS` exists so it does not have to live there
 * forever.
 */
export class BlobStore {
  constructor(private readonly root: string) {}

  /** Two-character shard, so one directory never holds every file ever uploaded. */
  pathFor(contentHash: string): string {
    return join(this.root, contentHash.slice(0, 2), contentHash);
  }

  has(contentHash: string): boolean {
    return existsSync(this.pathFor(contentHash));
  }

  async put(contentHash: string, bytes: Buffer): Promise<void> {
    const path = this.pathFor(contentHash);
    if (existsSync(path)) return;

    await mkdir(join(this.root, contentHash.slice(0, 2)), { recursive: true });
    // Written under a temporary name and renamed, so a crash mid-write cannot
    // leave a truncated file sitting at the address of the whole one.
    const temporary = `${path}.partial`;
    await writeFile(temporary, bytes);
    await rename(temporary, path);
  }

  async get(contentHash: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathFor(contentHash));
    } catch {
      return null;
    }
  }

  async remove(contentHash: string): Promise<boolean> {
    const path = this.pathFor(contentHash);
    if (!existsSync(path)) return false;
    await rm(path, { force: true });
    return true;
  }

  /** Every hash on disk, for reconciling against what the database still refers to. */
  async list(): Promise<readonly string[]> {
    const hashes: string[] = [];
    let shards: string[];
    try {
      shards = await readdir(this.root);
    } catch {
      return [];
    }

    for (const shard of shards) {
      let names: string[];
      try {
        names = await readdir(join(this.root, shard));
      } catch {
        continue;
      }
      for (const name of names) if (!name.endsWith('.partial')) hashes.push(name);
    }
    return hashes;
  }

  async sizeOf(contentHash: string): Promise<number> {
    try {
      return (await stat(this.pathFor(contentHash))).size;
    } catch {
      return 0;
    }
  }
}

export interface PurgeResult {
  readonly orphans: number;
  readonly expired: number;
  readonly bytes: number;
}

/**
 * Two different kinds of unwanted blob.
 *
 * An *orphan* is on disk with no `source_files` row pointing at it — the file
 * row was deleted, or a write survived a crash the database transaction did
 * not. Those are always safe to drop and are not subject to retention.
 *
 * An *expired* blob still has its row, but the row is old enough that
 * `retentionDays` says the original is no longer worth keeping. 0 keeps
 * everything, which is the default: the parser is three banks old and the
 * originals are what make a fourth one debuggable.
 */
export async function purgeBlobs(options: {
  readonly blobs: BlobStore;
  /** Hash → the row's age in days, for every file the database still knows about. */
  readonly referenced: ReadonlyMap<string, number>;
  readonly retentionDays: number;
  readonly log: Logger;
}): Promise<PurgeResult> {
  const { blobs, referenced, retentionDays, log } = options;

  let orphans = 0;
  let expired = 0;
  let bytes = 0;

  for (const hash of await blobs.list()) {
    const ageDays = referenced.get(hash);
    const orphaned = ageDays === undefined;
    const tooOld = !orphaned && retentionDays > 0 && ageDays > retentionDays;
    if (!orphaned && !tooOld) continue;

    bytes += await blobs.sizeOf(hash);
    await blobs.remove(hash);
    if (orphaned) orphans++;
    else expired++;
  }

  if (orphans > 0 || expired > 0) {
    log.info({ orphans, expired, bytes }, 'purged stored originals');
  }
  return { orphans, expired, bytes };
}
