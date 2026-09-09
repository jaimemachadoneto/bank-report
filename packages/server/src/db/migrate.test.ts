import BetterSqlite3 from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate } from './migrate.js';

function freshDb() {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  return db;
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

  it('refuses to start when an applied migration was edited', () => {
    const db = freshDb();
    migrate(db);
    db.prepare('UPDATE migrations SET checksum = ?').run('tampered');
    expect(() => migrate(db)).toThrow(/changed after it was applied/);
  });
});
