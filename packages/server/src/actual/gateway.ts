import { mkdirSync } from 'node:fs';
import type * as ActualApiModule from '@actual-app/api';
import type {
  ActualAccountInfo,
  ActualPort,
  ActualTransaction,
  ImportOptions,
  ImportResult,
  ImportTransaction,
  UpdatedPreviewEntry,
} from './port.js';

type ActualApi = typeof ActualApiModule;

export interface ActualGatewayOptions {
  readonly serverURL: string;
  readonly password: string;
  readonly syncId: string;
  /** A full local copy of the budget lives here. Give it a persistent volume. */
  readonly dataDir: string;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

/** Every field we read off an account, which getAccounts() alone does not expose. */
interface AccountRow {
  id: string;
  name: string;
  offbudget: boolean | null;
  closed: boolean | null;
  official_name: string | null;
  account_id: string | null;
}

interface TransactionRow {
  id: string;
  account: string;
  date: string;
  amount: number | null;
  payee_name: string | null;
  imported_payee: string | null;
  imported_id: string | null;
  notes: string | null;
  cleared: boolean | null;
  reconciled: boolean | null;
  is_child: boolean | null;
  tombstone: boolean | null;
}

/**
 * The real ActualPort, over @actual-app/api.
 *
 * Two properties of that package drive this whole design. It is a **process-
 * global singleton** built for one-shot scripts, so concurrent use corrupts the
 * local budget cache — every call therefore goes through one serializing queue,
 * and that is a second, independent reason the deployment stays at one replica.
 * And `downloadBudget` pulls a full local copy of whatever sync id it is given,
 * so connecting is expensive and happens once, lazily, on first use.
 *
 * The import itself is dynamic: with no Actual credentials configured the
 * process never loads four megabytes of budget engine it will not use.
 */
export class ActualGateway implements ActualPort {
  private ready: Promise<ActualApi> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: ActualGatewayOptions) {}

  private async connect(): Promise<ActualApi> {
    const api = await import('@actual-app/api');
    // init() documents dataDir as having to exist already.
    mkdirSync(this.options.dataDir, { recursive: true });

    this.options.log?.('connecting to Actual', { serverURL: this.options.serverURL });
    await api.init({
      dataDir: this.options.dataDir,
      serverURL: this.options.serverURL,
      password: this.options.password,
    });
    // syncId is positional here, contradicting the documentation reference page.
    await api.downloadBudget(this.options.syncId);
    this.options.log?.('budget downloaded', { syncId: this.options.syncId });
    return api;
  }

  /** A failed connect is never cached: one flaky boot must not poison the process. */
  private ensureReady(): Promise<ActualApi> {
    this.ready ??= this.connect().catch((error: unknown) => {
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  /**
   * Runs `fn` with no Actual operation of ours in flight — the same queue every
   * call goes through, so the local budget cache is not being written by this
   * process while it is copied off disk.
   *
   * Deliberately does not connect: quiescing a gateway nobody has used yet must
   * not trigger a full budget download. And deliberately best-effort — it holds
   * off *our* callers, not loot-core's own timers. The authoritative copy of the
   * budget is the Actual server; this is a second one.
   */
  async withQuiescedCache<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private run<T>(operation: (api: ActualApi) => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => operation(await this.ensureReady()));
    // Keep the chain alive past a rejection, or one error deadlocks every
    // later call behind it.
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async getAccounts(): Promise<readonly ActualAccountInfo[]> {
    return this.run(async (api) => {
      const { data } = (await api.aqlQuery(
        api
          .q('accounts')
          .select(['id', 'name', 'offbudget', 'closed', 'official_name', 'account_id']),
      )) as { data: AccountRow[] };

      const accounts: ActualAccountInfo[] = [];
      for (const row of data) {
        // The note is where a user is asked to paste the IBAN, which turns
        // account detection from scoring into a lookup.
        const note = await api.getNote(row.id);
        accounts.push({
          id: row.id,
          name: row.name,
          officialName: row.official_name,
          externalId: row.account_id,
          note: note?.note ?? null,
          offbudget: row.offbudget === true,
          closed: row.closed === true,
        });
      }
      return accounts;
    });
  }

  async getAccountBalance(accountId: string, cutoff?: string): Promise<number> {
    return this.run(async (api) =>
      cutoff === undefined
        ? api.getAccountBalance(accountId)
        : api.getAccountBalance(accountId, localMidnight(cutoff)),
    );
  }

  async getTransactions(
    accountId: string,
    start: string,
    end: string,
  ): Promise<readonly ActualTransaction[]> {
    return this.run(async (api) => {
      const { data } = (await api.aqlQuery(
        transactionFields(
          api
            .q('transactions')
            .filter({ account: accountId, date: { $gte: start, $lte: end }, is_child: false }),
        ),
      )) as { data: TransactionRow[] };
      return data.map(toActualTransaction);
    });
  }

  async findByImportedIds(
    accountId: string,
    importedIds: readonly string[],
  ): Promise<readonly ActualTransaction[]> {
    if (importedIds.length === 0) return [];
    return this.run(async (api) => {
      const { data } = (await api.aqlQuery(
        transactionFields(
          api.q('transactions').filter({
            account: accountId,
            imported_id: { $oneof: [...importedIds] },
            is_child: false,
          }),
        ),
      )) as { data: TransactionRow[] };
      return data.map(toActualTransaction);
    });
  }

  async importTransactions(
    accountId: string,
    transactions: readonly ImportTransaction[],
    options: ImportOptions = {},
  ): Promise<ImportResult> {
    return this.run(async (api) => {
      const result = await api.importTransactions(
        accountId,
        transactions.map((t) => ({
          account: accountId,
          date: t.date,
          amount: t.amount,
          imported_id: t.importedId,
          payee_name: t.payeeName,
          imported_payee: t.importedPayee,
          ...(t.notes === null ? {} : { notes: t.notes }),
          cleared: t.cleared,
        })),
        {
          ...(options.defaultCleared === undefined
            ? {}
            : { defaultCleared: options.defaultCleared }),
          ...(options.reimportDeleted === undefined
            ? {}
            : { reimportDeleted: options.reimportDeleted }),
          ...(options.payeeNameNormalization === undefined
            ? {}
            : { payeeNameNormalization: options.payeeNameNormalization }),
          ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }),
        },
      );

      // updatedPreview carries the whole transaction, not an imported id, and
      // holds only the matched rows — so correlate on imported_id and never on
      // array index.
      const updatedPreview: UpdatedPreviewEntry[] = result.updatedPreview.flatMap((entry) => {
        const importedId = entry.transaction.imported_id;
        if (importedId === undefined) return [];
        return [
          {
            importedId,
            existing: entry.existing ? toActualTransaction(fromEntity(entry.existing)) : null,
          },
        ];
      });

      return {
        errors: result.errors.map((e) => e.message),
        added: result.added,
        updated: result.updated,
        updatedPreview,
      };
    });
  }

  async deleteTransaction(id: string): Promise<void> {
    await this.run(async (api) => api.deleteTransaction(id));
  }

  async sync(): Promise<void> {
    await this.run(async (api) => api.sync());
  }

  /** Releases the budget cleanly; a killed process is handled by push recovery. */
  async shutdown(): Promise<void> {
    if (!this.ready) return;
    await this.run(async (api) => api.shutdown());
  }
}

function transactionFields(query: ReturnType<ActualApi['q']>): ReturnType<ActualApi['q']> {
  return (
    query
      .select([
        'id',
        'account',
        'date',
        'amount',
        { payee_name: 'payee.name' },
        'imported_payee',
        'imported_id',
        'notes',
        'cleared',
        'reconciled',
        'is_child',
        'tombstone',
      ])
      // Without this a split parent's children come back too, and an amount-exact
      // query double-counts in both the matcher and the overlap scorer.
      .options({ splits: 'grouped' })
  );
}

function toActualTransaction(row: TransactionRow): ActualTransaction {
  return {
    id: row.id,
    account: row.account,
    date: row.date,
    amount: row.amount ?? 0,
    payeeName: row.payee_name,
    importedPayee: row.imported_payee,
    importedId: row.imported_id,
    notes: row.notes,
    cleared: row.cleared === true,
    reconciled: row.reconciled === true,
    isChild: row.is_child === true,
    tombstone: row.tombstone === true,
  };
}

/** updatedPreview hands back entities, not query rows, with the payee as an id. */
function fromEntity(entity: {
  id: string;
  account: string;
  date: string;
  amount?: number;
  notes?: string;
  imported_id?: string;
  imported_payee?: string;
  cleared?: boolean;
  reconciled?: boolean;
  is_child?: boolean;
  tombstone?: boolean;
}): TransactionRow {
  return {
    id: entity.id,
    account: entity.account,
    date: entity.date,
    amount: entity.amount ?? 0,
    payee_name: null,
    imported_payee: entity.imported_payee ?? null,
    imported_id: entity.imported_id ?? null,
    notes: entity.notes ?? null,
    cleared: entity.cleared ?? null,
    reconciled: entity.reconciled ?? null,
    is_child: entity.is_child ?? null,
    tombstone: entity.tombstone ?? null,
  };
}

/**
 * getAccountBalance takes a Date and reduces it to a calendar day. Parsing an
 * ISO date string gives UTC midnight, which in any negative-offset timezone is
 * the day before — so build the date in local time instead.
 */
function localMidnight(isoDate: string): Date {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year!, month! - 1, day!);
}
