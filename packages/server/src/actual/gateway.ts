import { mkdirSync } from 'node:fs';
import type * as ActualApiModule from '@actual-app/api';
import type {
  ActualAccountInfo,
  ActualPayee,
  ActualPort,
  ActualTransaction,
  BudgetCategory,
  BudgetGroup,
  BudgetMonth,
  ImportOptions,
  ImportResult,
  ImportTransaction,
  TransferLeg,
  LedgerTransaction,
  TransferLinkOutcome,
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
  transfer_id: string | null;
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

  async getPayees(): Promise<readonly ActualPayee[]> {
    return this.run(async (api) => {
      const payees = await api.getPayees();
      return payees.map((p) => ({
        id: p.id!,
        name: p.name,
        transferAccountId: p.transfer_acct ?? null,
      }));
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

  /**
   * Two `updateTransaction` calls, in this order, because Actual's transfer
   * handler is what does the work and it only ever edits the *other* leg.
   *
   * Setting a payee that names an account makes `onUpdate` run
   * `addTransfer` — which invents a second transaction. Passing `transfer_id`
   * in the same call takes the `updateTransfer` branch instead, which links
   * rather than creates. That is the whole trick, and it is why this never
   * writes a transaction the bank did not send.
   *
   * `updateTransfer` also copies the edited leg's notes onto its counterpart,
   * so the *last* call decides the note the pair carries: the primary leg goes
   * second, carrying its own note back over the one the first call overwrote.
   */
  async linkTransfer(primary: TransferLeg, counterpart: TransferLeg): Promise<TransferLinkOutcome> {
    return this.run(async (api) => {
      const { data } = (await api.aqlQuery(
        transactionFields(
          api.q('transactions').filter({
            id: { $oneof: [primary.transactionId, counterpart.transactionId] },
          }),
        ),
      )) as { data: TransactionRow[] };

      const rows = data.map(toActualTransaction);
      const a = rows.find((t) => t.id === primary.transactionId);
      const b = rows.find((t) => t.id === counterpart.transactionId);

      if (!a || !b || a.tombstone || b.tombstone) {
        return { status: 'refused', reason: 'missing_transaction' } as const;
      }
      if (a.account !== primary.accountId || b.account !== counterpart.accountId) {
        return { status: 'refused', reason: 'account_mismatch' } as const;
      }
      if (a.transferId !== null || b.transferId !== null) {
        return { status: 'refused', reason: 'already_transfer' } as const;
      }
      if (a.reconciled || b.reconciled) return { status: 'refused', reason: 'reconciled' } as const;
      if (a.amount !== -b.amount) {
        return { status: 'refused', reason: 'amounts_not_opposite' } as const;
      }

      const payees = await api.getPayees();
      const forPrimary = payees.find((p) => p.transfer_acct === primary.accountId);
      const forCounterpart = payees.find((p) => p.transfer_acct === counterpart.accountId);
      if (!forPrimary?.id || !forCounterpart?.id) {
        return { status: 'refused', reason: 'no_transfer_payee' } as const;
      }

      await api.updateTransaction(counterpart.transactionId, {
        payee: forPrimary.id,
        transfer_id: primary.transactionId,
      });
      await api.updateTransaction(primary.transactionId, {
        payee: forCounterpart.id,
        transfer_id: counterpart.transactionId,
        // Only when there is one to restore: the API takes no null here, and a
        // primary leg with no note leaves the pair carrying the counterpart's,
        // which is the only note the two of them have.
        ...(a.notes === null ? {} : { notes: a.notes }),
      });
      this.options.log?.('linked a transfer', {
        primary: primary.transactionId,
        counterpart: counterpart.transactionId,
      });
      return { status: 'linked' } as const;
    });
  }

  async getBudgetMonths(): Promise<readonly string[]> {
    return this.run(async (api) => api.getBudgetMonths());
  }

  async getBudgetMonth(month: string): Promise<BudgetMonth> {
    return this.run(async (api) => toBudgetMonth(await api.getBudgetMonth(month)));
  }

  async getBudgetNote(month: string): Promise<string | null> {
    // Actual keys a month's budget note as `budget-YYYY-MM`.
    return this.run(async (api) => (await api.getNote(`budget-${month}`))?.note ?? null);
  }

  async getLedger(start: string, end: string): Promise<readonly LedgerTransaction[]> {
    return this.run(async (api) => {
      const { data } = (await api.aqlQuery(
        api
          .q('transactions')
          // `inline` is the default, spelled out because it is the point: split
          // children come back as rows and their parent does not, which is the
          // opposite of what the matcher wants and exactly what a report wants.
          .filter({ date: { $gte: start, $lte: end }, is_parent: false })
          .select([
            'id',
            'account',
            'date',
            'amount',
            { payee_name: 'payee.name' },
            'category',
            'notes',
            'transfer_id',
            { offbudget: 'account.offbudget' },
            'starting_balance_flag',
          ])
          .options({ splits: 'inline' }),
      )) as { data: LedgerRow[] };
      return data.map((row) => ({
        id: row.id,
        account: row.account,
        date: row.date,
        amount: row.amount ?? 0,
        payeeName: row.payee_name,
        categoryId: row.category,
        notes: row.notes,
        offbudget: row.offbudget === true || row.offbudget === 1,
        transferId: row.transfer_id,
        startingBalance: row.starting_balance_flag === true || row.starting_balance_flag === 1,
      }));
    });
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

interface LedgerRow {
  id: string;
  account: string;
  date: string;
  amount: number | null;
  payee_name: string | null;
  category: string | null;
  notes: string | null;
  transfer_id: string | null;
  offbudget: boolean | number | null;
  starting_balance_flag: boolean | number | null;
}

type RawBudgetMonth = Awaited<ReturnType<ActualApi['getBudgetMonth']>>;
type RawRecord = Record<string, unknown>;

/**
 * The upstream type stops at `Record<string, unknown>` below the group, so the
 * fields are read defensively. Shape verified against @actual-app/api 26.9.0's
 * `api/budget-month` handler: an expense group's categories carry `budgeted`,
 * `spent`, `balance`, `carryover`; an income group's carry `received` instead
 * of `spent`, and on an envelope budget no `budgeted` at all.
 */
function toBudgetMonth(raw: RawBudgetMonth): BudgetMonth {
  return {
    month: raw.month,
    totalBudgeted: raw.totalBudgeted,
    totalIncome: raw.totalIncome,
    totalSpent: raw.totalSpent,
    toBudget: raw.toBudget,
    groups: raw.categoryGroups.map((group): BudgetGroup => {
      const isIncome = group.is_income === true;
      return {
        id: String(group.id),
        name: String(group.name),
        isIncome,
        hidden: group.hidden === true,
        categories: (group.categories ?? []).map((c: RawRecord): BudgetCategory => ({
          id: String(c.id),
          name: String(c.name),
          groupId: String(group.id),
          isIncome,
          hidden: c.hidden === true,
          budgeted: numberOr0(c.budgeted),
          activity: numberOr0(isIncome ? c.received : c.spent),
          balance: numberOr0(c.balance),
        })),
      };
    }),
  };
}

function numberOr0(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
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
        'transfer_id',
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
    transferId: row.transfer_id,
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
  transfer_id?: string;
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
    transfer_id: entity.transfer_id ?? null,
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
