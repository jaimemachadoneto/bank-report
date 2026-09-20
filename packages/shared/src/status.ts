export const FILE_STATUSES = [
  'uploaded',
  'parsed',
  'parse_failed',
  'duplicate',
  'needs_account',
  'account_resolved',
  'matched',
  'pushing',
  'consolidated',
  'partially_pushed',
  'push_failed',
] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

export const MATCH_STATES = [
  'pending',
  'already_pushed',
  'matched',
  'ambiguous',
  'unmatched',
] as const;
export type MatchState = (typeof MATCH_STATES)[number];

/**
 * 'superseded' is terminal like 'pushed': the transaction is in Actual, but
 * through another row with the same fingerprint — the same transaction read
 * from an overlapping statement. Only one of the two can be 'pushed', because
 * uq_txn_pushed_fp says so, and the other one needs somewhere to land.
 */
export const PUSH_STATES = [
  'pending',
  'pushing',
  'pushed',
  'superseded',
  'failed',
  'skipped',
] as const;
export type PushState = (typeof PUSH_STATES)[number];

export const STATEMENT_KINDS = ['account', 'card'] as const;
export type StatementKind = (typeof STATEMENT_KINDS)[number];

export const DISCARD_REASONS = [
  'BLANK',
  'REPEATED_HEADER',
  'FOOTER_TOTAL',
  'NO_DATE',
  'NO_AMOUNT',
] as const;
export type DiscardReason = (typeof DISCARD_REASONS)[number];

export const DIAGNOSTIC_CODES = [
  'GENERIC_PROFILE_USED',
  'BALANCE_CHAIN_BROKEN',
  'DUPLICATE_ROW_GROUP',
  'NO_BALANCE_COLUMN',
  'PHANTOM_ROWS_TRIMMED',
  'CARD_INTO_ACCOUNT_WARNING',
  'AMBIGUOUS_ACCOUNT',
] as const;
export type DiagnosticCode = (typeof DIAGNOSTIC_CODES)[number];

export const DETECTION_BASES = ['identity', 'balance_anchor', 'overlap', 'hints'] as const;
export type DetectionBasis = (typeof DETECTION_BASES)[number];

export const NEEDS_ACCOUNT_REASONS = [
  'no_evidence',
  'below_threshold',
  'ambiguous',
  'currency_mismatch',
] as const;
export type NeedsAccountReason = (typeof NEEDS_ACCOUNT_REASONS)[number];
