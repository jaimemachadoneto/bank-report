import type { MonthlyReport } from '@bank-report/shared';
import type { ActualPort } from '../actual/port.js';
import { addMonths, buildMonthlyReport, monthLength, type ReportConfig } from '../domain/report.js';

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

    const [budget, ledger, accounts] = await Promise.all([
      actual.getBudgetMonth(month),
      actual.getLedger(`${addMonths(month, -12)}-01`, day),
      actual.getAccounts(),
    ]);
    const balances = await Promise.all(
      accounts.map(async (a) => [a.id, await actual.getAccountBalance(a.id, day)] as const),
    );

    return buildMonthlyReport({
      month,
      asOf: day,
      budget,
      ledger,
      accounts,
      balancesAsOf: new Map(balances),
      seen: null,
      ...(this.options.config ? { config: this.options.config } : {}),
    });
  }
}
