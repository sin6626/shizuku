import { describe, expect, it } from 'vitest';

import {
  buildStorageSecretKeys,
  deriveStorageSecretKey,
  maskAccessKeyId,
  openSecret,
  sealSecret,
} from '../secret-box.js';

describe('storage/secret-box AES-256-GCM + HKDF encryption', () => {
  const primaryKey = deriveStorageSecretKey('primary-storage-encryption-key-0123456789abcdef');
  const fallbackKey = deriveStorageSecretKey('fallback-session-secret-key-0123456789abcdef');
  const wrongKey = deriveStorageSecretKey('completely-different-secret-key-0123456789abcdef');

  it('encrypts and decrypts back to plaintext with unique random IV per call and no plaintext leak', () => {
    const plaintext = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    const profileId = '01JFA1B2C3D4E5F6G7H8J9K0LM';

    const ct1 = sealSecret(primaryKey, profileId, plaintext);
    const ct2 = sealSecret(primaryKey, profileId, plaintext);

    expect(ct1).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(ct1).not.toBe(ct2);
    expect(ct1).not.toContain(plaintext);
    expect(ct2).not.toContain(plaintext);

    expect(openSecret([primaryKey], profileId, ct1)).toEqual({
      ok: true,
      plaintext,
      usedFallback: false,
    });
    expect(openSecret([primaryKey], profileId, ct2)).toEqual({
      ok: true,
      plaintext,
      usedFallback: false,
    });
  });

  it('returns { ok: false } without throwing when ciphertext is tampered, AAD differs, key mismatches, or format is invalid', () => {
    const plaintext = 'secret-access-key-value';
    const profileId = '01JFA_PROFILE_A';
    const sealed = sealSecret(primaryKey, profileId, plaintext);

    // Tamper one byte in ciphertext
    const parts = sealed.split('.');
    const ctBuf = Buffer.from(parts[3]!, 'base64url');
    ctBuf[0] = (ctBuf[0] ?? 0) ^ 0x01;
    const tamperedCt = `${parts[0]}.${parts[1]}.${parts[2]}.${ctBuf.toString('base64url')}`;
    expect(openSecret([primaryKey], profileId, tamperedCt)).toEqual({ ok: false });

    // Tamper one byte in auth tag
    const tagBuf = Buffer.from(parts[2]!, 'base64url');
    tagBuf[0] = (tagBuf[0] ?? 0) ^ 0x80;
    const tamperedTag = `${parts[0]}.${parts[1]}.${tagBuf.toString('base64url')}.${parts[3]}`;
    expect(openSecret([primaryKey], profileId, tamperedTag)).toEqual({ ok: false });

    // Wrong profileId (AAD binding prevents row swapping)
    expect(openSecret([primaryKey], '01JFA_PROFILE_B', sealed)).toEqual({ ok: false });

    // Wrong key
    expect(openSecret([wrongKey], profileId, sealed)).toEqual({ ok: false });

    // Malformed strings
    for (const bad of ['', 'v2.a.b.c', 'v1.only.three', 'v1.bad!iv.bad!tag.ct', 'v1.AA.BB.CC']) {
      expect(openSecret([primaryKey], profileId, bad)).toEqual({ ok: false });
    }
  });

  it('signals usedFallback=true when primary key fails and fallback key succeeds', () => {
    const plaintext = 'rotated-secret-key';
    const profileId = '01JFA_ROTATE';
    const keys = buildStorageSecretKeys({
      sessionSecret: 'fallback-session-secret-key-0123456789abcdef',
      storageEncryptionKey: 'primary-storage-encryption-key-0123456789abcdef',
    });
    expect(keys).toHaveLength(2);

    const sealedWithFallback = sealSecret(fallbackKey, profileId, plaintext);
    const opened = openSecret(keys, profileId, sealedWithFallback);
    expect(opened).toEqual({
      ok: true,
      plaintext,
      usedFallback: true,
    });
  });

  it('masks Access Key IDs safely', () => {
    expect(maskAccessKeyId('AKIA1234567890ABCD')).toBe('****ABCD');
    expect(maskAccessKeyId('123456789')).toBe('****6789');
    expect(maskAccessKeyId('12345678')).toBe('****');
    expect(maskAccessKeyId('short')).toBe('****');
  });
});
