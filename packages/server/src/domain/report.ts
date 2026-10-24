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
  type ReportEnvelope,
  type ReportGroup,
  type ReportInsight,
  type ReportMerchant,
  type ReportRecurring,
  type ReportTransaction,
} from '@bank-report/shared';
import { createHash } from 'node:crypto';
import type { ActualAccountInfo, BudgetMonth, LedgerTransaction } from '../actual/port.js';
import { netMoved, parseMoveNotes } from './budget-moves.js';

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
  /**
   * Actual's own budget for this month and as many of the previous 11 as it
   * has. Every category and month total on the screen comes from here, so
   * each one is a number the user can find on Actual's Budget page.
   */
  readonly budgets: ReadonlyMap<string, BudgetMonth>;
  /**
   * Every transaction from the 1st of the month 12 months back to the end of
   * this month. Used for what Actual does not total for us: the shape of a
   * month, payees, recurring charges, and a cross-check of Actual's totals.
   */
  readonly ledger: readonly LedgerTransaction[];
  readonly accounts: readonly ActualAccountInfo[];
  /** Each account's balance at the end of `asOf`. */
  readonly balancesAsOf: ReadonlyMap<string, number>;
  /** This month's budget note, where Actual records moves between categories. */
  readonly budgetNote?: string | null;
  /** What the previous check-in this month saw; null when there was none. */
  readonly seen?: Seen | null;
  readonly config?: ReportConfig;
}

/**
 * What a check-in saw, kept so the next one can mark what is new. Insights are
 * kept as tokens, not keys, because a key can name a payee and this is stored.
 */
export interface Seen {
  /** The day of that check-in. */
  readonly heldOn: string;
  readonly transactions: ReadonlySet<string>;
  /** `insightToken(key)` of each insight. */
  readonly insights: ReadonlySet<string>;
  readonly categories: ReadonlyMap<string, CategoryStatus>;
}

/** An insight key as stored: stable, and with no payee or category name in it. */
export function insightToken(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/** A status that asks for attention; a change into one of these is news. */
const ATTENTION: ReadonlySet<CategoryStatus> = new Set(['over', 'near', 'ahead', 'unbudgeted']);
const RANK: Record<CategoryStatus, number> = {
  idle: 0,
  ok: 0,
  unbudgeted: 1,
  ahead: 2,
  near: 3,
  over: 4,
};

type Kind = 'income' | 'spending' | 'uncategorised' | 'ignore';

/** One transaction, classified once, with spending made positive. */
export interface Entry {
  readonly t: LedgerTransaction;
  readonly kind: 'income' | 'spending' | 'uncategorised';
  /** Income: the inflow. Otherwise the outflow, so a refund is negative. */
  readonly value: number;
  readonly month: string;
  readonly day: number;
}

/** The income category Actual creates for opening balances. */
const STARTING_BALANCES = 'starting balances';

const SEVERITY_ORDER: Record<InsightSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
  good: 3,
};

/**
 * The accounting rules, in one place because each one moves the totals:
 *
 * - an account's opening balance is neither income nor spending, although
 *   Actual books it to an income category
 * - an off-budget account never counts toward income or spending, only net worth
 * - a transfer with no category is money moving between your own accounts;
 *   one *with* a category is how Actual books on-budget → off-budget, and that
 *   is spending
 * - a category in an income group is income
 * - anything else without a category is neither income nor spending, exactly
 *   as Actual's budget treats it; it is counted on its own so the screen can
 *   ask for it to be categorised, and it never moves a total
 * - a refund in a spending category reduces that category
 */
export function classify(t: LedgerTransaction, incomeCategories: ReadonlySet<string>): Kind {
  // Money that was already there when the account was added to Actual.
  if (t.startingBalance) return 'ignore';
  if (t.offbudget) return 'ignore';
  if (t.transferId !== null && t.categoryId === null) return 'ignore';
  if (t.categoryId === null) return 'uncategorised';
  return incomeCategories.has(t.categoryId) ? 'income' : 'spending';
}

/** A category whose total here and in Actual's budget disagree. */
export interface Discrepancy {
  readonly categoryId: string;
  readonly name: string;
  /** Spending as Actual's budget reports it. */
  readonly actual: number;
  /** Spending summed from the transactions. */
  readonly ledger: number;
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
  const { month, budgets } = input;
  const asOf = toIsoDate(input.asOf);
  if (asOf.slice(0, 7) !== month) throw new Error(`asOf ${asOf} is not in ${month}`);
  const budget = budgets.get(month);
  if (!budget) throw new Error(`no budget for ${month}`);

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
    {
      name: string;
      groupId: string;
      budgeted: number;
      activity: number;
      balance: number;
      hidden: boolean;
    }
  >();
  for (const group of budget.groups) {
    for (const c of group.categories) {
      if (group.isIncome) incomeCategories.add(c.id);
      else
        categoryInfo.set(c.id, {
          name: c.name,
          groupId: group.id,
          budgeted: c.budgeted,
          activity: c.activity,
          balance: c.balance,
          hidden: c.hidden || group.hidden,
        });
    }
  }

  // Every month's income categories, so an old month classifies by its own.
  // Actual books an account's opening balance to its "Starting Balances"
  // income category, and not every opening balance carries the flag (one
  // entered by hand does not), so the category marks one too.
  const openingCategories = new Set<string>();
  for (const b of budgets.values()) {
    for (const g of b.groups) {
      if (!g.isIncome) continue;
      for (const c of g.categories) {
        incomeCategories.add(c.id);
        if (c.name.trim().toLowerCase() === STARTING_BALANCES) openingCategories.add(c.id);
      }
    }
  }
  const isOpening = (t: LedgerTransaction) =>
    t.startingBalance || (t.categoryId !== null && openingCategories.has(t.categoryId));

  // ── Classify every transaction once ───────────────────────────────────────
  const allEntries: Entry[] = [];
  for (const t of input.ledger) {
    const kind = isOpening(t) ? 'ignore' : classify(t, incomeCategories);
    if (kind === 'ignore') continue;
    allEntries.push({
      t,
      kind,
      value: kind === 'income' ? t.amount : -t.amount,
      month: t.date.slice(0, 7),
      day: Number(t.date.slice(8, 10)),
    });
  }
  const entries = allEntries.filter((e) => e.t.date <= asOf);

  const inMonth = (m: string, uptoDay = 31) =>
    entries.filter((e) => e.month === m && e.day <= uptoDay);
  const sumKind = (list: readonly Entry[], kind: Entry['kind']) =>
    list.filter((e) => e.kind === kind).reduce((s, e) => s + e.value, 0);

  const current = inMonth(month);
  // Actual's budget totals the whole calendar month; what was booked after the
  // check-in day is taken back out, so every figure is as of that day.
  const later = allEntries.filter((e) => e.month === month && e.t.date > asOf);

  /**
   * A month's totals as Actual's budget states them: income is what its
   * income categories received, spending what its expense categories spent.
   * A month Actual has no budget for falls back to the same sums over the
   * transactions, by the same rules.
   */
  const monthTotals = (m: string): MonthTotals => {
    const b = budgets.get(m);
    const partial = m === month && !closed;
    if (!b) {
      const list = inMonth(m);
      return totals(m, sumKind(list, 'income'), sumKind(list, 'spending'), partial);
    }
    const cats = b.groups.flatMap((g) => g.categories);
    // Actual counts an opening balance as income received; this does not.
    const openingBalances = input.ledger
      .filter(
        (t) =>
          isOpening(t) &&
          t.date.startsWith(m) &&
          t.categoryId !== null &&
          incomeCategories.has(t.categoryId),
      )
      .reduce((s, t) => s + t.amount, 0);
    const afterAsOf = m === month ? later : [];
    return totals(
      m,
      cats.filter((c) => c.isIncome).reduce((s, c) => s + c.activity, 0) -
        openingBalances -
        sumKind(afterAsOf, 'income'),
      // `0 -` rather than unary minus, so an empty month is 0 and not -0.
      0 -
        cats.filter((c) => !c.isIncome).reduce((s, c) => s + c.activity, 0) -
        sumKind(afterAsOf, 'spending'),
      partial,
    );
  };
  const hasData = (m: string) => {
    const t = monthTotals(m);
    return t.income !== 0 || t.spending !== 0;
  };

  // ── Headline ──────────────────────────────────────────────────────────────
  const currentTotals = monthTotals(month);
  // A closed month is compared with the whole of the month before, which may
  // be longer; a running one with the same days of it.
  const sameDayLast = inMonth(previousMonth, closed ? 31 : day);
  const lastMonthSameDay = closed
    ? monthTotals(previousMonth)
    : totals(previousMonth, sumKind(sameDayLast, 'income'), sumKind(sameDayLast, 'spending'), true);

  // The month the data starts in is only part of a month unless it starts in
  // its first days, so it never counts toward an average: one transaction on
  // the 10th of July is not what a typical July looks like.
  const firstDate = input.ledger
    .filter((t) => !isOpening(t))
    .reduce<string | null>((min, t) => (min === null || t.date < min ? t.date : min), null);
  const complete = (m: string) =>
    firstDate !== null &&
    (m > firstDate.slice(0, 7) ||
      (m === firstDate.slice(0, 7) && Number(firstDate.slice(8, 10)) <= 3));
  const averageMonths = history6.filter((m) => complete(m) && hasData(m));
  const average =
    averageMonths.length === 0
      ? null
      : totals(
          `${history6[0]}..${history6[5]}`,
          Math.round(
            averageMonths.reduce((s, m) => s + monthTotals(m).income, 0) / averageMonths.length,
          ),
          Math.round(
            averageMonths.reduce((s, m) => s + monthTotals(m).spending, 0) / averageMonths.length,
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
  /** Per category, Actual's own `spent` where it has the month. */
  const spentIn = (m: string) => {
    const b = budgets.get(m);
    if (!b) return spentBy(inMonth(m));
    const map = new Map<string | null, number>();
    for (const g of b.groups)
      if (!g.isIncome) for (const c of g.categories) map.set(c.id, 0 - c.activity);
    return map;
  };
  const spentByMonth = new Map(window12.concat(history6).map((m) => [m, spentIn(m)]));
  const wholeMonthSpent = spentByMonth.get(month)!;
  const currentSpent = new Map(wholeMonthSpent);
  for (const [id, value] of spentBy(later))
    currentSpent.set(id, (currentSpent.get(id) ?? 0) - value);
  spentByMonth.set(month, currentSpent);

  // Decided from the categories, not from `totalBudgeted`: an envelope budget
  // reports that total negative (it is subtracted from "To budget"), so a
  // sign test on it reads a real budget as no budget at all. Any amount
  // budgeted in any expense category means the user's own budget is used.
  const budgetSource: BudgetSource = budget.groups.some(
    (g) => !g.isIncome && g.categories.some((c) => c.budgeted !== 0),
  )
    ? 'actual'
    : 'average';

  // ── Envelopes ─────────────────────────────────────────────────────────────
  // Actual's budget is a set of envelopes: what a category has to spend this
  // month is what it carried in from last month plus what was assigned to it.
  // Actual reports the assignment and the month-end balance but not the
  // carry, which is the difference between them; all three are whole-month
  // figures, so the carry is right whatever the check-in day. What is left
  // is then counted as of the check-in day, which is Actual's balance once
  // nothing is booked after it.
  const carriedIn = (info: { budgeted: number; activity: number; balance: number }) =>
    info.balance - info.budgeted - info.activity;
  const availableAsOf = (
    id: string,
    info: { budgeted: number; activity: number; balance: number },
  ) => carriedIn(info) + info.budgeted - (currentSpent.get(id) ?? 0);
  const moves = parseMoveNotes(
    input.budgetNote ?? null,
    [...categoryInfo].map(([id, c]) => ({ id, name: c.name })),
  );
  const movedBy = netMoved(moves);

  const seen = input.seen ?? null;
  const categories: ReportCategory[] = [];
  /** Per category, its share of a typical month spent by the check-in day. */
  const shareByNow = new Map<string, number>();
  for (const [id, info] of categoryInfo) {
    const spent = currentSpent.get(id) ?? 0;
    const average6 =
      averageMonths.length === 0
        ? null
        : Math.round(
            averageMonths.reduce((s, m) => s + (spentByMonth.get(m)!.get(id) ?? 0), 0) /
              averageMonths.length,
          );
    const envelope = budgetSource === 'actual';
    const carried = envelope ? carriedIn(info) : 0;
    // A hidden category still shows while its envelope holds money.
    if (info.hidden && spent === 0 && (!envelope || availableAsOf(id, info) === 0)) continue;

    const reference = envelope ? carried + info.budgeted : Math.max(0, average6 ?? 0);
    const curve = typicalCurve(averageMonths.map((m) => dailySpending(m, id))) ?? overallCurve;
    const share = shareAt(curve, day, length);
    shareByNow.set(id, share);
    const expectedByNow = Math.round(reference * share);

    let status: CategoryStatus;
    if (reference <= 0) status = spent > 0 ? 'unbudgeted' : 'idle';
    else if (spent > reference) status = 'over';
    // Near only while more is still to come: a bill paid in full on the day
    // a typical month pays it is done, not nearly over, and a closed month
    // that stayed within the budget stayed within it.
    else if (!closed && spent >= reference * config.nearShare && spent > expectedByNow)
      status = 'near';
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
      carriedIn: carried,
      assigned: envelope ? info.budgeted : 0,
      available: envelope ? availableAsOf(id, info) : 0,
      moved: movedBy.get(id) ?? 0,
      expectedByNow,
      average6,
      series: window12.map((m) => spentByMonth.get(m)!.get(id) ?? 0),
      status,
      isNew: seen !== null && worsened(seen.categories.get(id), status),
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
        carriedIn: own.reduce((s, c) => s + c.carriedIn, 0),
        assigned: own.reduce((s, c) => s + c.assigned, 0),
        available: own.reduce((s, c) => s + c.available, 0),
      };
    })
    .filter((g) => g.spent !== 0 || g.reference !== 0)
    .sort((a, b) => b.spent - a.spent);

  const uncategorisedEntries = current.filter((e) => e.kind === 'uncategorised');
  const uncategorised = {
    count: uncategorisedEntries.length,
    amount: uncategorisedEntries.reduce((s, e) => s + Math.abs(e.t.amount), 0),
  };

  // Cross-check Actual's totals against the transactions, over the whole
  // month either side of the check-in day, as Actual counts it. A mismatch
  // means a rule here differs from Actual's, and the screen says so rather
  // than showing two sources that silently disagree.
  const ledgerSpent = spentBy(allEntries.filter((e) => e.month === month));
  const discrepancies: Discrepancy[] = [];
  for (const [id, info] of categoryInfo) {
    const fromActual = wholeMonthSpent.get(id) ?? 0;
    const fromLedger = ledgerSpent.get(id) ?? 0;
    if (fromActual !== fromLedger) {
      discrepancies.push({
        categoryId: id,
        name: info.name,
        actual: fromActual,
        ledger: fromLedger,
      });
    }
  }

  // The month's plan is what was assigned this month, not the envelopes:
  // a category saving up for a yearly bill would otherwise read as months of
  // spending allowed in this one.
  const monthReference = (c: ReportCategory) =>
    budgetSource === 'actual' ? c.assigned : c.reference;
  const reference = categories.reduce((s, c) => s + monthReference(c), 0);
  const expectedByNow = categories.reduce(
    (s, c) => s + Math.round(monthReference(c) * (shareByNow.get(c.id) ?? 0)),
    0,
  );

  // Every expense category counts here, hidden or not, because a hidden
  // envelope still holds money Actual has set aside.
  const envelopeInfo = [...categoryInfo];
  const left = envelopeInfo.map(([id, c]) => availableAsOf(id, c));
  const envelope: ReportEnvelope | null =
    budgetSource === 'actual'
      ? {
          toBudget: budget.toBudget,
          assigned: envelopeInfo.reduce((s, [, c]) => s + c.budgeted, 0),
          carriedIn: envelopeInfo.reduce((s, [, c]) => s + carriedIn(c), 0),
          available: left.reduce((s, v) => s + v, 0),
          overspentCount: left.filter((v) => v < 0).length,
        }
      : null;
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
  const trend = window12.map(monthTotals);

  // ── Transactions ──────────────────────────────────────────────────────────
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
    .filter((e) => e.kind !== 'income' && e.value > 0)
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
  }).map((insight) => ({
    ...insight,
    isNew: seen !== null && !seen.insights.has(insightToken(insight.key)),
  }));

  return {
    month,
    asOf,
    day,
    daysInMonth: length,
    closed,
    since: seen?.heldOn ?? null,
    budgetSource,
    discrepancies,
    headline: {
      current: currentTotals,
      lastMonthSameDay,
      average,
      averageMonths: averageMonths.length,
      reference,
      expectedByNow,
      projectedSpending,
    },
    groups,
    categories,
    uncategorised,
    envelope,
    moves,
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

/** A category is news when it moved into a status that asks for attention, or a worse one. */
function worsened(before: CategoryStatus | undefined, now: CategoryStatus): boolean {
  if (!ATTENTION.has(now)) return false;
  return before === undefined || RANK[now] > RANK[before];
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
