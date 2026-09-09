import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import {
  loginRequestSchema,
  resolveAccountRequestSchema,
  setIncludeRequestSchema,
} from '@bank-report/shared';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import type { ActualPort } from './actual/port.js';
import { verifyPassword } from './auth/password.js';
import {
  clearSession,
  issueSession,
  readSession,
  refreshSession,
  type SessionOptions,
} from './auth/session.js';
import { authEnabled, type Config } from './config.js';
import type { Repository } from './db/repository.js';
import { addDays, toIsoDate } from '@bank-report/shared';
import { DEFAULT_TRANSFER_CONFIG, detectTransfers } from './domain/transfers.js';
import type { Pipeline } from './services/pipeline.js';
import { PushRefusedError, type PushService } from './services/push.js';

export interface AppDeps {
  readonly config: Config;
  readonly repo: Repository;
  readonly actual: ActualPort;
  readonly pipeline: Pipeline;
  readonly push: PushService;
}

/** A refusal is a fact about the file, not a server fault, so it gets a status. */
const REFUSAL_STATUS: Record<PushRefusedError['code'], number> = {
  not_found: 404,
  run_not_found: 404,
  no_account: 409,
  blocked_by_diagnostic: 409,
  push_in_progress: 409,
};

/** No listen call, so app.inject() drives the real app in tests. */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: { level: deps.config.LOG_LEVEL },
    // Behind an Ingress, so req.ip must be the real client for rate limiting.
    // This is exactly why absolute URLs are built from PUBLIC_BASE_URL and never
    // from Host or X-Forwarded-Host.
    trustProxy: true,
    bodyLimit: 16 * 1024 * 1024,
  });

  app.register(fastifyMultipart, { limits: { fileSize: 16 * 1024 * 1024, files: 10 } });

  const secured = authEnabled(deps.config);
  const sessionOptions: SessionOptions = {
    secure: deps.config.COOKIE_SECURE ?? deps.config.NODE_ENV === 'production',
  };

  app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // Vite emits hashed external modules and no inline script, so 'self'
        // alone holds. If that ever stops being true, the fix is a nonce, not
        // 'unsafe-inline'.
        scriptSrc: ["'self'"],
        // Motion writes to element.style, which CSP does not govern; this covers
        // the style attributes Vite and Tailwind can still emit.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    // The app is same-origin only and serves no cross-origin assets.
    crossOriginEmbedderPolicy: false,
  });

  app.register(fastifyRateLimit, { global: false });
  app.register(fastifyCookie, { secret: deps.config.SESSION_SECRET ?? 'unused-when-auth-is-off' });

  registerAuth(app, deps, { secured, sessionOptions });

  // Liveness: process only. Never touches Actual, the DB, or the network, so a
  // slow budget download cannot kill the pod.
  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (_req, reply) => {
    try {
      deps.repo.listFiles();
      return { status: 'ready' };
    } catch (error) {
      return reply.code(503).send({ status: 'not-ready', error: String(error) });
    }
  });

  app.get('/api/files', async () => ({ files: deps.repo.listFiles() }));

  app.get('/api/files/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const file = deps.repo.getFile(id);
    if (!file) return reply.code(404).send({ error: 'not found' });
    const transactions = deps.repo.getTransactions(id);
    return {
      file,
      transactions,
      discarded: deps.repo.getDiscarded(id),
      matchCandidates: deps.repo.getMatchCandidates(id),
      transfers: findTransfers(deps, file.accountId, id, transactions),
    };
  });

  app.post('/api/files', async (req, reply) => {
    const parts = req.files();
    const results = [];

    for await (const part of parts) {
      const bytes = await part.toBuffer();
      const contentHash = createHash('sha256').update(bytes).digest('hex');
      const result = await deps.pipeline.ingest({
        filename: part.filename,
        bytes,
        contentHash,
        source: 'upload',
      });
      results.push({ ...result, filename: part.filename });
    }

    if (results.length === 0) return reply.code(400).send({ error: 'no files uploaded' });
    return { uploaded: results };
  });

  app.post('/api/files/:id/account', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = resolveAccountRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid body', issues: parsed.error.issues });
    }
    const file = deps.repo.getFile(id);
    if (!file) return reply.code(404).send({ error: 'not found' });

    await deps.pipeline.assignAccount(id, parsed.data.accountId, parsed.data.remember);
    return { file: deps.repo.getFile(id), transactions: deps.repo.getTransactions(id) };
  });

  app.post('/api/files/:id/recheck', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const file = deps.repo.getFile(id);
    if (!file) return reply.code(404).send({ error: 'not found' });
    if (!file.accountId) return reply.code(409).send({ error: 'file has no account yet' });

    await deps.pipeline.matchAgainstActual(id, file.accountId);
    return { file: deps.repo.getFile(id), transactions: deps.repo.getTransactions(id) };
  });

  // Actual's fuzzy window is +/-7 days and ours is +/-3, so Actual may merge a
  // row we called new. The preview is Actual's own answer, taken immediately
  // before the send, which is the only way the button can tell the truth.
  app.get('/api/files/:id/push/preview', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    return refusable(reply, () => deps.push.preview(id));
  });

  app.post('/api/files/:id/push', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    return refusable(reply, () => deps.push.push(id));
  });

  // Idempotent and read-only against Actual, so it is safe to offer as a button.
  app.post('/api/files/:id/reconcile', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    return refusable(reply, () => deps.push.reconcileFile(id));
  });

  app.post('/api/transactions/:id/include', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = setIncludeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid body', issues: parsed.error.issues });
    }
    deps.repo.setInclude(id, parsed.data.include, parsed.data.reason ?? null);
    return { ok: true };
  });

  app.get('/api/accounts', async () => {
    const accounts = await deps.actual.getAccounts();
    return {
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        offbudget: a.offbudget,
        closed: a.closed,
        note: a.note,
      })),
    };
  });

  app.get('/api/identities', async () => ({
    identities: deps.repo.listIdentitiesWithNames(),
  }));

  // A wrong learned mapping is worse than none, so learning must be revocable.
  app.delete('/api/identities/:id', async (req) => {
    deps.repo.deleteIdentity(Number((req.params as { id: string }).id));
    return { ok: true };
  });

  const webDist = resolve(process.cwd(), deps.config.WEB_DIST_DIR);
  if (existsSync(webDist)) {
    app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api')) return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}

/**
 * Login, logout, status, and the one preHandler that guards everything else.
 *
 * Not Ingress basic auth: no logout, no expiry and a poor mobile prompt. Keep
 * whitelist-source-range as a second layer rather than the only one.
 */
function registerAuth(
  app: FastifyInstance,
  deps: AppDeps,
  options: { secured: boolean; sessionOptions: SessionOptions },
): void {
  const { secured, sessionOptions } = options;

  app.get('/api/auth/status', async (req) => ({
    required: secured,
    authenticated: !secured || readSession(req).valid,
  }));

  // Added before the nested login scope below, so the child context inherits it.
  if (secured) addApiGuard(app, deps, sessionOptions);

  // Nested so the route is added *after* @fastify/rate-limit has loaded. Plugin
  // registration is deferred to ready(), and the plugin applies its limit through
  // an onRoute hook — a route declared beside the register call is created before
  // that hook exists and is silently never limited.
  app.register(async (scope) => {
    scope.post(
      '/api/auth/login',
      {
        config: {
          // Five attempts per five minutes per IP. scrypt already makes each
          // attempt cost ~100ms and 64 MB; this stops someone paying that cost
          // in parallel forever.
          rateLimit: { max: 5, timeWindow: '5 minutes' },
        },
      },
      async (req, reply) => {
        if (!secured) return { ok: true, required: false };

        const parsed = loginRequestSchema.safeParse(req.body);
        // A malformed body and a wrong password are the same answer on purpose.
        if (!parsed.success) return reply.code(401).send({ error: 'invalid credentials' });

        const ok = await verifyPassword(parsed.data.password, deps.config.APP_PASSWORD_HASH!);
        if (!ok) {
          req.log.warn({ ip: req.ip }, 'failed login');
          return reply.code(401).send({ error: 'invalid credentials' });
        }

        issueSession(reply, sessionOptions);
        return { ok: true, required: true };
      },
    );
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    clearSession(reply, sessionOptions);
    return { ok: true };
  });
}

const PUBLIC_ROUTES = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/status']);

/** One hook for everything under /api. Hooks flow down, so nested scopes inherit it. */
function addApiGuard(app: FastifyInstance, deps: AppDeps, sessionOptions: SessionOptions): void {
  app.addHook('preHandler', async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (!path.startsWith('/api')) return; // healthz, readyz and the SPA shell
    if (PUBLIC_ROUTES.has(path)) return;

    const session = readSession(req);
    if (!session.valid) return reply.code(401).send({ error: 'not authenticated' });

    // SameSite=Lax already keeps the cookie off cross-site POSTs; this is the
    // second lock. A missing Origin is not a CSRF vector — browsers always send
    // one on a cross-origin write — so a non-browser client still works.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (typeof origin === 'string' && !isAllowedOrigin(origin, deps.config)) {
        req.log.warn({ origin }, 'rejected a write from an unexpected origin');
        return reply.code(403).send({ error: 'bad origin' });
      }
    }

    refreshSession(reply, session, sessionOptions);
  });
}

/**
 * Computed per request rather than stored: the answer changes the moment the
 * other side's statement is uploaded, and a stale "no counterpart yet" would be
 * worse than none.
 */
function findTransfers(
  deps: AppDeps,
  accountId: string | null,
  fileId: number,
  transactions: readonly {
    id: number;
    postDate: string;
    amountCents: number;
    conceptRaw: string;
  }[],
) {
  if (!accountId || transactions.length === 0) return [];

  const dates = transactions.map((t) => t.postDate).sort();
  const window = {
    from: addDays(toIsoDate(dates[0]!), -DEFAULT_TRANSFER_CONFIG.toleranceDays),
    to: addDays(toIsoDate(dates[dates.length - 1]!), DEFAULT_TRANSFER_CONFIG.toleranceDays),
  };

  return detectTransfers({
    accountId,
    rows: transactions,
    identities: deps.repo.listIdentitiesWithNames(),
    counterparts: deps.repo.transferCounterparts(fileId, window.from, window.to),
  });
}

/** PUBLIC_BASE_URL when set, because Host and X-Forwarded-Host are attacker-controlled. */
function isAllowedOrigin(origin: string, config: Config): boolean {
  if (config.PUBLIC_BASE_URL === undefined) return true;
  try {
    return new URL(origin).origin === new URL(config.PUBLIC_BASE_URL).origin;
  } catch {
    return false;
  }
}

async function refusable<T>(reply: FastifyReply, run: () => Promise<T>): Promise<T | FastifyReply> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PushRefusedError) {
      return reply
        .code(REFUSAL_STATUS[error.code])
        .send({ error: error.message, code: error.code });
    }
    throw error;
  }
}
