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
});

export type Config = Readonly<z.infer<typeof schema>>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${issues.join('\n')}`);
  }
  return Object.freeze(parsed.data);
}
