import { describe, expect, it } from 'vitest';

import {
  AdminMediaDTOSchema,
  PRIVATE_MEDIA_FORBIDDEN_KEYS,
  PublicMediaDTOSchema,
  toPublicMediaDTO,
} from '../index.js';

const SAMPLE_SHA256 = 'a'.repeat(64);

function makeSampleAdminMedia() {
  return AdminMediaDTOSchema.parse({
    id: '01JFA1B2C3D4E5F6G7H8J9K0LM',
    sha256: SAMPLE_SHA256,
    mediaType: 'image',
    mimeType: 'image/webp',
    sizeBytes: 482_190,
    width: 1920,
    height: 1080,
    durationMs: null,
    thumbUrl: 'https://cdn.example.com/thumbs/2026/12/01JFA_640.webp',
    displayUrl: 'https://cdn.example.com/display/2026/12/01JFA_1920.webp',
    originalUrl: 'https://private.example.com/originals/2026/12/01JFA.png?sig=secret',
    thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
    dominantColor: '#1D4ED8',
    title: 'Cobalt Sky Illustration',
    note: 'TOP_SECRET_PRIVATE_NOTE_DO_NOT_LEAK',
    sourceUrl: 'https://example.com/post/12345',
    sourceApp: 'com.example.shareapp',
    ingestSource: 'upload',
    ocrText: 'TOP_SECRET_OCR_TEXT_DO_NOT_LEAK',
    ocrStatus: 'done',
    agentSummary: 'TOP_SECRET_AGENT_SUMMARY_DO_NOT_LEAK',
    extMetadata: { privateTag: 'internal-only' },
    visibility: 'private',
    publicSynced: false,
    tags: ['illustration', 'blue'],
    collectionIds: ['col_01'],
    createdAt: 1_764_691_200_000,
    updatedAt: 1_764_691_250_000,
    deletedAt: null,
  });
}

describe('PublicMediaDTO isolation and projection', () => {
  it('strips all private fields and preserves sizeBytes and whitelisted public fields', () => {
    const adminMedia = makeSampleAdminMedia();
    const recordWithExtraPrivateFields = {
      ...adminMedia,
      originalKey: 'originals/2026/12/01JFA.png',
      original_key: 'originals/2026/12/01JFA.png',
      ocr_text: 'SNAKE_CASE_SECRET_OCR',
      deleted_at: 1_764_691_300_000,
      unexpectedSecret: 'SHOULD_NEVER_APPEAR',
    };

    const publicDto = toPublicMediaDTO(recordWithExtraPrivateFields);

    expect(publicDto).toEqual({
      id: adminMedia.id,
      mediaType: 'image',
      mimeType: 'image/webp',
      sizeBytes: 482_190,
      width: 1920,
      height: 1080,
      durationMs: null,
      thumbUrl: adminMedia.thumbUrl,
      displayUrl: adminMedia.displayUrl,
      thumbhash: adminMedia.thumbhash,
      dominantColor: '#1D4ED8',
      title: 'Cobalt Sky Illustration',
      sourceUrl: 'https://example.com/post/12345',
      tags: ['illustration', 'blue'],
      createdAt: adminMedia.createdAt,
    });

    for (const forbiddenKey of PRIVATE_MEDIA_FORBIDDEN_KEYS) {
      expect(forbiddenKey in publicDto).toBe(false);
    }
    expect('unexpectedSecret' in publicDto).toBe(false);

    const serialized = JSON.stringify(publicDto);
    expect(serialized).not.toContain('TOP_SECRET_PRIVATE_NOTE_DO_NOT_LEAK');
    expect(serialized).not.toContain('TOP_SECRET_OCR_TEXT_DO_NOT_LEAK');
    expect(serialized).not.toContain('TOP_SECRET_AGENT_SUMMARY_DO_NOT_LEAK');
    expect(serialized).not.toContain('SNAKE_CASE_SECRET_OCR');
    expect(serialized).not.toContain('originals/2026/12/01JFA.png');
    expect(serialized).not.toContain('sig=secret');
  });

  it('defensively copies the tags array during projection', () => {
    const adminMedia = makeSampleAdminMedia();
    const publicDto = toPublicMediaDTO(adminMedia);

    adminMedia.tags.push('mutated');
    expect(publicDto.tags).toEqual(['illustration', 'blue']);
  });

  it('fails closed when PublicMediaDTOSchema receives any private field directly', () => {
    const validPublic = toPublicMediaDTO(makeSampleAdminMedia());

    const leakedVariants = [
      { ...validPublic, note: 'private remark' },
      { ...validPublic, ocrText: 'private ocr' },
      { ...validPublic, ocrStatus: 'done' },
      { ...validPublic, agentSummary: 'private summary' },
      { ...validPublic, originalKey: 'originals/2026/12/x.png' },
      { ...validPublic, visibility: 'public' },
      { ...validPublic, deletedAt: null },
    ];

    for (const leaked of leakedVariants) {
      expect(PublicMediaDTOSchema.safeParse(leaked).success).toBe(false);
    }
  });

  it('accepts root-relative media URLs and rejects unsafe protocols or invalid dimensions', () => {
    const validPublic = toPublicMediaDTO(makeSampleAdminMedia());

    expect(
      PublicMediaDTOSchema.safeParse({
        ...validPublic,
        thumbUrl: '/_mock-s3/public/thumbs/2026/12/a_640.webp',
        displayUrl: '/_mock-s3/public/display/2026/12/a_1920.webp',
      }).success,
    ).toBe(true);

    expect(
      PublicMediaDTOSchema.safeParse({
        ...validPublic,
        sourceUrl: 'javascript:alert(1)',
      }).success,
    ).toBe(false);

    expect(
      PublicMediaDTOSchema.safeParse({
        ...validPublic,
        sizeBytes: -1,
      }).success,
    ).toBe(false);

    expect(
      PublicMediaDTOSchema.safeParse({
        ...validPublic,
        width: 0,
      }).success,
    ).toBe(false);

    expect(
      PublicMediaDTOSchema.safeParse({
        ...validPublic,
        dominantColor: 'blue',
      }).success,
    ).toBe(false);
  });
});
