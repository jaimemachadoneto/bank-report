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
  const applied = new Map(
    db
      .prepare('SELECT version, name, checksum FROM migrations')
      .all()
      .map((r) => {
        const row = r as { version: number; name: string; checksum: string };
        return [row.version, row];
      }),
  );

  for (const [version, row] of applied) {
    const known = migrations.find((m) => m.version === version);
    if (!known) {
      throw new Error(
        `Database has migration ${version} (${row.name}) that this build does not ship. Refusing to start.`,
      );
    }
    if (known.checksum !== row.checksum) {
      throw new Error(
        `Migration ${known.name} changed after it was applied. Forward-only migrations must never be edited. Refusing to start.`,
      );
    }
  }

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
