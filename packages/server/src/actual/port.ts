/**
 * The only interface the rest of the server knows about Actual Budget.
 * real.ts wraps @actual-app/api behind a serializing mutex; fake.ts is an
 * in-memory implementation that reimplements Actual's reconcile semantics.
 *
 * Because the fake is a behavioural contract rather than a stub, the parsers,
 * the matcher, the detector and the entire UI are buildable and fully testable
 * before any credential exists.
 */

export interface ActualAccountInfo {
  readonly id: string;
  readonly name: string;
  readonly officialName: string | null;
  readonly externalId: string | null;
  readonly note: string | null;
  readonly offbudget: boolean;
  readonly closed: boolean;
}

export interface ActualTransaction {
  readonly id: string;
  readonly account: string;
  readonly date: string;
  readonly amount: number;
  readonly payeeName: string | null;
  readonly importedPayee: string | null;
  readonly importedId: string | null;
  readonly notes: string | null;
  readonly cleared: boolean;
  readonly reconciled: boolean;
  readonly isChild: boolean;
  readonly tombstone: boolean;
  /** The other leg, when Actual already holds this transaction as a transfer. */
  readonly transferId: string | null;
}

/**
 * Actual keeps one payee per account — the "transfer payee" — and a transaction
 * pointing at one is what *makes* it a transfer. `transferAccountId` is the
 * account that payee stands for, and it is null for an ordinary merchant.
 */
export interface ActualPayee {
  readonly id: string;
  readonly name: string;
  readonly transferAccountId: string | null;
}

/** One side of a transfer: a transaction that already exists in Actual. */
export interface TransferLeg {
  readonly transactionId: string;
  readonly accountId: string;
}

/**
 * Why a pair was left alone. Every one of these is a fact about the budget that
 * the user can act on, which is why linking answers rather than throws.
 */
export type TransferLinkRefusal =
  | 'missing_transaction'
  | 'already_transfer'
  | 'reconciled'
  | 'account_mismatch'
  | 'amounts_not_opposite'
  | 'no_transfer_payee';

export type TransferLinkOutcome =
  | { readonly status: 'linked' }
  | { readonly status: 'refused'; readonly reason: TransferLinkRefusal };

/**
 * One budget category as `getBudgetMonth` reports it. For an expense category
 * `activity` is what Actual calls `spent` (negative for an outflow); for an
 * income category it is what Actual calls `received`. One name, because the
 * report treats both as the month's movement in that category.
 */
export interface BudgetCategory {
  readonly id: string;
  readonly name: string;
  readonly groupId: string;
  readonly isIncome: boolean;
  readonly hidden: boolean;
  readonly budgeted: number;
  readonly activity: number;
  /**
   * What the envelope holds at the end of the month: carried in from last
   * month + budgeted + activity. So what was carried in is
   * `balance - budgeted - activity`, which Actual does not report on its own.
   */
  readonly balance: number;
}

export interface BudgetGroup {
  readonly id: string;
  readonly name: string;
  readonly isIncome: boolean;
  readonly hidden: boolean;
  readonly categories: readonly BudgetCategory[];
}

export interface BudgetMonth {
  /** 'YYYY-MM' */
  readonly month: string;
  readonly totalBudgeted: number;
  readonly totalIncome: number;
  readonly totalSpent: number;
  readonly toBudget: number;
  readonly groups: readonly BudgetGroup[];
}

/**
 * A transaction as the budget sees it: split children rather than their
 * parent, because a split is where the categories are, and with the account's
 * on/off-budget flag joined in.
 */
export interface LedgerTransaction {
  readonly id: string;
  readonly account: string;
  readonly date: string;
  readonly amount: number;
  readonly payeeName: string | null;
  readonly categoryId: string | null;
  readonly notes: string | null;
  readonly offbudget: boolean;
  readonly transferId: string | null;
  /**
   * Actual's own opening-balance entry for an account. It is booked to the
   * "Starting Balances" income category, but it is money that was already
   * there, not money earned.
   */
  readonly startingBalance: boolean;
}

export interface ImportTransaction {
  readonly date: string;
  readonly amount: number;
  readonly importedId: string;
  readonly payeeName: string;
  readonly importedPayee: string;
  readonly notes: string | null;
  readonly cleared: boolean;
}

export interface ImportOptions {
  readonly defaultCleared?: boolean;
  /** Actual's default is true; we override to false so user deletions stick. */
  readonly reimportDeleted?: boolean;
  /** Actual's default title-cases our payees; 'original' keeps them. */
  readonly payeeNameNormalization?: 'original' | 'title-case';
  readonly dryRun?: boolean;
}

export interface UpdatedPreviewEntry {
  readonly importedId: string;
  readonly existing: ActualTransaction | null;
}

export interface ImportResult {
  readonly errors: readonly string[];
  readonly added: readonly string[];
  readonly updated: readonly string[];
  readonly updatedPreview: readonly UpdatedPreviewEntry[];
}

export interface ActualPort {
  getAccounts(): Promise<readonly ActualAccountInfo[]>;
  getPayees(): Promise<readonly ActualPayee[]>;
  getAccountBalance(accountId: string, cutoff?: string): Promise<number>;
  getTransactions(
    accountId: string,
    start: string,
    end: string,
  ): Promise<readonly ActualTransaction[]>;
  findByImportedIds(
    accountId: string,
    importedIds: readonly string[],
  ): Promise<readonly ActualTransaction[]>;
  importTransactions(
    accountId: string,
    transactions: readonly ImportTransaction[],
    options?: ImportOptions,
  ): Promise<ImportResult>;
  deleteTransaction(id: string): Promise<void>;
  /**
   * Joins two transactions Actual already holds into the two legs of one
   * transfer, leaving `primary`'s note on both — Actual keeps one note across a
   * pair, so one of the two bank concepts has to win.
   *
   * Nothing is created and nothing is deleted: this is the one write in the app
   * that edits transactions already in the budget, and it edits only the three
   * fields a transfer is made of.
   */
  linkTransfer(primary: TransferLeg, counterpart: TransferLeg): Promise<TransferLinkOutcome>;
  /** Read-only, for the check-in report: the months Actual has a budget for. */
  getBudgetMonths(): Promise<readonly string[]>;
  getBudgetMonth(month: string): Promise<BudgetMonth>;
  /**
   * The month's budget note, which is also where Actual appends a line for
   * every move between categories made with its Transfer or Cover menus — the
   * only record of them it keeps. Null when the month has no note.
   */
  getBudgetNote(month: string): Promise<string | null>;
  /** Every live transaction in every account, both dates inclusive. */
  getLedger(start: string, end: string): Promise<readonly LedgerTransaction[]>;
  sync(): Promise<void>;
}
