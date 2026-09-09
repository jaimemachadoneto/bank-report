import type { SourceFile, TransactionRow } from '@bank-report/shared';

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

export interface FileDetail {
  file: SourceFile;
  transactions: (TransactionRow & { id: number })[];
  discarded: { sheetRow: number; reason: string; raw: unknown[] }[];
  /** Keyed by transaction id, best candidate first. */
  matchCandidates: Record<number, MatchCandidate[]>;
}

export interface AccountSummary {
  id: string;
  name: string;
  offbudget: boolean;
  closed: boolean;
  note: string | null;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `${response.status} ${response.statusText}`);
  }
  return (await response.json()) as T;
}

export const api = {
  listFiles: () => request<{ files: SourceFile[] }>('/api/files'),
  getFile: (id: number) => request<FileDetail>(`/api/files/${id}`),
  listAccounts: () => request<{ accounts: AccountSummary[] }>('/api/accounts'),

  upload: async (files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append('file', file);
    const response = await fetch('/api/files', { method: 'POST', body: form });
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()) as {
      uploaded: { fileId: number; duplicate: boolean; status: string; filename: string }[];
    };
  },

  assignAccount: (fileId: number, accountId: string, remember: boolean) =>
    request<FileDetail>(`/api/files/${fileId}/account`, {
      method: 'POST',
      body: JSON.stringify({ accountId, remember }),
    }),

  recheck: (fileId: number) =>
    request<FileDetail>(`/api/files/${fileId}/recheck`, { method: 'POST' }),

  setInclude: (transactionId: number, include: boolean) =>
    request<{ ok: boolean }>(`/api/transactions/${transactionId}/include`, {
      method: 'POST',
      body: JSON.stringify({ include }),
    }),
};
