import BetterSqlite3 from 'better-sqlite3';
import type { Checkin, CheckinList, MonthlyReport } from '@bank-report/shared';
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

/** The demo household is generated up to this day; the clock moves within it. */
const SEEDED = new Date(2026, 9, 11, 10, 0, 0);

function harness() {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  const repo = new Repository(db);
  const actual = seedDemoBudget(new FakeActual(), SEEDED);
  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const push = new PushService(repo, actual, { batchSize: 10, leaseMs: 60_000 });
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv);
  const clock = { now: SEEDED };
  const report = new ReportService({ actual, now: () => clock.now, checkins: repo });
  const app = buildApp({ config, repo, actual, pipeline, push, backups: testBackups(db), report });

  const at = (y: number, m: number, d: number) => {
    clock.now = new Date(y, m - 1, d, 10, 0, 0);
  };
  const start = async (month: string) => {
    const res = await app.inject({ method: 'POST', url: `/api/report/${month}/checkins` });
    return { status: res.statusCode, body: res.json() as Checkin };
  };
  const put = (id: number, payload: unknown) =>
    app.inject({ method: 'PUT', url: `/api/checkins/${id}`, payload: payload as object });
  const list = async (month: string) =>
    (
      await app.inject({ method: 'GET', url: `/api/report/${month}/checkins` })
    ).json() as CheckinList;
  const report_ = async (month: string) =>
    (await app.inject({ method: 'GET', url: `/api/report/${month}` })).json() as MonthlyReport;

  return { db, actual, at, start, put, list, report: report_ };
}

describe('check-ins', () => {
  it('starts one per day, and starting it again the same day returns the same one', async () => {
    const h = harness();
    h.at(2026, 10, 5);

    const first = await h.start('2026-10');
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      month: '2026-10',
      heldOn: '2026-10-05',
      notes: '',
      decisions: [],
      reviewedAt: null,
    });

    const again = await h.start('2026-10');
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect((await h.list('2026-10')).checkins).toHaveLength(1);
  });

  it('stores what it saw as ids and tokens, never payees or amounts', async () => {
    const h = harness();
    h.at(2026, 10, 11);
    await h.start('2026-10');

    const { seen } = h.db.prepare('SELECT seen FROM checkins').get() as { seen: string };
    expect(seen).not.toMatch(/Cloud Photos|Landlord|City Gym|Supermarket/);
    const parsed = JSON.parse(seen) as { transactions: string[]; insights: string[] };
    expect(parsed.transactions.length).toBeGreaterThan(5);
    expect(parsed.insights.every((t) => /^[0-9a-f]{16}$/.test(t))).toBe(true);
  });

  it('marks what arrived since the previous check-in, and nothing at the first one', async () => {
    const h = harness();
    h.at(2026, 10, 5);
    expect((await h.report('2026-10')).since).toBeNull();
    await h.start('2026-10');

    h.at(2026, 10, 11);
    h.actual.addTransaction({
      id: 'late-shop',
      account: 'demo-joint',
      date: '2026-10-09',
      amount: -4500,
      payeeName: 'Corner Bakery',
      category: 'c-groceries',
    });
    const report = await h.report('2026-10');

    expect(report.since).toBe('2026-10-05');
    expect(report.transactions.find((t) => t.id === 'late-shop')?.isNew).toBe(true);
    const old = report.transactions.filter((t) => t.date <= '2026-10-05');
    expect(old.length).toBeGreaterThan(0);
    expect(old.every((t) => !t.isNew)).toBe(true);
  });

  it('compares a check-in held today with the one before it, not with itself', async () => {
    const h = harness();
    h.at(2026, 10, 5);
    await h.start('2026-10');
    h.at(2026, 10, 11);
    await h.start('2026-10');

    const report = await h.report('2026-10');
    expect(report.since).toBe('2026-10-05');
    expect(report.transactions.some((t) => t.isNew)).toBe(true);
  });

  it('saves notes and decisions, and marks the check-in reviewed', async () => {
    const h = harness();
    h.at(2026, 10, 11);
    const { body } = await h.start('2026-10');

    const res = await h.put(body.id, {
      notes: 'Eating out is high; the gym went up.',
      decisions: [{ id: 'd1', text: 'Cancel the gym', done: false, carriedFrom: null }],
      reviewed: true,
    });
    expect(res.statusCode).toBe(200);
    const saved = res.json() as Checkin;
    expect(saved.notes).toBe('Eating out is high; the gym went up.');
    expect(saved.decisions).toHaveLength(1);
    expect(saved.reviewedAt).not.toBeNull();

    const { checkins } = await h.list('2026-10');
    expect(checkins[0]).toMatchObject({ id: body.id, notes: saved.notes });
  });

  it('carries unfinished decisions into the next check-in, across a month boundary', async () => {
    const h = harness();
    h.at(2026, 9, 30);
    const september = (await h.start('2026-09')).body;
    await h.put(september.id, {
      decisions: [
        { id: 'gym', text: 'Cancel the gym', done: false, carriedFrom: null },
        { id: 'bank', text: 'Call the bank', done: true, carriedFrom: null },
      ],
    });

    h.at(2026, 10, 5);
    const before = await h.list('2026-10');
    expect(before.checkins).toEqual([]);
    expect(before.pending.map((d) => d.text)).toEqual(['Cancel the gym']);

    const october = (await h.start('2026-10')).body;
    expect(october.decisions).toEqual([
      { id: 'gym', text: 'Cancel the gym', done: false, carriedFrom: september.id },
    ]);
    expect((await h.list('2026-10')).pending).toEqual([]);
  });

  it('refuses a malformed update, an unknown check-in and a month not yet started', async () => {
    const h = harness();
    h.at(2026, 10, 11);
    const { body } = await h.start('2026-10');

    expect((await h.put(body.id, { notes: 42 })).statusCode).toBe(400);
    expect(
      (await h.put(body.id, { decisions: [{ id: 'x', text: '', done: false, carriedFrom: null }] }))
        .statusCode,
    ).toBe(400);
    expect((await h.put(9999, { notes: 'x' })).statusCode).toBe(404);
    expect((await h.start('2026-11')).status).toBe(422);
  });
});
