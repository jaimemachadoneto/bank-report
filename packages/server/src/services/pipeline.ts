import type { AccountCandidate, ColumnMap, FileStatus, ParsedStatement } from '@bank-report/shared';
import type { ActualPort } from '../actual/port.js';
import type { Repository } from '../db/repository.js';
import {
  detectAccount,
  overlapWindow,
  type DetectionConfig,
  type DetectionInput,
} from '../domain/account-detection.js';
import {
  assignOccurrences,
  bindToAccount,
  duplicateGroupDiagnostics,
  type FingerprintedRow,
} from '../domain/fingerprint.js';
import { matchRows, type MatcherConfig, type MatchableRow } from '../domain/matcher.js';
import { SILENT_LOGGER, type Logger } from '../observability/logging.js';
import type { BlobStore } from './blobs.js';
import { readWorkbook } from '../parse/raw-workbook.js';
import { ParseFailedError, selectProfile } from '../parse/registry.js';

export interface PipelineConfig {
  readonly matcher: MatcherConfig;
  readonly detection: DetectionConfig;
}

/** Reasons a column map cannot be applied, which are answers rather than faults. */
export class LayoutRefusedError extends Error {
  constructor(
    readonly code: 'not_found' | 'not_parsed' | 'no_original' | 'already_pushed',
    message: string,
  ) {
    super(message);
    this.name = 'LayoutRefusedError';
  }
}

export interface IngestResult {
  readonly fileId: number;
  readonly duplicate: boolean;
  readonly status: FileStatus;
}

export class Pipeline {
  constructor(
    private readonly repo: Repository,
    private readonly actual: ActualPort,
    private readonly config: PipelineConfig,
    private readonly log: Logger = SILENT_LOGGER,
    /**
     * Absent, the app behaves exactly as it did before originals were kept —
     * which is what the parser tests rely on.
     */
    private readonly blobs: BlobStore | null = null,
  ) {}

  /** Re-uploading identical bytes returns the existing file id and creates nothing. */
  async ingest(input: {
    filename: string;
    bytes: Buffer;
    contentHash: string;
    source: 'upload' | 'onedrive';
    sourceRef?: string | null;
  }): Promise<IngestResult> {
    const existing = this.repo.findFileByHash(input.contentHash);
    // A completed ingest always moves a file past 'parsed', so a file still
    // there stopped half way, for example when Actual was not reachable.
    if (existing?.status === 'parsed') {
      this.log.info(
        { fileId: existing.id, filename: input.filename },
        're-upload of a file whose ingest did not finish: retrying',
      );
      const status = await this.parseAndResolve(existing.id, input.bytes);
      return { fileId: existing.id, duplicate: false, status };
    }
    if (existing) {
      this.log.info(
        { fileId: existing.id, filename: input.filename, status: existing.status },
        're-upload of identical bytes: kept the existing file',
      );
      return { fileId: existing.id, duplicate: true, status: existing.status as FileStatus };
    }

    const fileId = this.repo.createFile({
      filename: input.filename,
      contentHash: input.contentHash,
      byteSize: input.bytes.length,
      source: input.source,
      sourceRef: input.sourceRef ?? null,
    });

    // Before parsing, not after: if parsing throws, the file that caused it is
    // exactly the one worth still having.
    await this.blobs?.put(input.contentHash, input.bytes);

    const status = await this.parseAndResolve(fileId, input.bytes);
    this.log.info(
      {
        fileId,
        filename: input.filename,
        byteSize: input.bytes.length,
        source: input.source,
        status,
      },
      'ingested a file',
    );
    return { fileId, duplicate: false, status };
  }

  async parseAndResolve(fileId: number, bytes: Buffer): Promise<FileStatus> {
    let statement;
    let rows: FingerprintedRow[];

    try {
      const wb = readWorkbook(bytes);
      const { profile, match } = selectProfile(wb);

      // A user-confirmed column map for this layout wins over detection.
      const signatureProbe = profile.parse(wb, match, {});
      const override = this.repo.getLayoutOverride(signatureProbe.layoutSignature);
      statement = override
        ? profile.parse(wb, match, { columnOverride: override.columnMap as ColumnMap })
        : signatureProbe;

      rows = assignOccurrences(statement.rows);
      statement = {
        ...statement,
        diagnostics: [...statement.diagnostics, ...duplicateGroupDiagnostics(rows)],
      };
    } catch (error) {
      const message =
        error instanceof ParseFailedError
          ? `${error.message}\n${JSON.stringify(error.trace, null, 2)}`
          : error instanceof Error
            ? error.message
            : String(error);
      this.repo.markParseFailed(fileId, message);
      // The full trace is on the file row for the UI; the log gets the first
      // line, which is what makes a recurring failure visible without turning
      // the pod's output into a dump of every rejected workbook.
      this.log.warn({ fileId, reason: message.split('\n')[0] }, 'parse failed');
      return 'parse_failed';
    }

    this.repo.saveParseResult(fileId, statement, rows, 'parsed');
    this.repo.saveFileIdentifiers(fileId, statement.ibans, selfPans(statement));
    return this.resolveAccount(fileId, statement, rows);
  }

  /**
   * The way out of a generic-layout file, which `GENERIC_PROFILE_USED` refuses
   * to push until someone says what the columns mean.
   *
   * Confirming a column map is only useful if the file in front of you can then
   * be read again with it — otherwise the confirmation applies to the *next*
   * upload of that layout and never to this one. That is what the stored
   * original is for.
   *
   * The override is keyed by layout signature, so answering once fixes every
   * past and future file from the same bank.
   */
  async applyLayout(
    fileId: number,
    columnMap: ColumnMap,
    label: string | null,
  ): Promise<FileStatus> {
    const file = this.repo.getFile(fileId);
    if (!file) throw new LayoutRefusedError('not_found', `file ${fileId} not found`);

    const signature = this.repo.getLayoutSignature(fileId);
    if (!signature) {
      throw new LayoutRefusedError(
        'not_parsed',
        'this file has no layout signature yet, so there is nothing to map columns onto',
      );
    }

    const bytes = this.blobs === null ? null : await this.blobs.get(file.contentHash);
    if (!bytes) {
      throw new LayoutRefusedError(
        'no_original',
        'the original file is no longer stored, so it cannot be read again. The next upload of this layout will use the confirmed columns.',
      );
    }

    // Re-parsing replaces every row of the file, so rows already in Actual would
    // lose the ledger entry that says so. saveParseResult refuses this too; here
    // it can say how many.
    const pushed = this.repo.pushedRowCount(fileId);
    if (pushed > 0) {
      throw new LayoutRefusedError(
        'already_pushed',
        `${pushed} of this file's rows are already in Actual, so it cannot be read again from scratch`,
      );
    }

    this.repo.saveLayoutOverride(signature, columnMap, label);

    const status = await this.parseAndResolve(fileId, bytes);
    this.log.info({ fileId, signature, status }, 'reparsed with a confirmed column map');
    return status;
  }

  private async resolveAccount(
    fileId: number,
    statement: ParsedStatement,
    rows: readonly FingerprintedRow[],
  ): Promise<FileStatus> {
    const accounts = await this.actual.getAccounts();
    this.repo.upsertAccounts(
      accounts.map((a) => ({
        id: a.id,
        name: a.name,
        officialName: a.officialName,
        externalId: a.externalId,
        note: a.note,
        offbudget: a.offbudget,
        closed: a.closed,
      })),
    );

    const input: DetectionInput = {
      ibans: statement.ibans,
      selfPans: selfPans(statement),
      layoutSignature: statement.layoutSignature,
      profileId: statement.profileId,
      sheetName: statement.sheetName,
      statementKind: statement.statementKind,
      periodFrom: statement.periodFrom,
      periodTo: statement.periodTo,
      openingBalanceCents: statement.openingBalanceCents,
      balanceChainOk: statement.balanceChainOk,
      currency: statement.currency,
      rows: statement.rows.map((r) => ({
        postDate: r.postDate,
        amountCents: r.amountCents,
        conceptRaw: r.conceptRaw,
      })),
    };

    const open = accounts.filter((a) => !a.closed);
    const balances = new Map<string, number>();
    const windows = new Map<string, Awaited<ReturnType<ActualPort['getTransactions']>>>();

    if (statement.periodFrom && statement.periodTo) {
      const window = overlapWindow(
        statement.periodFrom,
        statement.periodTo,
        this.config.detection.toleranceDays,
      );
      const dayBefore = window.from;
      for (const account of open) {
        balances.set(account.id, await this.actual.getAccountBalance(account.id, dayBefore));
        windows.set(
          account.id,
          await this.actual.getTransactions(account.id, window.from, window.to),
        );
      }
    }

    const detection = detectAccount(
      input,
      {
        accounts,
        identities: this.repo.listIdentities(),
        hints: this.repo.listHints(),
        balances,
        windows,
      },
      this.config.detection,
    );

    const candidates: AccountCandidate[] = detection.candidates.map((c) => ({
      accountId: c.accountId,
      accountName: c.accountName,
      score: c.score,
      basis: c.basis,
      reasons: c.reasons,
      matchedPairs: c.matchedPairs,
    }));

    if (!detection.resolved || !detection.accountId) {
      this.repo.saveDetection(fileId, {
        status: 'needs_account',
        accountId: null,
        score: detection.score,
        basis: detection.basis,
        reason: detection.reason,
        candidates,
      });
      return 'needs_account';
    }

    this.repo.saveDetection(fileId, {
      status: 'account_resolved',
      accountId: detection.accountId,
      score: detection.score,
      basis: detection.basis,
      reason: null,
      candidates,
    });

    await this.bindAndMatch(fileId, detection.accountId, rows);
    this.learn(fileId, detection.accountId, statement);
    return 'matched';
  }

  /** The user picking an account by hand takes the same path, and learns from it. */
  async assignAccount(fileId: number, accountId: string, remember: boolean): Promise<FileStatus> {
    const file = this.repo.getFile(fileId);
    if (!file) throw new Error(`file ${fileId} not found`);

    this.repo.saveDetection(fileId, {
      status: 'account_resolved',
      accountId,
      score: 1,
      basis: 'identity',
      reason: null,
      candidates: file.candidates,
    });

    // Recompute occurrences from what is stored, so fingerprints stay derived
    // from the data rather than from anything the request supplied.
    const stored = this.repo.getTransactions(fileId);
    await this.bindAndMatch(fileId, accountId, assignOccurrences(stored));

    if (remember) this.learnFromManualAssignment(fileId, accountId);
    return 'matched';
  }

  /**
   * The second file from the same source resolves at step 1, instantly, with
   * zero API calls. Learning is upsert-only, and every learned mapping is
   * visible and revocable in Settings.
   */
  private learnFromManualAssignment(fileId: number, accountId: string): void {
    const file = this.repo.getFile(fileId);
    if (!file) return;

    const signature = this.repo.getLayoutSignature(fileId);
    if (signature) {
      this.repo.learnIdentity({
        kind: 'layout_signature',
        value: signature,
        accountId,
        origin: 'user',
      });
    }
    for (const iban of this.repo.getFileIbans(fileId)) {
      this.repo.learnIdentity({ kind: 'iban', value: iban, accountId, origin: 'user' });
    }
    for (const pan of this.repo.getFilePans(fileId)) {
      this.repo.learnIdentity({ kind: 'pan', value: pan, accountId, origin: 'user' });
    }
    if (file.profileId) this.repo.bumpHint('profile_id', file.profileId, accountId, true);
  }

  /** Learning after an automatic resolution reinforces, but never as 'user'. */
  private learn(fileId: number, accountId: string, statement: ParsedStatement): void {
    this.repo.learnIdentity({
      kind: 'layout_signature',
      value: statement.layoutSignature,
      accountId,
      origin: 'learned',
    });
    for (const iban of statement.ibans) {
      this.repo.learnIdentity({ kind: 'iban', value: iban, accountId, origin: 'learned' });
    }
    // Self-role PANs too, matching what a manual assignment learns. Without this
    // a card statement that resolved on its own threw away its strongest
    // identity token and the next month's export fell back to overlap scoring —
    // and nothing could recognise 'TRASPASO A <pan>' as pointing at this account.
    for (const pan of selfPans(statement)) {
      this.repo.learnIdentity({ kind: 'pan', value: pan, accountId, origin: 'learned' });
    }
    this.repo.bumpHint('profile_id', statement.profileId, accountId, true);
  }

  private async bindAndMatch(
    fileId: number,
    accountId: string,
    rows: readonly FingerprintedRow[],
  ): Promise<void> {
    // Fingerprints were NULL until the account was known.
    const bound = bindToAccount(rows, accountId);
    this.repo.bindFingerprints(
      fileId,
      bound.map((r) => ({
        sheetRow: r.sheetRow,
        fingerprint: r.fingerprint!,
        importedId: r.importedId!,
      })),
    );

    await this.matchAgainstActual(fileId, accountId);
  }

  async matchAgainstActual(fileId: number, accountId: string): Promise<void> {
    const stored = this.repo.getTransactions(fileId);
    if (stored.length === 0) return;

    const pushed = this.repo.pushedFingerprints();
    const dates = stored.map((t) => t.postDate).sort();
    const window = overlapWindow(
      dates[0]!,
      dates[dates.length - 1]!,
      this.config.matcher.toleranceDays,
    );

    const actualRows = await this.actual.getTransactions(accountId, window.from, window.to);

    const matchable: MatchableRow[] = stored.map((t) => ({
      id: t.id,
      postDate: t.postDate,
      amountCents: t.amountCents,
      conceptRaw: t.conceptRaw,
      payeeName: t.payeeName,
      importedId: t.importedId,
      fingerprint: t.fingerprint,
      alreadyPushed: t.fingerprint !== null && pushed.has(t.fingerprint),
    }));

    const matches = matchRows(matchable, actualRows, this.config.matcher);
    this.repo.saveMatches(
      fileId,
      matches.map((m) => ({
        rowId: m.rowId,
        state: m.state,
        score: m.score,
        actualTxnId: m.actualTxnId,
        candidates: m.candidates.map((c) => ({
          actualTxnId: c.actualTxnId,
          score: c.score,
          dateScore: c.dateScore,
          conceptScore: c.conceptScore,
          deltaDays: c.deltaDays,
          actualDate: c.actualDate,
          actualPayee: c.actualPayee,
          actualAmountCents: c.actualAmountCents,
        })),
      })),
    );
    // A row an overlapping statement already put in Actual is retired here
    // rather than left pending: matchRows has just called it 'already_pushed',
    // and a row no push can ever send must not be counted as outstanding.
    this.repo.retireSupersededRows(fileId);
    // Not a hardcoded 'matched': re-checking a file that has already been sent
    // must not walk its status backwards to "ready to send" when there is
    // nothing left to send. The push ledger is what decides.
    this.repo.finalizeFileStatus(fileId, { hadFailure: false });
  }
}

/**
 * A PAN is the statement's own only when it appears in the title/header block or
 * repeatedly across concepts. A counterparty PAN in a single transfer line is
 * not this account's identity.
 */
function selfPans(statement: ParsedStatement): string[] {
  if (statement.statementKind !== 'card') return [];
  const counts = new Map<string, number>();
  for (const pan of statement.pans) {
    const occurrences = statement.rows.filter((r) => r.conceptRaw.includes(pan)).length;
    counts.set(pan, occurrences);
  }
  // On a card statement the card's own number recurs; a counterparty's does not.
  return statement.pans.filter((p) => (counts.get(p) ?? 0) >= 1);
}
