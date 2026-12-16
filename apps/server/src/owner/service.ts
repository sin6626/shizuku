import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

import {
  MAX_SHARP_INPUT_PIXELS,
  OAuthProviderSchema,
  OWNER_NAME_MAX_LENGTH,
  PUBLIC_CACHE_CONTROL,
  type AdminOwnerResponse,
  type OAuthProvider,
  type PublicOwnerDTO,
} from '@shizuku/shared';
import sharp from 'sharp';

import type { SqliteClient } from '../db/connection.js';
import type { StorageRouter } from '../storage/registry.js';
import { readStreamWithByteLimit } from '../storage/types.js';

/** What a provider says about the account that just signed in. */
export interface OwnerProfile {
  readonly name: string | null;
  readonly avatarUrl: string | null;
}

export type OwnerFetch = (url: string, init: RequestInit) => Promise<Response>;

interface SiteOwnerRow {
  readonly login_name: string | null;
  readonly custom_name: string | null;
  readonly avatar_key: string | null;
  readonly avatar_provider: string | null;
}

const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_TIMEOUT_MS = 10_000;
const AVATAR_SIZE = 128;

/** The new face is stored and in use; only the old object could not be removed. */
class StaleAvatar extends Error {
  override readonly name = 'StaleAvatar';
}

/** A profile step went wrong; the message is safe to log (no addresses, URLs or tokens). */
class ProfileFailure extends Error {
  override readonly name = 'ProfileFailure';
}

function readOwnerRow(sqlite: SqliteClient): SiteOwnerRow | undefined {
  return sqlite
    .prepare<[], SiteOwnerRow>(
      'SELECT login_name, custom_name, avatar_key, avatar_provider FROM site_owner WHERE id = 1',
    )
    .get();
}

function avatarUrl(storage: StorageRouter, key: string | null): string | null {
  // Avatars always live in the built-in (.env) storage's public bucket
  return key === null ? null : storage.forProfile(null).getPublicUrl(key);
}

export function getPublicOwner(sqlite: SqliteClient, storage: StorageRouter): PublicOwnerDTO {
  const row = readOwnerRow(sqlite);
  return {
    name: row?.custom_name ?? row?.login_name ?? null,
    avatarUrl: avatarUrl(storage, row?.avatar_key ?? null),
  };
}

export function getAdminOwner(sqlite: SqliteClient, storage: StorageRouter): AdminOwnerResponse {
  const row = readOwnerRow(sqlite);
  const provider = OAuthProviderSchema.safeParse(row?.avatar_provider);
  return {
    name: row?.custom_name ?? row?.login_name ?? null,
    loginName: row?.login_name ?? null,
    customName: row?.custom_name ?? null,
    avatarUrl: avatarUrl(storage, row?.avatar_key ?? null),
    provider: provider.success ? provider.data : null,
  };
}

function upsertOwner(
  sqlite: SqliteClient,
  column: 'login_name' | 'custom_name',
  value: string | null,
  nowMs: number,
): void {
  sqlite
    .prepare(
      `INSERT INTO site_owner (id, ${column}, updated_at) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET ${column} = excluded.${column}, updated_at = excluded.updated_at`,
    )
    .run(value, nowMs);
}

/** `null` follows the sign-in name again. */
export function setOwnerCustomName(sqlite: SqliteClient, customName: string | null, nowMs: number): void {
  upsertOwner(sqlite, 'custom_name', customName, nowMs);
}

/**
 * Turns any picture into the 128×128 WebP face, stores it in the built-in public bucket under a
 * content-addressed key, points `site_owner` at it and drops the face it replaces.
 */
export async function storeOwnerAvatar(
  sqlite: SqliteClient,
  storage: StorageRouter,
  bytes: Buffer,
  provider: OAuthProvider,
  nowMs: number,
): Promise<void> {
  const webp = await sharp(bytes, { limitInputPixels: MAX_SHARP_INPUT_PIXELS, animated: false })
    .rotate()
    .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover' })
    .webp({ quality: 82 })
    .toBuffer();
  const key = `site/owner-${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.webp`;
  const adapter = storage.forProfile(null);
  const previous = readOwnerRow(sqlite)?.avatar_key ?? null;

  await adapter.putObject('public', key, webp, 'image/webp', PUBLIC_CACHE_CONTROL);
  sqlite
    .prepare(
      `INSERT INTO site_owner (id, avatar_key, avatar_provider, updated_at) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET avatar_key = excluded.avatar_key,
         avatar_provider = excluded.avatar_provider, updated_at = excluded.updated_at`,
    )
    .run(key, provider, nowMs);
  if (previous !== null && previous !== key) {
    // The new face is already in place; a stale object left behind only costs a few KB
    await adapter.deleteObject('public', previous).catch((err: unknown) => {
      throw new StaleAvatar(
        `the previous avatar ${previous} was not deleted (${err instanceof Error ? err.name : 'unknown error'})`,
        { cause: err },
      );
    });
  }
}

/** Where the two providers keep faces; nothing else is fetched. */
const AVATAR_HOSTS = [/^avatars\.githubusercontent\.com$/, /^[a-z0-9-]+\.googleusercontent\.com$/];
/** Raster faces only: an SVG would go through a much larger decoder for no gain. */
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

async function downloadAvatar(fetchImpl: OwnerFetch, url: string): Promise<Buffer> {
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    throw new ProfileFailure('avatar address is not a URL');
  }
  if (address.protocol !== 'https:' || !AVATAR_HOSTS.some((host) => host.test(address.hostname))) {
    throw new ProfileFailure('avatar address is not on a provider avatar host');
  }
  let res: Response;
  try {
    res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS) });
  } catch (err) {
    throw new ProfileFailure(
      `avatar download did not complete (${err instanceof Error ? err.name : 'unknown error'})`,
      { cause: err },
    );
  }
  if (!res.ok || res.body === null) {
    throw new ProfileFailure(`avatar download returned HTTP ${res.status}`);
  }
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!AVATAR_TYPES.includes(type)) {
    await res.body.cancel();
    throw new ProfileFailure('avatar download is not an image');
  }
  if (Number(res.headers.get('content-length') ?? 0) > AVATAR_MAX_BYTES) {
    await res.body.cancel();
    throw new ProfileFailure('avatar is larger than 2 MB');
  }
  try {
    return await readStreamWithByteLimit(
      Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
      AVATAR_MAX_BYTES,
    );
  } catch (err) {
    throw new ProfileFailure(
      `avatar download was cut off (${err instanceof Error ? err.name : 'unknown error'})`,
      { cause: err },
    );
  }
}

export interface CaptureOwnerDeps {
  readonly sqlite: SqliteClient;
  readonly storage: StorageRouter;
  readonly fetchImpl: OwnerFetch;
  readonly logger: Pick<Console, 'error'>;
  readonly nowMs: number;
}

/**
 * The admin just signed in: keep their provider name and face for the public top bar.
 * Never throws; a failure is logged with the provider and a reason, and the sign-in goes on.
 */
export async function captureOwnerProfile(
  deps: CaptureOwnerDeps,
  provider: OAuthProvider,
  readProfile: () => Promise<OwnerProfile>,
): Promise<void> {
  try {
    const profile = await readProfile();
    if (profile.name !== null) {
      // A provider's full name can run long; the top bar keeps the same limit as a name typed in settings
      upsertOwner(deps.sqlite, 'login_name', [...profile.name].slice(0, OWNER_NAME_MAX_LENGTH).join(''), deps.nowMs);
    }
    if (profile.avatarUrl !== null) {
      const bytes = await downloadAvatar(deps.fetchImpl, profile.avatarUrl);
      await storeOwnerAvatar(deps.sqlite, deps.storage, bytes, provider, deps.nowMs);
    }
  } catch (err) {
    // Provider round trips throw OAuthFailure / ProfileFailure, whose messages are written to be logged;
    // anything else (sharp, storage) is named with its own short message
    const reason = !(err instanceof Error)
      ? 'unknown error'
      : err.name === 'ProfileFailure' || err.name === 'OAuthFailure'
        ? err.message
        : `${err.name}: ${err.message.replace(/\s+/g, ' ').slice(0, 200)}`;
    deps.logger.error(
      err instanceof StaleAvatar
        ? `[shizuku] ${provider} profile updated, but ${err.message}`
        : `[shizuku] ${provider} profile not updated: ${reason}`,
    );
  }
}
