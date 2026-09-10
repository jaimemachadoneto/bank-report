import BetterSqlite3 from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeActual } from '../src/actual/fake.js';
import { buildApp } from '../src/app.js';
import { testBackups } from './support.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { SESSION_COOKIE, SESSION_MAX_AGE_MS } from '../src/auth/session.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';

const PASSWORD = 'a-long-enough-test-password';
const SECRET = 'x'.repeat(48);

let passwordHash: string;

beforeAll(async () => {
  // scrypt at N=2^16 costs ~100ms, so hash once for the whole file.
  passwordHash = await hashPassword(PASSWORD);
}, 30_000);

/** A fresh app per test, so one test's rate-limit counter cannot fail another. */
function harness(env: Record<string, string> = {}): FastifyInstance {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  const repo = new Repository(db);
  const actual = new FakeActual();
  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'fatal',
    ...env,
  } as NodeJS.ProcessEnv);

  return buildApp({
    config,
    repo,
    actual,
    pipeline,
    push: new PushService(repo, actual),
    backups: testBackups(db),
  });
}

function secureHarness(env: Record<string, string> = {}): FastifyInstance {
  return harness({ APP_PASSWORD_HASH: passwordHash, SESSION_SECRET: SECRET, ...env });
}

async function login(app: FastifyInstance, password = PASSWORD) {
  return app.inject({ method: 'POST', url: '/api/auth/login', payload: { password } });
}

function sessionCookie(response: Awaited<ReturnType<FastifyInstance['inject']>>): string {
  const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE);
  return `${SESSION_COOKIE}=${cookie?.value ?? ''}`;
}

describe('password hashing', () => {
  it('accepts the right password and rejects a wrong one', async () => {
    expect(await verifyPassword(PASSWORD, passwordHash)).toBe(true);
    expect(await verifyPassword(`${PASSWORD}!`, passwordHash)).toBe(false);
  }, 30_000);

  it('is salted, so the same password hashes differently every time', async () => {
    expect(await hashPassword(PASSWORD)).not.toBe(passwordHash);
  }, 30_000);

  it('records its own parameters, so they can change later', () => {
    const [scheme, n, r, p] = passwordHash.split('.');
    expect(scheme).toBe('scrypt');
    expect([n, r, p]).toEqual(['65536', '8', '1']);
  });

  it('survives being sourced from an env file', () => {
    // '$' would be expanded by the shell — `$65536` becomes nothing — silently
    // mangling the hash into one that can never match.
    expect(passwordHash).not.toContain('$');
  });

  it('returns false rather than throwing on a corrupted hash', async () => {
    // A corrupted secret must lock the app, never open it.
    for (const broken of [
      '',
      'not-a-hash',
      'scrypt.65536.8.1.onlyfivefields',
      'bcrypt.65536.8.1.c2FsdA==.aGFzaA==',
      'scrypt.abc.8.1.c2FsdA==.aGFzaA==',
      'scrypt.65536.8.1..',
      // Parameters that would make scrypt itself throw on maxmem.
      'scrypt.1073741824.8.1.c2FsdA==.aGFzaA==',
      // The old '$'-separated format, which no longer parses.
      'scrypt$65536$8$1$c2FsdA==$aGFzaA==',
    ]) {
      expect(await verifyPassword(PASSWORD, broken), broken).toBe(false);
    }
  }, 30_000);
});

describe('with no password configured', () => {
  it('leaves the API open and says so', async () => {
    const app = harness();

    expect((await app.inject({ url: '/api/auth/status' })).json()).toEqual({
      required: false,
      authenticated: true,
    });
    expect((await app.inject({ url: '/api/files' })).statusCode).toBe(200);
  });

  it('refuses to boot in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow(
      /APP_PASSWORD_HASH and SESSION_SECRET/,
    );
    expect(() =>
      loadConfig({ NODE_ENV: 'production', APP_PASSWORD_HASH: 'x' } as NodeJS.ProcessEnv),
    ).toThrow(/SESSION_SECRET/);
  });
});

describe('with a password configured', () => {
  it('rejects an unauthenticated API call', async () => {
    const app = secureHarness();
    const response = await app.inject({ url: '/api/files' });

    expect(response.statusCode).toBe(401);
    expect((await app.inject({ url: '/api/auth/status' })).json()).toEqual({
      required: true,
      authenticated: false,
    });
  });

  it('still serves liveness, so a locked app is still observable', async () => {
    const app = secureHarness();
    expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(200);
  });

  it('rejects the wrong password without setting a cookie', async () => {
    const app = secureHarness();
    const response = await login(app, 'wrong-password-entirely');

    expect(response.statusCode).toBe(401);
    expect(response.cookies).toHaveLength(0);
  }, 30_000);

  it('accepts the right password and opens the API', async () => {
    const app = secureHarness();
    const response = await login(app);
    expect(response.statusCode).toBe(200);

    const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE)!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite?.toLowerCase()).toBe('lax');
    expect(cookie.path).toBe('/');

    const authed = await app.inject({
      url: '/api/files',
      headers: { cookie: sessionCookie(response) },
    });
    expect(authed.statusCode).toBe(200);
  }, 30_000);

  it('logs out', async () => {
    const app = secureHarness();
    const cookie = sessionCookie(await login(app));

    const out = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    const cleared = out.cookies.find((c) => c.name === SESSION_COOKIE)!;
    expect(cleared.value).toBe('');

    expect(
      (await app.inject({ url: '/api/files', headers: { cookie: `${SESSION_COOKIE}=` } }))
        .statusCode,
    ).toBe(401);
  }, 30_000);

  it('rejects a tampered cookie', async () => {
    const app = secureHarness();
    const cookie = sessionCookie(await login(app));

    // Flip the payload but keep the signature: this is the whole point of signing.
    // Derive the new value from the old one so it cannot coincide with it.
    const tampered = cookie.replace(/=(\d+)/, (_, issued: string) => `=${Number(issued) + 1000}`);
    expect(tampered).not.toBe(cookie);

    const response = await app.inject({ url: '/api/files', headers: { cookie: tampered } });
    expect(response.statusCode).toBe(401);
  }, 30_000);

  it('rejects a correctly signed but expired session', async () => {
    const app = secureHarness();
    await app.ready();

    const stale = app.signCookie(String(Date.now() - SESSION_MAX_AGE_MS - 1000));
    const response = await app.inject({
      url: '/api/files',
      headers: { cookie: `${SESSION_COOKIE}=${stale}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('rejects a session dated in the future', async () => {
    const app = secureHarness();
    await app.ready();

    // A clock change should not be able to extend a session indefinitely.
    const future = app.signCookie(String(Date.now() + 60 * 60 * 1000));
    const response = await app.inject({
      url: '/api/files',
      headers: { cookie: `${SESSION_COOKIE}=${future}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('rate limits login attempts per IP', async () => {
    const app = secureHarness();

    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await login(app, 'wrong')).statusCode);

    expect(codes.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(codes[5]).toBe(429);
  }, 60_000);

  it('sends a content security policy', async () => {
    const app = secureHarness();
    const headers = (await app.inject({ url: '/healthz' })).headers;

    const csp = String(headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
  });
});

describe('cross-site write protection', () => {
  const PUBLIC_BASE_URL = 'https://bank.example.com';

  it('rejects a write carrying a foreign Origin', async () => {
    const app = secureHarness({ PUBLIC_BASE_URL });
    const cookie = sessionCookie(await login(app));

    const response = await app.inject({
      method: 'POST',
      url: '/api/files/1/push',
      headers: { cookie, origin: 'https://evil.example.com' },
    });
    expect(response.statusCode).toBe(403);
  }, 30_000);

  it('allows a write from its own origin', async () => {
    const app = secureHarness({ PUBLIC_BASE_URL });
    const cookie = sessionCookie(await login(app));

    // 404 rather than 403: it got past the origin check to a missing file.
    const response = await app.inject({
      method: 'POST',
      url: '/api/files/1/push',
      headers: { cookie, origin: PUBLIC_BASE_URL },
    });
    expect(response.statusCode).toBe(404);
  }, 30_000);

  it('allows a write with no Origin at all', async () => {
    const app = secureHarness({ PUBLIC_BASE_URL });
    const cookie = sessionCookie(await login(app));

    // curl sends no Origin, and a browser always does on a cross-origin write,
    // so absence is not a CSRF vector.
    const response = await app.inject({
      method: 'POST',
      url: '/api/files/1/push',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(404);
  }, 30_000);

  it('does not origin-check reads', async () => {
    const app = secureHarness({ PUBLIC_BASE_URL });
    const cookie = sessionCookie(await login(app));

    const response = await app.inject({
      url: '/api/files',
      headers: { cookie, origin: 'https://evil.example.com' },
    });
    expect(response.statusCode).toBe(200);
  }, 30_000);
});
