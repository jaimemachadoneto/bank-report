import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import {
  applyLayoutRequestSchema,
  linkTransfersRequestSchema,
  loginRequestSchema,
  resolveAccountRequestSchema,
  restoreRequestSchema,
  setIncludeRequestSchema,
  updateCheckinRequestSchema,
  type FileStatus,
} from '@bank-report/shared';
import Fastify, { LogController, type FastifyInstance, type FastifyReply } from 'fastify';
import type { ActualPort } from './actual/port.js';
import { readWorkbook } from './parse/raw-workbook.js';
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
import {
  acceptedCorrelationId,
  newCorrelationId,
  runWithCorrelationId,
} from './observability/logging.js';
import type { BackupService } from './services/backup.js';
import type { BlobStore } from './services/blobs.js';
import { LayoutRefusedError, type Pipeline } from './services/pipeline.js';
import { PushRefusedError, type PushService } from './services/push.js';
import { TransferService } from './services/transfers.js';
import { RestoreRefusedError } from './services/restore.js';
import { CheckinService } from './services/checkins.js';
import { ReportRefusedError, ReportService } from './services/report.js';

export interface AppDeps {
  readonly config: Config;
  readonly repo: Repository;
  readonly actual: ActualPort;
  readonly pipeline: Pipeline;
  readonly push: PushService;
  readonly backups: BackupService;
  /** Defaulted rather than required: a test app needs no opinion about it. */
  readonly transfers?: TransferService;
  /** Defaulted like `transfers`; a test injects one to pin today's date. */
  readonly report?: ReportService;
  /** Absent when originals are not retained; the layout escape hatch needs them. */
  readonly blobs?: BlobStore;
  /**
   * How the process ends once a restore is confirmed. Injected because a test
   * must not take the runner down with it, and because "restart" is a property
   * of the deployment — Kubernetes brings the pod back, `pnpm dev` does not.
   */
  readonly restart?: () => void;
}

/** What one uploaded file did, whether or not it worked. */
interface UploadOutcome {
  readonly filename: string;
  readonly fileId: number | null;
  readonly duplicate: boolean;
  readonly status: FileStatus | null;
  readonly rowCount: number;
  /** What identical bytes were first imported as — often a different name. */
  readonly previousFilename: string | null;
  readonly previousUploadedAt: string | null;
  readonly error: string | null;
}

/** A refusal is a fact about the file, not a server fault, so it gets a status. */
const REFUSAL_STATUS: Record<PushRefusedError['code'], number> = {
  not_found: 404,
  run_not_found: 404,
  no_account: 409,
  blocked_by_diagnostic: 409,
  push_in_progress: 409,
};

/** Same idea for a restore: a rejected candidate is an answer, not a fault. */
const RESTORE_STATUS: Record<RestoreRefusedError['code'], number> = {
  not_a_database: 415,
  corrupt: 422,
  wrong_schema: 422,
  none_staged: 409,
  not_found: 404,
};

/** Bigger than an upload of statements: this one is a whole database. */
const RESTORE_UPLOAD_LIMIT = 256 * 1024 * 1024;

/** Reasons a column map is refused, which are answers rather than faults. */
const LAYOUT_STATUS: Record<LayoutRefusedError['code'], number> = {
  not_found: 404,
  not_parsed: 409,
  no_original: 409,
  already_pushed: 409,
};

/** A picker needs the top of the sheet, not all of it. */
const GRID_ROW_LIMIT = 40;
const GRID_COL_LIMIT = 24;

/** No listen call, so app.inject() drives the real app in tests. */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: { level: deps.config.LOG_LEVEL },
    // Every log line for a request carries the same id, and the client gets it
    // back on the response, so a screenshot of a failed upload is enough to
    // find the request in the pod logs. Set through logController rather than
    // the top-level requestIdLogLabel, which fastify@6 removes.
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
    // Taken over rather than left to Fastify's own header handling, which would
    // trust the header verbatim.
    requestIdHeader: false,
    genReqId: (req) =>
      acceptedCorrelationId(req.headers['x-request-id']) ?? newCorrelationId('req'),
    // Behind an Ingress, so req.ip must be the real client for rate limiting.
    // This is exactly why absolute URLs are built from PUBLIC_BASE_URL and never
    // from Host or X-Forwarded-Host.
    trustProxy: true,
    bodyLimit: 16 * 1024 * 1024,
  });

  // The callback form, deliberately: calling done() *inside* the scope is what
  // puts the rest of the request lifecycle in it, so a service logging three
  // awaits deep still comes out under this id. The async form cannot do that.
  app.addHook('onRequest', (req, reply, done) => {
    reply.header('x-request-id', req.id);
    runWithCorrelationId(req.id, done);
  });

  app.register(fastifyMultipart, { limits: { fileSize: 16 * 1024 * 1024, files: 10 } });

  const transfers = deps.transfers ?? new TransferService(deps.repo, deps.actual);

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
      transfers: transfers.view(id, file.accountId, transactions),
    };
  });

  /**
   * Every file gets an answer, and one file's answer never costs another's.
   *
   * A drop of five statements where the third one throws used to fail the whole
   * request, so the two that had already landed were reported as a failure and
   * the two after it were never read at all. An upload that half-happened and
   * says nothing is the worst outcome available, so each file is caught on its
   * own and the outcome is named per file.
   */
  app.post('/api/files', async (req, reply) => {
    const parts = req.files();
    const results: UploadOutcome[] = [];

    for await (const part of parts) {
      const filename = part.filename;
      try {
        const bytes = await part.toBuffer();
        const contentHash = createHash('sha256').update(bytes).digest('hex');
        const result = await deps.pipeline.ingest({
          filename,
          bytes,
          contentHash,
          source: 'upload',
        });

        // On identical bytes nothing was created, so the only useful thing to
        // say is what the file was already imported as, and when — often under
        // a different name, which is how a second copy usually arrives.
        const stored = deps.repo.getFile(result.fileId);
        results.push({
          filename,
          fileId: result.fileId,
          duplicate: result.duplicate,
          status: result.status,
          rowCount: stored?.rowCount ?? 0,
          previousFilename: result.duplicate ? (stored?.filename ?? null) : null,
          previousUploadedAt: result.duplicate ? (stored?.uploadedAt ?? null) : null,
          error: null,
        });
      } catch (error) {
        req.log.error({ filename, error: String(error) }, 'ingesting an uploaded file threw');
        results.push({
          filename,
          fileId: null,
          duplicate: false,
          status: null,
          rowCount: 0,
          previousFilename: null,
          previousUploadedAt: null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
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

  /**
   * Makes the detected pairs of one file into real Actual transfers. A send does
   * this on its own; this is the way to do it for a pair whose other half only
   * reached Actual later, without re-sending anything.
   */
  app.post('/api/files/:id/transfers/link', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = linkTransfersRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid body', issues: parsed.error.issues });
    }

    const file = deps.repo.getFile(id);
    if (!file) return reply.code(404).send({ error: 'not found' });
    if (!file.accountId) return reply.code(409).send({ error: 'file has no account yet' });

    return transfers.link(id, parsed.data.rowId);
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

  registerLayout(app, deps);
  registerBackups(app, deps);
  registerReport(app, deps);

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
 * The way out of a generic-layout file.
 *
 * `GENERIC_PROFILE_USED` blocks the push of a file whose columns were guessed,
 * and until the original bytes were kept there was no way out of that at all:
 * confirming a column map could only affect the *next* upload of the layout,
 * never the file the user was looking at.
 */
function registerLayout(app: FastifyInstance, deps: AppDeps): void {
  // The original, for a bug report or for keeping a copy. Not a backup: it is
  // one statement, exactly as the bank produced it.
  app.get('/api/files/:id/raw', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const file = deps.repo.getFile(id);
    if (!file) return reply.code(404).send({ error: 'not found' });

    const bytes = deps.blobs ? await deps.blobs.get(file.contentHash) : null;
    if (!bytes) return reply.code(409).send({ error: 'the original is no longer stored' });

    return reply
      .header('content-type', 'application/vnd.ms-excel')
      .header('content-disposition', `attachment; filename="${sanitizeFilename(file.filename)}"`)
      .send(bytes);
  });

  // The sheet as text, so the user can see which column is which and say so.
  app.get('/api/files/:id/grid', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const file = deps.repo.getFile(id);
    if (!file) return reply.code(404).send({ error: 'not found' });

    const bytes = deps.blobs ? await deps.blobs.get(file.contentHash) : null;
    if (!bytes) return reply.code(409).send({ error: 'the original is no longer stored' });

    const wb = readWorkbook(bytes);
    const rows = wb.grid
      .slice(0, GRID_ROW_LIMIT)
      .map((row) => row.slice(0, GRID_COL_LIMIT).map(cellText));
    const layout = deps.repo.getLayoutState(id);

    return {
      sheetName: wb.sheetName,
      headerRow: layout?.headerRow ?? null,
      rows,
      truncated: wb.grid.length > GRID_ROW_LIMIT,
      columnMap: layout?.columnMap ?? null,
    };
  });

  app.post('/api/files/:id/layout', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = applyLayoutRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid body', issues: parsed.error.issues });
    }

    try {
      const status = await deps.pipeline.applyLayout(
        id,
        parsed.data.columnMap,
        parsed.data.label ?? null,
      );
      return { status, file: deps.repo.getFile(id), transactions: deps.repo.getTransactions(id) };
    } catch (error) {
      if (error instanceof LayoutRefusedError) {
        return reply
          .code(LAYOUT_STATUS[error.code])
          .send({ error: error.message, code: error.code });
      }
      throw error;
    }
  });
}

/** Cells arrive as whatever SheetJS made of them; the picker only needs to read them. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).slice(0, 80);
}

/** The filename came from an upload, and it is going into a header. */
function sanitizeFilename(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || 'statement.xls';
}

/**
 * Backups, and the staged half of a restore.
 *
 * Nothing here can replace the live database. Restoring is a two-step: stage a
 * validated candidate, then confirm it, and the swap itself happens on the next
 * boot before SQLite is opened. That is what keeps the destructive step away
 * from a process that is holding the file.
 */
/** A refused report is a fact about the request, not a server fault. */
const REPORT_STATUS: Record<ReportRefusedError['code'], number> = {
  bad_month: 400,
  bad_date: 400,
  future: 422,
};

function registerReport(app: FastifyInstance, deps: AppDeps): void {
  const report =
    deps.report ??
    new ReportService({
      actual: deps.actual,
      checkins: deps.repo,
      warn: (message, detail) => app.log.warn(detail, message),
    });
  const checkins = new CheckinService(deps.repo, report);

  app.get('/api/report/months', async () => report.months());

  app.get('/api/report/:month/checkins', async (req, reply) => {
    const { month } = req.params as { month: string };
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return reply.code(400).send({ error: `not a month: ${month}`, code: 'bad_month' });
    }
    return checkins.list(month);
  });

  app.post('/api/report/:month/checkins', async (req, reply) => {
    const { month } = req.params as { month: string };
    try {
      const { checkin, created } = await checkins.start(month);
      return reply.code(created ? 201 : 200).send(checkin);
    } catch (error) {
      if (error instanceof ReportRefusedError) {
        return reply
          .code(REPORT_STATUS[error.code])
          .send({ error: error.message, code: error.code });
      }
      throw error;
    }
  });

  app.put('/api/checkins/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = updateCheckinRequestSchema.safeParse(req.body ?? {});
    if (!Number.isInteger(id) || !parsed.success) {
      return reply.code(400).send({ error: 'invalid check-in update' });
    }
    const updated = checkins.update(id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'check-in not found' });
    return updated;
  });

  app.get('/api/report/:month', async (req, reply) => {
    const { month } = req.params as { month: string };
    const query = req.query as { asOf?: string; refresh?: string };
    try {
      return await report.build(month, query.asOf, query.refresh === '1');
    } catch (error) {
      if (error instanceof ReportRefusedError) {
        return reply
          .code(REPORT_STATUS[error.code])
          .send({ error: error.message, code: error.code });
      }
      throw error;
    }
  });
}

function registerBackups(app: FastifyInstance, deps: AppDeps): void {
  const { backups, repo } = deps;

  app.get('/api/backups', async () => ({
    backups: await backups.list(),
    pending: await backups.pending(),
    current: { bytes: 0, ...repo.summarize() },
  }));

  app.post('/api/backups', async (_req, reply) =>
    refusableRestore(reply, async () => {
      const result = await backups.run();
      return { db: result.db.path, actual: result.actual?.path ?? null };
    }),
  );

  // The only practical way to get a file off this volume: the runtime image is
  // distroless, so it has no tar binary and `kubectl cp` cannot work.
  app.get('/api/backups/:name', async (req, reply) =>
    refusableRestore(reply, async () => {
      const name = (req.params as { name: string }).name;
      const path = backups.resolve(name);
      const { size } = await stat(path);

      return reply
        .header('content-type', 'application/octet-stream')
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('content-length', String(size))
        .send(createReadStream(path));
    }),
  );

  app.post('/api/backups/restore', async (req, reply) =>
    refusableRestore(reply, async () => {
      const parsed = restoreRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'invalid body', issues: parsed.error.issues });
      }
      return { pending: await backups.stageExisting(parsed.data.name) };
    }),
  );

  app.post('/api/backups/upload', async (req, reply) =>
    refusableRestore(reply, async () => {
      const part = await req.file({ limits: { fileSize: RESTORE_UPLOAD_LIMIT } });
      if (!part) return reply.code(400).send({ error: 'no file uploaded' });

      // Streamed to disk rather than buffered: a database is not a thing to
      // hold in memory beside a budget that already fills most of the pod.
      const temporary = join(deps.config.DATA_DIR, 'restore-upload.tmp');
      await pipeline(part.file, createWriteStream(temporary));

      if (part.file.truncated) {
        await rm(temporary, { force: true });
        return reply.code(413).send({ error: 'that file is larger than a restore may be' });
      }

      return { pending: await backups.stageUpload(temporary, part.filename) };
    }),
  );

  app.delete('/api/backups/restore', async (_req, reply) =>
    refusableRestore(reply, async () => ({ cancelled: await backups.cancel() })),
  );

  // Confirming does not restore anything. It marks the staged candidate and
  // ends the process; the next boot applies it before opening the database.
  app.post('/api/backups/restore/confirm', async (_req, reply) =>
    refusableRestore(reply, async () => {
      const pending = await backups.confirm();
      // After the response, or the client never learns it was accepted.
      const restart = deps.restart;
      if (restart) reply.raw.on('close', () => setTimeout(restart, 100));
      return { pending };
    }),
  );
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

/** PUBLIC_BASE_URL when set, because Host and X-Forwarded-Host are attacker-controlled. */
function isAllowedOrigin(origin: string, config: Config): boolean {
  if (config.PUBLIC_BASE_URL === undefined) return true;
  try {
    return new URL(origin).origin === new URL(config.PUBLIC_BASE_URL).origin;
  } catch {
    return false;
  }
}

async function refusableRestore<T>(
  reply: FastifyReply,
  run: () => Promise<T>,
): Promise<T | FastifyReply> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof RestoreRefusedError) {
      return reply
        .code(RESTORE_STATUS[error.code])
        .send({ error: error.message, code: error.code });
    }
    throw error;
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
