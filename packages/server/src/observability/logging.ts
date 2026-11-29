import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

/**
 * The pino subset the services actually use, so nothing below the composition
 * root has to depend on Fastify.
 */
export interface Logger {
  info(detail: Record<string, unknown>, message: string): void;
  warn(detail: Record<string, unknown>, message: string): void;
  error(detail: Record<string, unknown>, message: string): void;
}

export const SILENT_LOGGER: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

/**
 * Boot-time only. A pending restore is applied before the database is opened,
 * which is before Fastify — and therefore its logger — exists, and that swap is
 * far too consequential to happen silently. Pino's numeric levels, so the same
 * log pipeline reads these lines.
 */
export function bootstrapLogger(): Logger {
  const at =
    (level: number) =>
    (detail: Record<string, unknown>, message: string): void => {
      process.stdout.write(
        `${JSON.stringify({ level, time: Date.now(), boot: true, ...detail, msg: message })}\n`,
      );
    };
  return { info: at(30), warn: at(40), error: at(50) };
}

const storage = new AsyncLocalStorage<string>();

/** Short and URL-safe: it gets pasted into a log query, not parsed. */
export function newCorrelationId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

export function currentCorrelationId(): string | undefined {
  return storage.getStore();
}

/**
 * Scoped, never `enterWith`. `enterWith` binds the id to the *current* context
 * and everything downstream of it, which for an onRequest hook means the id
 * outlives the request and stamps whatever the surrounding context does next.
 * The test suite caught exactly that. Continuations belong inside the scope.
 */
export function runWithCorrelationId<T>(id: string, fn: () => T): T {
  return storage.run(id, fn);
}

/**
 * Binds the ambient correlation id at the composition root, so call sites deep
 * in a service log plainly and still come out traceable. Fastify's own
 * request/response lines carry the same field via `requestIdLogLabel`.
 */
export function correlated(logger: Logger): Logger {
  const at =
    (level: keyof Logger) =>
    (detail: Record<string, unknown>, message: string): void => {
      const correlationId = currentCorrelationId();
      logger[level](correlationId === undefined ? detail : { correlationId, ...detail }, message);
    };
  return { info: at('info'), warn: at('warn'), error: at('error') };
}

/**
 * An inbound id is a convenience for tracing a request across the gateway, and
 * it is also attacker-controlled text heading straight into the log stream.
 * Anything that is not a short opaque token is discarded rather than trimmed —
 * a truncated id correlates to nothing anyway.
 */
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

export function acceptedCorrelationId(header: unknown): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === 'string' && SAFE_ID.test(value) ? value : undefined;
}

/** @actual-app/api throws plain objects with a `message`, so String() alone gives "[object Object]". */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}
