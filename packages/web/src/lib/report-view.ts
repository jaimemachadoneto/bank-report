import type { Checkin, CheckinDecision, MonthlyReport, ReportAccount } from '@bank-report/shared';

/**
 * How the month stands against the budget, in the words a check-in uses.
 *
 * - `on_plan`: spending is within a tenth of where the budget expects it by today
 * - `ahead`: spending runs faster than that, and the month may end over
 * - `under`: spending runs slower, or a closed month finished within the budget
 * - `over`: more than the whole month's budget is spent already
 * - `no_budget`: there is nothing to compare with
 */
export type BudgetVerdict = 'on_plan' | 'ahead' | 'under' | 'over' | 'no_budget';

export interface BudgetStatus {
  readonly verdict: BudgetVerdict;
  readonly spent: number;
  readonly reference: number;
  /** Where the budget expects spending to be by the check-in day. */
  readonly expectedByNow: number;
  /** Spent minus expected by now: positive is faster than the plan. */
  readonly vsPlan: number;
  /** What is left of the month's budget; negative when over. */
  readonly left: number;
  readonly daysLeft: number;
  /** What can still go out each remaining day and stay within the budget. */
  readonly perDay: number;
  readonly projected: number;
  /** Projected month end minus the budget: positive is a projected overspend. */
  readonly projectedOver: number;
}

/** A difference smaller than this share of the plan is noise, not a verdict. */
const ON_PLAN_TOLERANCE = 0.1;

export function budgetStatus(
  report: Pick<MonthlyReport, 'day' | 'daysInMonth' | 'closed' | 'headline'>,
): BudgetStatus {
  const { headline } = report;
  const spent = headline.current.spending;
  const reference = headline.reference;
  const expectedByNow = report.closed ? reference : headline.expectedByNow;
  const daysLeft = report.closed ? 0 : Math.max(0, report.daysInMonth - report.day);
  const left = reference - spent;
  const vsPlan = spent - expectedByNow;

  let verdict: BudgetVerdict;
  if (reference <= 0) verdict = 'no_budget';
  else if (spent > reference) verdict = 'over';
  else if (report.closed) verdict = 'under';
  else if (vsPlan > expectedByNow * ON_PLAN_TOLERANCE) verdict = 'ahead';
  else if (vsPlan < -expectedByNow * ON_PLAN_TOLERANCE) verdict = 'under';
  else verdict = 'on_plan';

  return {
    verdict,
    spent,
    reference,
    expectedByNow,
    vsPlan,
    left,
    daysLeft,
    perDay: daysLeft > 0 && left > 0 ? Math.round(left / daysLeft) : 0,
    projected: headline.projectedSpending,
    projectedOver: headline.projectedSpending - reference,
  };
}

/** An on-budget account this many days behind the check-in is probably missing a statement. */
export const STALE_DAYS = 3;

export function staleAccounts(accounts: readonly ReportAccount[]): ReportAccount[] {
  return accounts.filter((a) => !a.offbudget && a.daysBehind !== null && a.daysBehind > STALE_DAYS);
}

const HASH_RE = /^#\/report\/(\d{4}-(?:0[1-9]|1[0-2]))$/;

/** The address of a month's report, so a month can be bookmarked and printed. */
export function reportHash(month: string): string {
  return `#/report/${month}`;
}

export function monthFromHash(hash: string): string | null {
  return HASH_RE.exec(hash)?.[1] ?? null;
}

export function isReportHash(hash: string): boolean {
  return hash === '#/report' || HASH_RE.test(hash);
}

/**
 * The check-in being held on the report's day, which the screen edits, and
 * the month's earlier ones, newest first, which it shows as a record.
 */
export function splitCheckins(
  checkins: readonly Checkin[],
  day: string,
): { current: Checkin | null; earlier: Checkin[] } {
  return {
    current: checkins.find((c) => c.heldOn === day) ?? null,
    earlier: checkins
      .filter((c) => c.heldOn < day)
      .sort((a, b) => b.heldOn.localeCompare(a.heldOn) || b.id - a.id),
  };
}

/** A unique enough id without `crypto.randomUUID`, which plain http does not have. */
function decisionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function addDecision(
  decisions: readonly CheckinDecision[],
  text: string,
): readonly CheckinDecision[] {
  const trimmed = text.trim();
  if (trimmed === '') return decisions;
  let id = decisionId();
  while (decisions.some((d) => d.id === id)) id = decisionId();
  return [...decisions, { id, text: trimmed, done: false, carriedFrom: null }];
}
