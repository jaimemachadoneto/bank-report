import type {
  FileStatus,
  PushPreview,
  PushPreviewRow,
  PushResult,
  ReconcileResult,
} from '@bank-report/shared';
import type { ActualPort, ImportOptions, ImportTransaction } from '../actual/port.js';
import type { AttemptedRow, PushCandidate, Repository } from '../db/repository.js';
import { SILENT_LOGGER, errorMessage, type Logger } from '../observability/logging.js';
import { TransferService } from './transfers.js';

export interface PushConfig {
  /** Actual handles far more, but a smaller batch bounds what one crash costs. */
  readonly batchSize: number;
  /** How long a push may hold a file before another request may take it over. */
  readonly leaseMs: number;
}

export const DEFAULT_PUSH_CONFIG: PushConfig = {
  batchSize: 250,
  leaseMs: 5 * 60 * 1000,
};

/**
 * Both overrides are deliberate. `reimportDeleted: false` means a transaction
 * the user deletes inside Actual stays deleted instead of returning on the next
 * push. `'original'` stops Actual title-casing payees we already cleaned; the
 * raw bank string always also goes into `imported_payee`, which is what Actual's
 * own fuzzy matcher compares against.
 */
const PUSH_OPTIONS: ImportOptions = {
  defaultCleared: true,
  reimportDeleted: false,
  payeeNameNormalization: 'original',
};

/** Refusals the caller can act on, as opposed to a bug. */
export class PushRefusedError extends Error {
  constructor(
    readonly code:
      'not_found' | 'no_account' | 'blocked_by_diagnostic' | 'push_in_progress' | 'run_not_found',
    message: string,
  ) {
    super(message);
    this.name = 'PushRefusedError';
  }
}

/**
 * Everything that writes to Actual.
 *
 * Recovery is re-run, not rollback, and that is safe purely because
 * `imported_id` is content-derived: a row already in Actual hits reconcile
 * pass 1 and is never added twice. So every method here is re-runnable, and the
 * repair path (`reconcilePushRun`) is read-only against Actual.
 */
export class PushService {
  constructor(
    private readonly repo: Repository,
    private readonly actual: ActualPort,
    private readonly config: PushConfig = DEFAULT_PUSH_CONFIG,
    private readonly log: Logger = SILENT_LOGGER,
    /**
     * Sending is also the moment a transfer can be completed, so the two are
     * one action rather than two buttons: by the time a send finishes, the
     * second half of a pair is in Actual and the pair can be joined.
     */
    private readonly transfers: TransferService = new TransferService(repo, actual, undefined, log),
  ) {}

  /**
   * A side-effect-free preview, straight from Actual's own reconcile pass via
   * `dryRun`. This is the only honest way to say "will be added": our matcher's
   * window is +/-3 days and Actual's is +/-7, so Actual may merge a row we would
   * have called new.
   */
  async preview(fileId: number): Promise<PushPreview> {
    const { file, accountId } = this.requireResolvedFile(fileId);
    const candidates = this.repo.selectPushCandidates(fileId);

    const rows: PushPreviewRow[] = [];
    for (const batch of chunk(candidates, this.config.batchSize)) {
      const result = await this.actual.importTransactions(
        accountId,
        batch.map(toImportTransaction),
        { ...PUSH_OPTIONS, dryRun: true },
      );
      // Key on imported_id, never on array index: updatedPreview holds only the
      // matched rows, and only some of those carry `existing`.
      const byImportedId = new Map(result.updatedPreview.map((e) => [e.importedId, e.existing]));
      for (const row of batch) {
        const existing = byImportedId.get(row.importedId);
        rows.push({
          transactionId: row.id,
          importedId: row.importedId,
          outcome: existing ? 'merge' : 'add',
          existingActualId: existing?.id ?? null,
        });
      }
    }

    // What the send will do beyond adding rows, so the confirmation covers it:
    // linking edits two transactions that are already in the budget.
    const willLinkTransfers = this.transfers
      .view(
        fileId,
        accountId,
        this.repo.getTransactions(fileId),
        new Set(candidates.map((c) => c.id)),
      )
      .filter((t) => t.linkState === 'linkable').length;

    return {
      fileId: file.id,
      accountId,
      willAdd: rows.filter((r) => r.outcome === 'add').length,
      willMerge: rows.filter((r) => r.outcome === 'merge').length,
      willLinkTransfers,
      rows,
    };
  }

  async push(fileId: number): Promise<PushResult> {
    const { accountId } = this.requireResolvedFile(fileId);

    // Before the candidates are read, so a row another file already put in
    // Actual is counted as done rather than as work this run failed to do.
    this.repo.retireSupersededRows(fileId);

    const until = new Date(Date.now() + this.config.leaseMs).toISOString();
    if (!this.repo.takePushLease(fileId, until)) {
      throw new PushRefusedError('push_in_progress', `a push of file ${fileId} is already running`);
    }

    const candidates = this.repo.selectPushCandidates(fileId);
    const runId = this.repo.createPushRun({
      fileId,
      accountId,
      requested: candidates.length,
      dryRun: false,
    });

    // The only thing this app does that changes someone's budget, so it gets a
    // line on the way in as well as on the way out: a run that never reaches
    // 'push finished' is the signature of the crash reconcilePushRun repairs.
    this.log.info({ fileId, accountId, runId, requested: candidates.length }, 'push started');

    let added = 0;
    let merged = 0;
    let failed = 0;
    let linkedTransfers = 0;
    const errors: string[] = [];
    /**
     * Kept apart from `errors` on purpose: a pair that could not be joined says
     * nothing about whether the rows landed, and the file's status is about the
     * rows. It is still reported, and still written to the run's ledger.
     */
    const linkErrors: string[] = [];

    try {
      let batchIndex = 0;
      for (const batch of chunk(candidates, this.config.batchSize)) {
        const payload = batch.map(toImportTransaction);
        const ids = batch.map((r) => r.id);

        // The payload is persisted before the call, so a crash still leaves the
        // list of imported ids that may or may not have landed.
        const batchId = this.repo.createPushBatch(runId, batchIndex++, payload);
        this.repo.setPushState(ids, 'pushing');

        try {
          const preview = await this.actual.importTransactions(accountId, payload, {
            ...PUSH_OPTIONS,
            dryRun: true,
          });
          this.repo.savePushBatchPreview(batchId, preview);

          const result = await this.actual.importTransactions(accountId, payload, {
            ...PUSH_OPTIONS,
            dryRun: false,
          });
          this.repo.finishPushBatch(batchId, result.errors.length > 0 ? 'failed' : 'done', result);

          if (result.errors.length > 0) {
            errors.push(...result.errors);
            this.repo.setPushState(ids, 'failed');
            failed += batch.length;
            continue;
          }

          // importTransactions returns id arrays with no mapping back to input
          // rows. One extra read closes the gap exactly, because imported_id is
          // unique per account.
          const landed = await this.actual.findByImportedIds(
            accountId,
            payload.map((p) => p.importedId),
          );
          const actualIdByImportedId = new Map(landed.map((t) => [t.importedId!, t.id]));

          this.repo.markPushed(
            batch.map((row) => ({
              id: row.id,
              actualTxnId: actualIdByImportedId.get(row.importedId) ?? null,
            })),
          );
          added += result.added.length;
          merged += result.updated.length;
        } catch (error) {
          // The write may or may not have landed. 'failed' is the safe guess and
          // reconcilePushRun replaces the guess with what Actual actually holds.
          this.repo.finishPushBatch(batchId, 'failed', { error: errorMessage(error) });
          this.repo.setPushState(ids, 'failed');
          failed += batch.length;
          errors.push(errorMessage(error));
          this.log.error(
            { runId, batchId, rows: ids.length, error: errorMessage(error) },
            'push batch threw: stopping the run',
          );
          break; // Stop rather than hammer a server that just refused us.
        }
      }

      if (added > 0 || merged > 0) {
        try {
          // importTransactions writes to the local embedded budget; sync() is
          // what reaches the server. A failure here leaves the data locally
          // correct and un-synced, so it is retried, never re-sent.
          await this.actual.sync();
        } catch (error) {
          errors.push(`sync failed: ${errorMessage(error)}`);
          this.log.error(
            { runId, added, merged, error: errorMessage(error) },
            'wrote to the local budget but the sync to the server failed',
          );
        }
      }

      // After the rows are in Actual, never before: a pair can only be joined
      // once both of its legs exist there. A failure here is reported and left
      // behind — the transactions are in the budget either way, and linking is
      // re-runnable from the file.
      try {
        const result = await this.transfers.link(fileId);
        linkedTransfers = result.linked;
        linkErrors.push(...result.errors);
      } catch (error) {
        linkErrors.push(`transfer linking failed: ${errorMessage(error)}`);
        this.log.error({ fileId, runId, error: errorMessage(error) }, 'transfer linking threw');
      }
    } finally {
      this.repo.releasePushLease(fileId);
    }

    // What this run pushed can supersede rows in files that overlap it, so
    // their status is recomputed too — otherwise an overlapping statement keeps
    // offering a Send that would put nothing on the wire.
    this.settleSuperseded();

    const status = this.repo.finalizeFileStatus(fileId, {
      hadFailure: failed > 0 || errors.length > 0,
    });
    const allErrors = [...errors, ...linkErrors];
    this.repo.finishPushRun(runId, {
      status: failed > 0 ? 'failed' : 'done',
      added,
      updated: merged,
      errors: allErrors,
    });

    this.log.info(
      {
        fileId,
        runId,
        status,
        requested: candidates.length,
        added,
        merged,
        failed,
        linkedTransfers,
      },
      'push finished',
    );

    return {
      fileId,
      runId,
      status,
      requested: candidates.length,
      added,
      merged,
      failed,
      linkedTransfers,
      errors: allErrors,
    };
  }

  /**
   * Retire every row that is in Actual through a twin, and recompute the status
   * of every file whose verdict comes from the push ledger.
   *
   * Idempotent and local to our own database — it reads no Actual — so boot
   * runs it unconditionally. That matters for the databases written before
   * 'superseded' existed: their rows are retired by migration 004, but the file
   * statuses derived from those rows are stale until something recomputes them,
   * and nothing else ever would.
   */
  settleSuperseded(): readonly { fileId: number; from: FileStatus; to: FileStatus }[] {
    this.repo.retireSupersededRows();

    const changes: { fileId: number; from: FileStatus; to: FileStatus }[] = [];
    for (const fileId of this.repo.ledgerDerivedFiles()) {
      const before = this.repo.getFile(fileId)?.status;
      if (!before) continue;
      const after = this.repo.finalizeFileStatus(fileId, { hadFailure: false });
      if (after !== before) changes.push({ fileId, from: before, to: after });
    }
    return changes;
  }

  /**
   * "Check against Actual" for a whole file: verify every row a push has ever
   * put on the wire, not just the last run's. Read-only against Actual and
   * idempotent, which is what makes it safe to offer as a button.
   */
  async reconcileFile(fileId: number): Promise<ReconcileResult> {
    const file = this.repo.getFile(fileId);
    if (!file) throw new PushRefusedError('not_found', `file ${fileId} not found`);
    if (!file.accountId) {
      throw new PushRefusedError('no_account', `file ${fileId} has no account yet`);
    }

    const run = this.repo.latestPushRun(fileId);
    const result = await this.verify(fileId, file.accountId, this.repo.attemptedRows(fileId));
    return { ...result, runId: run?.id ?? null };
  }

  /**
   * Read Actual by imported_id for every row the run put on the wire and set our
   * state from the truth rather than from our last guess. That covers the
   * nastiest case: the write succeeded but the process died before committing
   * the bookkeeping.
   */
  async reconcilePushRun(runId: number): Promise<ReconcileResult> {
    const run = this.repo.getPushRun(runId);
    if (!run) throw new PushRefusedError('run_not_found', `push run ${runId} not found`);

    const inRun = new Set(this.repo.pushRunImportedIds(runId));
    const rows = this.repo.attemptedRows(run.fileId).filter((r) => inRun.has(r.importedId));

    const result = await this.verify(run.fileId, run.accountId, rows);
    return { ...result, runId };
  }

  /**
   * Absence is only ever read as "not landed" for rows we are unsure about. A
   * row our ledger already calls pushed stays pushed: with `reimportDeleted:
   * false`, a transaction the user deleted inside Actual is absent precisely
   * because it is meant to stay gone, and reopening it would resend it forever.
   */
  private async verify(
    fileId: number,
    accountId: string,
    rows: readonly AttemptedRow[],
  ): Promise<Omit<ReconcileResult, 'runId'>> {
    const landed = await this.actual.findByImportedIds(
      accountId,
      rows.map((r) => r.importedId),
    );
    const actualIdByImportedId = new Map(landed.map((t) => [t.importedId!, t.id]));

    const confirmed: { id: number; actualTxnId: string | null }[] = [];
    const reopened: number[] = [];

    for (const row of rows) {
      const actualTxnId = actualIdByImportedId.get(row.importedId);
      if (actualTxnId !== undefined) {
        confirmed.push({ id: row.id, actualTxnId });
      } else if (row.pushState !== 'pushed') {
        reopened.push(row.id);
      }
    }

    this.repo.markPushed(confirmed);
    this.repo.setPushState(reopened, 'pending');
    this.repo.releasePushLease(fileId);
    const status = this.repo.finalizeFileStatus(fileId, { hadFailure: reopened.length > 0 });

    return { fileId, status, confirmed: confirmed.length, reopened: reopened.length };
  }

  /**
   * Boot repair. A process killed mid-push leaves the file in 'pushing' with a
   * lease nobody will ever release; once the lease expires, reconciling the run
   * is both safe and read-only against Actual.
   */
  async recoverInterruptedPushes(): Promise<readonly ReconcileResult[]> {
    const results: ReconcileResult[] = [];
    for (const fileId of this.repo.filesWithExpiredPushLease()) {
      // One unrecoverable file must not stop the others from being repaired.
      try {
        results.push(await this.reconcileFile(fileId));
      } catch {
        this.repo.releasePushLease(fileId);
        this.repo.finalizeFileStatus(fileId, { hadFailure: true });
      }
    }
    return results;
  }

  private requireResolvedFile(fileId: number) {
    const file = this.repo.getFile(fileId);
    if (!file) throw new PushRefusedError('not_found', `file ${fileId} not found`);
    if (!file.accountId) {
      throw new PushRefusedError('no_account', `file ${fileId} has no account yet`);
    }
    const blocking = file.diagnostics.filter((d) => d.blocksPush);
    if (blocking.length > 0) {
      throw new PushRefusedError(
        'blocked_by_diagnostic',
        `file ${fileId} is blocked: ${blocking.map((d) => d.code).join(', ')}`,
      );
    }
    return { file, accountId: file.accountId };
  }
}

/**
 * `payee_name` is a format-level strip only; merchant-level renaming stays in
 * Actual's rules engine, which importTransactions runs. The file and row trace
 * lives in our own database, not in Actual's notes.
 */
function toImportTransaction(row: PushCandidate): ImportTransaction {
  return {
    date: row.postDate,
    amount: row.amountCents,
    importedId: row.importedId,
    payeeName: row.payeeName,
    importedPayee: row.conceptRaw,
    notes: row.notes,
    cleared: true,
  };
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}
