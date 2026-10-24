import { addDays, daysBetween, toIsoDate } from '@bank-report/shared';
import type {
  ActualAccountInfo,
  ActualPayee,
  ActualPort,
  ActualTransaction,
  BudgetMonth,
  ImportOptions,
  ImportResult,
  ImportTransaction,
  LedgerTransaction,
  TransferLeg,
  TransferLinkOutcome,
  UpdatedPreviewEntry,
} from './port.js';

/** Actual's fuzzy window. Deliberately wider than our own matcher's +/-3. */
const FUZZY_WINDOW_DAYS = 7;

let nextId = 1;
function newId(prefix: string): string {
  return `${prefix}-${nextId++}`;
}

/** A transaction as a test or the seed writes it: the category rides along. */
export type FakeTransactionInput = Partial<ActualTransaction> & {
  readonly category?: string | null;
  readonly startingBalance?: boolean;
};

export interface FakeSeed {
  readonly accounts?: readonly Partial<ActualAccountInfo>[];
  readonly transactions?: readonly FakeTransactionInput[];
}

interface FakeCategoryGroup {
  readonly id: string;
  readonly name: string;
  readonly isIncome: boolean;
  readonly categories: { readonly id: string; readonly name: string }[];
}

/**
 * An in-memory ActualPort that reimplements the reconcile algorithm read from
 * loot-core/src/server/accounts/sync.ts:
 *
 *   pass 1  exact imported_id within the account
 *   pass 2  fuzzy: amount exactly equal, date within +/-7 days, nearest first,
 *           preferring a payee match
 *   pass 3  first available in the window
 *
 * A hasMatched set stops two incoming rows claiming one existing transaction.
 * On a match it updates with `existing.payee || trans.payee` semantics, so it
 * never overwrites a payee the user already set. Reconciled rows are skipped.
 *
 * strictIdChecking defaults true and is not exposed through the real API: if
 * both our row and the existing row carry an imported_id, no fuzzy match
 * happens. That is why our matcher must be the gate and Actual's dedup is only
 * a backstop.
 */
export class FakeActual implements ActualPort {
  private accounts: ActualAccountInfo[] = [];
  private transactions: ActualTransaction[] = [];
  /** Kept beside the transaction because the port's own shape has no category. */
  private readonly categoryOf = new Map<string, string | null>();
  private readonly startingBalances = new Set<string>();
  private readonly groups: FakeCategoryGroup[] = [];
  /** `${month}:${categoryId}` -> budgeted cents. */
  private readonly budgeted = new Map<string, number>();
  /** month -> its budget note. */
  private readonly budgetNotes = new Map<string, string>();
  syncCount = 0;

  constructor(seed: FakeSeed = {}) {
    for (const a of seed.accounts ?? []) this.addAccount(a);
    for (const t of seed.transactions ?? []) this.addTransaction(t);
  }

  addAccount(partial: Partial<ActualAccountInfo>): ActualAccountInfo {
    const account: ActualAccountInfo = {
      id: partial.id ?? newId('acct'),
      name: partial.name ?? 'Account',
      officialName: partial.officialName ?? null,
      externalId: partial.externalId ?? null,
      note: partial.note ?? null,
      offbudget: partial.offbudget ?? false,
      closed: partial.closed ?? false,
    };
    this.accounts.push(account);
    return account;
  }

  addCategoryGroup(group: { id: string; name: string; isIncome?: boolean }): void {
    this.groups.push({ ...group, isIncome: group.isIncome ?? false, categories: [] });
  }

  addCategory(groupId: string, category: { id: string; name: string }): void {
    const group = this.groups.find((g) => g.id === groupId);
    if (!group) throw new Error(`no category group ${groupId}`);
    group.categories.push(category);
  }

  setBudgetAmount(month: string, categoryId: string, cents: number): void {
    this.budgeted.set(`${month}:${categoryId}`, cents);
  }

  setBudgetNote(month: string, note: string | null): void {
    if (note === null) this.budgetNotes.delete(month);
    else this.budgetNotes.set(month, note);
  }

  /**
   * Actual's Transfer menu: the amount leaves one category's budget and joins
   * the other's ('to-budget' on either side stands for the unassigned pot),
   * and a line in Actual's own words
   * is appended to the month's note. `madeOn` stands in for the day Actual
   * would stamp, so tests do not depend on the clock.
   */
  transferBudget(month: string, from: string, to: string, cents: number, madeOn: string): void {
    const key = (id: string) => `${month}:${id}`;
    const move = (id: string, delta: number) => {
      if (id !== 'to-budget') this.budgeted.set(key(id), (this.budgeted.get(key(id)) ?? 0) + delta);
    };
    move(from, -cents);
    move(to, cents);
    const name = (id: string) =>
      id === 'to-budget'
        ? 'To Budget'
        : this.groups.flatMap((g) => g.categories).find((c) => c.id === id)?.name;
    const existing = this.budgetNotes.get(month);
    this.budgetNotes.set(
      month,
      `${existing ? `${existing}\n` : ''}- Reassigned €${(cents / 100).toFixed(2)} from ${name(from)} → ${name(to)} on ${madeOn}`,
    );
  }

  addTransaction(partial: FakeTransactionInput): ActualTransaction {
    const txn: ActualTransaction = {
      id: partial.id ?? newId('txn'),
      account: partial.account ?? this.accounts[0]?.id ?? 'acct-0',
      date: partial.date ?? '2026-01-01',
      amount: partial.amount ?? 0,
      payeeName: partial.payeeName ?? null,
      importedPayee: partial.importedPayee ?? null,
      importedId: partial.importedId ?? null,
      notes: partial.notes ?? null,
      cleared: partial.cleared ?? true,
      reconciled: partial.reconciled ?? false,
      isChild: partial.isChild ?? false,
      tombstone: partial.tombstone ?? false,
      transferId: partial.transferId ?? null,
    };
    this.transactions.push(txn);
    this.categoryOf.set(txn.id, partial.category ?? null);
    if (partial.startingBalance) this.startingBalances.add(txn.id);
    return txn;
  }

  async getAccounts(): Promise<readonly ActualAccountInfo[]> {
    return [...this.accounts];
  }

  /**
   * Actual creates one transfer payee per account, named after the account, and
   * keeps it for the account's life. Only those are modelled: ordinary payees
   * live on the transaction as a name here, exactly as importTransactions
   * writes them.
   */
  async getPayees(): Promise<readonly ActualPayee[]> {
    return this.accounts.map((account) => ({
      id: `payee-transfer-${account.id}`,
      name: account.name,
      transferAccountId: account.id,
    }));
  }

  async getAccountBalance(accountId: string, cutoff?: string): Promise<number> {
    return this.transactions
      .filter(
        (t) =>
          t.account === accountId &&
          !t.tombstone &&
          !t.isChild &&
          (cutoff === undefined || t.date <= cutoff),
      )
      .reduce((sum, t) => sum + t.amount, 0);
  }

  async getTransactions(
    accountId: string,
    start: string,
    end: string,
  ): Promise<readonly ActualTransaction[]> {
    // Always filter is_child: a split parent's children would double-count.
    return this.transactions.filter(
      (t) =>
        t.account === accountId && !t.tombstone && !t.isChild && t.date >= start && t.date <= end,
    );
  }

  async findByImportedIds(
    accountId: string,
    importedIds: readonly string[],
  ): Promise<readonly ActualTransaction[]> {
    const wanted = new Set(importedIds);
    return this.transactions.filter(
      (t) =>
        t.account === accountId &&
        !t.tombstone &&
        t.importedId !== null &&
        wanted.has(t.importedId),
    );
  }

  async importTransactions(
    accountId: string,
    incoming: readonly ImportTransaction[],
    options: ImportOptions = {},
  ): Promise<ImportResult> {
    const dryRun = options.dryRun ?? true;
    const reimportDeleted = options.reimportDeleted ?? true;
    const normalization = options.payeeNameNormalization ?? 'title-case';

    const added: string[] = [];
    const updated: string[] = [];
    const updatedPreview: UpdatedPreviewEntry[] = [];
    const hasMatched = new Set<string>();

    for (const row of incoming) {
      const existing = this.reconcile(accountId, row, hasMatched, reimportDeleted);

      if (existing) {
        hasMatched.add(existing.id);
        updated.push(existing.id);
        updatedPreview.push({ importedId: row.importedId, existing });
        if (!dryRun) this.applyUpdate(existing, row, normalization);
        continue;
      }

      const id = newId('txn');
      added.push(id);
      updatedPreview.push({ importedId: row.importedId, existing: null });
      if (!dryRun) {
        this.transactions.push({
          id,
          account: accountId,
          date: row.date,
          amount: row.amount,
          payeeName: normalization === 'original' ? row.payeeName : titleCase(row.payeeName),
          importedPayee: row.importedPayee,
          importedId: row.importedId,
          notes: row.notes,
          cleared: row.cleared || (options.defaultCleared ?? false),
          reconciled: false,
          isChild: false,
          tombstone: false,
          transferId: null,
        });
      }
    }

    return { errors: [], added, updated, updatedPreview };
  }

  private reconcile(
    accountId: string,
    row: ImportTransaction,
    hasMatched: ReadonlySet<string>,
    reimportDeleted: boolean,
  ): ActualTransaction | null {
    const inAccount = this.transactions.filter(
      (t) =>
        t.account === accountId &&
        !t.isChild &&
        !hasMatched.has(t.id) &&
        (reimportDeleted ? true : !t.tombstone),
    );

    // Pass 1: exact imported_id. Reconciled rows are still returned here,
    // but applyUpdate refuses to touch them.
    const exact = inAccount.find((t) => t.importedId === row.importedId && !t.tombstone);
    if (exact) return exact;

    // A deleted row stays deleted when reimportDeleted is false.
    const deletedMatch = this.transactions.find(
      (t) => t.account === accountId && t.importedId === row.importedId && t.tombstone,
    );
    if (deletedMatch && !reimportDeleted) return deletedMatch;

    const from = addDays(toIsoDate(row.date), -FUZZY_WINDOW_DAYS);
    const to = addDays(toIsoDate(row.date), FUZZY_WINDOW_DAYS);

    const candidates = inAccount.filter((t) => {
      if (t.tombstone || t.reconciled) return false;
      if (t.amount !== row.amount) return false; // amount must be exactly equal
      if (t.date < from || t.date > to) return false;
      // strictIdChecking: if both sides carry an imported_id, no fuzzy match.
      if (t.importedId !== null && row.importedId !== null) return false;
      return true;
    });
    if (candidates.length === 0) return null;

    // Nearest first, preferring a payee match.
    const scored = candidates
      .map((t) => ({
        txn: t,
        distance: Math.abs(daysBetween(toIsoDate(row.date), toIsoDate(t.date))),
        payeeMatch:
          t.payeeName !== null && t.payeeName.toLowerCase() === row.payeeName.toLowerCase(),
      }))
      .sort((a, b) => {
        if (a.payeeMatch !== b.payeeMatch) return a.payeeMatch ? -1 : 1;
        return a.distance - b.distance;
      });

    return scored[0]?.txn ?? null;
  }

  private applyUpdate(
    existing: ActualTransaction,
    row: ImportTransaction,
    normalization: 'original' | 'title-case',
  ): void {
    // Actual refuses to touch reconciled transactions.
    if (existing.reconciled) return;

    const index = this.transactions.findIndex((t) => t.id === existing.id);
    if (index < 0) return;

    const incomingPayee = normalization === 'original' ? row.payeeName : titleCase(row.payeeName);

    this.transactions[index] = {
      ...existing,
      // existing.payee || trans.payee: never overwrite what the user set.
      payeeName: existing.payeeName || incomingPayee,
      notes: existing.notes || row.notes,
      // Stamping our imported_id converts a fuzzy match into an exact pass-1
      // match that is immune to re-push forever.
      importedId: existing.importedId ?? row.importedId,
      importedPayee: existing.importedPayee ?? row.importedPayee,
    };
  }

  /**
   * The end state of Actual's own two-step link, read from
   * loot-core/src/server/transactions/transfer.ts.
   *
   * `updateTransfer` copies the edited leg's note, amount and payee onto the
   * other one, so linking a pair the way the desktop client does — set each
   * leg's payee to the other account's transfer payee, and each leg's
   * transfer_id to the other leg — settles on exactly this: cross-linked ids,
   * transfer payees on both sides, and *one* note across the pair.
   *
   * Categories are not modelled here. Actual clears them on both legs when the
   * two accounts are both on-budget or both off-budget, which is why the UI says
   * so before the user asks for this.
   */
  async linkTransfer(primary: TransferLeg, counterpart: TransferLeg): Promise<TransferLinkOutcome> {
    const a = this.live().find((t) => t.id === primary.transactionId);
    const b = this.live().find((t) => t.id === counterpart.transactionId);
    if (!a || !b) return { status: 'refused', reason: 'missing_transaction' };
    if (a.account !== primary.accountId || b.account !== counterpart.accountId) {
      return { status: 'refused', reason: 'account_mismatch' };
    }
    if (a.transferId !== null || b.transferId !== null) {
      return { status: 'refused', reason: 'already_transfer' };
    }
    // Actual refuses to edit a reconciled transaction, and a transfer is an edit.
    if (a.reconciled || b.reconciled) return { status: 'refused', reason: 'reconciled' };
    if (a.amount !== -b.amount) return { status: 'refused', reason: 'amounts_not_opposite' };

    const payees = await this.getPayees();
    const forPrimary = payees.find((p) => p.transferAccountId === primary.accountId);
    const forCounterpart = payees.find((p) => p.transferAccountId === counterpart.accountId);
    if (!forPrimary || !forCounterpart) return { status: 'refused', reason: 'no_transfer_payee' };

    this.replace(a.id, {
      payeeName: forCounterpart.name,
      transferId: b.id,
      notes: a.notes,
    });
    this.replace(b.id, {
      payeeName: forPrimary.name,
      transferId: a.id,
      notes: a.notes,
    });
    return { status: 'linked' };
  }

  private replace(id: string, fields: Partial<ActualTransaction>): void {
    const index = this.transactions.findIndex((t) => t.id === id);
    if (index >= 0) this.transactions[index] = { ...this.transactions[index]!, ...fields };
  }

  async deleteTransaction(id: string): Promise<void> {
    const index = this.transactions.findIndex((t) => t.id === id);
    if (index >= 0) {
      this.transactions[index] = { ...this.transactions[index]!, tombstone: true };
    }
  }

  async getBudgetMonths(): Promise<readonly string[]> {
    const months = new Set<string>();
    for (const key of this.budgeted.keys()) months.add(key.slice(0, 7));
    for (const t of this.live()) months.add(t.date.slice(0, 7));
    return [...months].sort();
  }

  async getBudgetNote(month: string): Promise<string | null> {
    return this.budgetNotes.get(month) ?? null;
  }

  /** Each category's on-budget activity in the month. */
  private async activityIn(month: string): Promise<Map<string, number>> {
    const ledger = await this.getLedger(`${month}-01`, `${month}-31`);
    const activity = new Map<string, number>();
    for (const t of ledger) {
      if (t.offbudget || t.categoryId === null) continue;
      activity.set(t.categoryId, (activity.get(t.categoryId) ?? 0) + t.amount);
    }
    return activity;
  }

  /**
   * What `month` starts with, as Actual's envelope budget works it out by
   * default: a category's positive balance rolls over, and an overspent one
   * starts the next month at zero, the overspending being taken from that
   * month's "To budget" instead. Money left unassigned rolls over too. The
   * per-category "rollover overspending" flag and "hold for next month" are
   * not modelled.
   */
  private async carriedInto(month: string): Promise<{
    categories: Map<string, number>;
    toBudget: number;
    overspent: number;
  }> {
    const months = (await this.getBudgetMonths()).filter((m) => m < month);
    let categories = new Map<string, number>();
    let toBudget = 0;
    let overspent = 0;
    for (const m of months) {
      const activity = await this.activityIn(m);
      const next = new Map<string, number>();
      let income = 0;
      let budgeted = 0;
      let nextOverspent = 0;
      for (const g of this.groups) {
        for (const c of g.categories) {
          if (g.isIncome) {
            income += activity.get(c.id) ?? 0;
            continue;
          }
          const assigned = this.budgeted.get(`${m}:${c.id}`) ?? 0;
          budgeted += assigned;
          const balance = (categories.get(c.id) ?? 0) + assigned + (activity.get(c.id) ?? 0);
          next.set(c.id, Math.max(0, balance));
          nextOverspent += Math.min(0, balance);
        }
      }
      toBudget = toBudget + income + overspent - budgeted;
      categories = next;
      overspent = nextOverspent;
    }
    return { categories, toBudget, overspent };
  }

  /**
   * Actual's spreadsheet reduced to what the report reads: activity is the sum
   * of the month's on-budget transactions in the category, and balance is the
   * envelope: carried in + budgeted + activity.
   */
  async getBudgetMonth(month: string): Promise<BudgetMonth> {
    const activity = await this.activityIn(month);
    const start = await this.carriedInto(month);
    const carried = start.categories;

    const groups = this.groups.map((g) => ({
      id: g.id,
      name: g.name,
      isIncome: g.isIncome,
      hidden: false,
      categories: g.categories.map((c) => {
        const budgeted = g.isIncome ? 0 : (this.budgeted.get(`${month}:${c.id}`) ?? 0);
        const moved = activity.get(c.id) ?? 0;
        return {
          id: c.id,
          name: c.name,
          groupId: g.id,
          isIncome: g.isIncome,
          hidden: false,
          budgeted,
          activity: moved,
          balance: g.isIncome ? moved : (carried.get(c.id) ?? 0) + budgeted + moved,
        };
      }),
    }));

    const sum = (income: boolean, pick: (c: { budgeted: number; activity: number }) => number) =>
      groups
        .filter((g) => g.isIncome === income)
        .flatMap((g) => g.categories)
        .reduce((total, c) => total + pick(c), 0);

    const totalIncome = sum(true, (c) => c.activity);
    // Negative, as Actual's envelope budget reports it: `total-budgeted` is
    // the negated sum of the group budgets.
    const totalBudgeted = -sum(false, (c) => c.budgeted);
    return {
      month,
      totalBudgeted,
      totalIncome,
      totalSpent: sum(false, (c) => c.activity),
      // Last month's leftover, this month's income, less last month's
      // overspending and what was assigned (`totalBudgeted` is negative).
      toBudget: start.toBudget + totalIncome + start.overspent + totalBudgeted,
      groups,
    };
  }

  async getLedger(start: string, end: string): Promise<readonly LedgerTransaction[]> {
    const offbudget = new Set(this.accounts.filter((a) => a.offbudget).map((a) => a.id));
    return this.live()
      .filter((t) => t.date >= start && t.date <= end)
      .map((t) => ({
        id: t.id,
        account: t.account,
        date: t.date,
        amount: t.amount,
        payeeName: t.payeeName,
        categoryId: this.categoryOf.get(t.id) ?? null,
        notes: t.notes,
        offbudget: offbudget.has(t.account),
        transferId: t.transferId,
        startingBalance: this.startingBalances.has(t.id),
      }));
  }

  async sync(): Promise<void> {
    this.syncCount++;
  }

  /** Test helper: everything currently live in an account. */
  live(accountId?: string): readonly ActualTransaction[] {
    return this.transactions.filter(
      (t) => !t.tombstone && (accountId === undefined || t.account === accountId),
    );
  }
}

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(' ')
    .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}
