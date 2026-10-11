import type { Checkin, CheckinDecision, CheckinList } from '@bank-report/shared';
import type { CheckinSeen, Repository } from '../db/repository.js';
import { insightToken } from '../domain/report.js';
import type { ReportService } from './report.js';

/**
 * Check-ins: the notes and decisions of each sitting-down over a month, and
 * what each one saw so the next can mark what is new.
 *
 * Starting a check-in reads the report as Actual stands, so the screen is
 * expected to have refreshed it first, which it does on open.
 */
export class CheckinService {
  constructor(
    private readonly repo: Repository,
    private readonly report: ReportService,
  ) {}

  list(month: string): CheckinList {
    const checkins = this.repo.listCheckins(month);
    if (checkins.length > 0) return { checkins, pending: [] };
    const previous = this.repo.latestCheckinBefore(`${month}-01`);
    return { checkins, pending: previous ? unfinished(previous) : [] };
  }

  /**
   * Starts the check-in for the report's day: today for the running month,
   * the last day for a past one. A second start the same day returns the
   * check-in already there. Unfinished decisions of the check-in before come
   * with it, whichever month that one was in.
   */
  async start(month: string): Promise<{ checkin: Checkin; created: boolean }> {
    const report = await this.report.build(month);
    const existing = this.repo.findCheckin(month, report.asOf);
    if (existing) return { checkin: existing, created: false };

    const previous = this.repo.latestCheckinBefore(report.asOf);
    const seen: CheckinSeen = {
      transactions: report.transactions.map((t) => t.id),
      insights: report.insights.map((i) => insightToken(i.key)),
      categories: Object.fromEntries(report.categories.map((c) => [c.id, c.status])),
    };
    const checkin = this.repo.createCheckin({
      month,
      heldOn: report.asOf,
      decisions: previous ? unfinished(previous) : [],
      seen,
    });
    return { checkin, created: true };
  }

  update(
    id: number,
    patch: {
      notes?: string | undefined;
      decisions?: readonly CheckinDecision[] | undefined;
      reviewed?: boolean | undefined;
    },
  ): Checkin | null {
    return this.repo.updateCheckin(id, patch);
  }
}

/** A check-in's open decisions, each remembering where it was first agreed. */
function unfinished(checkin: Checkin): CheckinDecision[] {
  return checkin.decisions
    .filter((d) => !d.done)
    .map((d) => ({ ...d, carriedFrom: d.carriedFrom ?? checkin.id }));
}
