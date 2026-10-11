import type {
  AccountCandidate,
  Checkin,
  CheckinDecision,
  ColumnMap,
  Diagnostic,
  DiscardedRow,
  FileStatus,
  ParsedStatement,
  SourceFile,
  TransactionRow,
} from '@bank-report/shared';
import type { Db } from './index.js';
import type { FingerprintedRow } from '../domain/fingerprint.js';
import type { StoredHint, StoredIdentity } from '../domain/account-detection.js';

const now = () => new Date().toISOString();

/** What a check-in saw, as stored: ids and tokens only. */
export interface CheckinSeen {
  readonly transactions: readonly string[];
  readonly insights: readonly string[];
  readonly categories: Readonly<Record<string, string>>;
}

interface CheckinRow {
  id: number;
  month: string;
  held_on: string;
  notes: string;
  decisions: string;
  seen: string;
  reviewed_at: string | null;
}

function toCheckin(row: CheckinRow): Checkin {
  return {
    id: row.id,
    month: row.month,
    heldOn: row.held_on,
    notes: row.notes,
    decisions: JSON.parse(row.decisions) as CheckinDecision[],
    reviewedAt: row.reviewed_at,
  };
}

const CHECKIN_COLUMNS = 'id, month, held_on, notes, decisions, seen, reviewed_at';

/** One transfer this app joined together inside Actual. */
export interface TransferLinkRecord {
  readonly rowId: number;
  readonly counterpartRowId: number;
  readonly accountId: string;
  readonly counterpartAccountId: string;
  readonly actualTxnId: string;
  readonly counterpartActualTxnId: string;
  readonly linkedAt: string;
}

/** The evidence behind one match decision, as stored and served. */
export interface MatchCandidateRecord {
  readonly actualTxnId: string;
  readonly score: number;
  readonly dateScore: number;
  readonly conceptScore: number;
  readonly deltaDays: number;
  readonly actualDate: string;
  readonly actualPayee: string | null;
  readonly actualAmountCents: number;
  readonly chosen?: boolean;
}

interface FileRow {
  id: number;
  filename: string;
  content_hash: string;
  source: string;
  source_ref: string | null;
  status: string;
  uploaded_at: string;
  profile_id: string | null;
  profile_confidence: number | null;
  statement_kind: string | null;
  layout_signature: string | null;
  period_from: string | null;
  period_to: string | null;
  opening_balance_cents: number | null;
  closing_balance_cents: number | null;
  balance_chain_ok: number | null;
  account_id: string | null;
  account_confidence: number | null;
  account_basis: string | null;
  needs_account_reason: string | null;
  account_candidates_json: string | null;
  diagnostics_json: string | null;
  discarded_json: string | null;
  parse_error: string | null;
  column_map_json: string | null;
  header_row: number | null;
}

export class Repository {
  constructor(private readonly db: Db) {}

  /**
   * The same shape a restore candidate is described in, so the confirmation
   * screen can put what you have beside what you are about to get.
   */
  summarize(): {
    files: number;
    transactions: number;
    pushed: number;
    schemaVersion: number;
  } {
    const count = (sql: string): number => (this.db.prepare(sql).get() as { c: number }).c;
    return {
      files: count('SELECT count(*) c FROM source_files'),
      transactions: count('SELECT count(*) c FROM transactions'),
      pushed: count("SELECT count(*) c FROM transactions WHERE push_state = 'pushed'"),
      schemaVersion: this.db.pragma('user_version', { simple: true }) as number,
    };
  }

  findFileByHash(contentHash: string): { id: number; status: string } | null {
    return (
      (this.db
        .prepare('SELECT id, status FROM source_files WHERE content_hash = ?')
        .get(contentHash) as { id: number; status: string } | undefined) ?? null
    );
  }

  createFile(input: {
    filename: string;
    contentHash: string;
    byteSize: number;
    source: 'upload' | 'onedrive';
    sourceRef?: string | null;
  }): number {
    const result = this.db
      .prepare(
        `INSERT INTO source_files (filename, content_hash, byte_size, source, source_ref, status, uploaded_at)
         VALUES (?, ?, ?, ?, ?, 'uploaded', ?)`,
      )
      .run(
        input.filename,
        input.contentHash,
        input.byteSize,
        input.source,
        input.sourceRef ?? null,
        now(),
      );
    return Number(result.lastInsertRowid);
  }

  markParseFailed(fileId: number, error: string): void {
    this.db
      .prepare(
        `UPDATE source_files SET status = 'parse_failed', parse_error = ?, parsed_at = ? WHERE id = ?`,
      )
      .run(error, now(), fileId);
  }

  /**
   * Re-parse refuses to delete pushed rows: a pushed row is the only link to a
   * transaction that exists in Actual.
   */
  saveParseResult(
    fileId: number,
    statement: ParsedStatement,
    rows: readonly FingerprintedRow[],
    status: FileStatus,
  ): void {
    const save = this.db.transaction(() => {
      const pushed = this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM transactions WHERE file_id = ? AND push_state = 'pushed'`,
        )
        .get(fileId) as { n: number };
      if (pushed.n > 0) {
        throw new Error(
          `Refusing to re-parse file ${fileId}: ${pushed.n} rows are already pushed to Actual.`,
        );
      }
      this.db.prepare('DELETE FROM transactions WHERE file_id = ?').run(fileId);

      this.db
        .prepare(
          `UPDATE source_files SET
             status = ?, profile_id = ?, profile_confidence = ?, statement_kind = ?,
             layout_signature = ?, header_row = ?, column_map_json = ?,
             period_from = ?, period_to = ?, opening_balance_cents = ?,
             closing_balance_cents = ?, balance_chain_ok = ?,
             diagnostics_json = ?, discarded_json = ?, parse_error = NULL, parsed_at = ?
           WHERE id = ?`,
        )
        .run(
          status,
          statement.profileId,
          statement.confidence,
          statement.statementKind,
          statement.layoutSignature,
          statement.headerRow,
          JSON.stringify(statement.columnMap),
          statement.periodFrom,
          statement.periodTo,
          statement.openingBalanceCents,
          statement.closingBalanceCents,
          statement.balanceChainOk === null ? null : statement.balanceChainOk ? 1 : 0,
          JSON.stringify(statement.diagnostics),
          JSON.stringify(statement.discarded),
          now(),
          fileId,
        );

      const insert = this.db.prepare(
        `INSERT INTO transactions
           (file_id, sheet_row, booked_date, value_date, post_date, amount_cents, balance_cents,
            concept_raw, concept_norm, payee_name, notes, dup_group_key, occurrence,
            fingerprint_core, fingerprint, imported_id, match_state, push_state, include, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const ts = now();
      for (const row of rows) {
        insert.run(
          fileId,
          row.sheetRow,
          row.bookedDate,
          row.valueDate,
          row.postDate,
          row.amountCents,
          row.balanceCents,
          row.conceptRaw,
          row.conceptNorm,
          row.payeeName,
          row.notes,
          row.dupGroupKey,
          row.occurrence,
          row.fingerprintCore,
          row.fingerprint,
          row.importedId,
          row.matchState,
          row.pushState,
          row.include ? 1 : 0,
          ts,
        );
      }
    });
    save();
  }

  saveDetection(
    fileId: number,
    result: {
      status: FileStatus;
      accountId: string | null;
      score: number | null;
      basis: string | null;
      reason: string | null;
      candidates: readonly AccountCandidate[];
    },
  ): void {
    this.db
      .prepare(
        `UPDATE source_files SET
           status = ?, account_id = ?, account_confidence = ?, account_basis = ?,
           needs_account_reason = ?, account_candidates_json = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(
        result.status,
        result.accountId,
        result.score,
        result.basis,
        result.reason,
        JSON.stringify(result.candidates),
        now(),
        fileId,
      );
  }

  bindFingerprints(
    fileId: number,
    rows: readonly { sheetRow: number; fingerprint: string; importedId: string }[],
  ): void {
    const update = this.db.prepare(
      'UPDATE transactions SET fingerprint = ?, imported_id = ? WHERE file_id = ? AND sheet_row = ?',
    );
    const run = this.db.transaction(() => {
      for (const row of rows) update.run(row.fingerprint, row.importedId, fileId, row.sheetRow);
    });
    run();
  }

  /**
   * The evidence behind each decision is persisted alongside the decision, so
   * the UI can always answer "why did you call this one dubious?".
   */
  saveMatches(
    fileId: number,
    matches: readonly {
      rowId: number;
      state: string;
      score: number | null;
      actualTxnId: string | null;
      candidates: readonly MatchCandidateRecord[];
    }[],
  ): void {
    const update = this.db.prepare(
      'UPDATE transactions SET match_state = ?, match_score = ?, actual_txn_id = ? WHERE id = ?',
    );
    const clearCandidates = this.db.prepare(
      'DELETE FROM transaction_match_candidates WHERE transaction_id = ?',
    );
    const insertCandidate = this.db.prepare(
      `INSERT INTO transaction_match_candidates
         (transaction_id, actual_txn_id, score, date_score, concept_score, delta_days,
          actual_date, actual_payee, actual_amount_cents, chosen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const run = this.db.transaction(() => {
      for (const m of matches) {
        update.run(m.state, m.score, m.actualTxnId, m.rowId);
        clearCandidates.run(m.rowId);
        for (const c of m.candidates) {
          insertCandidate.run(
            m.rowId,
            c.actualTxnId,
            c.score,
            c.dateScore,
            c.conceptScore,
            c.deltaDays,
            c.actualDate,
            c.actualPayee,
            c.actualAmountCents,
            c.actualTxnId === m.actualTxnId ? 1 : 0,
          );
        }
      }
      this.db.prepare('UPDATE source_files SET matched_at = ? WHERE id = ?').run(now(), fileId);
    });
    run();
  }

  /** Candidates per transaction, best first, for the whole file. */
  getMatchCandidates(fileId: number): Record<number, MatchCandidateRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT c.transaction_id, c.actual_txn_id, c.score, c.date_score, c.concept_score,
                c.delta_days, c.actual_date, c.actual_payee, c.actual_amount_cents, c.chosen
         FROM transaction_match_candidates c
         JOIN transactions t ON t.id = c.transaction_id
         WHERE t.file_id = ?
         ORDER BY c.transaction_id, c.score DESC`,
      )
      .all(fileId) as {
      transaction_id: number;
      actual_txn_id: string;
      score: number;
      date_score: number;
      concept_score: number;
      delta_days: number;
      actual_date: string;
      actual_payee: string | null;
      actual_amount_cents: number;
      chosen: number;
    }[];

    const grouped: Record<number, MatchCandidateRecord[]> = {};
    for (const r of rows) {
      (grouped[r.transaction_id] ??= []).push({
        actualTxnId: r.actual_txn_id,
        score: r.score,
        dateScore: r.date_score,
        conceptScore: r.concept_score,
        deltaDays: r.delta_days,
        actualDate: r.actual_date,
        actualPayee: r.actual_payee,
        actualAmountCents: r.actual_amount_cents,
        chosen: r.chosen === 1,
      });
    }
    return grouped;
  }

  setStatus(fileId: number, status: FileStatus): void {
    this.db.prepare('UPDATE source_files SET status = ? WHERE id = ?').run(status, fileId);
  }

  setInclude(transactionId: number, include: boolean, reason: string | null): void {
    this.db
      .prepare('UPDATE transactions SET include = ?, skip_reason = ? WHERE id = ?')
      .run(include ? 1 : 0, reason, transactionId);
  }

  listFiles(): SourceFile[] {
    const rows = this.db
      .prepare('SELECT * FROM source_files ORDER BY uploaded_at DESC')
      .all() as FileRow[];
    return rows.map((r) => this.toSourceFile(r));
  }

  getFile(id: number): SourceFile | null {
    const row = this.db.prepare('SELECT * FROM source_files WHERE id = ?').get(id) as
      FileRow | undefined;
    return row ? this.toSourceFile(row) : null;
  }

  getTransactions(fileId: number): (TransactionRow & { id: number })[] {
    const rows = this.db
      .prepare('SELECT * FROM transactions WHERE file_id = ? ORDER BY post_date, sheet_row')
      .all(fileId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r['id']),
      sheetRow: Number(r['sheet_row']),
      bookedDate: String(r['booked_date']),
      valueDate: (r['value_date'] as string | null) ?? null,
      postDate: String(r['post_date']),
      amountCents: Number(r['amount_cents']),
      balanceCents: r['balance_cents'] === null ? null : Number(r['balance_cents']),
      conceptRaw: String(r['concept_raw']),
      conceptNorm: String(r['concept_norm']),
      payeeName: String(r['payee_name']),
      notes: (r['notes'] as string | null) ?? null,
      occurrence: Number(r['occurrence']),
      fingerprint: (r['fingerprint'] as string | null) ?? null,
      importedId: (r['imported_id'] as string | null) ?? null,
      matchState: r['match_state'] as TransactionRow['matchState'],
      matchScore: r['match_score'] === null ? null : Number(r['match_score']),
      actualTxnId: (r['actual_txn_id'] as string | null) ?? null,
      pushState: r['push_state'] as TransactionRow['pushState'],
      include: Number(r['include']) === 1,
      skipReason: (r['skip_reason'] as string | null) ?? null,
    }));
  }

  /** Fingerprints our own ledger already knows are in Actual. */
  pushedFingerprints(): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT fingerprint FROM transactions WHERE push_state = 'pushed' AND fingerprint IS NOT NULL`,
      )
      .all() as { fingerprint: string }[];
    return new Set(rows.map((r) => r.fingerprint));
  }

  upsertAccounts(
    accounts: readonly {
      id: string;
      name: string;
      officialName: string | null;
      externalId: string | null;
      note: string | null;
      offbudget: boolean;
      closed: boolean;
    }[],
  ): void {
    const stmt = this.db.prepare(
      `INSERT INTO accounts (id, name, official_name, external_id, note, offbudget, closed, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, official_name = excluded.official_name,
         external_id = excluded.external_id, note = excluded.note,
         offbudget = excluded.offbudget, closed = excluded.closed,
         missing_in_actual = 0, synced_at = excluded.synced_at`,
    );
    const run = this.db.transaction(() => {
      const ts = now();
      for (const a of accounts) {
        stmt.run(
          a.id,
          a.name,
          a.officialName,
          a.externalId,
          a.note,
          a.offbudget ? 1 : 0,
          a.closed ? 1 : 0,
          ts,
        );
      }
    });
    run();
  }

  listIdentities(): StoredIdentity[] {
    const rows = this.db
      .prepare('SELECT kind, value, account_id, origin FROM account_identities')
      .all() as { kind: string; value: string; account_id: string; origin: string }[];
    return rows.map((r) => ({
      kind: r.kind as StoredIdentity['kind'],
      value: r.value,
      accountId: r.account_id,
      origin: r.origin as StoredIdentity['origin'],
    }));
  }

  listIdentitiesWithNames(): (StoredIdentity & { id: number; accountName: string })[] {
    const rows = this.db
      .prepare(
        `SELECT i.id, i.kind, i.value, i.account_id, i.origin, COALESCE(a.name, i.account_id) AS account_name
         FROM account_identities i LEFT JOIN accounts a ON a.id = i.account_id
         ORDER BY i.created_at DESC`,
      )
      .all() as {
      id: number;
      kind: string;
      value: string;
      account_id: string;
      origin: string;
      account_name: string;
    }[];
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as StoredIdentity['kind'],
      value: r.value,
      accountId: r.account_id,
      accountName: r.account_name,
      origin: r.origin as StoredIdentity['origin'],
    }));
  }

  deleteIdentity(id: number): void {
    this.db.prepare('DELETE FROM account_identities WHERE id = ?').run(id);
  }

  /** Learning is upsert-only, so a repeated resolution reinforces rather than duplicates. */
  learnIdentity(identity: {
    kind: StoredIdentity['kind'];
    value: string;
    accountId: string;
    origin: StoredIdentity['origin'];
  }): void {
    this.db
      .prepare(
        `INSERT INTO account_identities (kind, value, account_id, origin, confirmed_at, hit_count, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(kind, value, account_id) DO UPDATE SET
           hit_count = hit_count + 1,
           origin = CASE WHEN excluded.origin = 'user' THEN 'user' ELSE account_identities.origin END,
           confirmed_at = excluded.confirmed_at`,
      )
      .run(identity.kind, identity.value, identity.accountId, identity.origin, now(), now());
  }

  listHints(): StoredHint[] {
    const rows = this.db
      .prepare('SELECT kind, value, account_id, positive, negative FROM account_hints')
      .all() as {
      kind: string;
      value: string;
      account_id: string;
      positive: number;
      negative: number;
    }[];
    return rows.map((r) => ({
      kind: r.kind,
      value: r.value,
      accountId: r.account_id,
      positive: r.positive,
      negative: r.negative,
    }));
  }

  bumpHint(kind: string, value: string, accountId: string, positive: boolean): void {
    this.db
      .prepare(
        `INSERT INTO account_hints (kind, value, account_id, positive, negative, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(kind, value, account_id) DO UPDATE SET
           positive = account_hints.positive + excluded.positive,
           negative = account_hints.negative + excluded.negative,
           updated_at = excluded.updated_at`,
      )
      .run(kind, value, accountId, positive ? 1 : 0, positive ? 0 : 1, now());
  }

  /**
   * `saveParseResult` already refuses to re-parse over pushed rows. This is the
   * same fact asked in advance, so the refusal can be a typed answer with a
   * count in it rather than an exception from three layers down.
   */
  pushedRowCount(fileId: number): number {
    return (
      this.db
        .prepare(
          "SELECT COUNT(*) AS n FROM transactions WHERE file_id = ? AND push_state = 'pushed'",
        )
        .get(fileId) as { n: number }
    ).n;
  }

  /**
   * The parse-time layout facts, which the file DTO deliberately does not carry
   * — every list of files would haul a column map nobody is looking at.
   */
  /**
   * Every stored original the database still refers to, with the age in days of
   * the file row that refers to it. Both halves of what a purge needs: anything
   * absent from this map is an orphan, and anything present is subject to
   * retention.
   */
  referencedBlobs(): Map<string, number> {
    const rows = this.db.prepare('SELECT content_hash, uploaded_at FROM source_files').all() as {
      content_hash: string;
      uploaded_at: string;
    }[];

    const now = Date.now();
    const referenced = new Map<string, number>();
    for (const row of rows) {
      const ageDays = (now - Date.parse(row.uploaded_at)) / 86_400_000;
      // A hash can be referenced by more than one row only if two rows share
      // bytes, which the unique index forbids — but take the youngest anyway,
      // so retention is never decided by the older claim.
      const existing = referenced.get(row.content_hash);
      if (existing === undefined || ageDays < existing) {
        referenced.set(row.content_hash, ageDays);
      }
    }
    return referenced;
  }

  getLayoutState(
    fileId: number,
  ): { headerRow: number | null; columnMap: ColumnMap | null; signature: string | null } | null {
    const row = this.db
      .prepare(
        'SELECT header_row, column_map_json, layout_signature FROM source_files WHERE id = ?',
      )
      .get(fileId) as
      | {
          header_row: number | null;
          column_map_json: string | null;
          layout_signature: string | null;
        }
      | undefined;
    if (!row) return null;

    return {
      headerRow: row.header_row,
      columnMap: row.column_map_json ? (JSON.parse(row.column_map_json) as ColumnMap) : null,
      signature: row.layout_signature,
    };
  }

  getLayoutOverride(signature: string): { columnMap: unknown; dateField: string | null } | null {
    const row = this.db
      .prepare(
        'SELECT column_map_json, date_field FROM layout_overrides WHERE layout_signature = ?',
      )
      .get(signature) as { column_map_json: string; date_field: string | null } | undefined;
    if (!row) return null;
    return { columnMap: JSON.parse(row.column_map_json), dateField: row.date_field };
  }

  saveLayoutOverride(signature: string, columnMap: unknown, label: string | null): void {
    this.db
      .prepare(
        `INSERT INTO layout_overrides (layout_signature, label, column_map_json, confirmed_at, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(layout_signature) DO UPDATE SET
           column_map_json = excluded.column_map_json,
           label = excluded.label,
           confirmed_at = excluded.confirmed_at`,
      )
      .run(signature, label, JSON.stringify(columnMap), now(), now());
  }

  private toSourceFile(r: FileRow): SourceFile {
    const counts = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN match_state IN ('matched', 'already_pushed') THEN 1 ELSE 0 END) AS matched,
           SUM(CASE WHEN match_state = 'unmatched' THEN 1 ELSE 0 END) AS unmatched,
           SUM(CASE WHEN match_state = 'ambiguous' THEN 1 ELSE 0 END) AS ambiguous,
           SUM(CASE WHEN include = 1 AND push_state IN ('pending', 'failed') THEN 1 ELSE 0 END) AS pending
         FROM transactions WHERE file_id = ?`,
      )
      .get(r.id) as {
      total: number;
      matched: number | null;
      unmatched: number | null;
      ambiguous: number | null;
      pending: number | null;
    };

    return {
      id: r.id,
      filename: r.filename,
      contentHash: r.content_hash,
      source: r.source as SourceFile['source'],
      sourceRef: r.source_ref,
      status: r.status as FileStatus,
      uploadedAt: r.uploaded_at,
      profileId: r.profile_id,
      statementKind: r.statement_kind as SourceFile['statementKind'],
      periodFrom: r.period_from,
      periodTo: r.period_to,
      rowCount: counts.total ?? 0,
      matchedCount: counts.matched ?? 0,
      newCount: counts.unmatched ?? 0,
      ambiguousCount: counts.ambiguous ?? 0,
      pendingCount: counts.pending ?? 0,
      balanceChainOk: r.balance_chain_ok === null ? null : r.balance_chain_ok === 1,
      accountId: r.account_id,
      accountName: r.account_id
        ? ((
            this.db.prepare('SELECT name FROM accounts WHERE id = ?').get(r.account_id) as
              { name: string } | undefined
          )?.name ?? r.account_id)
        : null,
      accountConfidence: r.account_confidence,
      accountBasis: r.account_basis as SourceFile['accountBasis'],
      needsAccountReason: r.needs_account_reason as SourceFile['needsAccountReason'],
      candidates: r.account_candidates_json
        ? (JSON.parse(r.account_candidates_json) as AccountCandidate[])
        : [],
      diagnostics: r.diagnostics_json ? (JSON.parse(r.diagnostics_json) as Diagnostic[]) : [],
    };
  }

  getLayoutSignature(fileId: number): string | null {
    const row = this.db
      .prepare('SELECT layout_signature FROM source_files WHERE id = ?')
      .get(fileId) as { layout_signature: string | null } | undefined;
    return row?.layout_signature ?? null;
  }

  /** Identifiers scraped from the file, kept so a manual assignment can learn them. */
  getFileIbans(fileId: number): string[] {
    return this.readIdentifierList(fileId, 'ibans');
  }

  getFilePans(fileId: number): string[] {
    return this.readIdentifierList(fileId, 'pans');
  }

  saveFileIdentifiers(fileId: number, ibans: readonly string[], pans: readonly string[]): void {
    this.db
      .prepare('UPDATE source_files SET identifiers_json = ? WHERE id = ?')
      .run(JSON.stringify({ ibans, pans }), fileId);
  }

  private readIdentifierList(fileId: number, key: 'ibans' | 'pans'): string[] {
    const row = this.db
      .prepare('SELECT identifiers_json FROM source_files WHERE id = ?')
      .get(fileId) as { identifiers_json: string | null } | undefined;
    if (!row?.identifiers_json) return [];
    const parsed = JSON.parse(row.identifiers_json) as Record<string, unknown>;
    const list = parsed[key];
    return Array.isArray(list) ? list.map(String) : [];
  }

  getDiscarded(fileId: number): DiscardedRow[] {
    const row = this.db
      .prepare('SELECT discarded_json FROM source_files WHERE id = ?')
      .get(fileId) as { discarded_json: string | null } | undefined;
    return row?.discarded_json ? (JSON.parse(row.discarded_json) as DiscardedRow[]) : [];
  }

  /**
   * Rows from every *other* file that already has an account, so a transfer can
   * be paired against the statement of the account on the other side.
   */
  transferCounterparts(fileId: number, from: string, to: string): CounterpartRowRecord[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.post_date, t.amount_cents, t.concept_raw,
                f.id AS file_id, f.filename, f.account_id,
                COALESCE(a.name, f.account_id) AS account_name
         FROM transactions t
         JOIN source_files f ON f.id = t.file_id
         LEFT JOIN accounts a ON a.id = f.account_id
         WHERE t.file_id != ?
           AND f.account_id IS NOT NULL
           AND t.post_date BETWEEN ? AND ?`,
      )
      .all(fileId, from, to) as {
      id: number;
      post_date: string;
      amount_cents: number;
      concept_raw: string;
      file_id: number;
      filename: string;
      account_id: string;
      account_name: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      postDate: r.post_date,
      amountCents: r.amount_cents,
      conceptRaw: r.concept_raw,
      fileId: r.file_id,
      filename: r.filename,
      accountId: r.account_id,
      accountName: r.account_name,
    }));
  }

  // ---------------------------------------------------------------------------
  // Push ledger
  // ---------------------------------------------------------------------------

  /**
   * Rows this file still owes Actual. The NOT EXISTS leg is what stops a second
   * file that overlaps this one from re-sending a transaction the first already
   * pushed: identical fingerprint means identical account, date, amount, concept
   * and occurrence, so it is the same transaction by construction.
   *
   * `retireSupersededRows` normally empties that leg before this query runs, by
   * moving those rows to 'superseded'. It stays anyway: it is the guard that
   * keeps a race from hitting uq_txn_pushed_fp, and the query must be able to
   * answer correctly on its own — the file status is derived from it.
   */
  selectPushCandidates(fileId: number): PushCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.post_date, t.amount_cents, t.concept_raw, t.payee_name, t.notes,
                t.fingerprint, t.imported_id
         FROM transactions t
         WHERE t.file_id = ?
           AND t.include = 1
           AND t.push_state IN ('pending', 'failed')
           AND t.fingerprint IS NOT NULL
           AND t.imported_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM transactions p
             WHERE p.fingerprint = t.fingerprint AND p.push_state = 'pushed'
           )
         ORDER BY t.post_date, t.sheet_row`,
      )
      .all(fileId) as {
      id: number;
      post_date: string;
      amount_cents: number;
      concept_raw: string;
      payee_name: string;
      notes: string | null;
      fingerprint: string;
      imported_id: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      postDate: r.post_date,
      amountCents: r.amount_cents,
      conceptRaw: r.concept_raw,
      payeeName: r.payee_name,
      notes: r.notes,
      fingerprint: r.fingerprint,
      importedId: r.imported_id,
    }));
  }

  /**
   * Fastify is concurrent even in one process, so the lease is a real guard and
   * not a formality. The conditional UPDATE makes taking it atomic: two requests
   * race, one sees changes === 1, the other is told a push is already running.
   */
  takePushLease(fileId: number, until: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE source_files
         SET status = 'pushing', push_lease_until = ?
         WHERE id = ? AND (push_lease_until IS NULL OR push_lease_until < ?)`,
      )
      .run(until, fileId, now());
    return result.changes === 1;
  }

  releasePushLease(fileId: number): void {
    this.db.prepare('UPDATE source_files SET push_lease_until = NULL WHERE id = ?').run(fileId);
  }

  /** Files whose pushing process died: the lease outlives the crash, then expires. */
  filesWithExpiredPushLease(): number[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM source_files
         WHERE status = 'pushing' AND push_lease_until IS NOT NULL AND push_lease_until < ?`,
      )
      .all(now()) as { id: number }[];
    return rows.map((r) => r.id);
  }

  createPushRun(input: {
    fileId: number;
    accountId: string;
    requested: number;
    dryRun: boolean;
  }): number {
    const result = this.db
      .prepare(
        `INSERT INTO push_runs (file_id, account_id, status, dry_run, requested, started_at)
         VALUES (?, ?, 'running', ?, ?, ?)`,
      )
      .run(input.fileId, input.accountId, input.dryRun ? 1 : 0, input.requested, now());
    return Number(result.lastInsertRowid);
  }

  finishPushRun(
    runId: number,
    result: { status: string; added: number; updated: number; errors: readonly string[] },
  ): void {
    this.db
      .prepare(
        `UPDATE push_runs SET status = ?, added = ?, updated = ?, errors_json = ?, finished_at = ?
         WHERE id = ?`,
      )
      .run(
        result.status,
        result.added,
        result.updated,
        result.errors.length > 0 ? JSON.stringify(result.errors) : null,
        now(),
        runId,
      );
  }

  getPushRun(runId: number): PushRunRecord | null {
    const row = this.db.prepare('SELECT * FROM push_runs WHERE id = ?').get(runId) as
      { id: number; file_id: number; account_id: string; status: string } | undefined;
    return row
      ? { id: row.id, fileId: row.file_id, accountId: row.account_id, status: row.status }
      : null;
  }

  /** requested > 0, so a no-op replay never shadows the run that sent something. */
  latestPushRun(fileId: number): PushRunRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM push_runs
         WHERE file_id = ? AND dry_run = 0 AND requested > 0
         ORDER BY id DESC LIMIT 1`,
      )
      .get(fileId) as
      { id: number; file_id: number; account_id: string; status: string } | undefined;
    return row
      ? { id: row.id, fileId: row.file_id, accountId: row.account_id, status: row.status }
      : null;
  }

  /**
   * The exact payload goes in before the call, not after, so a crash still
   * leaves us the list of imported ids that may or may not have landed. That
   * list is the whole input to reconcilePushRun.
   */
  createPushBatch(runId: number, batchIndex: number, request: unknown): number {
    const result = this.db
      .prepare(
        `INSERT INTO push_batches (run_id, batch_index, request_json, status, created_at)
         VALUES (?, ?, ?, 'pending', ?)`,
      )
      .run(runId, batchIndex, JSON.stringify(request), now());
    return Number(result.lastInsertRowid);
  }

  savePushBatchPreview(batchId: number, preview: unknown): void {
    this.db
      .prepare('UPDATE push_batches SET preview_json = ? WHERE id = ?')
      .run(JSON.stringify(preview), batchId);
  }

  finishPushBatch(batchId: number, status: 'done' | 'failed', response: unknown): void {
    this.db
      .prepare('UPDATE push_batches SET status = ?, response_json = ? WHERE id = ?')
      .run(status, JSON.stringify(response), batchId);
  }

  /** Every imported id this run put on the wire, across all its batches. */
  pushRunImportedIds(runId: number): string[] {
    const rows = this.db
      .prepare('SELECT request_json FROM push_batches WHERE run_id = ? ORDER BY batch_index')
      .all(runId) as { request_json: string }[];

    const ids: string[] = [];
    for (const row of rows) {
      const batch = JSON.parse(row.request_json) as { importedId?: unknown }[];
      for (const entry of batch) {
        if (typeof entry.importedId === 'string') ids.push(entry.importedId);
      }
    }
    return ids;
  }

  setPushState(ids: readonly number[], state: 'pending' | 'pushing' | 'failed'): void {
    const stmt = this.db.prepare('UPDATE transactions SET push_state = ? WHERE id = ?');
    const run = this.db.transaction(() => {
      for (const id of ids) stmt.run(state, id);
    });
    run();
  }

  /** One transaction, so a crash loses at most one batch of bookkeeping. */
  markPushed(rows: readonly { id: number; actualTxnId: string | null }[]): void {
    const stmt = this.db.prepare(
      `UPDATE transactions
       SET push_state = 'pushed', actual_txn_id = COALESCE(?, actual_txn_id), match_state = 'already_pushed'
       WHERE id = ?`,
    );
    const run = this.db.transaction(() => {
      for (const row of rows) stmt.run(row.actualTxnId, row.id);
    });
    run();
  }

  /**
   * Rows a push actually put on the wire at some point. A 'pending' row was
   * never attempted, so its absence from Actual is expected rather than a
   * discrepancy — which is exactly the difference a verification reports on.
   */
  attemptedRows(fileId: number): AttemptedRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, imported_id, push_state
         FROM transactions
         WHERE file_id = ?
           AND imported_id IS NOT NULL
           AND push_state IN ('pushed', 'pushing', 'failed')`,
      )
      .all(fileId) as { id: number; imported_id: string; push_state: string }[];

    return rows.map((r) => ({ id: r.id, importedId: r.imported_id, pushState: r.push_state }));
  }

  /**
   * 'consolidated' means nothing is outstanding. Anything else is named for what
   * the user still has to deal with, so the inbox can surface it.
   *
   * Outstanding is the same set `selectPushCandidates` would return, which is
   * the only way the status can be honest: a row this file can never send must
   * not hold it out of 'consolidated' forever. `retireSupersededRows` is what
   * keeps the two definitions from drifting — it moves the one kind of row the
   * candidate query excludes out of the outstanding states altogether.
   */
  finalizeFileStatus(fileId: number, options: { hadFailure: boolean }): FileStatus {
    const counts = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN push_state = 'pushed' THEN 1 ELSE 0 END) AS pushed,
           SUM(CASE WHEN push_state IN ('pending', 'pushing', 'failed') THEN 1 ELSE 0 END) AS outstanding,
           SUM(CASE WHEN push_state = 'failed' THEN 1 ELSE 0 END) AS failed
         FROM transactions WHERE file_id = ? AND include = 1`,
      )
      .get(fileId) as {
      pushed: number | null;
      outstanding: number | null;
      failed: number | null;
    };

    const outstanding = counts.outstanding ?? 0;
    // Only rows *this* file sent. A superseded row is in Actual but was put
    // there by an overlapping statement, and a file that has never been pushed
    // must not describe itself as partly sent because of one.
    const pushed = counts.pushed ?? 0;
    // A caller that did not witness the failure itself — the boot sweep, a
    // re-check — still must not walk a failed file back to "ready to send".
    const hadFailure = options.hadFailure || (counts.failed ?? 0) > 0;

    const status: FileStatus =
      outstanding === 0
        ? 'consolidated'
        : pushed > 0
          ? 'partially_pushed'
          : hadFailure
            ? 'push_failed'
            : 'matched';

    this.setStatus(fileId, status);
    return status;
  }

  /**
   * Give every row that is in Actual through a twin the terminal state it never
   * had. `selectPushCandidates` skips such a row — it must, since
   * uq_txn_pushed_fp allows only one 'pushed' row per fingerprint — so leaving
   * it 'pending' meant counting as outstanding something no push could ever
   * clear, and the file could never reach 'consolidated'.
   *
   * Scoped to `include = 1` on purpose: a row the user skipped is their
   * decision, and nothing counts it anyway. Returns the files it touched, whose
   * status is now stale and wants recomputing.
   */
  retireSupersededRows(fileId?: number): number[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.file_id,
                (SELECT p.actual_txn_id
                   FROM transactions p
                  WHERE p.fingerprint = t.fingerprint AND p.push_state = 'pushed'
                  LIMIT 1) AS twin_actual_id
           FROM transactions t
          WHERE t.include = 1
            AND t.push_state IN ('pending', 'failed')
            AND t.fingerprint IS NOT NULL
            AND (? IS NULL OR t.file_id = ?)
            AND EXISTS (SELECT 1
                          FROM transactions p
                         WHERE p.fingerprint = t.fingerprint AND p.push_state = 'pushed')`,
      )
      .all(fileId ?? null, fileId ?? null) as {
      id: number;
      file_id: number;
      twin_actual_id: string | null;
    }[];

    if (rows.length === 0) return [];

    const stmt = this.db.prepare(
      `UPDATE transactions
          SET push_state = 'superseded',
              match_state = 'already_pushed',
              actual_txn_id = COALESCE(actual_txn_id, ?)
        WHERE id = ?`,
    );
    const run = this.db.transaction(() => {
      for (const row of rows) stmt.run(row.twin_actual_id, row.id);
    });
    run();

    return [...new Set(rows.map((r) => r.file_id))];
  }

  /**
   * Files whose status is a function of the push ledger, so recomputing it is
   * safe. Deliberately not every file: `finalizeFileStatus` would happily
   * overwrite 'needs_account' or 'parse_failed' with a verdict about rows that
   * are not ready to have one.
   *
   * 'pushing' is left out as well. A file in that state either has a run in
   * flight, whose own finalize is the authority, or is the wreckage of a killed
   * process, which is `recoverInterruptedPushes`' to repair.
   */
  ledgerDerivedFiles(): number[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM source_files
          WHERE status IN ('matched', 'consolidated', 'partially_pushed', 'push_failed')
          ORDER BY id`,
      )
      .all() as { id: number }[];
    return rows.map((r) => r.id);
  }

  // ---------------------------------------------------------------------------
  // Transfers
  // ---------------------------------------------------------------------------

  /**
   * What a row needs before it can become half of a transfer: to be in Actual.
   * 'superseded' qualifies — the transaction is there, it was an overlapping
   * statement that put it there, and `actual_txn_id` points at it either way.
   */
  pushedActualIds(rowIds: readonly number[]): Map<number, string> {
    if (rowIds.length === 0) return new Map();
    const placeholders = rowIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT id, actual_txn_id
         FROM transactions
         WHERE id IN (${placeholders})
           AND push_state IN ('pushed', 'superseded')
           AND actual_txn_id IS NOT NULL`,
      )
      .all(...rowIds) as { id: number; actual_txn_id: string }[];
    return new Map(rows.map((r) => [r.id, r.actual_txn_id]));
  }

  /** Links touching any of these rows, from either side of the pair. */
  transferLinksFor(rowIds: readonly number[]): TransferLinkRecord[] {
    if (rowIds.length === 0) return [];
    const placeholders = rowIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT transaction_id, counterpart_transaction_id, account_id, counterpart_account_id,
                actual_txn_id, counterpart_actual_txn_id, linked_at
         FROM transfer_links
         WHERE transaction_id IN (${placeholders})
            OR counterpart_transaction_id IN (${placeholders})`,
      )
      .all(...rowIds, ...rowIds) as {
      transaction_id: number;
      counterpart_transaction_id: number;
      account_id: string;
      counterpart_account_id: string;
      actual_txn_id: string;
      counterpart_actual_txn_id: string;
      linked_at: string;
    }[];

    return rows.map((r) => ({
      rowId: r.transaction_id,
      counterpartRowId: r.counterpart_transaction_id,
      accountId: r.account_id,
      counterpartAccountId: r.counterpart_account_id,
      actualTxnId: r.actual_txn_id,
      counterpartActualTxnId: r.counterpart_actual_txn_id,
      linkedAt: r.linked_at,
    }));
  }

  /**
   * Records a link. The unique indexes are the real guard: two requests racing
   * to link the same pair leave one winner, and the loser throws here rather
   * than writing a second row that would claim the same transactions.
   */
  saveTransferLink(link: Omit<TransferLinkRecord, 'linkedAt'>): void {
    this.db
      .prepare(
        `INSERT INTO transfer_links
           (transaction_id, counterpart_transaction_id, account_id, counterpart_account_id,
            actual_txn_id, counterpart_actual_txn_id, linked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        link.rowId,
        link.counterpartRowId,
        link.accountId,
        link.counterpartAccountId,
        link.actualTxnId,
        link.counterpartActualTxnId,
        now(),
      );
  }

  // ── Check-ins ─────────────────────────────────────────────────────────────

  listCheckins(month: string): Checkin[] {
    const rows = this.db
      .prepare(`SELECT ${CHECKIN_COLUMNS} FROM checkins WHERE month = ? ORDER BY held_on, id`)
      .all(month) as CheckinRow[];
    return rows.map(toCheckin);
  }

  getCheckin(id: number): Checkin | null {
    const row = this.db.prepare(`SELECT ${CHECKIN_COLUMNS} FROM checkins WHERE id = ?`).get(id) as
      CheckinRow | undefined;
    return row ? toCheckin(row) : null;
  }

  findCheckin(month: string, heldOn: string): Checkin | null {
    const row = this.db
      .prepare(`SELECT ${CHECKIN_COLUMNS} FROM checkins WHERE month = ? AND held_on = ?`)
      .get(month, heldOn) as CheckinRow | undefined;
    return row ? toCheckin(row) : null;
  }

  /** The latest check-in held strictly before `heldOn`, in any month. */
  latestCheckinBefore(heldOn: string): Checkin | null {
    const row = this.db
      .prepare(
        `SELECT ${CHECKIN_COLUMNS} FROM checkins WHERE held_on < ?
         ORDER BY held_on DESC, id DESC LIMIT 1`,
      )
      .get(heldOn) as CheckinRow | undefined;
    return row ? toCheckin(row) : null;
  }

  /**
   * What the latest check-in of `month` held before `day` saw. A check-in held
   * on `day` itself is not it: the report for that day is the meeting in
   * progress, and it is compared with the sitting before.
   */
  seenBefore(month: string, day: string): { heldOn: string; seen: CheckinSeen } | null {
    const row = this.db
      .prepare(
        `SELECT held_on, seen FROM checkins WHERE month = ? AND held_on < ?
         ORDER BY held_on DESC, id DESC LIMIT 1`,
      )
      .get(month, day) as { held_on: string; seen: string } | undefined;
    return row ? { heldOn: row.held_on, seen: JSON.parse(row.seen) as CheckinSeen } : null;
  }

  createCheckin(input: {
    month: string;
    heldOn: string;
    decisions: readonly CheckinDecision[];
    seen: CheckinSeen;
  }): Checkin {
    const id = this.db
      .prepare(
        `INSERT INTO checkins (month, held_on, decisions, seen, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        input.month,
        input.heldOn,
        JSON.stringify(input.decisions),
        JSON.stringify(input.seen),
        now(),
      ).lastInsertRowid;
    return this.getCheckin(Number(id))!;
  }

  updateCheckin(
    id: number,
    patch: {
      notes?: string | undefined;
      decisions?: readonly CheckinDecision[] | undefined;
      reviewed?: boolean | undefined;
    },
  ): Checkin | null {
    const current = this.getCheckin(id);
    if (!current) return null;
    const reviewedAt =
      patch.reviewed === undefined
        ? current.reviewedAt
        : patch.reviewed
          ? (current.reviewedAt ?? now())
          : null;
    this.db
      .prepare('UPDATE checkins SET notes = ?, decisions = ?, reviewed_at = ? WHERE id = ?')
      .run(
        patch.notes ?? current.notes,
        JSON.stringify(patch.decisions ?? current.decisions),
        reviewedAt,
        id,
      );
    return this.getCheckin(id);
  }
}

export interface CounterpartRowRecord {
  readonly id: number;
  readonly postDate: string;
  readonly amountCents: number;
  readonly conceptRaw: string;
  readonly fileId: number;
  readonly filename: string;
  readonly accountId: string;
  readonly accountName: string;
}

/** A row that still owes Actual a transaction. */
export interface PushCandidate {
  readonly id: number;
  readonly postDate: string;
  readonly amountCents: number;
  readonly conceptRaw: string;
  readonly payeeName: string;
  readonly notes: string | null;
  readonly fingerprint: string;
  readonly importedId: string;
}

export interface AttemptedRow {
  readonly id: number;
  readonly importedId: string;
  readonly pushState: string;
}

export interface PushRunRecord {
  readonly id: number;
  readonly fileId: number;
  readonly accountId: string;
  readonly status: string;
}
