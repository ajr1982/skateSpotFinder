import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

// Node's built-in argon2 (added in Node 24.7) avoids a native dependency. Node still marks it
// experimental, so this is the only file that touches it.

/** OWASP's minimum recommended argon2id settings: 19 MiB memory, 2 passes, 1 lane. */
const PARAMS = { memoryKiB: 19_456, passes: 2, parallelism: 1 };
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const VERSION = 19; // argon2 v1.3, the only version Node implements

/**
 * Stored as a standard PHC string, e.g. `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`. The
 * parameters travel with each hash, so they can be raised later without breaking old ones.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, PARAMS, HASH_BYTES);
  return [
    '',
    'argon2id',
    `v=${VERSION}`,
    `m=${PARAMS.memoryKiB},t=${PARAMS.passes},p=${PARAMS.parallelism}`,
    b64(salt),
    b64(hash),
  ].join('$');
}

/** False for a wrong password or a stored hash we can't parse; never throws for those. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePhc(stored);
  if (!parsed) return false;
  const actual = await derive(password, parsed.salt, parsed.params, parsed.hash.length);
  // Constant-time, so the time taken doesn't reveal how many bytes matched.
  return timingSafeEqual(actual, parsed.hash);
}

let dummy: Promise<string> | undefined;

/**
 * A real hash of a random password. Verifying against it when a username doesn't exist takes
 * as long as a real check, so response times don't reveal which usernames are taken.
 */
export function dummyHash(): Promise<string> {
  // Forget a failed attempt, so one bad moment (e.g. memory pressure) isn't cached forever.
  dummy ??= hashPassword(randomBytes(16).toString('hex')).catch((error: unknown) => {
    dummy = undefined;
    throw error;
  });
  return dummy;
}

interface Params {
  memoryKiB: number;
  passes: number;
  parallelism: number;
}

function derive(password: string, salt: Buffer, params: Params, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        memory: params.memoryKiB,
        passes: params.passes,
        parallelism: params.parallelism,
        tagLength: length,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

const PHC_PATTERN =
  /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

function parsePhc(stored: string): { params: Params; salt: Buffer; hash: Buffer } | null {
  const match = PHC_PATTERN.exec(stored);
  if (!match) return null;
  const [, m, t, p, salt, hash] = match;
  const params = { memoryKiB: Number(m), passes: Number(t), parallelism: Number(p) };
  // Refuse silly values rather than let a corrupt row make argon2 throw or allocate gigabytes.
  // Refuse values argon2 would reject too (it needs memory >= 8 KiB per lane).
  if (params.memoryKiB > 1_048_576 || params.passes > 20 || params.parallelism > 16) return null;
  if (params.parallelism < 1 || params.passes < 1 || params.memoryKiB < 8 * params.parallelism) {
    return null;
  }
  const saltBytes = Buffer.from(salt ?? '', 'base64');
  const hashBytes = Buffer.from(hash ?? '', 'base64');
  // argon2 needs at least an 8-byte salt and a 4-byte hash; ours are 16 and 32.
  if (saltBytes.length < 8 || hashBytes.length < 16) return null;
  return { params, salt: saltBytes, hash: hashBytes };
}

/** PHC strings use base64 without padding. */
function b64(bytes: Buffer): string {
  return bytes.toString('base64').replace(/=+$/, '');
}
