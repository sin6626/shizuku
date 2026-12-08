import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';

import {
  MAX_SHARP_INPUT_PIXELS,
  MAX_UPLOAD_BYTES,
  PRESIGNED_URL_TTL_SECONDS,
  PRIVATE_CACHE_CONTROL,
  UploadMetadataFieldsSchema,
  type ApiErrorCode,
  type UploadCompleteInput,
  type UploadCompleteResponse,
  type UploadInitInput,
  type UploadInitResponse,
  type UploadMetadataFields,
} from '@shizuku/shared';
import { ulid } from 'ulid';

import type { SqliteClient } from '../db/connection.js';
import { rebuildMediaFts } from '../db/fts.js';
import {
  ImageProcessingError,
  InvalidCollectionIdsError,
  SerialTaskQueue,
  assertCollectionsExist,
  attachTagsAndCollectionsInTx,
  buildAdminMediaDTO,
  detectImageMagicBytes,
  getMediaRowById,
  getMediaRowBySha256,
  mergeUploadMetadataInTx,
  processImageBuffer,
} from '../media/index.js';
import type { StorageRouter } from '../storage/registry.js';
import { syncPublicObjects } from '../storage/sync.js';
import {
  destroyReadableSafely,
  StorageNotFoundError,
  StoragePayloadTooLargeError,
} from '../storage/types.js';

export class UploadHttpError extends Error {
  readonly status: 400 | 404 | 410 | 413 | 422;
  readonly code: ApiErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: 400 | 404 | 410 | 413 | 422,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'UploadHttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface UploadServiceDeps {
  readonly sqlite: SqliteClient;
  readonly storage: StorageRouter;
  readonly serialQueue?: SerialTaskQueue;
  readonly limitInputPixels?: number;
  readonly uploadTtlSeconds?: number;
  readonly now?: () => number;
}

interface UploadSessionRow {
  readonly id: string;
  readonly sha256: string;
  readonly size_bytes: number;
  readonly mime_type: string;
  readonly meta_json: string;
  readonly storage_profile_id: string | null;
  readonly created_at: number;
  readonly expires_at: number;
}

function stagingKeyFor(uploadId: string): string {
  return `staging/${uploadId}`;
}

function extractMetadataFields(input: UploadMetadataFields): UploadMetadataFields {
  return {
    ...(input.collectionIds !== undefined ? { collectionIds: input.collectionIds } : {}),
    ...(input.tags !== undefined ? { tags: input.tags } : {}),
    ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
    ...(input.sourceUrl !== undefined ? { sourceUrl: input.sourceUrl } : {}),
    ...(input.sourceApp !== undefined ? { sourceApp: input.sourceApp } : {}),
    ...(input.ocrText !== undefined ? { ocrText: input.ocrText } : {}),
    ...(input.ocrStatus !== undefined ? { ocrStatus: input.ocrStatus } : {}),
  };
}

function parseSavedMetaJson(raw: string): UploadMetadataFields {
  try {
    const parsed: unknown = JSON.parse(raw);
    const validated = UploadMetadataFieldsSchema.safeParse(parsed);
    return validated.success ? validated.data : {};
  } catch {
    return {};
  }
}

function mergeInitAndCompleteMeta(
  initMeta: UploadMetadataFields,
  completeMeta: UploadMetadataFields,
): UploadMetadataFields {
  const tags =
    initMeta.tags || completeMeta.tags
      ? Array.from(new Set([...(initMeta.tags ?? []), ...(completeMeta.tags ?? [])]))
      : undefined;
  const collectionIds =
    initMeta.collectionIds || completeMeta.collectionIds
      ? Array.from(
          new Set([...(initMeta.collectionIds ?? []), ...(completeMeta.collectionIds ?? [])]),
        )
      : undefined;

  return {
    ...(collectionIds !== undefined ? { collectionIds } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(completeMeta.visibility !== undefined
      ? { visibility: completeMeta.visibility }
      : initMeta.visibility !== undefined
        ? { visibility: initMeta.visibility }
        : {}),
    ...(completeMeta.title !== undefined
      ? { title: completeMeta.title }
      : initMeta.title !== undefined
        ? { title: initMeta.title }
        : {}),
    ...(completeMeta.note !== undefined
      ? { note: completeMeta.note }
      : initMeta.note !== undefined
        ? { note: initMeta.note }
        : {}),
    ...(completeMeta.sourceUrl !== undefined
      ? { sourceUrl: completeMeta.sourceUrl }
      : initMeta.sourceUrl !== undefined
        ? { sourceUrl: initMeta.sourceUrl }
        : {}),
    ...(completeMeta.sourceApp !== undefined
      ? { sourceApp: completeMeta.sourceApp }
      : initMeta.sourceApp !== undefined
        ? { sourceApp: initMeta.sourceApp }
        : {}),
    ...(completeMeta.ocrText !== undefined
      ? { ocrText: completeMeta.ocrText }
      : initMeta.ocrText !== undefined
        ? { ocrText: initMeta.ocrText }
        : {}),
    ...(completeMeta.ocrStatus !== undefined
      ? { ocrStatus: completeMeta.ocrStatus }
      : initMeta.ocrStatus !== undefined
        ? { ocrStatus: initMeta.ocrStatus }
        : {}),
  };
}

function formatUtcYearMonth(epochMs: number): { readonly yyyy: string; readonly mm: string } {
  const date = new Date(epochMs);
  return {
    yyyy: String(date.getUTCFullYear()),
    mm: String(date.getUTCMonth() + 1).padStart(2, '0'),
  };
}

async function readAndHashStreamWithLimit(
  stream: Readable,
  maxBytes: number,
): Promise<{ readonly buffer: Buffer; readonly sizeBytes: number; readonly sha256: string }> {
  const hash = createHash('sha256');
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buf.byteLength;
      if (total > maxBytes) {
        destroyReadableSafely(stream);
        throw new StoragePayloadTooLargeError(maxBytes);
      }
      hash.update(buf);
      chunks.push(buf);
    }
  } catch (err) {
    destroyReadableSafely(stream);
    throw err;
  }

  return {
    buffer: Buffer.concat(chunks, total),
    sizeBytes: total,
    sha256: hash.digest('hex'),
  };
}

export class UploadService {
  private readonly sqlite: SqliteClient;
  private readonly storage: StorageRouter;
  readonly serialQueue: SerialTaskQueue;
  private readonly limitInputPixels: number;
  private readonly uploadTtlSeconds: number;
  private readonly now: () => number;
  private readonly inFlightByUploadId = new Map<string, Promise<UploadCompleteResponse>>();

  constructor(deps: UploadServiceDeps) {
    this.sqlite = deps.sqlite;
    this.storage = deps.storage;
    this.serialQueue = deps.serialQueue ?? new SerialTaskQueue();
    this.limitInputPixels = deps.limitInputPixels ?? MAX_SHARP_INPUT_PIXELS;
    this.uploadTtlSeconds = deps.uploadTtlSeconds ?? PRESIGNED_URL_TTL_SECONDS;
    this.now = deps.now ?? (() => Date.now());
  }

  private async cleanupUploadSession(uploadRow: {
    readonly id: string;
    readonly storage_profile_id: string | null;
  }): Promise<void> {
    try {
      await this.storage
        .forProfile(uploadRow.storage_profile_id)
        .deleteObject('private', stagingKeyFor(uploadRow.id));
    } catch {
      // Best-effort staging object cleanup; remove the session row below.
    }
    this.sqlite.prepare('DELETE FROM uploads WHERE id = ?').run(uploadRow.id);
  }

  async initUpload(input: UploadInitInput): Promise<UploadInitResponse> {
    if (input.sizeBytes > MAX_UPLOAD_BYTES) {
      throw new UploadHttpError(
        413,
        'PAYLOAD_TOO_LARGE',
        `Upload exceeds maximum size of ${MAX_UPLOAD_BYTES} bytes`,
      );
    }

    try {
      assertCollectionsExist(this.sqlite, input.collectionIds);
    } catch (err) {
      if (err instanceof InvalidCollectionIdsError) {
        throw new UploadHttpError(400, 'VALIDATION_ERROR', err.message, {
          missingCollectionIds: err.missingIds,
        });
      }
      throw err;
    }

    const nowMs = this.now();
    const existing = getMediaRowBySha256(this.sqlite, input.sha256);

    if (existing !== null) {
      const merged = this.sqlite.transaction(() =>
        mergeUploadMetadataInTx(this.sqlite, existing, extractMetadataFields(input), nowMs),
      )();
      await syncPublicObjects(this.sqlite, this.storage, merged.row.id);
      const freshRow = getMediaRowById(this.sqlite, merged.row.id) ?? merged.row;
      const mediaDto = await buildAdminMediaDTO(this.sqlite, this.storage, freshRow);

      return {
        status: merged.wasRestored ? 'restored' : 'deduplicated',
        media: mediaDto,
      };
    }

    const uploadId = ulid(nowMs);
    const expiresAt = nowMs + this.uploadTtlSeconds * 1000;
    const metaJson = JSON.stringify(extractMetadataFields(input));
    const target = this.storage.active();
    const putUrl = await target.adapter.createPresignedPutUrl({
      bucket: 'private',
      key: stagingKeyFor(uploadId),
      contentType: input.mimeType,
      contentLength: input.sizeBytes,
      expiresInSeconds: this.uploadTtlSeconds,
    });

    this.sqlite
      .prepare(
        `INSERT INTO uploads (id, sha256, size_bytes, mime_type, meta_json, storage_profile_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        uploadId,
        input.sha256,
        input.sizeBytes,
        input.mimeType,
        metaJson,
        target.ref,
        nowMs,
        expiresAt,
      );

    return {
      status: 'upload_required',
      uploadId,
      putUrl,
      expiresAt,
      requiredHeaders: {
        'content-type': input.mimeType,
        'content-length': String(input.sizeBytes),
      },
    };
  }

  completeUpload(input: UploadCompleteInput): Promise<UploadCompleteResponse> {
    const existingInFlight = this.inFlightByUploadId.get(input.uploadId);
    if (existingInFlight !== undefined) {
      return existingInFlight;
    }

    const promise = this.runCompleteUpload(input).finally(() => {
      this.inFlightByUploadId.delete(input.uploadId);
    });
    this.inFlightByUploadId.set(input.uploadId, promise);
    return promise;
  }

  private async runCompleteUpload(input: UploadCompleteInput): Promise<UploadCompleteResponse> {
    const nowMs = this.now();
    const uploadRow = this.sqlite
      .prepare<[string], UploadSessionRow>(
        'SELECT id, sha256, size_bytes, mime_type, meta_json, storage_profile_id, created_at, expires_at FROM uploads WHERE id = ?',
      )
      .get(input.uploadId);

    if (uploadRow === undefined) {
      throw new UploadHttpError(404, 'NOT_FOUND', 'Upload session not found');
    }

    if (uploadRow.expires_at <= nowMs) {
      await this.cleanupUploadSession(uploadRow);
      throw new UploadHttpError(410, 'UPLOAD_EXPIRED', 'Upload session has expired');
    }

    const sessionStorage = this.storage.forProfile(uploadRow.storage_profile_id);

    const savedMeta = parseSavedMetaJson(uploadRow.meta_json);
    const mergedMeta = mergeInitAndCompleteMeta(savedMeta, extractMetadataFields(input));

    try {
      assertCollectionsExist(this.sqlite, mergedMeta.collectionIds);
    } catch (err) {
      if (err instanceof InvalidCollectionIdsError) {
        throw new UploadHttpError(400, 'VALIDATION_ERROR', err.message, {
          missingCollectionIds: err.missingIds,
        });
      }
      throw err;
    }

    // Serialize staging stream read, SHA-256 verification, magic-byte check, and Sharp decode
    // inside concurrency=1 queue so peak memory stays bounded to a single 25MB buffer on 2C2G VPS.
    let streamed: { readonly buffer: Buffer; readonly sizeBytes: number; readonly sha256: string };
    let signature: NonNullable<ReturnType<typeof detectImageMagicBytes>>;
    let processed: Awaited<ReturnType<typeof processImageBuffer>>;

    const queuedResult = await this.serialQueue.enqueue(async () => {
      let streamResult;
      try {
        streamResult = await sessionStorage.getObjectStream('private', stagingKeyFor(uploadRow.id));
      } catch (err) {
        if (err instanceof StorageNotFoundError) {
          throw new UploadHttpError(
            400,
            'BAD_REQUEST',
            'Uploaded object is missing from staging storage',
          );
        }
        throw err;
      }

      if (
        streamResult.contentLength !== undefined &&
        streamResult.contentLength > MAX_UPLOAD_BYTES
      ) {
        destroyReadableSafely(streamResult.stream);
        await this.cleanupUploadSession(uploadRow);
        throw new UploadHttpError(
          413,
          'PAYLOAD_TOO_LARGE',
          `Upload exceeds maximum size of ${MAX_UPLOAD_BYTES} bytes`,
        );
      }

      let localStreamed: { readonly buffer: Buffer; readonly sizeBytes: number; readonly sha256: string };
      try {
        localStreamed = await readAndHashStreamWithLimit(streamResult.stream, MAX_UPLOAD_BYTES);
      } catch (err) {
        if (err instanceof StoragePayloadTooLargeError) {
          await this.cleanupUploadSession(uploadRow);
          throw new UploadHttpError(
            413,
            'PAYLOAD_TOO_LARGE',
            `Upload exceeds maximum size of ${MAX_UPLOAD_BYTES} bytes`,
          );
        }
        throw err;
      }

      if (localStreamed.sha256 !== uploadRow.sha256) {
        await this.cleanupUploadSession(uploadRow);
        throw new UploadHttpError(
          400,
          'SHA256_MISMATCH',
          'Uploaded content SHA-256 does not match initialized hash',
        );
      }

      const detected = detectImageMagicBytes(localStreamed.buffer);
      if (detected === null || detected.mimeType !== uploadRow.mime_type) {
        await this.cleanupUploadSession(uploadRow);
        throw new UploadHttpError(
          400,
          'UNSUPPORTED_MEDIA_TYPE',
          'Uploaded file content does not match an allowed image format',
        );
      }

      let localProcessed;
      try {
        localProcessed = await processImageBuffer(localStreamed.buffer, detected, {
          limitInputPixels: this.limitInputPixels,
        });
      } catch (err) {
        if (err instanceof ImageProcessingError) {
          await this.cleanupUploadSession(uploadRow);
          throw new UploadHttpError(
            err.httpStatus,
            err.reason === 'PIXEL_LIMIT_EXCEEDED' ? 'VALIDATION_ERROR' : 'UNSUPPORTED_MEDIA_TYPE',
            err.message,
            { reason: err.reason },
          );
        }
        throw err;
      }

      return {
        streamed: localStreamed,
        signature: detected,
        processed: localProcessed,
      };
    });

    streamed = queuedResult.streamed;
    signature = queuedResult.signature;
    processed = queuedResult.processed;

    const completedAt = this.now();
    const mediaId = ulid(completedAt);
    const { yyyy, mm } = formatUtcYearMonth(completedAt);
    const originalKey = `originals/${yyyy}/${mm}/${mediaId}.${signature.extension}`;
    const thumbKey = `thumbs/${yyyy}/${mm}/${mediaId}_640.webp`;
    const displayKey =
      signature.mediaType === 'gif'
        ? `display/${yyyy}/${mm}/${mediaId}.gif`
        : `display/${yyyy}/${mm}/${mediaId}_1920.webp`;

    const writtenPrivateKeys: string[] = [];
    try {
      await sessionStorage.putObject(
        'private',
        originalKey,
        streamed.buffer,
        signature.mimeType,
        PRIVATE_CACHE_CONTROL,
      );
      writtenPrivateKeys.push(originalKey);

      await sessionStorage.putObject(
        'private',
        thumbKey,
        processed.thumbBuffer,
        processed.thumbMimeType,
        PRIVATE_CACHE_CONTROL,
      );
      writtenPrivateKeys.push(thumbKey);

      await sessionStorage.putObject(
        'private',
        displayKey,
        processed.displayBuffer,
        processed.displayMimeType,
        PRIVATE_CACHE_CONTROL,
      );
      writtenPrivateKeys.push(displayKey);
    } catch (err) {
      await sessionStorage.deleteObjects('private', writtenPrivateKeys).catch(() => undefined);
      throw err;
    }

    let persisted: { readonly rowId: string; readonly createdNew: boolean };
    try {
      persisted = this.sqlite.transaction(() => {
        const concurrentExisting = getMediaRowBySha256(this.sqlite, streamed.sha256);
        if (concurrentExisting !== null) {
          const merged = mergeUploadMetadataInTx(
            this.sqlite,
            concurrentExisting,
            mergedMeta,
            completedAt,
          );
          return { rowId: merged.row.id, createdNew: false };
        }

        assertCollectionsExist(this.sqlite, mergedMeta.collectionIds);

        const ocrText = mergedMeta.ocrText ?? '';
        const ocrStatus =
          mergedMeta.ocrStatus ?? (ocrText.trim().length > 0 ? 'done' : 'pending');
        const visibility = mergedMeta.visibility ?? 'private';

        this.sqlite
          .prepare(
            `INSERT INTO media (
              id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
              original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
              dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
              ocr_status, agent_summary, ext_metadata, visibility, storage_profile_id,
              created_at, updated_at, deleted_at
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?, NULL,
              ?, ?, ?, NULL, 0, ?,
              ?, ?, ?, ?, ?, 'upload', ?,
              ?, '', '{}', ?, ?, ?, ?, NULL
            )`,
          )
          .run(
            mediaId,
            streamed.sha256,
            signature.mediaType,
            signature.mimeType,
            streamed.sizeBytes,
            processed.width,
            processed.height,
            originalKey,
            displayKey,
            thumbKey,
            processed.thumbhash,
            processed.dominantColor,
            mergedMeta.title ?? null,
            mergedMeta.note ?? null,
            mergedMeta.sourceUrl ?? null,
            mergedMeta.sourceApp ?? null,
            ocrText,
            ocrStatus,
            visibility,
            uploadRow.storage_profile_id,
            completedAt,
            completedAt,
          );

        attachTagsAndCollectionsInTx(this.sqlite, mediaId, {
          tags: mergedMeta.tags,
          collectionIds: mergedMeta.collectionIds,
          nowMs: completedAt,
        });
        rebuildMediaFts(this.sqlite, mediaId);

        return { rowId: mediaId, createdNew: true };
      })();
    } catch (err) {
      await sessionStorage.deleteObjects('private', writtenPrivateKeys).catch(() => undefined);
      if (err instanceof InvalidCollectionIdsError) {
        throw new UploadHttpError(400, 'VALIDATION_ERROR', err.message, {
          missingCollectionIds: err.missingIds,
        });
      }
      throw err;
    }

    // If a concurrent upload won the unique sha256 race, remove our redundant private derivatives.
    if (!persisted.createdNew) {
      await sessionStorage.deleteObjects('private', writtenPrivateKeys).catch(() => undefined);
    }

    // Remove staging object and upload session ONLY after the DB transaction commits.
    await this.cleanupUploadSession(uploadRow);

    await syncPublicObjects(this.sqlite, this.storage, persisted.rowId);

    const finalRow = getMediaRowById(this.sqlite, persisted.rowId);
    if (finalRow === null) {
      throw new Error(`Committed media row ${persisted.rowId} could not be reloaded`);
    }

    const mediaDto = await buildAdminMediaDTO(this.sqlite, this.storage, finalRow);
    return { media: mediaDto };
  }
}
