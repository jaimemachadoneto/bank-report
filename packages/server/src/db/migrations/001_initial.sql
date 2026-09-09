-- STRICT throughout: a mistyped column should be an error, not a silent
-- coercion, when the values are money.

CREATE TABLE accounts (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  official_name     TEXT,
  external_id       TEXT,
  note              TEXT,
  offbudget         INTEGER NOT NULL DEFAULT 0 CHECK (offbudget IN (0, 1)),
  closed            INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
  kind              TEXT CHECK (kind IN ('account', 'card')),
  currency          TEXT,
  minor_unit        INTEGER NOT NULL DEFAULT 2,
  balance_current   INTEGER,
  missing_in_actual INTEGER NOT NULL DEFAULT 0 CHECK (missing_in_actual IN (0, 1)),
  synced_at         TEXT
) STRICT;

-- Strong identity keys. Deliberately NOT unique on (kind, value): two accounts
-- claiming one IBAN is a mistake to surface as ambiguity, not to crash on.
CREATE TABLE account_identities (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('iban', 'iban_last6', 'pan', 'pan_last4', 'layout_signature')),
  value        TEXT NOT NULL,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  weight       REAL NOT NULL DEFAULT 1.0,
  origin       TEXT NOT NULL CHECK (origin IN ('user', 'learned', 'actual_metadata')),
  confirmed_at TEXT,
  hit_count    INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  UNIQUE (kind, value, account_id)
) STRICT;

CREATE INDEX ix_identities_lookup ON account_identities (kind, value);

-- Soft, statistical signals. Never decisive on their own.
CREATE TABLE account_hints (
  id         INTEGER PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('profile_id', 'sheet_name', 'producer', 'concept_token', 'counterparty_pan', 'recurring_amount')),
  value      TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  positive   INTEGER NOT NULL DEFAULT 0,
  negative   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE (kind, value, account_id)
) STRICT;

-- A user-confirmed column map, keyed by layout signature. This is how a new
-- bank becomes a permanently silent path without shipping code.
CREATE TABLE layout_overrides (
  layout_signature TEXT PRIMARY KEY,
  label            TEXT,
  column_map_json  TEXT NOT NULL,
  statement_kind   TEXT CHECK (statement_kind IN ('account', 'card')),
  date_field       TEXT CHECK (date_field IN ('booked', 'value')),
  confirmed_at     TEXT NOT NULL,
  created_at       TEXT NOT NULL
) STRICT;

CREATE TABLE source_files (
  id                      INTEGER PRIMARY KEY,
  filename                TEXT NOT NULL,
  content_hash            TEXT NOT NULL UNIQUE,
  byte_size               INTEGER NOT NULL,
  source                  TEXT NOT NULL CHECK (source IN ('upload', 'onedrive')),
  source_ref              TEXT,
  source_etag             TEXT,
  status                  TEXT NOT NULL,
  profile_id              TEXT,
  profile_confidence      REAL,
  statement_kind          TEXT CHECK (statement_kind IN ('account', 'card')),
  layout_signature        TEXT,
  header_row              INTEGER,
  column_map_json         TEXT,
  period_from             TEXT CHECK (period_from IS NULL OR period_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  period_to               TEXT CHECK (period_to IS NULL OR period_to GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  opening_balance_cents   INTEGER,
  closing_balance_cents   INTEGER,
  balance_chain_ok        INTEGER CHECK (balance_chain_ok IS NULL OR balance_chain_ok IN (0, 1)),
  row_set_hash            TEXT,
  statement_key           TEXT,
  supersedes_file_id      INTEGER REFERENCES source_files(id),
  account_id              TEXT REFERENCES accounts(id),
  account_confidence      REAL,
  account_basis           TEXT,
  needs_account_reason    TEXT,
  account_candidates_json TEXT,
  diagnostics_json        TEXT,
  discarded_json          TEXT,
  parse_error             TEXT,
  parser_version          TEXT,
  push_lease_until        TEXT,
  uploaded_at             TEXT NOT NULL,
  parsed_at               TEXT,
  resolved_at             TEXT,
  matched_at              TEXT
) STRICT;

CREATE UNIQUE INDEX uq_source_remote
  ON source_files (source, source_ref, source_etag)
  WHERE source_ref IS NOT NULL;

CREATE INDEX ix_files_status ON source_files (status);

CREATE TABLE transactions (
  id               INTEGER PRIMARY KEY,
  file_id          INTEGER NOT NULL REFERENCES source_files(id) ON DELETE CASCADE,
  sheet_row        INTEGER NOT NULL,
  booked_date      TEXT NOT NULL CHECK (booked_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  value_date       TEXT CHECK (value_date IS NULL OR value_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  post_date        TEXT NOT NULL CHECK (post_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  amount_cents     INTEGER NOT NULL,
  balance_cents    INTEGER,
  concept_raw      TEXT NOT NULL,
  concept_norm     TEXT NOT NULL,
  payee_name       TEXT NOT NULL,
  notes            TEXT,
  dup_group_key    TEXT NOT NULL,
  occurrence       INTEGER NOT NULL,
  fingerprint_core TEXT NOT NULL,
  fingerprint      TEXT,
  imported_id      TEXT,
  match_state      TEXT NOT NULL DEFAULT 'pending',
  match_score      REAL,
  actual_txn_id    TEXT,
  push_state       TEXT NOT NULL DEFAULT 'pending',
  include          INTEGER NOT NULL DEFAULT 1 CHECK (include IN (0, 1)),
  skip_reason      TEXT,
  created_at       TEXT NOT NULL,
  UNIQUE (file_id, sheet_row)
) STRICT;

CREATE INDEX ix_txn_file ON transactions (file_id);
CREATE INDEX ix_txn_date ON transactions (post_date);

-- The database-level backstop that makes it impossible for a logic bug to mark
-- the same fingerprint pushed twice.
CREATE UNIQUE INDEX uq_txn_pushed_fp
  ON transactions (fingerprint)
  WHERE push_state = 'pushed' AND fingerprint IS NOT NULL;

CREATE TABLE push_runs (
  id            INTEGER PRIMARY KEY,
  file_id       INTEGER NOT NULL REFERENCES source_files(id) ON DELETE CASCADE,
  account_id    TEXT NOT NULL,
  status        TEXT NOT NULL,
  dry_run       INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1)),
  requested     INTEGER NOT NULL DEFAULT 0,
  added         INTEGER NOT NULL DEFAULT 0,
  updated       INTEGER NOT NULL DEFAULT 0,
  errors_json   TEXT,
  started_at    TEXT NOT NULL,
  finished_at   TEXT
) STRICT;

CREATE TABLE push_batches (
  id            INTEGER PRIMARY KEY,
  run_id        INTEGER NOT NULL REFERENCES push_runs(id) ON DELETE CASCADE,
  batch_index   INTEGER NOT NULL,
  request_json  TEXT NOT NULL,
  preview_json  TEXT,
  response_json TEXT,
  status        TEXT NOT NULL,
  created_at    TEXT NOT NULL
) STRICT;

CREATE TABLE actual_snapshots (
  id           INTEGER PRIMARY KEY,
  account_id   TEXT NOT NULL,
  period_from  TEXT NOT NULL,
  period_to    TEXT NOT NULL,
  row_count    INTEGER NOT NULL,
  snapshot_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  taken_at     TEXT NOT NULL
) STRICT;

CREATE TABLE transaction_match_candidates (
  id             INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  actual_txn_id  TEXT NOT NULL,
  score          REAL NOT NULL,
  date_score     REAL NOT NULL,
  concept_score  REAL NOT NULL,
  delta_days     INTEGER NOT NULL,
  actual_date    TEXT NOT NULL,
  actual_payee   TEXT,
  actual_amount_cents INTEGER NOT NULL,
  chosen         INTEGER NOT NULL DEFAULT 0 CHECK (chosen IN (0, 1))
) STRICT;

CREATE INDEX ix_candidates_txn ON transaction_match_candidates (transaction_id);
