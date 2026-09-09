import type { ParsedStatement } from '@bank-report/shared';
import { canalAccountProfile, canalCardProfile } from './layouts/canal-financiero.js';
import { genericProfile, MIN_VIABLE_CONFIDENCE, scanForHeader } from './layouts/generic.js';
import { unknownAccountProfile } from './layouts/unknown-account.js';
import { headerLabelsAt } from './identity.js';
import type { RawWorkbook } from './raw-workbook.js';
import type { ParseOptions, ProfileMatch, StatementProfile } from './types.js';

/**
 * Adding a new bank
 * -----------------
 * Most new banks need no code: if their export names its columns with any label
 * in `labels.ts`, `generic-header-scan-v1` picks it up, the user confirms the
 * column map once in the UI, and the confirmation is stored in `layout_overrides`
 * keyed by the layout signature. From then on that bank imports silently.
 *
 * Write a dedicated profile only when the generic scan genuinely cannot cope —
 * an unlabelled header, columns that need reordering, a sign convention to flip,
 * or an identifier buried in a header block. To add one:
 *   1. create `layouts/<bank>.ts` exporting a `StatementProfile`
 *   2. give it `priority: 100` and a `detect` that returns null for anything
 *      that is not unmistakably its own format
 *   3. add it to PROFILES below
 *   4. drop a redacted fixture in `test/fixtures/` and a golden `.expected.json`
 *
 * Detection must be cheap, pure and side-effect free; `parse` does the work.
 */
export const PROFILES: readonly StatementProfile[] = [
  unknownAccountProfile,
  canalAccountProfile,
  canalCardProfile,
  genericProfile,
];

export interface ProfileSelection {
  readonly profile: StatementProfile;
  readonly match: ProfileMatch;
  /** Every profile that returned a match, best first — shown in the UI on failure. */
  readonly considered: readonly {
    profileId: string;
    confidence: number;
    reasons: readonly string[];
  }[];
}

export class ParseFailedError extends Error {
  constructor(
    message: string,
    readonly trace: {
      considered: readonly { profileId: string; confidence: number; reasons: readonly string[] }[];
      headerScan: readonly { row: number; score: number; labels: readonly string[] }[];
      sheetName: string;
      rowCount: number;
    },
  ) {
    super(message);
    this.name = 'ParseFailedError';
  }
}

export function selectProfile(wb: RawWorkbook): ProfileSelection {
  const considered: { profileId: string; confidence: number; reasons: readonly string[] }[] = [];
  let best: { profile: StatementProfile; match: ProfileMatch } | null = null;

  for (const profile of PROFILES) {
    let match: ProfileMatch | null = null;
    try {
      match = profile.detect(wb);
    } catch {
      match = null; // a detector must never take the whole parse down
    }
    if (!match) continue;

    considered.push({
      profileId: profile.id,
      confidence: match.confidence,
      reasons: match.reasons,
    });

    if (
      !best ||
      match.confidence > best.match.confidence ||
      (match.confidence === best.match.confidence && profile.priority > best.profile.priority)
    ) {
      best = { profile, match };
    }
  }

  considered.sort((a, b) => b.confidence - a.confidence);

  if (!best || best.match.confidence < MIN_VIABLE_CONFIDENCE) {
    throw new ParseFailedError(
      'No layout could interpret this file. Check that it is a transaction export and that its header row names the columns.',
      {
        considered,
        headerScan: scanForHeader(wb)
          .slice(0, 5)
          .map((h) => ({
            row: h.row,
            score: Number(h.score.toFixed(3)),
            labels: h.labels.filter((l) => l.trim() !== ''),
          })),
        sheetName: wb.sheetName,
        rowCount: wb.grid.length,
      },
    );
  }

  return { profile: best.profile, match: best.match, considered };
}

export function parseWorkbook(wb: RawWorkbook, options: ParseOptions = {}): ParsedStatement {
  const { profile, match } = selectProfile(wb);
  return profile.parse(wb, match, options);
}

export { headerLabelsAt };
