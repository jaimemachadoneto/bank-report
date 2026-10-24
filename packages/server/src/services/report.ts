import type { CategoryStatus, MonthlyReport } from '@bank-report/shared';
import type { ActualPort, BudgetMonth } from '../actual/port.js';
import type { CheckinSeen } from '../db/repository.js';
import {
  addMonths,
  buildMonthlyReport,
  monthLength,
  type ReportConfig,
  type Seen,
} from '../domain/report.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export class ReportRefusedError extends Error {
  constructor(
    readonly code: 'bad_month' | 'bad_date' | 'future',
    message: string,
  ) {
    super(message);
  }
}

export interface ReportServiceOptions {
  readonly actual: ActualPort;
  /** Injected so tests pin "today". */
  readonly now?: () => Date;
  readonly config?: ReportConfig;
  /**
   * Where the previous check-in's view of the month comes from, for the "new"
   * marks. Absent, nothing is ever new.
   */
  readonly checkins?: {
    seenBefore(month: string, day: string): { heldOn: string; seen: CheckinSeen } | null;
  };
  /** Told when the report and Actual's budget disagree, which should never happen. */
  readonly warn?: (message: string, detail: Record<string, unknown>) => void;
}

/**
 * Reads Actual and hands the numbers to `domain/report.ts`. Nothing is cached:
 * the user refreshes the data right before a check-in, so a report built from
 * anything older than Actual's current state would be answering the wrong
 * question. Every call here is a local SQLite read inside the gateway.
 */
export class ReportService {
  constructor(private readonly options: ReportServiceOptions) {}

  /** Today as the server's calendar sees it, never through UTC. */
  today(): string {
    const d = this.options.now?.() ?? new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  async months(): Promise<{ months: string[]; current: string }> {
    const current = this.today().slice(0, 7);
    const months = (await this.options.actual.getBudgetMonths()).filter((m) => m <= current);
    if (!months.includes(current)) months.push(current);
    return { months: months.sort(), current };
  }

  private seenBefore(month: string, day: string): Seen | null {
    const found = this.options.checkins?.seenBefore(month, day);
    if (!found) return null;
    return {
      heldOn: found.heldOn,
      transactions: new Set(found.seen.transactions),
      insights: new Set(found.seen.insights),
      categories: new Map(Object.entries(found.seen.categories) as [string, CategoryStatus][]),
    };
  }

  async build(month: string, asOf?: string, refresh = false): Promise<MonthlyReport> {
    if (!MONTH_RE.test(month)) throw new ReportRefusedError('bad_month', `not a month: ${month}`);
    const today = this.today();
    if (month > today.slice(0, 7))
      throw new ReportRefusedError('future', `${month} has not started`);

    const lastDay = `${month}-${String(monthLength(month)).padStart(2, '0')}`;
    const day = asOf ?? (lastDay < today ? lastDay : today);
    if (!day.startsWith(`${month}-`) || day > lastDay) {
      throw new ReportRefusedError('bad_date', `${day} is not a day of ${month}`);
    }
    if (day > today) throw new ReportRefusedError('future', `${day} is in the future`);

    const { actual } = this.options;
    if (refresh) await actual.sync();

    // Actual's own budget for this month and the 11 before it, where it has
    // them: these are the numbers on its Budget page, and the report shows
    // those rather than re-deriving them.
    const known = new Set(await actual.getBudgetMonths());
    const window = Array.from({ length: 12 }, (_, i) => addMonths(month, i - 11)).filter(
      (m) => m === month || known.has(m),
    );
    const [budgetList, ledger, accounts, budgetNote] = await Promise.all([
      Promise.all(window.map((m) => actual.getBudgetMonth(m))),
      // To the month's end, not the check-in day, so the cross-check against
      // Actual's totals counts the same transactions Actual does.
      actual.getLedger(`${addMonths(month, -12)}-01`, lastDay),
      actual.getAccounts(),
      actual.getBudgetNote(month),
    ]);
    const budgets = new Map<string, BudgetMonth>(window.map((m, i) => [m, budgetList[i]!]));
    const balances = await Promise.all(
      accounts.map(async (a) => [a.id, await actual.getAccountBalance(a.id, day)] as const),
    );

    const report = buildMonthlyReport({
      month,
      asOf: day,
      budgets,
      ledger,
      accounts,
      balancesAsOf: new Map(balances),
      budgetNote,
      seen: this.seenBefore(month, day),
      ...(this.options.config ? { config: this.options.config } : {}),
    });
    if (report.discrepancies.length > 0) {
      this.options.warn?.('report disagrees with Actual', {
        month,
        discrepancies: report.discrepancies,
      });
    }
    return report;
  }
}
