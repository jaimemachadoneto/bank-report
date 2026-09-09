import { daysBetween, toIsoDate, type MatchState } from '@bank-report/shared';
import type { ActualTransaction } from '../actual/port.js';
import { similarity } from './similarity.js';

export interface MatcherConfig {
  /** Observed booked-vs-value drift is +0..+2 and -2 days, so 3 absorbs it plus
   *  weekend posting while staying far below the 28-31 day spacing of recurring
   *  charges. Actual's own 7 is fine for merge-avoidance but too loose here. */
  readonly toleranceDays: number;
  readonly acceptScore: number;
  /** Only bites when two Actual rows share an amount within tolerance — exactly
   *  the identical-150 case — where the right answer is 'ambiguous', not a guess. */
  readonly margin: number;
}

export const DEFAULT_MATCHER_CONFIG: MatcherConfig = {
  toleranceDays: 3,
  acceptScore: 0.7,
  margin: 0.15,
};

export interface MatchableRow {
  readonly id: number;
  readonly postDate: string;
  readonly amountCents: number;
  readonly conceptRaw: string;
  readonly payeeName: string;
  readonly importedId: string | null;
  readonly fingerprint: string | null;
  /** True when our own DB already recorded this fingerprint as pushed. */
  readonly alreadyPushed: boolean;
}

export interface Candidate {
  readonly actualTxnId: string;
  readonly score: number;
  readonly dateScore: number;
  readonly conceptScore: number;
  readonly deltaDays: number;
  readonly actualDate: string;
  readonly actualPayee: string | null;
  readonly actualAmountCents: number;
}

export interface RowMatch {
  readonly rowId: number;
  readonly state: MatchState;
  readonly score: number | null;
  readonly actualTxnId: string | null;
  readonly candidates: readonly Candidate[];
}

function scoreCandidate(
  row: MatchableRow,
  actual: ActualTransaction,
  config: MatcherConfig,
): Candidate | null {
  // Signed cents, never absolute. Under absolute matching the card file scores
  // hits against the checking account, a false-positive generator that grows
  // with every transfer. Signed matching makes transfer pairs structurally
  // incapable of colliding.
  if (actual.amount !== row.amountCents) return null;

  const deltaDays = daysBetween(toIsoDate(row.postDate), toIsoDate(actual.date));
  if (Math.abs(deltaDays) > config.toleranceDays) return null;

  const dateScore = 1 - Math.abs(deltaDays) / (config.toleranceDays + 1);
  const conceptScore = Math.max(
    similarity(row.conceptRaw, actual.importedPayee ?? ''),
    similarity(row.payeeName, actual.payeeName ?? ''),
    similarity(row.conceptRaw, actual.notes ?? ''),
  );

  return {
    actualTxnId: actual.id,
    score: 0.45 * dateScore + 0.55 * conceptScore,
    dateScore,
    conceptScore,
    deltaDays,
    actualDate: actual.date,
    actualPayee: actual.payeeName,
    actualAmountCents: actual.amount,
  };
}

/**
 * Two candidates the caller could swap without changing anything: same money, on
 * the same day, from the same payee. Scores are compared too, because the concept
 * leg also reads `notes`, and two rows that differ only there are not quite the
 * same row.
 */
function interchangeable(a: Candidate, b: Candidate): boolean {
  return (
    a.actualAmountCents === b.actualAmountCents &&
    a.actualDate === b.actualDate &&
    (a.actualPayee ?? '') === (b.actualPayee ?? '') &&
    a.score === b.score
  );
}

/**
 * Four passes against the resolved account, cheapest first, all re-runnable.
 * Assignment is greedy one-to-one with each Actual id claimed once, mirroring
 * Actual's own hasMatched set.
 */
export function matchRows(
  rows: readonly MatchableRow[],
  actualTransactions: readonly ActualTransaction[],
  config: MatcherConfig = DEFAULT_MATCHER_CONFIG,
): RowMatch[] {
  const live = actualTransactions.filter((t) => !t.tombstone && !t.isChild);
  const byImportedId = new Map(
    live.filter((t) => t.importedId !== null).map((t) => [t.importedId!, t]),
  );

  const results = new Map<number, RowMatch>();
  const claimed = new Set<string>();
  const unresolved: MatchableRow[] = [];

  // Pass 0 and 1: our own ledger, then exact imported_id in Actual.
  for (const row of rows) {
    if (row.alreadyPushed) {
      results.set(row.id, {
        rowId: row.id,
        state: 'already_pushed',
        score: 1,
        actualTxnId: row.importedId ? (byImportedId.get(row.importedId)?.id ?? null) : null,
        candidates: [],
      });
      continue;
    }

    const exact = row.importedId ? byImportedId.get(row.importedId) : undefined;
    if (exact) {
      claimed.add(exact.id);
      results.set(row.id, {
        rowId: row.id,
        state: 'matched',
        score: 1,
        actualTxnId: exact.id,
        candidates: [],
      });
      continue;
    }

    unresolved.push(row);
  }

  // Pass 2: score every viable pair, then assign greedily best-first so the
  // strongest evidence claims its counterpart before a weaker row can.
  const scored: { row: MatchableRow; candidates: Candidate[] }[] = unresolved.map((row) => ({
    row,
    candidates: live
      .map((actual) => scoreCandidate(row, actual, config))
      .filter((c): c is Candidate => c !== null)
      .sort((a, b) => b.score - a.score),
  }));

  const order = [...scored].sort(
    (a, b) => (b.candidates[0]?.score ?? 0) - (a.candidates[0]?.score ?? 0),
  );

  for (const { row, candidates } of order) {
    const available = candidates.filter((c) => !claimed.has(c.actualTxnId));
    const best = available[0];

    if (!best || best.score < 0.45) {
      results.set(row.id, {
        rowId: row.id,
        state: 'unmatched',
        score: best?.score ?? null,
        actualTxnId: null,
        candidates: candidates.slice(0, 3),
      });
      continue;
    }

    // Everything close enough to the best that the margin rule would call it a
    // tie. Sorted descending, so this is a prefix.
    const contenders = available.slice(1).filter((c) => best.score - c.score < config.margin);

    // A tie only forces a question when the answer matters. Two Actual
    // transactions that agree on amount, date and payee are indistinguishable
    // from each other, so linking to either is arbitrary rather than a guess,
    // and the greedy claim below leaves the other for the next identical row —
    // which is exactly the real 'OP.NET Orden Permanente -150.00' pair. A tie
    // between candidates that genuinely differ still stops and asks.
    const clearOfRunnerUp =
      contenders.length === 0 || contenders.every((c) => interchangeable(best, c));

    if (best.score >= config.acceptScore && clearOfRunnerUp) {
      claimed.add(best.actualTxnId);
      results.set(row.id, {
        rowId: row.id,
        state: 'matched',
        score: best.score,
        actualTxnId: best.actualTxnId,
        candidates: candidates.slice(0, 3),
      });
      continue;
    }

    results.set(row.id, {
      rowId: row.id,
      state: 'ambiguous',
      score: best.score,
      actualTxnId: null,
      candidates: candidates.slice(0, 3),
    });
  }

  return rows.map((r) => results.get(r.id)!);
}
