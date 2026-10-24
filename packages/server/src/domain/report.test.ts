import { describe, expect, it } from 'vitest';
import type { ActualAccountInfo, BudgetMonth, LedgerTransaction } from '../actual/port.js';
import {
  addMonths,
  buildMonthlyReport,
  classify,
  insightToken,
  typicalCurve,
  type ReportInput,
} from './report.js';

const CHECKING = 'checking';
const SAVINGS = 'savings';

let seq = 0;
function txn(o: Partial<LedgerTransaction> & { date: string; amount: number }): LedgerTransaction {
  return {
    id: `t${++seq}`,
    account: CHECKING,
    payeeName: null,
    categoryId: null,
    notes: null,
    offbudget: false,
    transferId: null,
    startingBalance: false,
    ...o,
  };
}

function account(o: Partial<ActualAccountInfo> & { id: string }): ActualAccountInfo {
  return {
    name: o.id,
    officialName: null,
    externalId: null,
    note: null,
    offbudget: false,
    closed: false,
    ...o,
  };
}

/**
 * A month of Actual's budget. Activity is what Actual itself would report:
 * the sum of the month's on-budget transactions in each category, and the
 * balance is the envelope: carried in + budgeted + activity.
 */
function budget(
  month: string,
  amounts: Partial<Record<string, number>> = {},
  ledger: readonly LedgerTransaction[] = [],
  carried: Partial<Record<string, number>> = {},
): BudgetMonth {
  const activity = (id: string) =>
    ledger
      .filter((t) => t.date.startsWith(month) && !t.offbudget && t.categoryId === id)
      .reduce((s, t) => s + t.amount, 0);
  const cat = (id: string, name: string, groupId: string, isIncome = false) => ({
    id,
    name,
    groupId,
    isIncome,
    hidden: false,
    budgeted: amounts[id] ?? 0,
    activity: activity(id),
    balance: (carried[id] ?? 0) + (amounts[id] ?? 0) + activity(id),
  });
  return {
    month,
    // Negative, exactly as Actual's envelope budget reports it.
    totalBudgeted: -Object.values(amounts).reduce((s: number, v) => s + (v ?? 0), 0),
    totalIncome: 0,
    totalSpent: 0,
    toBudget: 0,
    groups: [
      {
        id: 'g-income',
        name: 'Income',
        isIncome: true,
        hidden: false,
        categories: [cat('salary', 'Salary', 'g-income', true)],
      },
      {
        id: 'g-home',
        name: 'Home',
        isIncome: false,
        hidden: false,
        categories: [cat('rent', 'Rent', 'g-home'), cat('utilities', 'Utilities', 'g-home')],
      },
      {
        id: 'g-food',
        name: 'Food',
        isIncome: false,
        hidden: false,
        categories: [
          cat('groceries', 'Groceries', 'g-food'),
          cat('eating', 'Eating out', 'g-food'),
        ],
      },
    ],
  };
}

/** A steady month: rent on the 1st, groceries weekly, a subscription, salary on the 28th. */
function steadyMonth(
  month: string,
  overrides: { salary?: number; streaming?: number | null } = {},
) {
  const d = (day: number) => `${month}-${String(day).padStart(2, '0')}`;
  const rows = [
    txn({ date: d(1), amount: -80000, payeeName: 'Landlord', categoryId: 'rent' }),
    txn({ date: d(5), amount: -10000, payeeName: 'Market', categoryId: 'groceries' }),
    txn({ date: d(12), amount: -10000, payeeName: 'Market', categoryId: 'groceries' }),
    txn({ date: d(19), amount: -10000, payeeName: 'Market', categoryId: 'groceries' }),
    txn({ date: d(26), amount: -10000, payeeName: 'Market', categoryId: 'groceries' }),
    txn({ date: d(15), amount: -6000, payeeName: 'Power Co', categoryId: 'utilities' }),
    txn({
      date: d(28),
      amount: overrides.salary ?? 250000,
      payeeName: 'Employer',
      categoryId: 'salary',
    }),
  ];
  if (overrides.streaming !== null) {
    rows.push(
      txn({
        date: d(10),
        amount: -(overrides.streaming ?? 1299),
        payeeName: 'Streamly',
        categoryId: 'eating',
      }),
    );
  }
  return rows;
}

function history(until: string, count: number) {
  return Array.from({ length: count }, (_, i) =>
    steadyMonth(addMonths(until, i - count + 1)),
  ).flat();
}

const DEFAULT_AMOUNTS = { rent: 80000, groceries: 40000, utilities: 6000, eating: 10000 };

/** Budgets for the report month and the 11 before it, as Actual would hold them. */
function input(
  o: Partial<ReportInput> & {
    month: string;
    asOf: string;
    ledger: LedgerTransaction[];
    amounts?: Partial<Record<string, number>>;
  },
): ReportInput {
  const { amounts = DEFAULT_AMOUNTS, ...rest } = o;
  const budgets = new Map(
    Array.from({ length: 12 }, (_, i) => addMonths(o.month, i - 11)).map((m) => [
      m,
      budget(m, m === o.month ? amounts : {}, o.ledger),
    ]),
  );
  return {
    budgets,
    accounts: [account({ id: CHECKING })],
    balancesAsOf: new Map([[CHECKING, 500000]]),
    ...rest,
  };
}

describe('addMonths', () => {
  it('crosses year boundaries both ways', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2025-12', 1)).toBe('2026-01');
    expect(addMonths('2026-10', -12)).toBe('2025-10');
  });
});

describe('classify', () => {
  const income = new Set(['salary']);
  it('keeps off-budget accounts out of income and spending', () => {
    expect(
      classify(
        txn({ date: '2026-10-01', amount: -100, offbudget: true, categoryId: 'rent' }),
        income,
      ),
    ).toBe('ignore');
  });
  it('ignores an uncategorised transfer between own accounts', () => {
    expect(classify(txn({ date: '2026-10-01', amount: -100, transferId: 'x' }), income)).toBe(
      'ignore',
    );
  });
  it('counts a categorised transfer, which is how on → off budget is booked', () => {
    expect(
      classify(
        txn({ date: '2026-10-01', amount: -100, transferId: 'x', categoryId: 'rent' }),
        income,
      ),
    ).toBe('spending');
  });
  it('treats an income category as income and leaves uncategorised money out of both', () => {
    expect(classify(txn({ date: '2026-10-01', amount: 100, categoryId: 'salary' }), income)).toBe(
      'income',
    );
    // As Actual's budget does: money with no category is neither.
    expect(classify(txn({ date: '2026-10-01', amount: 100 }), income)).toBe('uncategorised');
    expect(classify(txn({ date: '2026-10-01', amount: -100 }), income)).toBe('uncategorised');
  });
});

describe('typicalCurve', () => {
  it('returns null with nothing to learn from', () => {
    expect(typicalCurve([[0, 0, 0]])).toBeNull();
  });
  it('jumps on the day a big bill lands and ends at 1', () => {
    const daily = new Array<number>(30).fill(0);
    daily[0] = 80;
    daily[14] = 20;
    const curve = typicalCurve([daily])!;
    expect(curve[0]).toBeCloseTo(0.8);
    expect(curve[13]).toBeCloseTo(0.8);
    expect(curve[14]).toBeCloseTo(1);
    expect(curve[30]).toBe(1);
  });
});

describe('buildMonthlyReport', () => {
  it('refuses a check-in day outside the month', () => {
    expect(() =>
      buildMonthlyReport(input({ month: '2026-10', asOf: '2026-11-01', ledger: [] })),
    ).toThrow(/not in/);
  });

  it('totals a closed month and compares it with the average', () => {
    const report = buildMonthlyReport(
      input({ month: '2026-09', asOf: '2026-09-30', ledger: history('2026-09', 8) }),
    );

    expect(report.closed).toBe(true);
    expect(report.budgetSource).toBe('actual');
    expect(report.headline.current).toMatchObject({
      income: 250000,
      spending: 127299,
      net: 122701,
    });
    expect(report.headline.current.savingsRate).toBeCloseTo(122701 / 250000);
    expect(report.headline.average?.spending).toBe(127299);
    expect(report.headline.projectedSpending).toBe(127299);
    expect(report.trend).toHaveLength(12);
    expect(report.trend.at(-1)?.month).toBe('2026-09');
    // Eight months of data in a 12-month window: the first four are empty.
    expect(report.trend[0]).toMatchObject({ month: '2025-10', income: 0, spending: 0 });
  });

  it('does not call rent on the 1st overspending, because the typical month pays it then too', () => {
    // Only what has happened by the 2nd: Actual cannot hold the rest of the month yet.
    const ledger = [
      ...history('2026-09', 6),
      ...steadyMonth('2026-10').filter((t) => t.date <= '2026-10-02'),
    ];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-02', ledger }));
    const rent = report.categories.find((c) => c.id === 'rent')!;

    expect(rent.spent).toBe(80000);
    expect(rent.expectedByNow).toBe(80000);
    expect(['ok', 'near']).toContain(rent.status);
    expect(report.headline.current.spending).toBe(80000);
    expect(report.pace[1]).toMatchObject({ day: 2, actual: 80000 });
    expect(report.pace[2]!.actual).toBeNull();
    // The rest of the month spends like a typical one.
    expect(report.headline.projectedSpending).toBe(127299);
  });

  it('marks over, near, ahead and unbudgeted categories', () => {
    const month = '2026-10';
    const ledger = [
      ...history('2026-09', 6),
      txn({ date: '2026-10-03', amount: -12000, payeeName: 'Bistro', categoryId: 'eating' }),
      txn({ date: '2026-10-04', amount: -37000, payeeName: 'Market', categoryId: 'groceries' }),
      txn({ date: '2026-10-04', amount: -3000, payeeName: 'Power Co', categoryId: 'utilities' }),
    ];
    const report = buildMonthlyReport(
      input({
        month,
        asOf: '2026-10-08',
        ledger,
        amounts: { rent: 80000, groceries: 40000, utilities: 6000 },
      }),
    );
    const status = Object.fromEntries(report.categories.map((c) => [c.id, c.status]));

    expect(status.eating).toBe('unbudgeted');
    expect(status.groceries).toBe('near');
    expect(status.utilities).toBe('ahead');
    expect(status.rent).toBe('ok');
    expect(report.insights.map((i) => i.kind)).toContain('category_near');
  });

  it('falls back to each category average when Actual has no budget amounts', () => {
    const report = buildMonthlyReport(
      input({
        month: '2026-09',
        asOf: '2026-09-30',
        ledger: history('2026-09', 7),
        amounts: {},
      }),
    );
    expect(report.budgetSource).toBe('average');
    expect(report.categories.find((c) => c.id === 'groceries')?.reference).toBe(40000);
    expect(report.headline.reference).toBe(127299);
  });

  it('puts an overspent category first among the insights', () => {
    const ledger = [
      ...history('2026-09', 6),
      ...steadyMonth('2026-10'),
      txn({ date: '2026-10-20', amount: -30000, payeeName: 'Bistro', categoryId: 'groceries' }),
    ];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-31', ledger }));
    expect(report.insights[0]).toMatchObject({
      kind: 'category_over',
      severity: 'critical',
      key: 'category_over:groceries',
      params: { category: 'Groceries', over: 30000 },
    });
  });

  it('flags a single transaction far above its category, and asks for uncategorised ones', () => {
    const ledger = [
      ...history('2026-09', 6),
      txn({ date: '2026-10-06', amount: -60000, payeeName: 'Big Market', categoryId: 'groceries' }),
      txn({ date: '2026-10-07', amount: -2500, payeeName: 'Unknown shop' }),
    ];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-09', ledger }));
    const kinds = report.insights.map((i) => i.kind);

    expect(kinds).toContain('large_transaction');
    expect(report.insights.find((i) => i.kind === 'large_transaction')?.params).toMatchObject({
      multiple: 6,
      category: 'Groceries',
    });
    expect(report.uncategorised).toEqual({ count: 1, amount: 2500 });
    expect(kinds).toContain('uncategorised');
  });

  it('finds recurring charges and what happened to each this month', () => {
    const ledger = [
      ...history('2026-09', 5),
      // A new one: last month and this, never before.
      txn({ date: '2026-09-03', amount: -999, payeeName: 'NewTube', categoryId: 'eating' }),
      txn({ date: '2026-10-03', amount: -999, payeeName: 'NewTube', categoryId: 'eating' }),
      // Streamly put its price up.
      txn({ date: '2026-10-10', amount: -1599, payeeName: 'Streamly', categoryId: 'eating' }),
      txn({ date: '2026-10-01', amount: -80000, payeeName: 'Landlord', categoryId: 'rent' }),
    ];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-20', ledger }));
    const byPayee = Object.fromEntries(report.recurring.map((r) => [r.payee, r.status]));

    expect(byPayee).toMatchObject({
      Landlord: 'charged',
      Streamly: 'price_changed',
      'Power Co': 'missing',
      Market: 'missing',
      NewTube: 'new',
    });
    // Income is never a recurring charge.
    expect(byPayee).not.toHaveProperty('Employer');
    expect(byPayee).toMatchObject({});
    const kinds = report.insights.map((i) => i.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['recurring_new', 'recurring_price_changed', 'recurring_missing']),
    );
  });

  it('marks what the previous check-in had not seen', () => {
    const ledger = [...history('2026-09', 6), ...steadyMonth('2026-10')];
    const first = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-11', ledger }));
    expect(first.transactions.every((t) => !t.isNew)).toBe(true);

    const second = buildMonthlyReport(
      input({
        month: '2026-10',
        asOf: '2026-10-21',
        ledger,
        seen: {
          heldOn: '2026-10-11',
          transactions: new Set(first.transactions.map((t) => t.id)),
          insights: new Set(first.insights.map((i) => insightToken(i.key))),
          categories: new Map(first.categories.map((c) => [c.id, c.status])),
        },
      }),
    );
    const fresh = second.transactions.filter((t) => t.isNew).map((t) => t.date);
    expect(fresh.sort()).toEqual(['2026-10-12', '2026-10-15', '2026-10-19']);
    expect(second.since).toBe('2026-10-11');
    expect(first.since).toBeNull();
  });

  it('marks a category whose status got worse since the previous check-in', () => {
    const month = '2026-10';
    const before = [
      ...history('2026-09', 6),
      txn({ date: '2026-10-03', amount: -5000, payeeName: 'Market', categoryId: 'groceries' }),
    ];
    const first = buildMonthlyReport(input({ month, asOf: '2026-10-05', ledger: before }));
    expect(first.categories.find((c) => c.id === 'groceries')!.status).toBe('ok');

    const after = [
      ...before,
      txn({ date: '2026-10-07', amount: -40000, payeeName: 'Market', categoryId: 'groceries' }),
    ];
    const second = buildMonthlyReport(
      input({
        month,
        asOf: '2026-10-11',
        ledger: after,
        seen: {
          heldOn: '2026-10-05',
          transactions: new Set(first.transactions.map((t) => t.id)),
          insights: new Set(first.insights.map((i) => insightToken(i.key))),
          categories: new Map(first.categories.map((c) => [c.id, c.status])),
        },
      }),
    );
    const groceries = second.categories.find((c) => c.id === 'groceries')!;

    expect(second.since).toBe('2026-10-05');
    expect(groceries.status).toBe('over');
    expect(groceries.isNew).toBe(true);
    expect(second.categories.find((c) => c.id === 'rent')!.isNew).toBe(false);
    expect(second.insights.find((i) => i.key === 'category_over:groceries')?.isNew).toBe(true);
  });

  it('keeps insight tokens free of the names in the key', () => {
    const token = insightToken('recurring_new:Cloud Photos');
    expect(token).toMatch(/^[0-9a-f]{16}$/);
    expect(token).toBe(insightToken('recurring_new:Cloud Photos'));
    expect(token).not.toBe(insightToken('recurring_new:Other'));
  });

  it('celebrates a best-ever savings rate and an under-budget month', () => {
    const ledger = [...history('2026-08', 5), ...steadyMonth('2026-09', { salary: 400000 })];
    const report = buildMonthlyReport(
      input({
        month: '2026-09',
        asOf: '2026-09-30',
        ledger,
        amounts: { rent: 90000, groceries: 50000, utilities: 6000, eating: 5000 },
      }),
    );
    const good = report.insights.filter((i) => i.severity === 'good').map((i) => i.kind);
    expect(good).toEqual(['best_savings_rate', 'under_budget']);
  });

  it('warns about lower income and a month above the average once it has closed', () => {
    const ledger = [
      ...history('2026-08', 6),
      ...steadyMonth('2026-09', { salary: 150000 }),
      txn({ date: '2026-09-20', amount: -40000, payeeName: 'Garage', categoryId: 'utilities' }),
    ];
    const report = buildMonthlyReport(input({ month: '2026-09', asOf: '2026-09-30', ledger }));
    const kinds = report.insights.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['income_down', 'spending_above_average']));
  });

  it('works back balances and net worth from the balance on the check-in day', () => {
    const ledger = [
      txn({ date: '2026-09-15', amount: -10000, account: CHECKING }),
      txn({ date: '2026-10-05', amount: 30000, account: CHECKING, categoryId: 'salary' }),
      txn({ date: '2026-10-06', amount: -20000, account: CHECKING, transferId: 'x' }),
      txn({
        date: '2026-10-06',
        amount: 20000,
        account: SAVINGS,
        transferId: 'y',
        offbudget: true,
      }),
    ];
    const report = buildMonthlyReport(
      input({
        month: '2026-10',
        asOf: '2026-10-08',
        ledger,
        accounts: [
          account({ id: CHECKING }),
          account({ id: SAVINGS, offbudget: true }),
          account({ id: 'old', closed: true }),
        ],
        balancesAsOf: new Map([
          [CHECKING, 100000],
          [SAVINGS, 520000],
        ]),
      }),
    );

    expect(report.accounts.map((a) => a.id)).toEqual([CHECKING, SAVINGS]);
    expect(report.accounts[0]).toMatchObject({
      start: 90000,
      end: 100000,
      latestDate: '2026-10-06',
      daysBehind: 2,
    });
    expect(report.accounts[1]).toMatchObject({ start: 500000, end: 520000 });
    expect(report.netWorth.at(-1)).toEqual({ month: '2026-10', total: 620000 });
    expect(report.netWorth.at(-2)).toEqual({ month: '2026-09', total: 590000 });
    // The transfer moved money, it was not spent.
    expect(report.headline.current).toMatchObject({ income: 30000, spending: 0 });
  });

  it('gives each group a colour slot by id, independent of how much it spent', () => {
    const report = buildMonthlyReport(
      input({ month: '2026-09', asOf: '2026-09-30', ledger: history('2026-09', 2) }),
    );
    expect(Object.fromEntries(report.groups.map((g) => [g.id, g.colorSlot]))).toEqual({
      'g-food': 0,
      'g-home': 1,
    });
    expect(report.groups[0]?.id).toBe('g-home');
  });

  it("shows Actual's own totals, so every figure can be found on its Budget page", () => {
    const ledger = [...history('2026-09', 6), ...steadyMonth('2026-10')];
    const base = input({ month: '2026-10', asOf: '2026-10-31', ledger });
    // Actual says something the transactions do not: its number wins on
    // screen, and the disagreement is reported rather than hidden.
    const october = base.budgets.get('2026-10')!;
    const budgets = new Map(base.budgets).set('2026-10', {
      ...october,
      groups: october.groups.map((g) => ({
        ...g,
        categories: g.categories.map((c) =>
          // Actual's balance moves with its activity.
          c.id === 'groceries'
            ? { ...c, activity: -45000, balance: c.balance - 45000 - c.activity }
            : c,
        ),
      })),
    });
    const report = buildMonthlyReport({ ...base, budgets });

    expect(report.categories.find((c) => c.id === 'groceries')?.spent).toBe(45000);
    expect(report.groups.find((g) => g.id === 'g-food')).toMatchObject({
      spent: 46299,
      reference: 50000,
    });
    expect(report.headline.current.spending).toBe(132299);
    expect(report.discrepancies).toEqual([
      { categoryId: 'groceries', name: 'Groceries', actual: 45000, ledger: 40000 },
    ]);
  });

  it('finds no discrepancy when the transactions are the ones Actual counted', () => {
    const ledger = [...history('2026-09', 6), ...steadyMonth('2026-10')];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-12', ledger }));
    expect(report.discrepancies).toEqual([]);
  });

  it('keeps uncategorised money out of income and spending, and counts it separately', () => {
    const ledger = [
      ...history('2026-09', 6),
      ...steadyMonth('2026-10'),
      txn({ date: '2026-10-03', amount: 500000, payeeName: 'Unknown transfer in' }),
      txn({ date: '2026-10-04', amount: -2500, payeeName: 'Kiosk' }),
    ];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-31', ledger }));
    expect(report.headline.current).toMatchObject({ income: 250000, spending: 127299 });
    expect(report.uncategorised).toEqual({ count: 2, amount: 502500 });
    expect(report.trend.at(-1)).toMatchObject({ income: 250000, spending: 127299 });
  });

  it('uses the budget set in Actual, although Actual reports its total as negative', () => {
    const report = buildMonthlyReport(
      input({ month: '2026-09', asOf: '2026-09-30', ledger: history('2026-09', 7) }),
    );
    expect(report.budgetSource).toBe('actual');
    expect(report.headline.reference).toBe(136000);
  });

  it('leaves opening balances out of income', () => {
    const ledger = [
      ...history('2026-09', 6),
      txn({ date: '2026-09-02', amount: 891514, categoryId: 'salary', startingBalance: true }),
    ];
    const report = buildMonthlyReport(input({ month: '2026-09', asOf: '2026-09-30', ledger }));
    expect(report.headline.current.income).toBe(250000);
    expect(report.trend.at(-1)?.income).toBe(250000);
  });

  it('treats the Starting Balances category as opening balances, flag or not', () => {
    const base = input({
      month: '2026-09',
      asOf: '2026-09-30',
      ledger: [
        ...history('2026-09', 6),
        // Entered by hand: in the category, but without Actual's flag.
        txn({ date: '2026-09-01', amount: 440457, categoryId: 'opening' }),
      ],
    });
    const budgets = new Map(
      [...base.budgets].map(([m, b]) => [
        m,
        {
          ...b,
          groups: b.groups.map((g) =>
            g.isIncome
              ? {
                  ...g,
                  categories: [
                    ...g.categories,
                    {
                      id: 'opening',
                      name: 'Starting Balances',
                      groupId: g.id,
                      isIncome: true,
                      hidden: false,
                      budgeted: 0,
                      activity: m === '2026-09' ? 440457 : 0,
                      balance: 0,
                    },
                  ],
                }
              : g,
          ),
        },
      ]),
    );
    const report = buildMonthlyReport({ ...base, budgets });
    expect(report.headline.current.income).toBe(250000);
    expect(report.transactions.some((t) => t.amount === 440457)).toBe(false);
  });

  it('averages only complete months, leaving out the partial month the data starts in', () => {
    // Data starts on 10 July with one row, then two full months.
    const ledger = [
      txn({ date: '2026-07-10', amount: -7200, payeeName: 'Market', categoryId: 'groceries' }),
      ...steadyMonth('2026-08'),
      ...steadyMonth('2026-09'),
    ];
    const report = buildMonthlyReport(
      input({ month: '2026-10', asOf: '2026-10-05', ledger, amounts: {} }),
    );
    expect(report.headline.averageMonths).toBe(2);
    expect(report.headline.average?.spending).toBe(127299);
    expect(report.budgetSource).toBe('average');
  });
});

describe('buildMonthlyReport, against the check-in day', () => {
  // Actual's budget totals the whole calendar month. A check-in held on the
  // 11th, or looked at again later as of the 11th, must not count what was
  // booked after that day: the headline, the categories and the pace would
  // otherwise describe two different months.
  it('leaves out of every total what was booked after the check-in day', () => {
    const ledger = [
      ...history('2026-09', 6),
      ...steadyMonth('2026-10'), // the whole of October, groceries on the 12th included
    ];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-11', ledger }));
    const groceries = report.categories.find((c) => c.id === 'groceries')!;

    // Rent on the 1st, groceries on the 5th, streaming on the 10th.
    expect(report.headline.current.spending).toBe(80000 + 10000 + 1299);
    expect(report.headline.current.income).toBe(0);
    expect(groceries.spent).toBe(10000);
    expect(report.pace[10]!.actual).toBe(report.headline.current.spending);
    expect(report.discrepancies).toEqual([]);
  });

  it('does not warn about a bill already paid in full when a typical month pays it then too', () => {
    const ledger = [
      ...history('2026-09', 6),
      ...steadyMonth('2026-10').filter((t) => t.date <= '2026-10-11'),
    ];
    const report = buildMonthlyReport(input({ month: '2026-10', asOf: '2026-10-11', ledger }));
    const rent = report.categories.find((c) => c.id === 'rent')!;

    expect(rent.spent).toBe(rent.reference);
    expect(rent.status).toBe('ok');
    expect(report.insights.find((i) => i.key === 'category_near:rent')).toBeUndefined();
  });

  it('calls a category spent exactly to its budget in a closed month on track, not nearly used', () => {
    const report = buildMonthlyReport(
      input({ month: '2026-09', asOf: '2026-09-30', ledger: history('2026-09', 7) }),
    );
    const rent = report.categories.find((c) => c.id === 'rent')!;

    expect(rent.spent).toBe(rent.reference);
    expect(rent.status).toBe('ok');
  });

  it('compares a closed month with the whole of the month before', () => {
    const ledger = [
      ...history('2026-01', 6),
      // A bill on the 30th of January, after the last day February has.
      txn({ date: '2026-01-30', amount: -5000, payeeName: 'Late', categoryId: 'utilities' }),
      ...steadyMonth('2026-02'),
    ];
    const report = buildMonthlyReport(input({ month: '2026-02', asOf: '2026-02-28', ledger }));

    expect(report.closed).toBe(true);
    expect(report.headline.lastMonthSameDay.spending).toBe(127299 + 5000);
    expect(report.headline.lastMonthSameDay.partial).toBe(false);
  });
});

describe('buildMonthlyReport, on an envelope budget', () => {
  /** October on the steady history, with what each envelope carried in from September. */
  function envelopes(carried: Partial<Record<string, number>>, budgetNote: string | null = null) {
    const ledger = [...history('2026-09', 6), ...steadyMonth('2026-10')];
    const base = input({ month: '2026-10', asOf: '2026-10-12', ledger });
    const budgets = new Map(base.budgets).set(
      '2026-10',
      budget('2026-10', DEFAULT_AMOUNTS, ledger, carried),
    );
    return buildMonthlyReport({ ...base, budgets, budgetNote });
  }

  it('judges a category by its whole envelope, as of the check-in day', () => {
    // Groceries carried 150 in from September and has spent 200 of its 400
    // by the 12th; Actual's balance already counts the 19th and the 26th.
    const report = envelopes({ groceries: 15000 });
    expect(report.categories.find((c) => c.id === 'groceries')).toMatchObject({
      carriedIn: 15000,
      assigned: 40000,
      spent: 20000,
      reference: 55000,
      available: 35000,
      remaining: 35000,
    });
  });

  it('is not over while money carried in still covers the spending', () => {
    const ledger = [
      ...history('2026-09', 6),
      ...steadyMonth('2026-10'),
      txn({ date: '2026-10-11', amount: -9000, payeeName: 'Bistro', categoryId: 'eating' }),
    ];
    const base = input({ month: '2026-10', asOf: '2026-10-12', ledger });
    // 102.99 spent against 100 assigned, but 50 was carried in.
    const eating = (r: ReturnType<typeof buildMonthlyReport>) =>
      r.categories.find((c) => c.id === 'eating');
    const covered = buildMonthlyReport({
      ...base,
      budgets: new Map(base.budgets).set(
        '2026-10',
        budget('2026-10', DEFAULT_AMOUNTS, ledger, { eating: 5000 }),
      ),
    });
    expect(eating(covered)).toMatchObject({ reference: 15000, available: 4701 });
    expect(eating(covered)?.status).not.toBe('over');
    // With an overspent envelope carried in, the same month is over.
    const short = buildMonthlyReport({
      ...base,
      budgets: new Map(base.budgets).set(
        '2026-10',
        budget('2026-10', DEFAULT_AMOUNTS, ledger, { eating: -2000 }),
      ),
    });
    expect(eating(short)).toMatchObject({ status: 'over', available: -2299 });
    expect(short.envelope?.overspentCount).toBe(1);
  });

  it('plans the month on what was assigned to it, not on money saved up before', () => {
    const report = envelopes({ utilities: 120000 });
    expect(report.headline.reference).toBe(136000);
    expect(report.pace.at(-1)?.budget).toBe(136000);
    expect(report.envelope).toEqual({
      toBudget: 0,
      assigned: 136000,
      carriedIn: 120000,
      // Rent, two weeks of groceries and the streaming charge by the 12th.
      available: 120000 + 136000 - (80000 + 20000 + 1299),
      overspentCount: 0,
    });
  });

  it('shows a category that holds money although nothing was assigned or spent', () => {
    const report = envelopes({ eating: 30000 });
    expect(report.categories.find((c) => c.id === 'eating')?.status).not.toBe('idle');
  });

  it("lists the month's moves between envelopes and nets them per category", () => {
    const report = envelopes(
      {},
      [
        '- Reassigned €50.00 from Groceries → Eating out on October 3',
        '- Reassigned €20.00 from To Budget → Groceries on October 9',
      ].join('\n'),
    );
    expect(report.moves).toHaveLength(2);
    expect(report.moves[0]).toMatchObject({
      from: { kind: 'category', id: 'groceries' },
      to: { kind: 'category', id: 'eating' },
      amount: 5000,
    });
    expect(report.categories.find((c) => c.id === 'groceries')?.moved).toBe(-3000);
    expect(report.categories.find((c) => c.id === 'eating')?.moved).toBe(5000);
  });

  it('has no envelopes when the budget is an average', () => {
    const ledger = [...history('2026-09', 6), ...steadyMonth('2026-10')];
    const report = buildMonthlyReport(
      input({ month: '2026-10', asOf: '2026-10-12', ledger, amounts: {} }),
    );
    expect(report.budgetSource).toBe('average');
    expect(report.envelope).toBeNull();
    expect(report.categories.every((c) => c.carriedIn === 0 && c.available === 0)).toBe(true);
  });
});
