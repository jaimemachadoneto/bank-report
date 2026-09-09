import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto';

// Hand-wrapped rather than promisify'd: promisify resolves to the three-argument
// overload, which drops the options object that carries N, r, p and maxmem.
function scrypt(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

/**
 * scrypt over argon2 or bcrypt because both of those are native modules, and the
 * native surface here is already as small as Actual allows. N=2^16 is the
 * interactive-login parameter set; it costs ~100ms and 64 MB per attempt, which
 * is the point.
 */
const PARAMS = { N: 65536, r: 8, p: 1 } as const;
const KEY_LENGTH = 64;

/**
 * Node's default maxmem is 32 MB and scrypt needs 128 * N * r = 64 MB here, so
 * without this every call throws. Doubling it leaves room for the parameters to
 * grow without a second surprise.
 */
function maxmem(n: number, r: number): number {
  return 128 * n * r * 2;
}

/**
 * Self-describing, so the parameters can change without invalidating old hashes.
 *
 * Separated by '.' rather than the '$' that bcrypt and argon2 use. A '$' in an
 * env file is expanded by the shell the moment anyone sources it — `$65536`
 * becomes nothing — and the same is true of docker-compose interpolation. The
 * result is a silently mangled hash and a password that can never match. '.'
 * cannot occur in base64, so it separates just as unambiguously and survives
 * every path this value travels.
 */
const SEPARATOR = '.';

export function formatHash(salt: Buffer, derived: Buffer, params = PARAMS): string {
  return [
    'scrypt',
    params.N,
    params.r,
    params.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join(SEPARATOR);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, {
    ...PARAMS,
    maxmem: maxmem(PARAMS.N, PARAMS.r),
  });
  return formatHash(salt, derived);
}

/**
 * Never throws on a malformed stored hash — it returns false, so a corrupted
 * secret locks the app rather than opening it.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(SEPARATOR);
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4]!, 'base64');
    expected = Buffer.from(parts[5]!, 'base64');
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;

  let derived: Buffer;
  try {
    derived = await scrypt(password.normalize('NFKC'), salt, expected.length, {
      N,
      r,
      p,
      maxmem: maxmem(N, r),
    });
  } catch {
    // Absurd parameters in the stored hash would otherwise throw out of a login.
    return false;
  }

  return derived.length === expected.length && timingSafeEqual(derived, expected);
}
