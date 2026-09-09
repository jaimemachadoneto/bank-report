import type {
  AccountCandidate,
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
           SUM(CASE WHEN match_state = 'ambiguous' THEN 1 ELSE 0 END) AS ambiguous
         FROM transactions WHERE file_id = ?`,
      )
      .get(r.id) as {
      total: number;
      matched: number | null;
      unmatched: number | null;
      ambiguous: number | null;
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
}
