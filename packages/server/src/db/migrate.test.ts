import { copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import BetterSqlite3 from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate } from './migrate.js';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

function freshDb() {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  return db;
}

/** The schema as of some earlier version, so a historic state can be built in it. */
function migrationsBefore(version: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'bank-report-migrations-'));
  for (const name of readdirSync(MIGRATIONS).filter((n) => n < version)) {
    copyFileSync(join(MIGRATIONS, name), join(dir, name));
  }
  return dir;
}

describe('migrate', () => {
  it('applies every migration and records the highest version', () => {
    const db = freshDb();
    const applied = migrate(db);
    expect(applied).toBeGreaterThan(0);

    const highest = db.prepare('SELECT MAX(version) AS v FROM migrations').get() as { v: number };
    expect(db.pragma('user_version', { simple: true })).toBe(highest.v);
    expect(highest.v).toBe(applied);
  });

  it('is idempotent', () => {
    const db = freshDb();
    migrate(db);
    expect(migrate(db)).toBe(0);
  });

  it('enforces STRICT typing on money columns', () => {
    const db = freshDb();
    migrate(db);
    db.prepare(
      `INSERT INTO source_files (filename, content_hash, byte_size, source, status, uploaded_at)
       VALUES ('a.xls', 'hash', 10, 'upload', 'uploaded', '2026-01-01T00:00:00Z')`,
    ).run();

    expect(() =>
      db
        .prepare(
          `INSERT INTO transactions
             (file_id, sheet_row, booked_date, post_date, amount_cents, concept_raw,
              concept_norm, payee_name, dup_group_key, occurrence, fingerprint_core, created_at)
           VALUES (1, 1, '2026-01-01', '2026-01-01', 'not a number', 'x', 'x', 'x', 'k', 1, 'c', '2026-01-01')`,
        )
        .run(),
    ).toThrow();
  });

  it('rejects a date that is not YYYY-MM-DD', () => {
    const db = freshDb();
    migrate(db);
    db.prepare(
      `INSERT INTO source_files (filename, content_hash, byte_size, source, status, uploaded_at)
       VALUES ('a.xls', 'hash', 10, 'upload', 'uploaded', '2026-01-01T00:00:00Z')`,
    ).run();

    expect(() =>
      db
        .prepare(
          `INSERT INTO transactions
             (file_id, sheet_row, booked_date, post_date, amount_cents, concept_raw,
              concept_norm, payee_name, dup_group_key, occurrence, fingerprint_core, created_at)
           VALUES (1, 1, '01/01/2026', '01/01/2026', 100, 'x', 'x', 'x', 'k', 1, 'c', '2026-01-01')`,
        )
        .run(),
    ).toThrow();
  });

  it('makes it impossible to mark one fingerprint pushed twice', () => {
    const db = freshDb();
    migrate(db);
    db.prepare(
      `INSERT INTO source_files (filename, content_hash, byte_size, source, status, uploaded_at)
       VALUES ('a.xls', 'hash', 10, 'upload', 'uploaded', '2026-01-01T00:00:00Z')`,
    ).run();

    const insert = db.prepare(
      `INSERT INTO transactions
         (file_id, sheet_row, booked_date, post_date, amount_cents, concept_raw, concept_norm,
          payee_name, dup_group_key, occurrence, fingerprint_core, fingerprint, push_state, created_at)
       VALUES (1, ?, '2026-01-01', '2026-01-01', 100, 'x', 'x', 'x', 'k', ?, 'c', 'same-fp', 'pushed', '2026-01-01')`,
    );
    insert.run(1, 1);
    expect(() => insert.run(2, 2)).toThrow();
  });

  it('allows the same fingerprint while both rows are still pending', () => {
    const db = freshDb();
    migrate(db);
    db.prepare(
      `INSERT INTO source_files (filename, content_hash, byte_size, source, status, uploaded_at)
       VALUES ('a.xls', 'hash', 10, 'upload', 'uploaded', '2026-01-01T00:00:00Z')`,
    ).run();

    const insert = db.prepare(
      `INSERT INTO transactions
         (file_id, sheet_row, booked_date, post_date, amount_cents, concept_raw, concept_norm,
          payee_name, dup_group_key, occurrence, fingerprint_core, fingerprint, push_state, created_at)
       VALUES (1, ?, '2026-01-01', '2026-01-01', 100, 'x', 'x', 'x', 'k', ?, 'c', 'same-fp', 'pending', '2026-01-01')`,
    );
    insert.run(1, 1);
    expect(() => insert.run(2, 2)).not.toThrow();
  });

  /**
   * 004 against the state that produced the bug: two statements overlap, the
   * first was sent, and the second's copy of a shared row could never be marked
   * pushed — uq_txn_pushed_fp forbids it — so it sat on 'pending' and held its
   * file on 'partially_pushed' with nothing sendable in it.
   */
  it('retires rows an overlapping statement had stranded on pending', () => {
    const db = freshDb();
    expect(migrate(db, migrationsBefore('004'))).toBe(3);

    const file = db.prepare(
      `INSERT INTO source_files (filename, content_hash, byte_size, source, status, uploaded_at)
       VALUES (?, ?, 10, 'upload', ?, '2026-01-01T00:00:00Z')`,
    );
    file.run('august.xls', 'hash-a', 'consolidated');
    file.run('september.xls', 'hash-b', 'partially_pushed');

    const insert = db.prepare(
      `INSERT INTO transactions
         (file_id, sheet_row, booked_date, post_date, amount_cents, concept_raw, concept_norm,
          payee_name, dup_group_key, occurrence, fingerprint_core, fingerprint, match_state,
          push_state, actual_txn_id, created_at)
       VALUES (?, 1, '2026-01-01', '2026-01-01', 100, 'x', 'x', 'x', 'k', 1, 'c', ?, ?, ?, ?, '2026-01-01')`,
    );
    insert.run(1, 'shared-fp', 'already_pushed', 'pushed', 'actual-7');
    insert.run(2, 'shared-fp', 'already_pushed', 'pending', null);
    // The second statement's genuinely new row, which really is still owed.
    db.prepare(
      `INSERT INTO transactions
         (file_id, sheet_row, booked_date, post_date, amount_cents, concept_raw, concept_norm,
          payee_name, dup_group_key, occurrence, fingerprint_core, fingerprint, match_state,
          push_state, created_at)
       VALUES (2, 2, '2026-02-01', '2026-02-01', 200, 'y', 'y', 'y', 'k2', 1, 'c2', 'new-fp',
               'unmatched', 'pending', '2026-01-01')`,
    ).run();

    expect(migrate(db, migrationsBefore('005'))).toBe(1);

    const rows = db
      .prepare(
        `SELECT sheet_row, push_state, match_state, actual_txn_id
           FROM transactions WHERE file_id = 2 ORDER BY sheet_row`,
      )
      .all() as {
      sheet_row: number;
      push_state: string;
      match_state: string;
      actual_txn_id: string | null;
    }[];

    // The twin now points at the transaction its sibling put in Actual.
    expect(rows[0]).toEqual({
      sheet_row: 1,
      push_state: 'superseded',
      match_state: 'already_pushed',
      actual_txn_id: 'actual-7',
    });
    // And the row that was never sent is left exactly where it was.
    expect(rows[1]).toMatchObject({ sheet_row: 2, push_state: 'pending' });
  });

  it('refuses to start when an applied migration was edited', () => {
    const db = freshDb();
    migrate(db);
    db.prepare('UPDATE migrations SET checksum = ?').run('tampered');
    expect(() => migrate(db)).toThrow(/changed after it was applied/);
  });
});
