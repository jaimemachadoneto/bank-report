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
  /**
   * Pairs that become one Actual transfer once this send lands. Counted in the
   * preview because linking edits two transactions that are already in the
   * budget, and that is not something to do without saying so first.
   */
  willLinkTransfers: z.number().int().default(0),
  rows: z.array(pushPreviewRowSchema),
});
export type PushPreview = z.infer<typeof pushPreviewSchema>;

/**
 * A row id rather than a pair: the server works out what it is half of, so a
 * request can never ask for two transactions of its own choosing to be joined.
 */
export const linkTransfersRequestSchema = z.object({
  rowId: z.number().int().optional(),
});

export const setIncludeRequestSchema = z.object({
  include: z.boolean(),
  reason: z.string().nullable().optional(),
});

export const checkinDecisionSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().trim().min(1).max(500),
  done: z.boolean(),
  carriedFrom: z.number().int().nullable(),
});

/** Every field optional: the screen saves notes, decisions and the review separately. */
export const updateCheckinRequestSchema = z
  .object({
    notes: z.string().max(20_000).optional(),
    decisions: z.array(checkinDecisionSchema).max(100).optional(),
    reviewed: z.boolean().optional(),
  })
  .strict();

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
  /** Pairs joined into one Actual transfer after the rows landed. */
  linkedTransfers: z.number().int().default(0),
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

export const backupListingSchema = z.object({
  name: z.string(),
  kind: z.enum(['database', 'actual-cache', 'replaced']),
  bytes: z.number().int(),
  modified: z.string(),
  /** Only a database copy can be restored; the cache archive is unpacked by hand. */
  restorable: z.boolean(),
});
export type BackupListing = z.infer<typeof backupListingSchema>;

export const candidateSummarySchema = z.object({
  bytes: z.number().int(),
  files: z.number().int(),
  transactions: z.number().int(),
  pushed: z.number().int(),
  schemaVersion: z.number().int(),
});
export type CandidateSummary = z.infer<typeof candidateSummarySchema>;

/**
 * A restore is staged, then confirmed, and only applied by the next boot — so
 * the UI has to be able to show a pending one that survives a page reload.
 */
export const pendingRestoreSchema = z.object({
  status: z.enum(['staged', 'confirmed']),
  source: z.string(),
  stagedAt: z.string(),
  summary: candidateSummarySchema,
});
export type PendingRestore = z.infer<typeof pendingRestoreSchema>;

export const backupsResponseSchema = z.object({
  backups: z.array(backupListingSchema),
  pending: pendingRestoreSchema.nullable(),
  /** What restoring would replace, so the confirmation can show both sides. */
  current: candidateSummarySchema,
});
export type BackupsResponse = z.infer<typeof backupsResponseSchema>;

export const restoreRequestSchema = z.object({
  name: z.string().min(1).max(128),
});

/**
 * Enough of the original sheet to point at a column, and no more. The grid is
 * capped server-side: this is a picker, not a spreadsheet viewer.
 */
export const fileGridSchema = z.object({
  sheetName: z.string(),
  headerRow: z.number().int().nullable(),
  /** Row-major, already trimmed to the computed used range. */
  rows: z.array(z.array(z.string())),
  truncated: z.boolean(),
  columnMap: columnMapSchema.nullable(),
});
export type FileGrid = z.infer<typeof fileGridSchema>;

export const applyLayoutRequestSchema = z.object({
  columnMap: columnMapSchema,
  /** A name for this bank's layout, shown wherever the override is listed. */
  label: z.string().max(120).nullable().optional(),
});
