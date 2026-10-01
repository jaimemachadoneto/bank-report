import {
  daysBetween,
  daysInMonth,
  toIsoDate,
  type BudgetSource,
  type CategoryStatus,
  type InsightSeverity,
  type MonthTotals,
  type MonthlyReport,
  type PacePoint,
  type ReportAccount,
  type ReportCategory,
  type ReportGroup,
  type ReportInsight,
  type ReportMerchant,
  type ReportRecurring,
  type ReportTransaction,
} from '@bank-report/shared';
import type { ActualAccountInfo, BudgetMonth, LedgerTransaction } from '../actual/port.js';

export interface ReportConfig {
  /** A category at this share of its reference is `near`. */
  readonly nearShare: number;
  /** Spending this much faster than a typical month by now is `ahead`. */
  readonly aheadFactor: number;
  /** A category this far above its own average, by this day, earns an insight. */
  readonly aboveAverageFactor: number;
  /** A single outflow this many times its category's median earns an insight. */
  readonly largeMultiple: number;
  /** Below this, a difference is noise and not worth a sentence. */
  readonly minimumCents: number;
  /** A recurring charge may drift this much and still be the same charge. */
  readonly recurringTolerance: number;
}

export const DEFAULT_REPORT_CONFIG: ReportConfig = {
  nearShare: 0.9,
  aheadFactor: 1.15,
  aboveAverageFactor: 1.3,
  largeMultiple: 3,
  minimumCents: 5000,
  recurringTolerance: 0.1,
};

export interface ReportInput {
  /** 'YYYY-MM' */
  readonly month: string;
  /** The check-in day, inside `month`. */
  readonly asOf: string;
  readonly budget: BudgetMonth;
  /** Every transaction from the 1st of the month 12 months back up to `asOf`. */
  readonly ledger: readonly LedgerTransaction[];
  readonly accounts: readonly ActualAccountInfo[];
  /** Each account's balance at the end of `asOf`. */
  readonly balancesAsOf: ReadonlyMap<string, number>;
  /** What the previous check-in this month saw; null when there was none. */
  readonly seen?: {
    readonly transactions: ReadonlySet<string>;
    readonly insights: ReadonlySet<string>;
  } | null;
  readonly config?: ReportConfig;
}

type Kind = 'income' | 'spending' | 'ignore';

/** One transaction, classified once, with spending made positive. */
export interface Entry {
  readonly t: LedgerTransaction;
  readonly kind: 'income' | 'spending';
  /** Income: the inflow. Spending: the outflow, so a refund is negative. */
  readonly value: number;
  readonly month: string;
  readonly day: number;
}

const SEVERITY_ORDER: Record<InsightSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
  good: 3,
};

/**
 * The accounting rules, in one place because each one moves the totals:
 *
 * - an off-budget account never counts toward income or spending, only net worth
 * - a transfer with no category is money moving between your own accounts;
 *   one *with* a category is how Actual books on-budget → off-budget, and that
 *   is spending
 * - a category in an income group is income
 * - an uncategorised inflow is income, an uncategorised outflow is spending,
 *   and both are counted so the screen can ask for them to be categorised
 * - a refund in a spending category reduces that category
 */
export function classify(t: LedgerTransaction, incomeCategories: ReadonlySet<string>): Kind {
  if (t.offbudget) return 'ignore';
  if (t.transferId !== null && t.categoryId === null) return 'ignore';
  if (t.categoryId !== null) return incomeCategories.has(t.categoryId) ? 'income' : 'spending';
  return t.amount > 0 ? 'income' : 'spending';
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const index = y * 12 + (m - 1) + delta;
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export function monthLength(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return daysInMonth(y, m);
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function totals(month: string, income: number, spending: number, partial: boolean): MonthTotals {
  const net = income - spending;
  return {
    month,
    income,
    spending,
    net,
    savingsRate: income > 0 ? net / income : null,
    partial,
  };
}

/**
 * What share of a month's spending has typically gone out by the end of each
 * day, from the given months' daily spending. Rent on the 1st makes this jump
 * on day 1, which is the whole point: prorating by day count alone would call
 * every month overspent on the 2nd.
 *
 * Returns 31 entries; null when no month had any spending to learn from.
 */
export function typicalCurve(dailyByMonth: readonly (readonly number[])[]): number[] | null {
  const curves: number[][] = [];
  for (const daily of dailyByMonth) {
    const total = daily.reduce((a, b) => a + b, 0);
    if (total <= 0) continue;
    let running = 0;
    const curve: number[] = [];
    for (let d = 0; d < 31; d++) {
      running += daily[d] ?? 0;
      curve.push(d >= daily.length - 1 ? 1 : Math.min(1, Math.max(0, running / total)));
    }
    curves.push(curve);
  }
  if (curves.length === 0) return null;
  return Array.from(
    { length: 31 },
    (_, d) => curves.reduce((s, c) => s + c[d]!, 0) / curves.length,
  );
}

/** Share of the month expected by the end of `day`, falling back to day count. */
function shareAt(curve: readonly number[] | null, day: number, length: number): number {
  if (day >= length) return 1;
  if (day <= 0) return 0;
  return curve ? curve[day - 1]! : day / length;
}

export function buildMonthlyReport(input: ReportInput): MonthlyReport {
  const config = input.config ?? DEFAULT_REPORT_CONFIG;
  const { month, budget } = input;
  const asOf = toIsoDate(input.asOf);
  if (asOf.slice(0, 7) !== month) throw new Error(`asOf ${asOf} is not in ${month}`);

  const length = monthLength(month);
  const day = Number(asOf.slice(8, 10));
  const closed = day >= length;
  const previousMonth = addMonths(month, -1);
  const history6 = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 6));
  const window12 = Array.from({ length: 12 }, (_, i) => addMonths(month, i - 11));

  // ── Categories as Actual names them ──────────────────────────────────────
  const incomeCategories = new Set<string>();
  const categoryInfo = new Map<
    string,
    { name: string; groupId: string; budgeted: number; hidden: boolean }
  >();
  for (const group of budget.groups) {
    for (const c of group.categories) {
      if (group.isIncome) incomeCategories.add(c.id);
      else
        categoryInfo.set(c.id, {
          name: c.name,
          groupId: group.id,
          budgeted: c.budgeted,
          hidden: c.hidden || group.hidden,
        });
    }
  }

  // ── Classify every transaction once ───────────────────────────────────────
  const entries: Entry[] = [];
  for (const t of input.ledger) {
    if (t.date > asOf) continue;
    const kind = classify(t, incomeCategories);
    if (kind === 'ignore') continue;
    entries.push({
      t,
      kind,
      value: kind === 'income' ? t.amount : -t.amount,
      month: t.date.slice(0, 7),
      day: Number(t.date.slice(8, 10)),
    });
  }

  const inMonth = (m: string, uptoDay = 31) =>
    entries.filter((e) => e.month === m && e.day <= uptoDay);
  const sumKind = (list: readonly Entry[], kind: Entry['kind']) =>
    list.filter((e) => e.kind === kind).reduce((s, e) => s + e.value, 0);

  const current = inMonth(month);
  const monthsWithData = new Set(entries.map((e) => e.month));

  // ── Headline ──────────────────────────────────────────────────────────────
  const currentTotals = totals(
    month,
    sumKind(current, 'income'),
    sumKind(current, 'spending'),
    !closed,
  );
  const sameDayLast = inMonth(previousMonth, day);
  const lastMonthSameDay = totals(
    previousMonth,
    sumKind(sameDayLast, 'income'),
    sumKind(sameDayLast, 'spending'),
    true,
  );

  const averageMonths = history6.filter((m) => monthsWithData.has(m));
  const average =
    averageMonths.length === 0
      ? null
      : totals(
          `${history6[0]}..${history6[5]}`,
          Math.round(
            averageMonths.reduce((s, m) => s + sumKind(inMonth(m), 'income'), 0) /
              averageMonths.length,
          ),
          Math.round(
            averageMonths.reduce((s, m) => s + sumKind(inMonth(m), 'spending'), 0) /
              averageMonths.length,
          ),
          false,
        );

  // ── Typical shape of a month ──────────────────────────────────────────────
  const dailySpending = (m: string, categoryId?: string | null) => {
    const daily = new Array<number>(monthLength(m)).fill(0);
    for (const e of inMonth(m)) {
      if (e.kind !== 'spending') continue;
      if (categoryId !== undefined && e.t.categoryId !== categoryId) continue;
      daily[e.day - 1]! += e.value;
    }
    return daily;
  };
  const overallCurve = typicalCurve(averageMonths.map((m) => dailySpending(m)));

  // ── Per category ──────────────────────────────────────────────────────────
  const spentBy = (list: readonly Entry[]) => {
    const map = new Map<string | null, number>();
    for (const e of list)
      if (e.kind === 'spending') map.set(e.t.categoryId, (map.get(e.t.categoryId) ?? 0) + e.value);
    return map;
  };
  const spentByMonth = new Map(window12.concat(history6).map((m) => [m, spentBy(inMonth(m))]));
  const currentSpent = spentByMonth.get(month)!;

  const budgetSource: BudgetSource = budget.totalBudgeted > 0 ? 'actual' : 'average';

  const categories: ReportCategory[] = [];
  for (const [id, info] of categoryInfo) {
    const spent = currentSpent.get(id) ?? 0;
    const average6 =
      averageMonths.length === 0
        ? null
        : Math.round(
            averageMonths.reduce((s, m) => s + (spentByMonth.get(m)!.get(id) ?? 0), 0) /
              averageMonths.length,
          );
    if (info.hidden && spent === 0) continue;

    const reference = budgetSource === 'actual' ? info.budgeted : Math.max(0, average6 ?? 0);
    const curve = typicalCurve(averageMonths.map((m) => dailySpending(m, id))) ?? overallCurve;
    const expectedByNow = Math.round(reference * shareAt(curve, day, length));

    let status: CategoryStatus;
    if (reference <= 0) status = spent > 0 ? 'unbudgeted' : 'idle';
    else if (spent > reference) status = 'over';
    else if (spent >= reference * config.nearShare) status = 'near';
    else if (
      !closed &&
      spent > expectedByNow * config.aheadFactor &&
      spent - expectedByNow >= config.minimumCents / 5
    )
      status = 'ahead';
    else status = 'ok';

    categories.push({
      id,
      name: info.name,
      groupId: info.groupId,
      reference,
      spent,
      remaining: reference - spent,
      expectedByNow,
      average6,
      series: window12.map((m) => spentByMonth.get(m)!.get(id) ?? 0),
      status,
    });
  }
  categories.sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));

  const expenseGroups = budget.groups.filter((g) => !g.isIncome);
  const slotOrder = [...expenseGroups.map((g) => g.id)].sort();
  const groups: ReportGroup[] = expenseGroups
    .map((g) => {
      const own = categories.filter((c) => c.groupId === g.id);
      return {
        id: g.id,
        name: g.name,
        colorSlot: slotOrder.indexOf(g.id),
        reference: own.reduce((s, c) => s + c.reference, 0),
        spent: own.reduce((s, c) => s + c.spent, 0),
      };
    })
    .filter((g) => g.spent !== 0 || g.reference !== 0)
    .sort((a, b) => b.spent - a.spent);

  const uncategorisedEntries = current.filter((e) => e.t.categoryId === null);
  const uncategorised = {
    count: uncategorisedEntries.length,
    amount: uncategorisedEntries.reduce((s, e) => s + Math.abs(e.t.amount), 0),
  };

  const reference = categories.reduce((s, c) => s + c.reference, 0);
  const expectedByNow = categories.reduce((s, c) => s + c.expectedByNow, 0);
  const typicalMonth = average?.spending ?? 0;
  const projectedSpending = closed
    ? currentTotals.spending
    : average
      ? Math.round(currentTotals.spending + typicalMonth * (1 - shareAt(overallCurve, day, length)))
      : Math.round((currentTotals.spending * length) / Math.max(day, 1));

  // ── Pace ──────────────────────────────────────────────────────────────────
  const currentDaily = dailySpending(month);
  const pace: PacePoint[] = [];
  let running = 0;
  for (let d = 1; d <= length; d++) {
    running += currentDaily[d - 1]!;
    const share = shareAt(overallCurve, d, length);
    pace.push({
      day: d,
      actual: d <= day ? running : null,
      typical: Math.round(typicalMonth * share),
      budget: Math.round(reference * share),
    });
  }

  // ── Trend ─────────────────────────────────────────────────────────────────
  const trend = window12.map((m) => {
    const list = inMonth(m);
    return totals(m, sumKind(list, 'income'), sumKind(list, 'spending'), m === month && !closed);
  });

  // ── Transactions ──────────────────────────────────────────────────────────
  const seen = input.seen ?? null;
  const toReportTransaction = (e: Entry): ReportTransaction => ({
    id: e.t.id,
    date: e.t.date,
    amount: e.t.amount,
    payee: e.t.payeeName,
    categoryId: e.t.categoryId,
    accountId: e.t.account,
    kind: e.kind,
    isNew: seen !== null && !seen.transactions.has(e.t.id),
  });
  const transactions = [...current]
    .sort((a, b) => b.t.date.localeCompare(a.t.date) || a.t.id.localeCompare(b.t.id))
    .map(toReportTransaction);
  const largest = current
    .filter((e) => e.kind === 'spending' && e.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 10)
    .map(toReportTransaction);

  // ── Merchants ─────────────────────────────────────────────────────────────
  const byPayee = (list: readonly Entry[]) => {
    const map = new Map<string, { total: number; count: number }>();
    for (const e of list) {
      if (e.kind !== 'spending' || e.t.payeeName === null) continue;
      const row = map.get(e.t.payeeName) ?? { total: 0, count: 0 };
      row.total += e.value;
      row.count += 1;
      map.set(e.t.payeeName, row);
    }
    return map;
  };
  const previousByPayee = byPayee(sameDayLast);
  const merchants: ReportMerchant[] = [...byPayee(current)]
    .map(([payee, row]) => ({ payee, ...row, previous: previousByPayee.get(payee)?.total ?? 0 }))
    .filter((m) => m.total > 0)
    .sort((a, b) => b.total - a.total || a.payee.localeCompare(b.payee))
    .slice(0, 10);

  const recurring = findRecurring(entries, month, day, closed, config);

  // ── Accounts and net worth ────────────────────────────────────────────────
  const balanceAt = (accountId: string, date: string) =>
    (input.balancesAsOf.get(accountId) ?? 0) -
    input.ledger
      .filter((t) => t.account === accountId && t.date > date && t.date <= asOf)
      .reduce((s, t) => s + t.amount, 0);
  const lastDayOf = (m: string) => `${m}-${String(monthLength(m)).padStart(2, '0')}`;

  const accounts: ReportAccount[] = input.accounts
    .filter((a) => !a.closed)
    .map((a) => {
      const latest = input.ledger
        .filter((t) => t.account === a.id && t.date <= asOf)
        .reduce<string | null>((max, t) => (max === null || t.date > max ? t.date : max), null);
      return {
        id: a.id,
        name: a.name,
        offbudget: a.offbudget,
        start: balanceAt(a.id, lastDayOf(previousMonth)),
        end: balanceAt(a.id, asOf),
        latestDate: latest,
        daysBehind: latest === null ? null : daysBetween(toIsoDate(latest), asOf),
      };
    });
  const netWorth = window12.map((m) => ({
    month: m,
    total: input.accounts.reduce(
      (s, a) => s + balanceAt(a.id, m === month ? asOf : lastDayOf(m)),
      0,
    ),
  }));

  // ── Insights ──────────────────────────────────────────────────────────────
  const insights = buildInsights({
    config,
    month,
    day,
    length,
    closed,
    categories,
    currentTotals,
    average,
    projectedSpending,
    recurring,
    uncategorised,
    trend,
    averageMonths,
    reference,
    largestCandidates: current.filter((e) => e.kind === 'spending'),
    history: entries.filter((e) => e.month !== month && e.kind === 'spending'),
    categoryNames: new Map([...categoryInfo].map(([id, c]) => [id, c.name])),
  }).map((insight) => ({ ...insight, isNew: seen !== null && !seen.insights.has(insight.key) }));

  return {
    month,
    asOf,
    day,
    daysInMonth: length,
    closed,
    budgetSource,
    headline: {
      current: currentTotals,
      lastMonthSameDay,
      average,
      reference,
      expectedByNow,
      projectedSpending,
    },
    groups,
    categories,
    uncategorised,
    pace,
    trend,
    merchants,
    recurring,
    largest,
    transactions,
    accounts,
    netWorth,
    insights,
  };
}

/**
 * A payee is recurring when it charged in at least 3 of the last 4 whole
 * months, each time within `recurringTolerance` of its median. One charge a
 * month is assumed, so the monthly sum is what is compared — a gym that bills
 * twice in one month reads as a price change, which it is to the budget.
 */
export function findRecurring(
  entries: readonly Entry[],
  month: string,
  day: number,
  closed: boolean,
  config: ReportConfig,
): ReportRecurring[] {
  const lookback = Array.from({ length: 4 }, (_, i) => addMonths(month, i - 4));
  const perPayee = new Map<string, Map<string, { total: number; days: number[] }>>();
  for (const e of entries) {
    if (e.kind !== 'spending' || e.value <= 0 || e.t.payeeName === null) continue;
    if (e.month !== month && !lookback.includes(e.month)) continue;
    const months = perPayee.get(e.t.payeeName) ?? new Map();
    const row = months.get(e.month) ?? { total: 0, days: [] };
    row.total += e.value;
    row.days.push(e.day);
    months.set(e.month, row);
    perPayee.set(e.t.payeeName, months);
  }

  const near = (a: number, b: number) => b > 0 && Math.abs(a - b) / b <= config.recurringTolerance;
  const result: ReportRecurring[] = [];

  for (const [payee, months] of perPayee) {
    const seenIn = lookback.filter((m) => months.has(m));
    const amounts = seenIn.map((m) => months.get(m)!.total);
    const typical = median(amounts);
    const current = months.get(month)?.total ?? 0;
    const usualDay = median(seenIn.flatMap((m) => months.get(m)!.days));

    if (seenIn.length >= 3 && amounts.every((a) => near(a, typical))) {
      let status: ReportRecurring['status'];
      if (current > 0) status = near(current, typical) ? 'charged' : 'price_changed';
      else status = closed || day > usualDay + 3 ? 'missing' : 'upcoming';
      result.push({ payee, typical, current, usualDay, status });
      continue;
    }

    // New: this month and last, at a similar amount, and never in the three before.
    const last = addMonths(month, -1);
    const earlier = lookback.filter((m) => m !== last);
    if (
      current > 0 &&
      months.has(last) &&
      earlier.every((m) => !months.has(m)) &&
      near(current, months.get(last)!.total)
    ) {
      result.push({
        payee,
        typical: months.get(last)!.total,
        current,
        usualDay: median(months.get(last)!.days),
        status: 'new',
      });
    }
  }

  return result.sort((a, b) => b.typical - a.typical || a.payee.localeCompare(b.payee));
}

interface InsightContext {
  readonly config: ReportConfig;
  readonly month: string;
  readonly day: number;
  readonly length: number;
  readonly closed: boolean;
  readonly categories: readonly ReportCategory[];
  readonly currentTotals: MonthTotals;
  readonly average: MonthTotals | null;
  readonly projectedSpending: number;
  readonly recurring: readonly ReportRecurring[];
  readonly uncategorised: { readonly count: number; readonly amount: number };
  readonly trend: readonly MonthTotals[];
  readonly averageMonths: readonly string[];
  readonly reference: number;
  readonly largestCandidates: readonly Entry[];
  readonly history: readonly Entry[];
  readonly categoryNames: ReadonlyMap<string, string>;
}

type Draft = Omit<ReportInsight, 'isNew' | 'key'>;

/**
 * Rules, not a model: each emits a translation key with parameters, so the
 * sentence is rendered in the reader's language and every claim can be traced
 * to a number on the same screen.
 */
export function buildInsights(ctx: InsightContext): Omit<ReportInsight, 'isNew'>[] {
  const { config } = ctx;
  const drafts: Draft[] = [];
  const daysLeft = ctx.length - ctx.day;

  for (const c of ctx.categories) {
    const ref = { type: 'category' as const, id: c.id };
    if (c.status === 'over') {
      drafts.push({
        kind: 'category_over',
        severity: 'critical',
        params: {
          category: c.name,
          spent: c.spent,
          reference: c.reference,
          over: c.spent - c.reference,
        },
        ref,
      });
    } else if (c.status === 'near' && !ctx.closed) {
      drafts.push({
        kind: 'category_near',
        severity: 'warning',
        params: { category: c.name, share: Math.round((c.spent / c.reference) * 100), daysLeft },
        ref,
      });
    } else if (c.average6 !== null && c.average6 > 0 && c.reference > 0) {
      // Compared at the same point of the month, so mid-month is not judged
      // against a whole month's average.
      const byNow = Math.round(c.average6 * (c.expectedByNow / c.reference));
      if (c.spent > byNow * config.aboveAverageFactor && c.spent - byNow >= config.minimumCents) {
        drafts.push({
          kind: 'category_above_average',
          severity: 'warning',
          params: {
            category: c.name,
            share: Math.round((c.spent / Math.max(byNow, 1) - 1) * 100),
            spent: c.spent,
            average: byNow,
          },
          ref,
        });
      }
    }
  }

  if (ctx.average && ctx.average.spending > 0) {
    const projected = ctx.projectedSpending;
    if (
      projected > ctx.average.spending * 1.1 &&
      projected - ctx.average.spending >= config.minimumCents
    ) {
      drafts.push({
        kind: 'spending_above_average',
        severity: 'warning',
        params: { projected, average: ctx.average.spending, closed: ctx.closed ? 1 : 0 },
        ref: { type: 'month', id: ctx.month },
      });
    }
    if (
      ctx.closed &&
      ctx.average.income > 0 &&
      ctx.currentTotals.income < ctx.average.income * 0.9
    ) {
      drafts.push({
        kind: 'income_down',
        severity: 'warning',
        params: {
          income: ctx.currentTotals.income,
          average: ctx.average.income,
          share: Math.round((1 - ctx.currentTotals.income / ctx.average.income) * 100),
        },
        ref: { type: 'month', id: ctx.month },
      });
    }
  }

  for (const r of ctx.recurring) {
    const ref = { type: 'payee' as const, id: r.payee };
    if (r.status === 'new') {
      drafts.push({
        kind: 'recurring_new',
        severity: 'info',
        params: { payee: r.payee, amount: r.current },
        ref,
      });
    } else if (r.status === 'price_changed') {
      drafts.push({
        kind: 'recurring_price_changed',
        severity: 'warning',
        params: { payee: r.payee, from: r.typical, to: r.current },
        ref,
      });
    } else if (r.status === 'missing') {
      drafts.push({
        kind: 'recurring_missing',
        severity: 'info',
        params: { payee: r.payee, amount: r.typical, usualDay: r.usualDay },
        ref,
      });
    }
  }

  // A transaction far above what its category usually sees, judged only where
  // there is enough history for "usually" to mean something.
  const historyByCategory = new Map<string | null, number[]>();
  for (const e of ctx.history) {
    if (e.value <= 0) continue;
    const list = historyByCategory.get(e.t.categoryId) ?? [];
    list.push(e.value);
    historyByCategory.set(e.t.categoryId, list);
  }
  const large = ctx.largestCandidates
    .map((e) => {
      const samples = historyByCategory.get(e.t.categoryId) ?? [];
      const typical = median(samples);
      return { e, typical, enough: samples.length >= 5 };
    })
    .filter(
      ({ e, typical, enough }) =>
        enough &&
        typical > 0 &&
        e.value >= config.minimumCents &&
        e.value > typical * config.largeMultiple,
    )
    .sort((a, b) => b.e.value - a.e.value)
    .slice(0, 3);
  for (const { e, typical } of large) {
    drafts.push({
      kind: 'large_transaction',
      severity: 'info',
      params: {
        payee: e.t.payeeName ?? '',
        amount: e.value,
        category: (e.t.categoryId && ctx.categoryNames.get(e.t.categoryId)) || '',
        multiple: Math.round(e.value / typical),
        date: e.t.date,
      },
      ref: { type: 'transaction', id: e.t.id },
    });
  }

  if (ctx.uncategorised.count > 0) {
    const share =
      ctx.currentTotals.spending > 0 ? ctx.uncategorised.amount / ctx.currentTotals.spending : 1;
    drafts.push({
      kind: 'uncategorised',
      severity: share > 0.05 ? 'warning' : 'info',
      params: { count: ctx.uncategorised.count, amount: ctx.uncategorised.amount },
      ref: null,
    });
  }

  if (ctx.closed) {
    const rate = ctx.currentTotals.savingsRate;
    const earlier = ctx.trend.slice(0, -1).filter((t) => t.income > 0 || t.spending > 0);
    if (
      rate !== null &&
      rate > 0 &&
      earlier.length >= 3 &&
      earlier.every((t) => t.savingsRate === null || t.savingsRate < rate)
    ) {
      drafts.push({
        kind: 'best_savings_rate',
        severity: 'good',
        params: { share: Math.round(rate * 100), months: earlier.length + 1 },
        ref: { type: 'month', id: ctx.month },
      });
    }
    if (ctx.reference > 0 && ctx.currentTotals.spending <= ctx.reference * 0.95) {
      drafts.push({
        kind: 'under_budget',
        severity: 'good',
        params: { saved: ctx.reference - ctx.currentTotals.spending, reference: ctx.reference },
        ref: { type: 'month', id: ctx.month },
      });
    }
  }

  return drafts
    .map((d) => ({ ...d, key: `${d.kind}:${d.ref?.id ?? ''}` }))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
