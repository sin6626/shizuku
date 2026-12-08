import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const HKDF_SALT = 'shizuku/storage-profiles';
const HKDF_INFO = 'secret-access-key/v1';
const DERIVED_KEY_LENGTH = 32;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const FORMAT_VERSION = 'v1';
const BASE64URL_RE = /^[A-Za-z0-9_-]*$/;

export type OpenSecretResult =
  | { readonly ok: true; readonly plaintext: string; readonly usedFallback: boolean }
  | { readonly ok: false };

/**
 * Derives a 256-bit AES-GCM key from an input key material string via HKDF-SHA256.
 */
export function deriveStorageSecretKey(ikm: string): Buffer {
  if (ikm.length === 0) {
    throw new Error('Secret key derivation input must not be empty');
  }
  const derived = hkdfSync(
    'sha256',
    Buffer.from(ikm, 'utf8'),
    Buffer.from(HKDF_SALT, 'utf8'),
    Buffer.from(HKDF_INFO, 'utf8'),
    DERIVED_KEY_LENGTH,
  );
  return Buffer.from(derived);
}

/**
 * Builds the ordered decryption key list: primary (`STORAGE_ENCRYPTION_KEY` or `SESSION_SECRET`)
 * followed by an optional fallback (`SESSION_SECRET`) when a dedicated encryption key is set.
 */
export function buildStorageSecretKeys(options: {
  readonly sessionSecret: string;
  readonly storageEncryptionKey?: string;
}): readonly Buffer[] {
  const dedicated = options.storageEncryptionKey?.trim();
  if (dedicated && dedicated !== options.sessionSecret) {
    return [deriveStorageSecretKey(dedicated), deriveStorageSecretKey(options.sessionSecret)];
  }
  return [deriveStorageSecretKey(options.sessionSecret)];
}

/**
 * Masks an S3 Access Key ID for display: returns `****` + last 4 chars, or `****` when length <= 8.
 */
export function maskAccessKeyId(accessKeyId: string): string {
  const trimmed = accessKeyId.trim();
  if (trimmed.length <= 8) {
    return '****';
  }
  return `****${trimmed.slice(-4)}`;
}

/**
 * Encrypts a plaintext secret with AES-256-GCM, binding the ciphertext to `profileId` via AAD.
 * Format: `v1.<b64url(iv)>.<b64url(tag)>.<b64url(ciphertext)>`.
 */
export function sealSecret(key: Buffer, profileId: string, plaintext: string): string {
  if (key.byteLength !== DERIVED_KEY_LENGTH) {
    throw new Error(`Expected ${DERIVED_KEY_LENGTH}-byte encryption key`);
  }
  if (profileId.length === 0) {
    throw new Error('profileId is required as AAD');
  }

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(profileId, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    FORMAT_VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

function decodeStrictBase64Url(segment: string): Buffer | null {
  if (!BASE64URL_RE.test(segment)) {
    return null;
  }
  try {
    return Buffer.from(segment, 'base64url');
  } catch {
    return null;
  }
}

/**
 * Decrypts a `v1.<iv>.<tag>.<ct>` secret string using the ordered key list.
 * Never throws on malformed input, tampered ciphertext, wrong AAD, or mismatched keys.
 */
export function openSecret(
  keys: readonly Buffer[],
  profileId: string,
  stored: string,
): OpenSecretResult {
  if (keys.length === 0 || profileId.length === 0) {
    return { ok: false };
  }

  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
    return { ok: false };
  }

  const iv = decodeStrictBase64Url(parts[1] ?? '');
  const tag = decodeStrictBase64Url(parts[2] ?? '');
  const ciphertext = decodeStrictBase64Url(parts[3] ?? '');
  if (
    iv === null ||
    tag === null ||
    ciphertext === null ||
    iv.byteLength !== IV_LENGTH ||
    tag.byteLength !== AUTH_TAG_LENGTH
  ) {
    return { ok: false };
  }

  const aad = Buffer.from(profileId, 'utf8');

  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!key || key.byteLength !== DERIVED_KEY_LENGTH) {
      continue;
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return {
        ok: true,
        plaintext: decrypted.toString('utf8'),
        usedFallback: i > 0,
      };
    } catch {
      // Try next key in fallback order.
    }
  }

  return { ok: false };
}
