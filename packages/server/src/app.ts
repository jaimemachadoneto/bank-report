import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { resolveAccountRequestSchema, setIncludeRequestSchema } from '@bank-report/shared';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import type { ActualPort } from './actual/port.js';
import type { Config } from './config.js';
import type { Repository } from './db/repository.js';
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
    trustProxy: true,
    bodyLimit: 16 * 1024 * 1024,
  });

  app.register(fastifyMultipart, { limits: { fileSize: 16 * 1024 * 1024, files: 10 } });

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
    return {
      file,
      transactions: deps.repo.getTransactions(id),
      discarded: deps.repo.getDiscarded(id),
      matchCandidates: deps.repo.getMatchCandidates(id),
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
