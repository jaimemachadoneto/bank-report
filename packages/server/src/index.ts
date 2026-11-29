import { join } from 'node:path';
import { buildApp } from './app.js';
import { FakeActual } from './actual/fake.js';
import { ActualGateway } from './actual/gateway.js';
import { actualCredentials, backupDir, blobDir, loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { Repository } from './db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from './domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from './domain/matcher.js';
import { DEFAULT_TRANSFER_CONFIG } from './domain/transfers.js';
import {
  bootstrapLogger,
  correlated,
  errorMessage,
  newCorrelationId,
  runWithCorrelationId,
  type Logger,
} from './observability/logging.js';
import { BackupService } from './services/backup.js';
import { BlobStore } from './services/blobs.js';
import { applyPendingRestore } from './services/restore.js';
import { Pipeline } from './services/pipeline.js';
import { DEFAULT_PUSH_CONFIG, PushService } from './services/push.js';
import { TransferService } from './services/transfers.js';
import { seedDemoBudget } from './actual/demo-seed.js';

const config = loadConfig();

// Before anything opens SQLite, which is the whole point: a confirmed restore
// is a file rename against a database no process is holding.
await applyPendingRestore(config.DATA_DIR, backupDir(config), bootstrapLogger());

const db = openDatabase(join(config.DATA_DIR, 'app.db'));
const repo = new Repository(db);

// Bound late, because buildApp needs the services and the services need the
// logger. Every line through here picks up the ambient correlation id, so a
// push logs under the same id as the request that asked for it.
const log: Logger = correlated({
  info: (detail, message) => app.log.info(detail, message),
  warn: (detail, message) => app.log.warn(detail, message),
  error: (detail, message) => app.log.error(detail, message),
});

// With no credentials the app runs against the in-memory port that reimplements
// Actual's reconcile semantics, so the whole product except the push itself
// works with no secrets at all.
const credentials = actualCredentials(config);
const gateway = credentials
  ? new ActualGateway({
      ...credentials,
      log: (message, detail) => log.info(detail ?? {}, message),
    })
  : null;
const actual = gateway ?? seedDemoBudget(new FakeActual());

// The originals, kept content-addressed. Without these a generic-layout file
// can never be pushed: its columns can be confirmed, but the file in front of
// the user cannot be read again with them.
const blobs = new BlobStore(blobDir(config));

const pipeline = new Pipeline(
  repo,
  actual,
  {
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
  },
  log,
  blobs,
);

// One instance for both, so a send and the button on the file view answer the
// same question the same way.
const transfers = new TransferService(repo, actual, DEFAULT_TRANSFER_CONFIG, log);
const push = new PushService(repo, actual, DEFAULT_PUSH_CONFIG, log, transfers);

// Annotated because the options refer back to `backups.purge`, and inference
// cannot close that loop on its own.
const backups: BackupService = new BackupService({
  db,
  // No gateway means no local budget cache to archive, and nothing that would
  // be writing one.
  ...(gateway
    ? {
        actualDataDir: config.ACTUAL_DATA_DIR,
        quiesce: <T>(fn: () => Promise<T>) => gateway.withQuiescedCache(fn),
      }
    : { actualDataDir: null }),
  dataDir: config.DATA_DIR,
  backupDir: backupDir(config),
  keep: config.BACKUP_KEEP,
  blobs,
  referencedBlobs: () => repo.referencedBlobs(),
  blobRetentionDays: config.BLOB_RETENTION_DAYS,
  onBackupComplete: (): Promise<void> => backups.purge(),
  log,
  // 0 turns the schedule off; start() then does nothing and the endpoints still
  // work, so a manual backup is always available.
  intervalMs: config.BACKUP_INTERVAL_HOURS * 60 * 60 * 1000,
  firstRunDelayMs: 60_000,
});

const app = buildApp({
  config,
  repo,
  actual,
  pipeline,
  push,
  transfers,
  backups,
  blobs,
  // Kubernetes restarts the pod, which is what applies a confirmed restore.
  // Outside a supervisor this just stops, and the docs say so.
  restart: () => void shutdown('restore'),
});

backups.start();

// A process killed mid-push leaves a file in 'pushing' holding a lease nobody
// will release. Reconciling is read-only against Actual, so booting into it is
// safe even when the previous crash had nothing to do with pushing. It runs
// under its own correlation id rather than none, so the lines it emits group
// together instead of arriving unattributed.
void runWithCorrelationId(newCorrelationId('boot'), () => {
  // Local bookkeeping, no Actual call: rows that are in the budget through an
  // overlapping statement get their terminal state, and the files whose status
  // was computed from them get it recomputed. Databases written before
  // 'superseded' existed are left holding a file stuck on 'partially_pushed'
  // with nothing sendable in it, and this is what unsticks them.
  try {
    const settled = push.settleSuperseded();
    if (settled.length > 0)
      log.info({ settled }, 'recomputed file statuses after retiring superseded rows');
  } catch (error: unknown) {
    log.error({ error: errorMessage(error) }, 'settling superseded rows failed');
  }

  return push
    .recoverInterruptedPushes()
    .then((recovered) => {
      if (recovered.length > 0) log.warn({ recovered }, 'reconciled interrupted pushes');
    })
    .catch((error: unknown) => log.error({ error: errorMessage(error) }, 'push recovery failed'));
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  backups.shutdown();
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
