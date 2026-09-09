import type { FileStatus, MatchState, SourceFile } from '@bank-report/shared';
import type { Tone } from '../components/primitives.js';
import type { Messages } from './i18n/index.js';

export interface StatusView {
  readonly label: string;
  readonly tone: Tone;
  readonly needsAttention: boolean;
}

const FILE_TONE: Record<FileStatus, { tone: Tone; needsAttention: boolean }> = {
  uploaded: { tone: 'neutral', needsAttention: false },
  parsed: { tone: 'neutral', needsAttention: false },
  parse_failed: { tone: 'danger', needsAttention: true },
  duplicate: { tone: 'neutral', needsAttention: false },
  needs_account: { tone: 'warn', needsAttention: true },
  account_resolved: { tone: 'neutral', needsAttention: false },
  matched: { tone: 'accent', needsAttention: true },
  pushing: { tone: 'accent', needsAttention: false },
  consolidated: { tone: 'success', needsAttention: false },
  partially_pushed: { tone: 'warn', needsAttention: true },
  push_failed: { tone: 'danger', needsAttention: true },
};

export function statusView(status: FileStatus, t: Messages): StatusView {
  return { label: t.fileStatus[status], ...FILE_TONE[status] };
}

/** Whether a file's status alone demands the user's attention. */
export function needsAttention(status: FileStatus): boolean {
  return FILE_TONE[status].needsAttention;
}

/**
 * Row states carry an `exceptional` flag. New is what almost every row is, so
 * it gets no marker: the exceptions are what the eye should catch.
 */
export interface MatchStateView extends StatusView {
  readonly exceptional: boolean;
}

const MATCH_TONE: Record<
  MatchState,
  { tone: Tone; needsAttention: boolean; exceptional: boolean }
> = {
  pending: { tone: 'neutral', needsAttention: false, exceptional: false },
  already_pushed: { tone: 'success', needsAttention: false, exceptional: true },
  matched: { tone: 'success', needsAttention: false, exceptional: true },
  ambiguous: { tone: 'warn', needsAttention: true, exceptional: true },
  unmatched: { tone: 'neutral', needsAttention: false, exceptional: false },
};

export function matchStateView(state: MatchState, t: Messages): MatchStateView {
  return { label: t.matchState[state], ...MATCH_TONE[state] };
}

export function blockingDiagnostics(file: SourceFile) {
  return file.diagnostics.filter((d) => d.blocksPush);
}

export function canPush(file: SourceFile): boolean {
  return (
    (file.status === 'matched' || file.status === 'account_resolved') &&
    blockingDiagnostics(file).length === 0 &&
    file.newCount > 0
  );
}
