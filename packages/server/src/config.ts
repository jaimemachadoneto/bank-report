import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATA_DIR: z.string().default('./.data'),
  WEB_DIST_DIR: z.string().default('../web/dist'),
  PUBLIC_BASE_URL: z.string().url().optional(),

  MATCH_TOLERANCE_DAYS: z.coerce.number().int().default(3),
  MATCH_ACCEPT_SCORE: z.coerce.number().default(0.7),
  MATCH_MARGIN: z.coerce.number().default(0.15),
  DETECT_ACCEPT_SCORE: z.coerce.number().default(0.65),
  DETECT_MARGIN: z.coerce.number().default(0.15),

  /**
   * Consistent copies of app.db (and the Actual cache) inside DATA_DIR, so the
   * cluster's volume backup captures something restorable rather than a live
   * WAL. 0 turns it off.
   */
  BACKUP_INTERVAL_HOURS: z.coerce.number().nonnegative().default(24),
  /** Defaults to <DATA_DIR>/backups, which is resolved at startup. */
  BACKUP_DIR: z.string().optional(),
  /**
   * Low on purpose. These copies exist so the cluster's hourly volume snapshot
   * has something consistent to capture; that snapshot is what actually retains
   * history. Keeping a week of them locally would pay for the same data twice.
   */
  BACKUP_KEEP: z.coerce.number().int().positive().default(2),

  /**
   * The original uploaded files, kept content-addressed. This is what makes a
   * generic-layout file recoverable — its columns can be confirmed and the file
   * read again — and what makes a parser bug reproducible.
   */
  BLOB_DIR: z.string().optional(),
  /**
   * 0 keeps originals forever, which is the default: three banks is a thin
   * basis for a parser and the originals are what make a fourth debuggable.
   * Above 0, an original is deleted this many days after its file was uploaded.
   * Orphans are always collected regardless.
   */
  BLOB_RETENTION_DAYS: z.coerce.number().nonnegative().default(0),

  // Absent, the app runs against the in-memory port instead. That is a
  // supported mode, not a degraded one: everything except the push itself
  // behaves identically, which is what makes the app demoable with no secrets.
  ACTUAL_SERVER_URL: z.string().url().optional(),
  ACTUAL_PASSWORD: z.string().min(1).optional(),
  ACTUAL_SYNC_ID: z.string().min(1).optional(),
  /** The full local budget copy. Needs a persistent volume in a container. */
  ACTUAL_DATA_DIR: z.string().default('./.data/actual'),

  // Optional in the schema so a first run cannot CrashLoopBackOff, but required
  // in production by the check below: an unauthenticated instance must never be
  // reachable, and a pod that will not start gives no UI and no findable logs.
  /** From tools/hash-password.ts, so the plaintext never reaches git or a manifest. */
  APP_PASSWORD_HASH: z.string().min(1).optional(),
  /** Signs the session cookie. Rotating it logs everyone out, which is the point. */
  SESSION_SECRET: z.string().min(32).optional(),
  /** Off for local http, where a secure cookie would never be sent back. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

export type Config = Readonly<z.infer<typeof schema>>;

/** All three or none: two out of three is a typo, not a configuration. */
export interface ActualCredentials {
  readonly serverURL: string;
  readonly password: string;
  readonly syncId: string;
  readonly dataDir: string;
}

export function actualCredentials(config: Config): ActualCredentials | null {
  const { ACTUAL_SERVER_URL, ACTUAL_PASSWORD, ACTUAL_SYNC_ID } = config;
  const present = [ACTUAL_SERVER_URL, ACTUAL_PASSWORD, ACTUAL_SYNC_ID].filter(
    (value) => value !== undefined,
  ).length;

  if (present === 0) return null;
  if (present < 3) {
    throw new Error(
      'Actual is half-configured: set ACTUAL_SERVER_URL, ACTUAL_PASSWORD and ACTUAL_SYNC_ID together, or none of them.',
    );
  }
  return {
    serverURL: ACTUAL_SERVER_URL!,
    password: ACTUAL_PASSWORD!,
    syncId: ACTUAL_SYNC_ID!,
    dataDir: config.ACTUAL_DATA_DIR,
  };
}

export function backupDir(config: Config): string {
  return config.BACKUP_DIR ?? `${config.DATA_DIR}/backups`;
}

export function blobDir(config: Config): string {
  return config.BLOB_DIR ?? `${config.DATA_DIR}/blobs`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${issues.join('\n')}`);
  }

  const config = Object.freeze(parsed.data);

  // The one thing worth refusing to boot over. Everything else degrades into a
  // visible "unconfigured" state; an app that is exposed but not protected
  // cannot degrade, it can only be wide open.
  if (config.NODE_ENV === 'production') {
    const missing = [
      config.APP_PASSWORD_HASH === undefined ? 'APP_PASSWORD_HASH' : null,
      config.SESSION_SECRET === undefined ? 'SESSION_SECRET' : null,
    ].filter((name): name is string => name !== null);

    if (missing.length > 0) {
      throw new Error(
        `Refusing to start in production without ${missing.join(' and ')}: the app would be ` +
          `reachable with no login at all. 'pnpm hash-password' prints both values.`,
      );
    }
  }

  return config;
}

/**
 * Auth is on when a password is configured. Absent one there is nothing to
 * check, so development and the test suite run open — and production never
 * reaches here, because loadConfig refuses to start.
 */
export function authEnabled(config: Config): boolean {
  return config.APP_PASSWORD_HASH !== undefined && config.SESSION_SECRET !== undefined;
}
