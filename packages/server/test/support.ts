import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Db } from '../src/db/index.js';
import { SILENT_LOGGER } from '../src/observability/logging.js';
import { BackupService } from '../src/services/backup.js';

/**
 * A BackupService pointed at a throwaway directory, for the tests that only
 * need `buildApp` to have one. `intervalMs: 0` means nothing is ever scheduled
 * unless a test asks for it.
 */
export function testBackups(db: Db, root = mkdtempSync(join(tmpdir(), 'bank-report-test-'))) {
  return new BackupService({
    db,
    actualDataDir: null,
    dataDir: root,
    backupDir: join(root, 'backups'),
    keep: 2,
    log: SILENT_LOGGER,
    intervalMs: 0,
    firstRunDelayMs: 0,
  });
}
