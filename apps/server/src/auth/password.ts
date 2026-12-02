import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const SCRYPT_PREFIX = 'scrypt';
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const MAX_PASSWORD_LENGTH = 256;

function deriveScryptKey(password: string, saltHex: string): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      saltHex,
      SCRYPT_KEY_LENGTH,
      {
        N: SCRYPT_COST,
        r: SCRYPT_BLOCK_SIZE,
        p: SCRYPT_PARALLELIZATION,
      },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

/**
 * Hashes an admin password using Node crypto.scrypt with a 16-byte random salt.
 * Output format: `scrypt:<saltHex>:<derivedKeyHex>`
 */
export async function hashPassword(password: string): Promise<string> {
  if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password length must be between 1 and ${MAX_PASSWORD_LENGTH} characters`);
  }
  const saltHex = randomBytes(16).toString('hex');
  const derivedKey = await deriveScryptKey(password, saltHex);
  return `${SCRYPT_PREFIX}:${saltHex}:${derivedKey.toString('hex')}`;
}

/**
 * Validates that a password hash uses the expected `scrypt:<saltHex>:<derivedKeyHex>` format.
 */
export function isValidScryptHash(storedHash: string): boolean {
  const parts = storedHash.trim().split(':');
  if (parts.length !== 3) {
    return false;
  }
  const [scheme, saltHex, expectedHex] = parts;
  return (
    scheme === SCRYPT_PREFIX &&
    Boolean(saltHex) &&
    Boolean(expectedHex) &&
    /^[a-f0-9]{16,128}$/i.test(saltHex ?? '') &&
    /^[a-f0-9]+$/i.test(expectedHex ?? '') &&
    (expectedHex?.length ?? 0) === SCRYPT_KEY_LENGTH * 2
  );
}

/**
 * Verifies a plaintext password against a stored `scrypt:<saltHex>:<keyHex>` hash
 * using constant-time comparison. Never performs plaintext comparisons.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return false;
  }

  if (!isValidScryptHash(storedHash)) {
    return false;
  }

  const parts = storedHash.trim().split(':');
  const saltHex = parts[1]!;
  const expectedHex = parts[2]!;

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derivedBuf = await deriveScryptKey(password, saltHex);
  if (derivedBuf.byteLength !== expectedBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(derivedBuf, expectedBuf);
}
