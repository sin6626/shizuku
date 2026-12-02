import { MAX_UPLOAD_BYTES, type AdminMediaDTO } from '@shizuku/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  isPointerInSafeTriangle,
  isPointInTriangle,
  SUBMENU_CLOSE_DELAY_MS,
  SUBMENU_OPEN_DELAY_MS,
} from '../lib/safe-triangle';
import {
  computeBlobSha256Hex,
  HEIC_UNSUPPORTED_MESSAGE,
  isHeicLikeFile,
  uploadImageFile,
  validateUploadFile,
} from '../lib/upload';

const MINIMAL_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const FAKE_HEIC_FTYP_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
]);

function makeAdminMediaFixture(id: string, sha256: string): AdminMediaDTO {
  return {
    id,
    sha256,
    mediaType: 'image',
    mimeType: 'image/png',
    sizeBytes: MINIMAL_PNG_BYTES.byteLength,
    width: 100,
    height: 100,
    durationMs: null,
    thumbUrl: 'http://127.0.0.1:4190/_mock-s3/private/thumb.webp',
    displayUrl: 'http://127.0.0.1:4190/_mock-s3/private/display.webp',
    thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
    dominantColor: '#1D4ED8',
    title: 'Sample',
    note: null,
    sourceUrl: null,
    sourceApp: 'web',
    ingestSource: 'upload',
    ocrText: '',
    ocrStatus: 'done',
    agentSummary: '',
    extMetadata: {},
    visibility: 'private',
    publicSynced: false,
    tags: [],
    collectionIds: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    deletedAt: null,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('T11 Safe Triangle cascading menu geometry & upload/HEIC pipeline', () => {
  it('evaluates Safe Triangle geometry accurately for left-opening desktop submenus', () => {
    expect(SUBMENU_OPEN_DELAY_MS).toBeGreaterThan(0);
    expect(SUBMENU_CLOSE_DELAY_MS).toBeGreaterThanOrEqual(SUBMENU_OPEN_DELAY_MS);

    expect(
      isPointInTriangle({ x: 2, y: 2 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }),
    ).toBe(true);
    expect(
      isPointInTriangle({ x: 8, y: 8 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }),
    ).toBe(false);

    // Submenu opens to the LEFT of the parent menu: x in [760, 984], y in [100, 340]
    const submenu = { left: 760, right: 984, top: 100, bottom: 340 };
    const anchor = { x: 1120, y: 180 };

    // Cursor moving diagonally left-down across sibling parent item toward submenu stays inside Safe Triangle
    expect(isPointerInSafeTriangle({ x: 1040, y: 220 }, anchor, submenu, 'left')).toBe(true);
    // Cursor inside the submenu itself stays protected
    expect(isPointerInSafeTriangle({ x: 850, y: 240 }, anchor, submenu, 'left')).toBe(true);
    // Cursor moving straight down away from the submenu exits Safe Triangle so sibling activates
    expect(isPointerInSafeTriangle({ x: 1120, y: 260 }, anchor, submenu, 'left')).toBe(false);
  });

  it('detects HEIC/HEIF by extension, MIME, and magic bytes with friendly Android/transcode guidance', async () => {
    expect(isHeicLikeFile({ name: 'IMG_001.HEIC', type: '' })).toBe(true);
    expect(isHeicLikeFile({ name: 'photo.heif', type: 'application/octet-stream' })).toBe(true);
    expect(isHeicLikeFile({ name: 'photo', type: 'image/heic' })).toBe(true);
    expect(isHeicLikeFile({ name: 'photo.png', type: 'image/png' })).toBe(false);

    const extHeic = new File([new Uint8Array([1, 2, 3])], 'IMG_99.heic', { type: '' });
    const extResult = await validateUploadFile(extHeic);
    expect(extResult).toEqual({
      ok: false,
      reason: 'heic_unsupported',
      message: HEIC_UNSUPPORTED_MESSAGE,
    });
    expect(HEIC_UNSUPPORTED_MESSAGE).toContain('Android');
    expect(HEIC_UNSUPPORTED_MESSAGE).toContain('JPG/PNG/WebP');

    const magicHeic = new File([FAKE_HEIC_FTYP_BYTES], 'mystery-image', { type: '' });
    const magicResult = await validateUploadFile(magicHeic);
    expect(magicResult).toEqual({
      ok: false,
      reason: 'heic_unsupported',
      message: HEIC_UNSUPPORTED_MESSAGE,
    });
  });

  it('rejects empty, oversized (>25MB), and unsupported files while accepting valid PNG magic bytes', async () => {
    const emptyFile = new File([], 'empty.png', { type: 'image/png' });
    expect(await validateUploadFile(emptyFile)).toMatchObject({ ok: false, reason: 'empty' });

    const oversized = {
      name: 'huge.png',
      type: 'image/png',
      size: MAX_UPLOAD_BYTES + 1,
      slice: () => new Blob([MINIMAL_PNG_BYTES]),
    } as unknown as File;
    expect(await validateUploadFile(oversized)).toMatchObject({ ok: false, reason: 'too_large' });

    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'doc.pdf', {
      type: 'application/pdf',
    });
    expect(await validateUploadFile(pdf)).toMatchObject({
      ok: false,
      reason: 'unsupported_type',
    });

    const validPng = new File([MINIMAL_PNG_BYTES], 'sample.png', { type: 'image/png' });
    expect(await validateUploadFile(validPng)).toEqual({ ok: true, mimeType: 'image/png' });
  });

  it('computes 64-char SHA-256 and executes init -> presigned PUT -> complete as well as deduplicated short-circuit', async () => {
    const validPng = new File([MINIMAL_PNG_BYTES], 'sample.png', { type: 'image/png' });
    const sha = await computeBlobSha256Hex(validPng);
    expect(sha).toMatch(/^[a-f0-9]{64}$/);

    const media = makeAdminMediaFixture('01JTESTUPLOAD0000000000001', sha);

    // 1. Deduplicated path skips PUT and complete
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'deduplicated', media }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const dedupResult = await uploadImageFile(validPng);
    expect(dedupResult.status).toBe('deduplicated');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 2. Full upload_required -> PUT -> complete path
    fetchSpy.mockReset();
    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'upload_required',
            uploadId: 'up_123',
            putUrl: 'http://127.0.0.1:4190/_mock-s3/private/staging/up_123',
            expiresAt: Math.floor(Date.now() / 1000) + 900,
            requiredHeaders: {
              'content-type': 'image/png',
              'content-length': String(MINIMAL_PNG_BYTES.byteLength),
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ media }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const uploadedResult = await uploadImageFile(validPng);
    expect(uploadedResult.status).toBe('uploaded');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[1]?.[0]).toBe('http://127.0.0.1:4190/_mock-s3/private/staging/up_123');
    expect(fetchSpy.mock.calls[1]?.[1]).toMatchObject({
      method: 'PUT',
      mode: 'cors',
      credentials: 'omit',
      headers: { 'Content-Type': 'image/png' },
    });
  });
});
