import type {
  AuthStatus,
  BackupsResponse,
  Checkin,
  CheckinDecision,
  CheckinList,
  ColumnMap,
  FileGrid,
  MonthlyReport,
  PendingRestore,
  PushPreview,
  PushResult,
  ReconcileResult,
  SourceFile,
  TransactionRow,
} from '@bank-report/shared';

/** The evidence behind one match decision. */
export interface MatchCandidate {
  actualTxnId: string;
  score: number;
  dateScore: number;
  conceptScore: number;
  deltaDays: number;
  actualDate: string;
  actualPayee: string | null;
  actualAmountCents: number;
  chosen?: boolean;
}

/**
 * What stands between a detected pair and a real Actual transfer.
 *
 * Both waits — the rows not being in Actual yet, the other statement not having
 * been uploaded — hold nothing back: the rows are sent either way.
 */
export type TransferLinkState = 'linked' | 'linkable' | 'not_in_actual' | 'no_counterpart';

/** A movement between two of the user's own accounts, as the server sees it. */
export interface DetectedTransfer {
  rowId: number;
  counterpartAccountId: string;
  counterpartAccountName: string;
  token: string;
  counterpartRowId: number | null;
  counterpartFilename: string | null;
  counterpartDate: string | null;
  deltaDays: number | null;
  beyondMergeWindow: boolean;
  linkState: TransferLinkState;
  linkedAt: string | null;
}

export type TransferLinkRefusal =
  | 'missing_transaction'
  | 'already_transfer'
  | 'reconciled'
  | 'account_mismatch'
  | 'amounts_not_opposite'
  | 'no_transfer_payee';

export interface TransferLinkSummary {
  fileId: number;
  linked: number;
  refused: { rowId: number; reason: TransferLinkRefusal }[];
  errors: string[];
}

/** What one file of an upload did. Every file gets one, including the ones that failed. */
export interface UploadOutcome {
  filename: string;
  fileId: number | null;
  duplicate: boolean;
  status: string | null;
  rowCount: number;
  previousFilename: string | null;
  previousUploadedAt: string | null;
  error: string | null;
}

export interface FileDetail {
  file: SourceFile;
  transactions: (TransactionRow & { id: number })[];
  discarded: { sheetRow: number; reason: string; raw: unknown[] }[];
  /** Keyed by transaction id, best candidate first. */
  matchCandidates: Record<number, MatchCandidate[]>;
  transfers: DetectedTransfer[];
}

export interface AccountSummary {
  id: string;
  name: string;
  offbudget: boolean;
  closed: boolean;
  note: string | null;
}

/** Carries the server's refusal code, so the UI can explain rather than dump JSON. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  const response = await fetch(url, { ...init, headers });

  if (!response.ok) {
    const body = await response.text();
    let code: string | null = null;
    let message = body || `${response.status} ${response.statusText}`;
    try {
      const parsed = JSON.parse(body) as { error?: string; code?: string };
      code = parsed.code ?? null;
      message = parsed.error ?? message;
    } catch {
      // A non-JSON body is already the best message we have.
    }
    throw new ApiError(response.status, code, message);
  }

  return (await response.json()) as T;
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/auth/status'),

  login: (password: string) =>
    request<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listFiles: () => request<{ files: SourceFile[] }>('/api/files'),
  getFile: (id: number) => request<FileDetail>(`/api/files/${id}`),
  listAccounts: () => request<{ accounts: AccountSummary[] }>('/api/accounts'),

  upload: async (files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append('file', file);
    const response = await fetch('/api/files', { method: 'POST', body: form });
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()) as { uploaded: UploadOutcome[] };
  },

  assignAccount: (fileId: number, accountId: string, remember: boolean) =>
    request<FileDetail>(`/api/files/${fileId}/account`, {
      method: 'POST',
      body: JSON.stringify({ accountId, remember }),
    }),

  recheck: (fileId: number) =>
    request<FileDetail>(`/api/files/${fileId}/recheck`, { method: 'POST' }),

  previewPush: (fileId: number) => request<PushPreview>(`/api/files/${fileId}/push/preview`),

  push: (fileId: number) => request<PushResult>(`/api/files/${fileId}/push`, { method: 'POST' }),

  reconcile: (fileId: number) =>
    request<ReconcileResult>(`/api/files/${fileId}/reconcile`, { method: 'POST' }),

  /** With no row, every pair of the file that can be linked is. */
  linkTransfers: (fileId: number, rowId?: number) =>
    request<TransferLinkSummary>(`/api/files/${fileId}/transfers/link`, {
      method: 'POST',
      body: JSON.stringify(rowId === undefined ? {} : { rowId }),
    }),

  setInclude: (transactionId: number, include: boolean) =>
    request<{ ok: boolean }>(`/api/transactions/${transactionId}/include`, {
      method: 'POST',
      body: JSON.stringify({ include }),
    }),

  getGrid: (fileId: number) => request<FileGrid>(`/api/files/${fileId}/grid`),

  rawFileUrl: (fileId: number) => `/api/files/${fileId}/raw`,

  applyLayout: (fileId: number, columnMap: ColumnMap, label: string | null) =>
    request<FileDetail & { status: string }>(`/api/files/${fileId}/layout`, {
      method: 'POST',
      body: JSON.stringify({ columnMap, label }),
    }),

  listReportMonths: () => request<{ months: string[]; current: string }>('/api/report/months'),

  getReport: (month: string, refresh = false) =>
    request<MonthlyReport>(`/api/report/${month}${refresh ? '?refresh=1' : ''}`),

  listCheckins: (month: string) => request<CheckinList>(`/api/report/${month}/checkins`),

  startCheckin: (month: string) =>
    request<Checkin>(`/api/report/${month}/checkins`, { method: 'POST' }),

  updateCheckin: (
    id: number,
    patch: { notes?: string; decisions?: readonly CheckinDecision[]; reviewed?: boolean },
  ) => request<Checkin>(`/api/checkins/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),

  listBackups: () => request<BackupsResponse>('/api/backups'),

  runBackup: () =>
    request<{ db: string; actual: string | null }>('/api/backups', { method: 'POST' }),

  /**
   * A link, not fetch(). The response is a file, and letting the browser do it
   * means the download survives navigating away and lands in the usual place.
   */
  backupDownloadUrl: (name: string) => `/api/backups/${encodeURIComponent(name)}`,

  stageRestore: (name: string) =>
    request<{ pending: PendingRestore }>('/api/backups/restore', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  uploadRestore: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const response = await fetch('/api/backups/upload', { method: 'POST', body: form });
    if (!response.ok) {
      const body = await response.text();
      let code: string | null = null;
      let message = body || `${response.status} ${response.statusText}`;
      try {
        const parsed = JSON.parse(body) as { error?: string; code?: string };
        code = parsed.code ?? null;
        message = parsed.error ?? message;
      } catch {
        // Already the best message we have.
      }
      throw new ApiError(response.status, code, message);
    }
    return (await response.json()) as { pending: PendingRestore };
  },

  cancelRestore: () =>
    request<{ cancelled: boolean }>('/api/backups/restore', { method: 'DELETE' }),

  /**
   * The server stops itself once this returns, so the request failing to
   * complete is a normal outcome rather than an error worth showing.
   */
  confirmRestore: () =>
    request<{ pending: PendingRestore }>('/api/backups/restore/confirm', { method: 'POST' }),
};
