import BetterSqlite3 from 'better-sqlite3';
import type { MonthlyReport } from '@bank-report/shared';
import { describe, expect, it } from 'vitest';
import { seedDemoBudget } from '../src/actual/demo-seed.js';
import { FakeActual } from '../src/actual/fake.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';
import { ReportService } from '../src/services/report.js';
import { testBackups } from './support.js';

/** Mid-morning on a check-in day, local time. */
const TODAY = new Date(2026, 9, 11, 10, 0, 0);

function harness() {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  const repo = new Repository(db);
  const actual = seedDemoBudget(new FakeActual(), TODAY);
  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const push = new PushService(repo, actual, { batchSize: 10, leaseMs: 60_000 });
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv);
  const report = new ReportService({ actual, now: () => TODAY });
  return {
    app: buildApp({ config, repo, actual, pipeline, push, backups: testBackups(db), report }),
    actual,
  };
}

describe('GET /api/report', () => {
  it('lists the months with data, ending with the current one', async () => {
    const { app } = harness();
    const res = await app.inject({ method: 'GET', url: '/api/report/months' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { months: string[]; current: string };
    expect(body.current).toBe('2026-10');
    expect(body.months.at(-1)).toBe('2026-10');
    expect(body.months).toContain('2025-09');
  });

  it('builds the current month up to today over the demo household', async () => {
    const { app, actual } = harness();
    const res = await app.inject({ method: 'GET', url: '/api/report/2026-10?refresh=1' });
    expect(res.statusCode).toBe(200);
    const report = res.json() as MonthlyReport;

    expect(actual.syncCount).toBe(1);
    expect(report).toMatchObject({
      month: '2026-10',
      asOf: '2026-10-11',
      day: 11,
      closed: false,
      budgetSource: 'actual',
    });
    expect(report.trend).toHaveLength(12);
    expect(report.categories.length).toBeGreaterThan(5);
    // The savings transfer is not spending; the uncategorised kiosk is counted.
    expect(report.transactions.some((t) => t.payee === 'Investimentos')).toBe(false);
    expect(report.uncategorised.count).toBe(1);
    // The demo plants a price rise and a new subscription for the screen to find.
    const recurring = Object.fromEntries(report.recurring.map((r) => [r.payee, r.status]));
    expect(recurring['City Gym']).toBe('price_changed');
    expect(recurring['Cloud Photos']).toBe('new');
    expect(report.accounts.find((a) => a.id === 'demo-invest')?.offbudget).toBe(true);
  });

  it("shows the envelopes and the month's moves between them, as Actual noted them", async () => {
    const { app } = harness();
    const report = (
      await app.inject({ method: 'GET', url: '/api/report/2026-10' })
    ).json() as MonthlyReport;

    // The fake's Transfer writes Actual's own line, so this also holds the
    // fake and the parser to one format.
    expect(report.moves).toEqual([
      {
        from: { kind: 'category', id: 'c-leisure', name: 'Leisure' },
        to: { kind: 'category', id: 'c-shopping', name: 'Shopping' },
        amount: 8000,
        madeOn: 'October 07',
      },
      {
        from: { kind: 'to_budget' },
        to: { kind: 'category', id: 'c-groceries', name: 'Groceries' },
        amount: 5000,
        madeOn: 'October 09',
      },
    ]);
    const shopping = report.categories.find((c) => c.id === 'c-shopping')!;
    expect(shopping).toMatchObject({ assigned: 28000, moved: 8000 });
    // Every envelope adds up the way Actual's Budget page does.
    for (const c of report.categories) {
      expect(c.carriedIn + c.assigned - c.spent).toBe(c.available);
    }
    expect(report.envelope).not.toBeNull();
    expect(report.categories.some((c) => c.carriedIn > 0)).toBe(true);
  });

  it('defaults a past month to its last day', async () => {
    const { app } = harness();
    const report = (
      await app.inject({ method: 'GET', url: '/api/report/2026-02' })
    ).json() as MonthlyReport;
    expect(report).toMatchObject({ asOf: '2026-02-28', closed: true });
  });

  it('refuses a malformed month, a day outside it, and the future', async () => {
    const { app } = harness();
    const get = (url: string) => app.inject({ method: 'GET', url });
    expect((await get('/api/report/2026-13')).statusCode).toBe(400);
    expect((await get('/api/report/2026-10?asOf=2026-09-30')).statusCode).toBe(400);
    expect((await get('/api/report/2026-10?asOf=2026-10-20')).statusCode).toBe(422);
    expect((await get('/api/report/2026-11')).statusCode).toBe(422);
  });
});
