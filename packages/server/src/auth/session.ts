import type { FastifyReply, FastifyRequest } from 'fastify';
// Type-only, for the setCookie/unsignCookie augmentation: the plugin itself is
// registered in app.ts, and this must not become a runtime import.
import type {} from '@fastify/cookie';

export const SESSION_COOKIE = 'bank_report_session';

/** 30-day rolling: an active user is never logged out, an idle one is. */
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Re-issue at most once a day, so "rolling" costs one Set-Cookie, not one per request. */
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

export interface SessionOptions {
  /** Set only behind TLS. Off in local http development, or the cookie never comes back. */
  readonly secure: boolean;
}

/**
 * The session is a signed cookie holding one number: when it was issued. It
 * carries nothing secret, so signing is the right primitive and encryption would
 * be theatre — which is why this does not use @fastify/secure-session. That
 * would pull in sodium-native, a second native module, for a payload whose
 * entire content is a timestamp the client is welcome to read.
 *
 * Stateless by design: sessions have to survive the pod restart that happens on
 * every release under `Recreate`.
 */
export function issueSession(reply: FastifyReply, options: SessionOptions): void {
  setSessionCookie(reply, Date.now(), options);
}

export function clearSession(reply: FastifyReply, options: SessionOptions): void {
  // clearCookie, not setCookie with an empty value: a signed empty string is not
  // empty, it is a signature, and the browser would keep storing it.
  reply.clearCookie(SESSION_COOKIE, {
    path: '/',
    httpOnly: true,
    secure: options.secure,
    sameSite: 'lax',
  });
}

export interface SessionState {
  readonly valid: boolean;
  readonly issuedAt: number | null;
}

export function readSession(request: FastifyRequest): SessionState {
  const raw = request.cookies[SESSION_COOKIE];
  if (raw === undefined) return { valid: false, issuedAt: null };

  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || unsigned.value === null) return { valid: false, issuedAt: null };

  const issuedAt = Number(unsigned.value);
  if (!Number.isFinite(issuedAt)) return { valid: false, issuedAt: null };

  const age = Date.now() - issuedAt;
  // A negative age means a clock change or a forged-but-correctly-signed future
  // date; neither should extend a session.
  if (age < 0 || age > SESSION_MAX_AGE_MS) return { valid: false, issuedAt };

  return { valid: true, issuedAt };
}

/** Slides the window for an active user without touching an already-fresh cookie. */
export function refreshSession(
  reply: FastifyReply,
  session: SessionState,
  options: SessionOptions,
): void {
  if (!session.valid || session.issuedAt === null) return;
  if (Date.now() - session.issuedAt < REFRESH_AFTER_MS) return;
  setSessionCookie(reply, Date.now(), options);
}

function setSessionCookie(reply: FastifyReply, issuedAt: number, options: SessionOptions): void {
  reply.setCookie(SESSION_COOKIE, String(issuedAt), {
    path: '/',
    httpOnly: true,
    secure: options.secure,
    sameSite: 'lax',
    signed: true,
    maxAge: Math.floor(SESSION_MAX_AGE_MS / 1000),
  });
}
