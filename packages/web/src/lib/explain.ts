import type { FileStatus, MatchState, SourceFile } from '@bank-report/shared';
import type { MatchCandidate } from './api.js';
import { formatPercent } from './format.js';
import type { Messages } from './i18n/index.js';

/** Mirrors the server's matcher thresholds, for wording only. */
const ACCEPT_SCORE = 0.7;
const MARGIN = 0.15;
const FLOOR = 0.45;
const TOLERANCE_DAYS = 3;
const DETECT_ACCEPT = 0.65;

export interface Explanation {
  readonly title: string;
  readonly lines: readonly string[];
  readonly candidates: readonly MatchCandidate[];
}

export function explainMatch(
  state: MatchState,
  score: number | null,
  candidates: readonly MatchCandidate[],
  t: Messages,
): Explanation {
  const e = t.explain;
  const best = candidates[0];
  const runnerUp = candidates[1];
  const pct = (v: number) => formatPercent(v, t.locale);

  switch (state) {
    case 'already_pushed':
      return { title: e.alreadyPushedTitle, lines: [e.alreadyPushedBody], candidates: [] };

    case 'matched': {
      if (score === 1 && candidates.length === 0) {
        return { title: e.certainTitle, lines: [e.certainBody], candidates: [] };
      }
      const lines = [
        best
          ? e.acceptedDetail(dayPhrase(best.deltaDays, t), pct(best.conceptScore))
          : e.acceptedFallback,
        runnerUp
          ? e.acceptedClear(pct(ACCEPT_SCORE), pct((best?.score ?? 0) - runnerUp.score))
          : e.acceptedAlone(pct(ACCEPT_SCORE)),
      ];
      return { title: e.acceptedTitle(pct(score ?? 0)), lines, candidates };
    }

    case 'ambiguous': {
      const lines: string[] = [];
      if (best && runnerUp && best.score - runnerUp.score < MARGIN) {
        lines.push(e.ambiguousTie(candidates.length, pct(best.score), pct(runnerUp.score)));
        lines.push(e.ambiguousTieDetail(pct(MARGIN)));
      } else if (best) {
        lines.push(e.ambiguousLow(pct(best.score), pct(ACCEPT_SCORE)));
        lines.push(
          best.conceptScore < 0.4
            ? e.ambiguousWeakConcept(dayPhrase(best.deltaDays, t))
            : e.ambiguousModerate,
        );
      }
      lines.push(e.ambiguousNotSent);
      return { title: e.ambiguousTitle, lines, candidates };
    }

    case 'unmatched':
      return {
        title: e.newTitle,
        lines:
          candidates.length === 0
            ? [e.newNoCandidates(TOLERANCE_DAYS), e.newWillSend]
            : [
                e.newWeak(candidates.length, pct(best?.score ?? 0), pct(FLOOR)),
                best !== undefined && best.conceptScore < 0.3
                  ? e.newAmountOnly
                  : e.newNoResemblance,
                e.newWillSend,
              ],
        candidates,
      };

    case 'pending':
      return { title: e.pendingTitle, lines: [e.pendingBody], candidates: [] };
  }
}

function dayPhrase(deltaDays: number, t: Messages): string {
  if (deltaDays === 0) return t.explain.sameDay;
  const n = Math.abs(deltaDays);
  return deltaDays > 0 ? t.explain.daysAfter(n) : t.explain.daysBefore(n);
}

/** Why a file carries the status it does. */
export function explainFileStatus(file: SourceFile, t: Messages): Explanation | null {
  const e = t.explain;
  const pct = (v: number) => formatPercent(v, t.locale);
  const best = file.candidates[0];
  const runnerUp = file.candidates[1];

  switch (file.status as FileStatus) {
    case 'needs_account':
      switch (file.needsAccountReason) {
        case 'no_evidence':
          return { title: e.fileNoEvidenceTitle, lines: e.fileNoEvidence, candidates: [] };
        case 'below_threshold':
          return {
            title: e.fileNoEvidenceTitle,
            lines: [
              best
                ? e.fileBelowThreshold(best.accountName, pct(best.score))
                : e.fileBelowThresholdFallback,
              e.fileBelowThresholdWhy,
            ],
            candidates: [],
          };
        case 'ambiguous':
          return {
            title: e.fileNoEvidenceTitle,
            lines: [
              best && runnerUp
                ? e.fileAmbiguous(
                    best.accountName,
                    pct(best.score),
                    runnerUp.accountName,
                    pct(runnerUp.score),
                  )
                : e.fileAmbiguousFallback,
              e.fileAmbiguousWhy,
            ],
            candidates: [],
          };
        case 'currency_mismatch':
          return {
            title: e.fileNoEvidenceTitle,
            lines: [e.fileCurrencyMismatch],
            candidates: [],
          };
        default:
          return null;
      }

    case 'parse_failed':
      return { title: e.fileParseFailedTitle, lines: e.fileParseFailed, candidates: [] };

    case 'matched':
      return {
        title: e.fileReadyTitle,
        lines: [
          e.fileReadyCompared(file.accountName ?? ''),
          e.fileReadyCounts(file.matchedCount, file.newCount),
          file.ambiguousCount > 0
            ? e.fileReadyAmbiguous(file.ambiguousCount)
            : e.fileReadyNoAmbiguous,
        ],
        candidates: [],
      };

    default:
      return null;
  }
}

export { DETECT_ACCEPT };
