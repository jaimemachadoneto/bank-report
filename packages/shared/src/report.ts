/**
 * The check-in report: the month from the 1st to the day of the check-in,
 * computed by `domain/report.ts` from what Actual holds. Every amount is cents.
 * Spending is positive here (money out), unlike Actual's signed amounts,
 * because every chart and sentence about it reads that way.
 */

export type CategoryStatus =
  /** Past its reference amount. */
  | 'over'
  /** At 90% or more of it. */
  | 'near'
  /** Under the reference, but spending faster than a typical month by now. */
  | 'ahead'
  | 'ok'
  /** Money went out with nothing budgeted. */
  | 'unbudgeted'
  /** Nothing budgeted and nothing spent. */
  | 'idle';

/** Where the reference line comes from. 'average' when Actual has no budget amounts. */
export type BudgetSource = 'actual' | 'average';

export interface MonthTotals {
  /** 'YYYY-MM' */
  readonly month: string;
  readonly income: number;
  readonly spending: number;
  readonly net: number;
  /** net / income; null with no income. */
  readonly savingsRate: number | null;
  /** True for the report's own month while it is still running. */
  readonly partial: boolean;
}

export interface ReportGroup {
  readonly id: string;
  readonly name: string;
  /** Stable categorical colour slot, by group id, so a group keeps its colour across months. */
  readonly colorSlot: number;
  readonly reference: number;
  readonly spent: number;
  /** The envelope figures, summed over the group's categories; see `ReportCategory`. */
  readonly carriedIn: number;
  readonly assigned: number;
  readonly available: number;
}

export interface ReportCategory {
  readonly id: string;
  readonly name: string;
  readonly groupId: string;
  /**
   * What the category had to spend this month: with an Actual budget, the
   * envelope (carried in + assigned); otherwise the average over
   * `headline.averageMonths` months.
   */
  readonly reference: number;
  readonly spent: number;
  /** reference - spent. With an Actual budget, what is left in the envelope by the check-in day. */
  readonly remaining: number;
  /**
   * The envelope, as Actual's Budget page shows it: what the category held at
   * the end of last month, what was assigned to it this month (moves between
   * categories included), and what is left by the check-in day.
   * carriedIn + assigned - spent = available, which is Actual's balance once
   * nothing is booked after the check-in. All three are 0 when
   * `budgetSource` is 'average'.
   */
  readonly carriedIn: number;
  readonly assigned: number;
  readonly available: number;
  /** Net money moved in (+) or out (-) this month, from the moves Actual noted. */
  readonly moved: number;
  /** What a typical month has spent in this category by this day, scaled to the reference. */
  readonly expectedByNow: number;
  readonly average6: number | null;
  /** The last 12 months ending with this one, oldest first. This month is to date. */
  readonly series: readonly number[];
  readonly status: CategoryStatus;
  /** Its status got worse since the previous check-in this month. */
  readonly isNew: boolean;
}

export interface PacePoint {
  readonly day: number;
  /** Cumulative spending; null for days after the check-in. */
  readonly actual: number | null;
  /** Where an average month stands by this day. */
  readonly typical: number;
  /** The reference total spread by the same typical curve. */
  readonly budget: number;
}

export interface ReportTransaction {
  readonly id: string;
  readonly date: string;
  /** Actual's signed amount. */
  readonly amount: number;
  readonly payee: string | null;
  readonly categoryId: string | null;
  readonly accountId: string;
  /** 'uncategorised' counts toward no total, as in Actual's budget. */
  readonly kind: 'income' | 'spending' | 'uncategorised';
  /** Not present at the previous check-in this month. */
  readonly isNew: boolean;
}

/** One end of a move: a category, or one of Actual's two budget-wide pots. */
export type MoveEnd =
  | {
      readonly kind: 'category';
      /** Null when the name in the note matches no category now (renamed or deleted). */
      readonly id: string | null;
      readonly name: string;
    }
  | { readonly kind: 'to_budget' }
  | { readonly kind: 'overbudgeted' };

/**
 * Money moved between envelopes with Actual's Transfer or Cover menus. Actual
 * keeps no record of these besides a line it appends to the month's budget
 * note, which is where these are read from, in the order they were made.
 */
export interface ReportMove {
  readonly from: MoveEnd;
  readonly to: MoveEnd;
  readonly amount: number;
  /** When it was made, as Actual wrote it ("October 12"), in its own language. */
  readonly madeOn: string | null;
}

/** Actual's envelope figures for the whole month, as at the top of its Budget page. */
export interface ReportEnvelope {
  /** Money not yet given to any category. Negative when more was assigned than there is. */
  readonly toBudget: number;
  /** Assigned to categories this month, summed. */
  readonly assigned: number;
  /** Carried in from last month across categories. */
  readonly carriedIn: number;
  /** Left across categories; what the envelopes still hold. */
  readonly available: number;
  /** Categories whose envelope is below zero. */
  readonly overspentCount: number;
}

export interface ReportMerchant {
  readonly payee: string;
  readonly total: number;
  readonly count: number;
  /** The same days of last month. */
  readonly previous: number;
}

export type RecurringStatus = 'charged' | 'price_changed' | 'upcoming' | 'missing' | 'new';

export interface ReportRecurring {
  readonly payee: string;
  /** The median monthly amount over the months it was seen. */
  readonly typical: number;
  /** This month's amount so far; 0 if not charged yet. */
  readonly current: number;
  readonly usualDay: number;
  readonly status: RecurringStatus;
}

export interface ReportAccount {
  readonly id: string;
  readonly name: string;
  readonly offbudget: boolean;
  /** Balance at the end of the previous month. */
  readonly start: number;
  /** Balance on the check-in day. */
  readonly end: number;
  /** The latest transaction Actual holds for it, at or before the check-in. */
  readonly latestDate: string | null;
  readonly daysBehind: number | null;
}

export type InsightSeverity = 'critical' | 'warning' | 'info' | 'good';

export type InsightKind =
  | 'category_over'
  | 'category_near'
  | 'category_above_average'
  | 'spending_above_average'
  | 'recurring_new'
  | 'recurring_price_changed'
  | 'recurring_missing'
  | 'large_transaction'
  | 'income_down'
  | 'uncategorised'
  | 'best_savings_rate'
  | 'under_budget';

export interface InsightRef {
  readonly type: 'category' | 'payee' | 'transaction' | 'month';
  readonly id: string;
}

export interface ReportInsight {
  /** Stable across check-ins: `kind:refId`. What "new since last check-in" compares. */
  readonly key: string;
  readonly kind: InsightKind;
  readonly severity: InsightSeverity;
  /** Interpolated into the translated sentence. Amounts are cents. */
  readonly params: Readonly<Record<string, string | number>>;
  readonly ref: InsightRef | null;
  readonly isNew: boolean;
}

export interface MonthlyReport {
  readonly month: string;
  readonly asOf: string;
  readonly day: number;
  readonly daysInMonth: number;
  /** The check-in is on or after the month's last day. */
  readonly closed: boolean;
  /**
   * The day of the previous check-in this month, which every `isNew` is
   * measured from. Null when there was none, and then nothing is new.
   */
  readonly since: string | null;
  readonly budgetSource: BudgetSource;
  /**
   * Categories where Actual's budget and the transactions disagree on what was
   * spent. Empty when the report and Actual agree, which is the expected case;
   * anything here means a rule in the report differs from Actual's.
   */
  readonly discrepancies: readonly {
    readonly categoryId: string;
    readonly name: string;
    readonly actual: number;
    readonly ledger: number;
  }[];
  readonly headline: {
    readonly current: MonthTotals;
    /** Last month up to the same day. */
    readonly lastMonthSameDay: MonthTotals;
    /**
     * The average of the previous 6 months, counting only complete months
     * with data: the month the data starts in is left out unless it starts in
     * its first days. Null when there is no such month.
     */
    readonly average: MonthTotals | null;
    /** How many months `average` covers, 0 to 6. */
    readonly averageMonths: number;
    /**
     * The month's spending reference: assigned this month with an Actual
     * budget, not the envelopes, so money saved up in a category over months
     * does not read as this month's plan.
     */
    readonly reference: number;
    readonly expectedByNow: number;
    readonly projectedSpending: number;
  };
  readonly groups: readonly ReportGroup[];
  readonly categories: readonly ReportCategory[];
  readonly uncategorised: { readonly count: number; readonly amount: number };
  /** Null when `budgetSource` is 'average'. */
  readonly envelope: ReportEnvelope | null;
  readonly moves: readonly ReportMove[];
  readonly pace: readonly PacePoint[];
  /** 12 months ending with this one, oldest first. */
  readonly trend: readonly MonthTotals[];
  readonly merchants: readonly ReportMerchant[];
  readonly recurring: readonly ReportRecurring[];
  readonly largest: readonly ReportTransaction[];
  readonly transactions: readonly ReportTransaction[];
  readonly accounts: readonly ReportAccount[];
  /** Total across every account at each month end (this month: the check-in day). */
  readonly netWorth: readonly { readonly month: string; readonly total: number }[];
  readonly insights: readonly ReportInsight[];
}

/** Something the two of you agreed to do, ticked off at a later check-in. */
export interface CheckinDecision {
  readonly id: string;
  readonly text: string;
  readonly done: boolean;
  /** The check-in it was first agreed at, when it was carried over unfinished. */
  readonly carriedFrom: number | null;
}

/**
 * One sitting-down together over a month. What it saw is kept on the server
 * as ids and tokens only, so the next check-in can tell what is new; the
 * figures themselves always come from Actual.
 */
export interface Checkin {
  readonly id: number;
  /** 'YYYY-MM' */
  readonly month: string;
  /** 'YYYY-MM-DD', the report's day when it was started. */
  readonly heldOn: string;
  readonly notes: string;
  readonly decisions: readonly CheckinDecision[];
  /** ISO instant; null until marked reviewed. */
  readonly reviewedAt: string | null;
}

export interface CheckinList {
  /** This month's check-ins, oldest first. */
  readonly checkins: readonly Checkin[];
  /**
   * Unfinished decisions from the last check-in before this month, while this
   * month has none yet. Starting one carries them into it.
   */
  readonly pending: readonly CheckinDecision[];
}
