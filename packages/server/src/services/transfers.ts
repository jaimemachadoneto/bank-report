import { addDays, toIsoDate } from '@bank-report/shared';
import type { ActualPort, TransferLinkRefusal } from '../actual/port.js';
import type { Repository } from '../db/repository.js';
import {
  DEFAULT_TRANSFER_CONFIG,
  detectTransfers,
  type DetectedTransfer,
  type TransferConfig,
} from '../domain/transfers.js';
import { SILENT_LOGGER, type Logger } from '../observability/logging.js';

/**
 * What can be done about one detected pair, right now.
 *
 * `not_in_actual` and `no_counterpart` are waits rather than problems: the first
 * resolves when the rows are sent, the second when the other bank's statement is
 * uploaded. Neither holds anything back — both rows are still sent as normal.
 */
export type TransferLinkState = 'linked' | 'linkable' | 'not_in_actual' | 'no_counterpart';

export interface TransferView extends DetectedTransfer {
  readonly linkState: TransferLinkState;
  readonly linkedAt: string | null;
}

export interface TransferLinkSummary {
  readonly fileId: number;
  readonly linked: number;
  /** Pairs Actual would not take, each with the reason, so the UI can explain. */
  readonly refused: readonly { rowId: number; reason: TransferLinkRefusal }[];
  readonly errors: readonly string[];
}

export interface TransferRow {
  readonly id: number;
  readonly postDate: string;
  readonly amountCents: number;
  readonly conceptRaw: string;
}

/**
 * Turning a detected pair into a real Actual transfer.
 *
 * The detection half is deliberately recomputed per call rather than stored:
 * the answer changes the moment the other side's statement is uploaded, and a
 * stale "no counterpart yet" would be worse than none. Only the *act* is
 * recorded, because that one is not repeatable.
 *
 * Linking happens after a push rather than during it, and only for pairs whose
 * two legs are both already in Actual. That ordering is what keeps this from
 * inventing transactions: Actual's own transfer handler creates a counterpart
 * when a payee names an account, and the one way to stop it doing that is to
 * hand it both ids at once. See ActualGateway.linkTransfer.
 */
export class TransferService {
  constructor(
    private readonly repo: Repository,
    private readonly actual: ActualPort,
    private readonly config: TransferConfig = DEFAULT_TRANSFER_CONFIG,
    private readonly log: Logger = SILENT_LOGGER,
  ) {}

  /**
   * Every pair this file is half of, with what stands between it and a transfer.
   *
   * `assumePushed` answers the question a push preview has to ask — *would* this
   * pair become a transfer if these rows landed — without pretending they have.
   */
  view(
    fileId: number,
    accountId: string | null,
    transactions: readonly TransferRow[],
    assumePushed: ReadonlySet<number> = new Set(),
  ): TransferView[] {
    if (!accountId || transactions.length === 0) return [];

    const dates = transactions.map((t) => t.postDate).sort();
    const window = {
      from: addDays(toIsoDate(dates[0]!), -this.config.toleranceDays),
      to: addDays(toIsoDate(dates[dates.length - 1]!), this.config.toleranceDays),
    };

    const detected = detectTransfers(
      {
        accountId,
        rows: transactions,
        identities: this.repo.listIdentitiesWithNames(),
        counterparts: this.repo.transferCounterparts(fileId, window.from, window.to),
      },
      this.config,
    );

    const rowIds = detected.flatMap((d) =>
      d.counterpartRowId === null ? [d.rowId] : [d.rowId, d.counterpartRowId],
    );
    const links = new Map<number, string>();
    for (const link of this.repo.transferLinksFor(rowIds)) {
      links.set(link.rowId, link.linkedAt);
      links.set(link.counterpartRowId, link.linkedAt);
    }
    const inActual = this.repo.pushedActualIds(rowIds);

    return detected.map((transfer) => {
      const linkedAt = links.get(transfer.rowId) ?? null;
      if (linkedAt !== null) return { ...transfer, linkState: 'linked' as const, linkedAt };
      if (transfer.counterpartRowId === null) {
        return { ...transfer, linkState: 'no_counterpart' as const, linkedAt: null };
      }
      const landed = (id: number) => inActual.has(id) || assumePushed.has(id);
      const both = landed(transfer.rowId) && landed(transfer.counterpartRowId);
      return {
        ...transfer,
        linkState: both ? ('linkable' as const) : ('not_in_actual' as const),
        linkedAt: null,
      };
    });
  }

  /**
   * Links the pairs this file is half of. With no `rowId`, every pair that can
   * be linked is; with one, only that pair — which is the button beside a
   * single row.
   *
   * One pair Actual refuses must not stop the others, so a refusal is collected
   * and the loop goes on. The whole thing is safe to re-run: a pair already in
   * the ledger is not offered, and a pair Actual has already made a transfer of
   * comes back `already_transfer` rather than being linked twice.
   */
  async link(fileId: number, rowId?: number): Promise<TransferLinkSummary> {
    const file = this.repo.getFile(fileId);
    if (!file?.accountId) return { fileId, linked: 0, refused: [], errors: [] };

    const accountId = file.accountId;
    const pairs = this.view(fileId, accountId, this.repo.getTransactions(fileId)).filter(
      (t) => t.linkState === 'linkable' && (rowId === undefined || t.rowId === rowId),
    );
    if (pairs.length === 0) return { fileId, linked: 0, refused: [], errors: [] };

    let linked = 0;
    const refused: { rowId: number; reason: TransferLinkRefusal }[] = [];
    const errors: string[] = [];

    for (const pair of pairs) {
      const counterpartRowId = pair.counterpartRowId!;
      const ids = this.repo.pushedActualIds([pair.rowId, counterpartRowId]);
      const actualTxnId = ids.get(pair.rowId);
      const counterpartActualTxnId = ids.get(counterpartRowId);
      if (!actualTxnId || !counterpartActualTxnId) continue;

      try {
        // The row in the file being worked on is the primary: Actual keeps one
        // note across a transfer, and "the statement you are looking at wins" is
        // the only rule a user can predict.
        const outcome = await this.actual.linkTransfer(
          { transactionId: actualTxnId, accountId },
          { transactionId: counterpartActualTxnId, accountId: pair.counterpartAccountId },
        );

        if (outcome.status === 'refused') {
          refused.push({ rowId: pair.rowId, reason: outcome.reason });
          this.log.info(
            { fileId, rowId: pair.rowId, reason: outcome.reason },
            'Actual would not make this pair a transfer',
          );
          continue;
        }

        this.repo.saveTransferLink({
          rowId: pair.rowId,
          counterpartRowId,
          accountId,
          counterpartAccountId: pair.counterpartAccountId,
          actualTxnId,
          counterpartActualTxnId,
        });
        linked++;
      } catch (error) {
        errors.push(String(error));
        this.log.error(
          { fileId, rowId: pair.rowId, error: String(error) },
          'linking a transfer threw',
        );
      }
    }

    if (linked > 0) {
      // Same reason as a push: the write lands in the local budget copy and
      // sync() is what reaches the server.
      try {
        await this.actual.sync();
      } catch (error) {
        errors.push(`sync failed: ${String(error)}`);
      }
      this.log.info({ fileId, linked }, 'linked transfers in Actual');
    }

    return { fileId, linked, refused, errors };
  }
}
