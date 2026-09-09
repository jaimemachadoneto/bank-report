import { addDays, daysBetween, toIsoDate } from '@bank-report/shared';
import type {
  ActualAccountInfo,
  ActualPort,
  ActualTransaction,
  ImportOptions,
  ImportResult,
  ImportTransaction,
  UpdatedPreviewEntry,
} from './port.js';

/** Actual's fuzzy window. Deliberately wider than our own matcher's +/-3. */
const FUZZY_WINDOW_DAYS = 7;

let nextId = 1;
function newId(prefix: string): string {
  return `${prefix}-${nextId++}`;
}

export interface FakeSeed {
  readonly accounts?: readonly Partial<ActualAccountInfo>[];
  readonly transactions?: readonly Partial<ActualTransaction>[];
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

  addTransaction(partial: Partial<ActualTransaction>): ActualTransaction {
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
    };
    this.transactions.push(txn);
    return txn;
  }

  async getAccounts(): Promise<readonly ActualAccountInfo[]> {
    return [...this.accounts];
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

  async deleteTransaction(id: string): Promise<void> {
    const index = this.transactions.findIndex((t) => t.id === id);
    if (index >= 0) {
      this.transactions[index] = { ...this.transactions[index]!, tombstone: true };
    }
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
