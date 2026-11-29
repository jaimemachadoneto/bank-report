import BetterSqlite3 from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeActual } from '../src/actual/fake.js';
import { buildApp } from '../src/app.js';
import { testBackups } from './support.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import {
  acceptedCorrelationId,
  correlated,
  currentCorrelationId,
  newCorrelationId,
  runWithCorrelationId,
  type Logger,
} from '../src/observability/logging.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';

function harness(): FastifyInstance {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  const repo = new Repository(db);
  const actual = new FakeActual();
  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv);

  return buildApp({
    config,
    repo,
    actual,
    pipeline,
    push: new PushService(repo, actual),
    backups: testBackups(db),
  });
}

describe('correlation ids over HTTP', () => {
  it('gives every response an id the caller can quote back', async () => {
    const app = harness();
    const response = await app.inject({ method: 'GET', url: '/api/files' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-f]{12}$/);
  });

  it('adopts a caller-supplied id, so one id spans the gateway and the app', async () => {
    const app = harness();
    const response = await app.inject({
      method: 'GET',
      url: '/api/files',
      headers: { 'x-request-id': 'trace-abc.123' },
    });

    expect(response.headers['x-request-id']).toBe('trace-abc.123');
  });

  it('refuses an id that is not a short opaque token', async () => {
    const app = harness();
    const response = await app.inject({
      method: 'GET',
      url: '/api/files',
      // Newlines would forge log lines; the whole value is dropped rather than
      // sanitised, because a mangled id correlates to nothing anyway.
      headers: { 'x-request-id': 'evil\nlevel=fatal' },
    });

    expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-f]{12}$/);
  });

  // Regression: the first cut used enterWith, and the id escaped the request to
  // stamp everything the surrounding context did afterwards.
  it('does not leak the id past the request', async () => {
    const app = harness();
    await app.inject({ method: 'GET', url: '/api/files', headers: { 'x-request-id': 'leaky' } });

    expect(currentCorrelationId()).toBeUndefined();
  });
});

describe('acceptedCorrelationId', () => {
  it.each([
    ['plain', 'abc123', 'abc123'],
    ['punctuation we allow', 'req_a-b.c:d', 'req_a-b.c:d'],
    ['empty', '', undefined],
    ['too long', 'x'.repeat(65), undefined],
    ['a space', 'has space', undefined],
    ['not a string', 42, undefined],
  ])('%s', (_name, input, expected) => {
    expect(acceptedCorrelationId(input)).toBe(expected);
  });

  it('takes the first value when a header is repeated', () => {
    expect(acceptedCorrelationId(['first', 'second'])).toBe('first');
  });
});

describe('correlated', () => {
  it('stamps background work with the ambient id and leaves it off when there is none', () => {
    const lines: { detail: Record<string, unknown>; message: string }[] = [];
    const sink: Logger = {
      info: (detail, message) => lines.push({ detail, message }),
      warn: () => {},
      error: () => {},
    };
    const log = correlated(sink);

    log.info({ fileId: 1 }, 'outside');
    runWithCorrelationId('boot_deadbeef', () => log.info({ fileId: 2 }, 'inside'));

    expect(lines).toEqual([
      { detail: { fileId: 1 }, message: 'outside' },
      { detail: { correlationId: 'boot_deadbeef', fileId: 2 }, message: 'inside' },
    ]);
  });

  it('survives an await, which is the only reason background work stays traceable', async () => {
    const seen: (string | undefined)[] = [];
    const sink: Logger = {
      info: (detail) => seen.push(detail.correlationId as string | undefined),
      warn: () => {},
      error: () => {},
    };
    const log = correlated(sink);

    await runWithCorrelationId(newCorrelationId('boot'), async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      log.info({}, 'after the await');
    });

    expect(seen[0]).toMatch(/^boot_[0-9a-f]{12}$/);
  });
});

describe('an upload that throws', () => {
  // @actual-app/api throws plain objects, not Errors; String() made them "[object Object]".
  it('reports the message of a thrown plain object', async () => {
    const db = new BetterSqlite3(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db);
    const repo = new Repository(db);
    const actual = new FakeActual();
    const pipeline = new Pipeline(repo, actual, {
      matcher: DEFAULT_MATCHER_CONFIG,
      detection: DEFAULT_DETECTION_CONFIG,
    });
    pipeline.ingest = () => Promise.reject({ type: 'APIError', message: 'No budget file is open' });
    const app = buildApp({
      config: loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv),
      repo,
      actual,
      pipeline,
      push: new PushService(repo, actual),
      backups: testBackups(db),
    });
    const boundary = '----uploadtest';
    const response = await app.inject({
      method: 'POST',
      url: '/api/files',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload:
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.xls"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\nx\r\n--${boundary}--\r\n`,
    });

    expect(response.json().uploaded[0].error).toBe('No budget file is open');
  });
});
