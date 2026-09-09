import { join } from 'node:path';
import { buildApp } from './app.js';
import { FakeActual } from './actual/fake.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { Repository } from './db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from './domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from './domain/matcher.js';
import { Pipeline } from './services/pipeline.js';
import { seedDemoBudget } from './actual/demo-seed.js';

const config = loadConfig();
const db = openDatabase(join(config.DATA_DIR, 'app.db'));
const repo = new Repository(db);

// Until M4 wires the real @actual-app/api gateway, the app runs against the
// in-memory port that reimplements Actual's reconcile semantics.
const actual = seedDemoBudget(new FakeActual());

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

const app = buildApp({ config, repo, actual, pipeline });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

app.listen({ port: config.PORT, host: '0.0.0.0' }).catch((error) => {
  app.log.error(error);
  process.exit(1);
});
