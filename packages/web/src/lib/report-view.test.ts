import type { Checkin, MonthlyReport, ReportAccount } from '@bank-report/shared';
import { describe, expect, it } from 'vitest';
import {
  addDecision,
  budgetStatus,
  monthFromHash,
  reportHash,
  splitCheckins,
  staleAccounts,
} from './report-view.js';

function report(o: {
  spent: number;
  reference: number;
  expectedByNow: number;
  projected: number;
  day?: number;
  daysInMonth?: number;
  closed?: boolean;
}): Pick<MonthlyReport, 'day' | 'daysInMonth' | 'closed' | 'headline'> {
  return {
    day: o.day ?? 11,
    daysInMonth: o.daysInMonth ?? 31,
    closed: o.closed ?? false,
    headline: {
      current: {
        month: '2026-10',
        income: 0,
        spending: o.spent,
        net: -o.spent,
        savingsRate: null,
        partial: !o.closed,
      },
      lastMonthSameDay: {
        month: '2026-09',
        income: 0,
        spending: 0,
        net: 0,
        savingsRate: null,
        partial: true,
      },
      average: null,
      averageMonths: 0,
      reference: o.reference,
      expectedByNow: o.expectedByNow,
      projectedSpending: o.projected,
    },
  };
}

describe('budgetStatus', () => {
  it('is on plan while spending stays within a tenth of where the plan is by today', () => {
    const s = budgetStatus(
      report({ spent: 105000, reference: 260000, expectedByNow: 100000, projected: 255000 }),
    );
    expect(s.verdict).toBe('on_plan');
    expect(s.left).toBe(155000);
    expect(s.daysLeft).toBe(20);
    expect(s.perDay).toBe(Math.round(155000 / 20));
    expect(s.vsPlan).toBe(5000);
  });

  it('is ahead of plan when spending runs faster than the plan by today', () => {
    const s = budgetStatus(
      report({ spent: 203000, reference: 260000, expectedByNow: 178000, projected: 270000 }),
    );
    expect(s.verdict).toBe('ahead');
    expect(s.vsPlan).toBe(25000);
    expect(s.projectedOver).toBe(10000);
  });

  it('is under plan when spending runs well behind it', () => {
    const s = budgetStatus(
      report({ spent: 50000, reference: 260000, expectedByNow: 100000, projected: 200000 }),
    );
    expect(s.verdict).toBe('under');
    expect(s.projectedOver).toBe(-60000);
  });

  it('is over once the budget is spent, and has nothing left per day', () => {
    const s = budgetStatus(
      report({ spent: 270000, reference: 260000, expectedByNow: 180000, projected: 300000 }),
    );
    expect(s.verdict).toBe('over');
    expect(s.left).toBe(-10000);
    expect(s.perDay).toBe(0);
  });

  it('judges a closed month by the whole budget', () => {
    const under = budgetStatus(
      report({
        spent: 240000,
        reference: 260000,
        expectedByNow: 260000,
        projected: 240000,
        day: 31,
        closed: true,
      }),
    );
    expect(under.verdict).toBe('under');
    expect(under.daysLeft).toBe(0);
    expect(under.perDay).toBe(0);
  });

  it('has no verdict with no budget to compare with', () => {
    const s = budgetStatus(
      report({ spent: 1000, reference: 0, expectedByNow: 0, projected: 2000 }),
    );
    expect(s.verdict).toBe('no_budget');
  });
});

describe('staleAccounts', () => {
  const account = (o: Partial<ReportAccount>): ReportAccount => ({
    id: 'a',
    name: 'A',
    offbudget: false,
    start: 0,
    end: 0,
    latestDate: '2026-10-10',
    daysBehind: 1,
    ...o,
  });

  it('lists on-budget accounts more than three days behind, and none that are current', () => {
    const list = staleAccounts([
      account({ id: 'fresh', daysBehind: 1 }),
      account({ id: 'old', daysBehind: 34 }),
      account({ id: 'off', offbudget: true, daysBehind: 40 }),
      account({ id: 'empty', latestDate: null, daysBehind: null }),
    ]);
    expect(list.map((a) => a.id)).toEqual(['old']);
  });
});

describe('report hash', () => {
  it('round-trips a month', () => {
    expect(reportHash('2026-09')).toBe('#/report/2026-09');
    expect(monthFromHash('#/report/2026-09')).toBe('2026-09');
  });

  it('ignores anything that is not a month', () => {
    expect(monthFromHash('#/report')).toBeNull();
    expect(monthFromHash('#/report/2026-13')).toBeNull();
    expect(monthFromHash('')).toBeNull();
  });
});

describe('check-in helpers', () => {
  const checkin = (id: number, heldOn: string): Checkin => ({
    id,
    month: heldOn.slice(0, 7),
    heldOn,
    notes: '',
    decisions: [],
    reviewedAt: null,
  });

  it("finds the report day's check-in, and the earlier ones newest first", () => {
    const { current, earlier } = splitCheckins(
      [checkin(1, '2026-10-01'), checkin(2, '2026-10-05'), checkin(3, '2026-10-11')],
      '2026-10-11',
    );
    expect(current?.id).toBe(3);
    expect(earlier.map((c) => c.id)).toEqual([2, 1]);
  });

  it('has no current check-in until one is started on the report day', () => {
    const { current, earlier } = splitCheckins([checkin(1, '2026-10-05')], '2026-10-11');
    expect(current).toBeNull();
    expect(earlier).toHaveLength(1);
  });

  it('adds a trimmed decision with a fresh id, and ignores an empty one', () => {
    const one = addDecision([], '  Cancel the gym  ');
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ text: 'Cancel the gym', done: false, carriedFrom: null });
    const two = addDecision(one, 'Call the bank');
    expect(two[1]!.id).not.toBe(two[0]!.id);
    expect(addDecision(one, '   ')).toBe(one);
  });
});
