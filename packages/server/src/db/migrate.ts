import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

function loadMigrations(dir = MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => {
      const version = Number(name.split('_')[0]);
      if (!Number.isInteger(version)) throw new Error(`migration ${name} has no numeric prefix`);
      const sql = readFileSync(join(dir, name), 'utf8');
      return {
        version,
        name,
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
      };
    });
}

/**
 * The rule boot enforces, on its own so a candidate database can be held to it
 * *before* it is swapped in. A database behind this build is fine — the
 * migrations it is missing get applied. Ahead of it, or carrying an edited
 * migration, is not.
 *
 * Throws with the reason rather than returning a boolean: the reason is the
 * useful part, both in a crash log and in the UI.
 */
export function assertMigrationsCompatible(db: Database.Database, dir?: string): void {
  const migrations = loadMigrations(dir);
  const applied = db.prepare('SELECT version, name, checksum FROM migrations').all() as {
    version: number;
    name: string;
    checksum: string;
  }[];

  for (const row of applied) {
    const known = migrations.find((m) => m.version === row.version);
    if (!known) {
      throw new Error(
        `Database has migration ${row.version} (${row.name}) that this build does not ship. Refusing to start.`,
      );
    }
    if (known.checksum !== row.checksum) {
      throw new Error(
        `Migration ${known.name} changed after it was applied. Forward-only migrations must never be edited. Refusing to start.`,
      );
    }
  }
}

/**
 * Forward-only, keyed on PRAGMA user_version, each migration applied in one
 * transaction alongside a migrations row with a checksum. Boot verifies the
 * checksums of applied files and refuses to start on a mismatch.
 */
export function migrate(db: Database.Database, dir?: string): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      version     INTEGER PRIMARY KEY,
      name        TEXT NOT NULL,
      checksum    TEXT NOT NULL,
      applied_at  TEXT NOT NULL
    ) STRICT;
  `);

  const migrations = loadMigrations(dir);
  assertMigrationsCompatible(db, dir);

  const applied = new Set(
    (db.prepare('SELECT version FROM migrations').all() as { version: number }[]).map(
      (r) => r.version,
    ),
  );

  let count = 0;
  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;

    const run = db.transaction(() => {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
      ).run(migration.version, migration.name, migration.checksum, new Date().toISOString());
      db.pragma(`user_version = ${migration.version}`);
    });
    run();
    count++;
  }

  return count;
}
