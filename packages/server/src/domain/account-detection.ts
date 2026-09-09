import {
  addDays,
  daysBetween,
  toIsoDate,
  type DetectionBasis,
  type NeedsAccountReason,
} from '@bank-report/shared';
import type { ActualAccountInfo, ActualTransaction } from '../actual/port.js';
import { normalizeText } from '../parse/sanitize.js';

export interface DetectionConfig {
  readonly acceptScore: number;
  readonly margin: number;
  readonly toleranceDays: number;
  /** Belt and braces on top of signed matching. */
  readonly minOverlapHits: number;
}

export const DEFAULT_DETECTION_CONFIG: DetectionConfig = {
  acceptScore: 0.65,
  margin: 0.15,
  toleranceDays: 3,
  minOverlapHits: 3,
};

export interface StoredIdentity {
  readonly kind: 'iban' | 'iban_last6' | 'pan' | 'pan_last4' | 'layout_signature';
  readonly value: string;
  readonly accountId: string;
  readonly origin: 'user' | 'learned' | 'actual_metadata';
}

export interface StoredHint {
  readonly kind: string;
  readonly value: string;
  readonly accountId: string;
  readonly positive: number;
  readonly negative: number;
}

export interface DetectionInput {
  readonly ibans: readonly string[];
  /** PANs the statement identifies as its *own*, not counterparties'. */
  readonly selfPans: readonly string[];
  readonly layoutSignature: string;
  readonly profileId: string;
  readonly sheetName: string;
  readonly statementKind: 'account' | 'card';
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
  readonly openingBalanceCents: number | null;
  readonly balanceChainOk: boolean | null;
  readonly currency: string | null;
  readonly rows: readonly { postDate: string; amountCents: number; conceptRaw: string }[];
}

export interface CandidateEvidence {
  readonly statementDate: string;
  readonly statementConcept: string;
  readonly actualDate: string;
  readonly actualPayee: string;
  readonly amountCents: number;
  readonly deltaDays: number;
}

export interface ScoredAccount {
  readonly accountId: string;
  readonly accountName: string;
  readonly score: number;
  readonly basis: DetectionBasis;
  readonly reasons: string[];
  readonly matchedPairs: CandidateEvidence[];
}

export interface DetectionResult {
  readonly resolved: boolean;
  readonly accountId: string | null;
  readonly score: number | null;
  readonly basis: DetectionBasis | null;
  readonly reason: NeedsAccountReason | null;
  readonly candidates: ScoredAccount[];
}

export interface DetectionContext {
  readonly accounts: readonly ActualAccountInfo[];
  readonly identities: readonly StoredIdentity[];
  readonly hints: readonly StoredHint[];
  /** Balances as of the day before the statement period starts. */
  readonly balances: ReadonlyMap<string, number>;
  /** Actual rows in the padded statement window, per account. */
  readonly windows: ReadonlyMap<string, readonly ActualTransaction[]>;
}

export function detectAccount(
  input: DetectionInput,
  context: DetectionContext,
  config: DetectionConfig = DEFAULT_DETECTION_CONFIG,
): DetectionResult {
  const open = context.accounts.filter((a) => !a.closed);
  if (open.length === 0) {
    return empty('no_evidence');
  }

  const scores = new Map<string, ScoredAccount>();
  const consider = (candidate: ScoredAccount) => {
    const existing = scores.get(candidate.accountId);
    if (!existing || candidate.score > existing.score) {
      scores.set(candidate.accountId, candidate);
    } else if (existing) {
      existing.reasons.push(...candidate.reasons);
    }
  };

  for (const account of open) {
    const identity = scoreIdentity(input, account, context.identities);
    if (identity) consider(identity);

    const anchor = scoreBalanceAnchor(input, account, context.balances);
    if (anchor) consider(anchor);

    const overlap = scoreOverlap(input, account, context.windows.get(account.id) ?? [], config);
    if (overlap) consider(overlap);

    const hint = scoreHints(input, account, context.hints);
    if (hint) consider(hint);
  }

  const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const runnerUp = ranked[1];

  if (!best || best.score === 0) return { ...empty('no_evidence'), candidates: ranked };

  // Identity beats margin: an IBAN in the account note is not a coincidence.
  if (best.basis === 'identity' && best.score >= 0.9) {
    const tiedIdentities = ranked.filter((r) => r.basis === 'identity' && r.score >= 0.9);
    if (tiedIdentities.length > 1) {
      return { ...empty('ambiguous'), candidates: ranked };
    }
    return {
      resolved: true,
      accountId: best.accountId,
      score: best.score,
      basis: best.basis,
      reason: null,
      candidates: ranked,
    };
  }

  // A weak identity signal - a last-4 or last-6 fragment - is suggestive, never
  // decisive: card fragments collide across a personal account set. Identity
  // either clears 0.90 above, or it only ranks the candidate for the user.
  const weakIdentity = best.basis === 'identity' && best.score < 0.9;

  const margin = best.score - (runnerUp?.score ?? 0);
  if (!weakIdentity && best.score >= config.acceptScore && margin >= config.margin) {
    return {
      resolved: true,
      accountId: best.accountId,
      score: best.score,
      basis: best.basis,
      reason: null,
      candidates: ranked,
    };
  }

  const reason: NeedsAccountReason =
    !weakIdentity && best.score >= config.acceptScore && margin < config.margin
      ? 'ambiguous'
      : 'below_threshold';
  return { ...empty(reason), candidates: ranked };
}

function empty(reason: NeedsAccountReason): DetectionResult {
  return {
    resolved: false,
    accountId: null,
    score: null,
    basis: null,
    reason,
    candidates: [],
  };
}

/** Step 1: identity and learned mappings. Short-circuits everything else. */
function scoreIdentity(
  input: DetectionInput,
  account: ActualAccountInfo,
  identities: readonly StoredIdentity[],
): ScoredAccount | null {
  const reasons: string[] = [];
  let score = 0;

  const tokens: { kind: StoredIdentity['kind']; value: string }[] = [
    ...input.ibans.map((v) => ({ kind: 'iban' as const, value: v })),
    ...input.selfPans.map((v) => ({ kind: 'pan' as const, value: v })),
    { kind: 'layout_signature' as const, value: input.layoutSignature },
  ];

  for (const token of tokens) {
    for (const identity of identities) {
      if (identity.accountId !== account.id) continue;
      if (identity.kind !== token.kind || identity.value !== token.value) continue;

      const weight =
        identity.origin === 'user' ? 1 : token.kind === 'layout_signature' ? 0.9 : 0.98;
      if (weight > score) {
        score = weight;
        reasons.push(
          identity.origin === 'user'
            ? `you previously assigned this ${describe(token.kind)} to this account`
            : `learned mapping from ${describe(token.kind)}`,
        );
      }
    }
  }

  // Actual's own metadata, normalized.
  const haystacks = [account.externalId, account.officialName, account.note, account.name]
    .filter((v): v is string => typeof v === 'string' && v !== '')
    .map((v) => ({ raw: v, norm: normalizeText(v).replace(/[^a-z0-9]/g, '') }));

  for (const iban of input.ibans) {
    const needle = iban.toLowerCase();
    for (const hay of haystacks) {
      if (hay.norm === needle && score < 0.98) {
        score = 0.98;
        reasons.push(`account metadata is exactly this IBAN`);
      } else if (hay.norm.includes(needle) && score < 0.95) {
        score = 0.95;
        reasons.push(`account metadata contains this IBAN`);
      } else if (needle.length >= 6 && hay.norm.includes(needle.slice(-6)) && score < 0.72) {
        score = 0.72;
        reasons.push(`account metadata contains the IBAN's last 6 digits`);
      }
    }
  }

  for (const pan of input.selfPans) {
    for (const hay of haystacks) {
      if (hay.norm.includes(pan.toLowerCase()) && score < 0.98) {
        score = 0.98;
        reasons.push(`account metadata contains this card number`);
      } else if (hay.norm.includes(pan.slice(-4)) && score < 0.72) {
        score = 0.72;
        reasons.push(`account metadata contains the card's last 4 digits`);
      }
    }
  }

  if (score === 0) return null;
  return {
    accountId: account.id,
    accountName: account.name,
    score,
    basis: 'identity',
    reasons,
    matchedPairs: [],
  };
}

function describe(kind: StoredIdentity['kind']): string {
  switch (kind) {
    case 'iban':
    case 'iban_last6':
      return 'IBAN';
    case 'pan':
    case 'pan_last4':
      return 'card number';
    case 'layout_signature':
      return 'file layout';
  }
}

/**
 * Step 2: balance anchor. Only valid for account statements with a verified
 * chain, and capped at 0.90 because it depends on the account being up to date
 * through that date.
 */
function scoreBalanceAnchor(
  input: DetectionInput,
  account: ActualAccountInfo,
  balances: ReadonlyMap<string, number>,
): ScoredAccount | null {
  if (input.statementKind !== 'account') return null;
  if (input.balanceChainOk !== true) return null;
  if (input.openingBalanceCents === null) return null;

  const actual = balances.get(account.id);
  if (actual === undefined) return null;

  const delta = Math.abs(actual - input.openingBalanceCents);
  let score = 0;
  const reasons: string[] = [];

  if (delta === 0) {
    score = 0.9;
    reasons.push(
      `opening balance matches this account to the cent (${formatCents(input.openingBalanceCents)})`,
    );
  } else if (delta <= 5) {
    score = 0.55;
    reasons.push(`opening balance is within 5 cents of this account`);
  } else {
    return null;
  }

  return {
    accountId: account.id,
    accountName: account.name,
    score,
    basis: 'balance_anchor',
    reasons,
    matchedPairs: [],
  };
}

/** Step 3: overlap. Maximum one-to-one match on SIGNED cents within tolerance. */
function scoreOverlap(
  input: DetectionInput,
  account: ActualAccountInfo,
  window: readonly ActualTransaction[],
  config: DetectionConfig,
): ScoredAccount | null {
  if (input.rows.length === 0 || window.length === 0) return null;

  const available = window.filter((t) => !t.tombstone && !t.isChild);
  const claimed = new Set<string>();
  const pairs: CandidateEvidence[] = [];

  for (const row of input.rows) {
    const hit = available.find((t) => {
      if (claimed.has(t.id)) return false;
      if (t.amount !== row.amountCents) return false;
      return (
        Math.abs(daysBetween(toIsoDate(row.postDate), toIsoDate(t.date))) <= config.toleranceDays
      );
    });
    if (!hit) continue;
    claimed.add(hit.id);
    pairs.push({
      statementDate: row.postDate,
      statementConcept: row.conceptRaw,
      actualDate: hit.date,
      actualPayee: hit.payeeName ?? hit.importedPayee ?? '',
      amountCents: row.amountCents,
      deltaDays: daysBetween(toIsoDate(row.postDate), toIsoDate(hit.date)),
    });
  }

  if (pairs.length < config.minOverlapHits) return null;

  const recall = pairs.length / input.rows.length;
  const score = Math.min(0.97, 0.55 + 0.45 * recall);

  return {
    accountId: account.id,
    accountName: account.name,
    score,
    basis: 'overlap',
    reasons: [
      `${pairs.length} of ${input.rows.length} statement rows already exist in this account, matched on exact signed amount within ${config.toleranceDays} days`,
    ],
    matchedPairs: pairs.slice(0, 5),
  };
}

/** Step 4: hints. Laplace-smoothed and capped at 0.60, so never decisive. */
function scoreHints(
  input: DetectionInput,
  account: ActualAccountInfo,
  hints: readonly StoredHint[],
): ScoredAccount | null {
  const relevant = hints.filter(
    (h) =>
      h.accountId === account.id &&
      ((h.kind === 'profile_id' && h.value === input.profileId) ||
        (h.kind === 'sheet_name' && h.value === input.sheetName)),
  );
  if (relevant.length === 0) return null;

  const best = relevant.reduce((acc, h) => {
    const laplace = (h.positive + 1) / (h.positive + h.negative + 2);
    return Math.max(acc, laplace);
  }, 0);

  const score = Math.min(0.6, best);
  if (score <= 0.5) return null;

  return {
    accountId: account.id,
    accountName: account.name,
    score,
    basis: 'hints',
    reasons: [`files of this shape have previously belonged to this account`],
    matchedPairs: [],
  };
}

function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents).toString().padStart(3, '0');
  return `${sign}${abs.slice(0, -2)},${abs.slice(-2)}`;
}

/** The padded window the overlap pass needs, so callers fetch the same range. */
export function overlapWindow(
  periodFrom: string,
  periodTo: string,
  toleranceDays: number,
): { from: string; to: string } {
  return {
    from: addDays(toIsoDate(periodFrom), -toleranceDays),
    to: addDays(toIsoDate(periodTo), toleranceDays),
  };
}
