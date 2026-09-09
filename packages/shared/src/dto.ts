import { z } from 'zod';
import {
  DETECTION_BASES,
  DIAGNOSTIC_CODES,
  DISCARD_REASONS,
  FILE_STATUSES,
  MATCH_STATES,
  NEEDS_ACCOUNT_REASONS,
  PUSH_STATES,
  STATEMENT_KINDS,
} from './status.js';

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export const centsSchema = z.number().int();

export const diagnosticSchema = z.object({
  code: z.enum(DIAGNOSTIC_CODES),
  message: z.string(),
  blocksPush: z.boolean(),
  detail: z.record(z.unknown()).optional(),
});
export type Diagnostic = z.infer<typeof diagnosticSchema>;

export const discardedRowSchema = z.object({
  sheetRow: z.number().int(),
  reason: z.enum(DISCARD_REASONS),
  raw: z.array(z.unknown()),
});
export type DiscardedRow = z.infer<typeof discardedRowSchema>;

export const transactionRowSchema = z.object({
  id: z.number().int().optional(),
  sheetRow: z.number().int(),
  bookedDate: isoDateSchema,
  valueDate: isoDateSchema.nullable(),
  postDate: isoDateSchema,
  amountCents: centsSchema,
  balanceCents: centsSchema.nullable(),
  conceptRaw: z.string(),
  conceptNorm: z.string(),
  payeeName: z.string(),
  notes: z.string().nullable(),
  occurrence: z.number().int(),
  fingerprint: z.string().nullable(),
  importedId: z.string().nullable(),
  matchState: z.enum(MATCH_STATES),
  matchScore: z.number().nullable(),
  actualTxnId: z.string().nullable(),
  pushState: z.enum(PUSH_STATES),
  include: z.boolean(),
  skipReason: z.string().nullable(),
});
export type TransactionRow = z.infer<typeof transactionRowSchema>;

export const columnMapSchema = z.object({
  booked: z.number().int().nullable(),
  value: z.number().int().nullable(),
  concept: z.number().int().nullable(),
  amount: z.number().int().nullable(),
  debit: z.number().int().nullable(),
  credit: z.number().int().nullable(),
  balance: z.number().int().nullable(),
});
export type ColumnMap = z.infer<typeof columnMapSchema>;

export const parsedStatementSchema = z.object({
  profileId: z.string(),
  confidence: z.number(),
  reasons: z.array(z.string()),
  statementKind: z.enum(STATEMENT_KINDS),
  sheetName: z.string(),
  headerRow: z.number().int(),
  columnMap: columnMapSchema,
  layoutSignature: z.string(),
  periodFrom: isoDateSchema.nullable(),
  periodTo: isoDateSchema.nullable(),
  openingBalanceCents: centsSchema.nullable(),
  closingBalanceCents: centsSchema.nullable(),
  balanceChainOk: z.boolean().nullable(),
  ibans: z.array(z.string()),
  pans: z.array(z.string()),
  currency: z.string().nullable(),
  minorUnit: z.number().int(),
  rows: z.array(transactionRowSchema),
  discarded: z.array(discardedRowSchema),
  diagnostics: z.array(diagnosticSchema),
});
export type ParsedStatement = z.infer<typeof parsedStatementSchema>;

export const accountCandidateSchema = z.object({
  accountId: z.string(),
  accountName: z.string(),
  score: z.number(),
  basis: z.enum(DETECTION_BASES),
  reasons: z.array(z.string()),
  matchedPairs: z
    .array(
      z.object({
        statementDate: isoDateSchema,
        statementConcept: z.string(),
        actualDate: isoDateSchema,
        actualPayee: z.string(),
        amountCents: centsSchema,
        deltaDays: z.number().int(),
      }),
    )
    .default([]),
});
export type AccountCandidate = z.infer<typeof accountCandidateSchema>;

export const sourceFileSchema = z.object({
  id: z.number().int(),
  filename: z.string(),
  contentHash: z.string(),
  source: z.enum(['upload', 'onedrive']),
  sourceRef: z.string().nullable(),
  status: z.enum(FILE_STATUSES),
  uploadedAt: z.string(),
  profileId: z.string().nullable(),
  statementKind: z.enum(STATEMENT_KINDS).nullable(),
  periodFrom: isoDateSchema.nullable(),
  periodTo: isoDateSchema.nullable(),
  rowCount: z.number().int(),
  matchedCount: z.number().int(),
  newCount: z.number().int(),
  ambiguousCount: z.number().int(),
  /**
   * Rows a send would actually put on the wire. Not the same as newCount:
   * matched rows are pushed too, on purpose, so Actual stamps our imported_id
   * on them and the match becomes permanent.
   */
  pendingCount: z.number().int(),
  balanceChainOk: z.boolean().nullable(),
  accountId: z.string().nullable(),
  accountName: z.string().nullable(),
  accountConfidence: z.number().nullable(),
  accountBasis: z.enum(DETECTION_BASES).nullable(),
  needsAccountReason: z.enum(NEEDS_ACCOUNT_REASONS).nullable(),
  candidates: z.array(accountCandidateSchema),
  diagnostics: z.array(diagnosticSchema),
});
export type SourceFile = z.infer<typeof sourceFileSchema>;

export const actualAccountSchema = z.object({
  id: z.string(),
  name: z.string(),
  offbudget: z.boolean(),
  closed: z.boolean(),
  note: z.string().nullable(),
  balanceCents: centsSchema.nullable(),
});
export type ActualAccount = z.infer<typeof actualAccountSchema>;

export const resolveAccountRequestSchema = z.object({
  accountId: z.string().min(1),
  remember: z.boolean().default(true),
});

export const pushPreviewRowSchema = z.object({
  transactionId: z.number().int(),
  importedId: z.string(),
  outcome: z.enum(['add', 'merge', 'skip']),
  existingActualId: z.string().nullable(),
});
export type PushPreviewRow = z.infer<typeof pushPreviewRowSchema>;

export const pushPreviewSchema = z.object({
  fileId: z.number().int(),
  accountId: z.string(),
  willAdd: z.number().int(),
  willMerge: z.number().int(),
  rows: z.array(pushPreviewRowSchema),
});
export type PushPreview = z.infer<typeof pushPreviewSchema>;

export const setIncludeRequestSchema = z.object({
  include: z.boolean(),
  reason: z.string().nullable().optional(),
});

export const loginRequestSchema = z.object({
  password: z.string().min(1).max(1024),
});

export const authStatusSchema = z.object({
  /** False when no password is configured, which only happens outside production. */
  required: z.boolean(),
  authenticated: z.boolean(),
});
export type AuthStatus = z.infer<typeof authStatusSchema>;

export const pushResultSchema = z.object({
  fileId: z.number().int(),
  runId: z.number().int(),
  status: z.enum(FILE_STATUSES),
  requested: z.number().int(),
  /** Rows Actual created. */
  added: z.number().int(),
  /** Rows Actual merged into a transaction that already existed. */
  merged: z.number().int(),
  failed: z.number().int(),
  errors: z.array(z.string()),
});
export type PushResult = z.infer<typeof pushResultSchema>;

export const reconcileResultSchema = z.object({
  fileId: z.number().int(),
  runId: z.number().int().nullable(),
  status: z.enum(FILE_STATUSES),
  /** Rows Actual confirms it holds, whatever our ledger believed. */
  confirmed: z.number().int(),
  /** Rows the run put on the wire that Actual does not hold, reset to pending. */
  reopened: z.number().int(),
});
export type ReconcileResult = z.infer<typeof reconcileResultSchema>;
