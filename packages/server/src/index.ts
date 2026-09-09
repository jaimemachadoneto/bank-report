import { join } from 'node:path';
import { buildApp } from './app.js';
import { FakeActual } from './actual/fake.js';
import { ActualGateway } from './actual/gateway.js';
import { actualCredentials, loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { Repository } from './db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from './domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from './domain/matcher.js';
import { Pipeline } from './services/pipeline.js';
import { PushService } from './services/push.js';
import { seedDemoBudget } from './actual/demo-seed.js';

const config = loadConfig();
const db = openDatabase(join(config.DATA_DIR, 'app.db'));
const repo = new Repository(db);

// With no credentials the app runs against the in-memory port that reimplements
// Actual's reconcile semantics, so the whole product except the push itself
// works with no secrets at all.
const credentials = actualCredentials(config);
const gateway = credentials
  ? new ActualGateway({
      ...credentials,
      // Bound late on purpose: nothing calls into the gateway before boot ends.
      log: (message, detail) => app.log.info(detail ?? {}, message),
    })
  : null;
const actual = gateway ?? seedDemoBudget(new FakeActual());

const pipeline = new Pipeline(repo, actual, {
  matcher: {
    ...DEFAULT_MATCHER_CONFIG,
    toleranceDays: config.MATCH_TOLERANCE_DAYS,
    acceptScore: config.MATCH_ACCEPT_SCORE,
    margin: config.MATCH_MARGIN,
  },
  detection: {
    ...DEFAULT_DETECTION_CONFIG,
    acceptScore: config.DETECT_ACCEPT_SCORE,
    margin: config.DETECT_MARGIN,
    toleranceDays: config.MATCH_TOLERANCE_DAYS,
  },
});

const push = new PushService(repo, actual);
const app = buildApp({ config, repo, actual, pipeline, push });

// A process killed mid-push leaves a file in 'pushing' holding a lease nobody
// will release. Reconciling is read-only against Actual, so booting into it is
// safe even when the previous crash had nothing to do with pushing.
void push
  .recoverInterruptedPushes()
  .then((recovered) => {
    if (recovered.length > 0) app.log.warn({ recovered }, 'reconciled interrupted pushes');
  })
  .catch((error: unknown) => app.log.error(error, 'push recovery failed'));

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await gateway?.shutdown();
  db.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

app.log.info(
  { actual: gateway ? 'gateway' : 'in-memory' },
  gateway ? 'using the real Actual budget' : 'no Actual credentials: using the demo budget',
);

app.listen({ port: config.PORT, host: '0.0.0.0' }).catch((error) => {
  app.log.error(error);
  process.exit(1);
});
