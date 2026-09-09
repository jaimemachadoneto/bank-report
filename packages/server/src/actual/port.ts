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
  sync(): Promise<void>;
}
