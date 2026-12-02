import { MAX_SHARP_INPUT_PIXELS } from '@shizuku/shared';
import sharp from 'sharp';
import { rgbaToThumbHash } from 'thumbhash';

import type { DetectedImageSignature } from './magic-bytes.js';

// Restrict libvips parallelism & memory cache globally for low-memory 2C2G VPS deployments.
sharp.concurrency(1);
sharp.cache({ memory: 32, files: 10, items: 32 });

export type ImageProcessingErrorReason = 'PIXEL_LIMIT_EXCEEDED' | 'INVALID_IMAGE_DATA';

export class ImageProcessingError extends Error {
  readonly reason: ImageProcessingErrorReason;
  readonly httpStatus: 400 | 422;

  constructor(reason: ImageProcessingErrorReason, httpStatus: 400 | 422, message: string) {
    super(message);
    this.name = 'ImageProcessingError';
    this.reason = reason;
    this.httpStatus = httpStatus;
  }
}

export interface ProcessedImageResult {
  readonly width: number;
  readonly height: number;
  readonly thumbBuffer: Buffer;
  readonly thumbMimeType: 'image/webp';
  readonly displayBuffer: Buffer;
  readonly displayMimeType: 'image/webp' | 'image/gif';
  readonly thumbhash: string;
  readonly dominantColor: string;
}

export interface ProcessImageOptions {
  readonly limitInputPixels?: number;
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

function isPixelLimitError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return /pixel limit|too large|exceeds.*pixel/i.test(err.message);
}

function isOrientationSwappingDimensions(orientation: number | undefined): boolean {
  return orientation === 5 || orientation === 6 || orientation === 7 || orientation === 8;
}

async function computeThumbHashAndColor(thumbBuffer: Buffer): Promise<{
  readonly thumbhash: string;
  readonly dominantColor: string;
}> {
  const [rgbaResult, stats] = await Promise.all([
    sharp(thumbBuffer)
      .resize({ width: 100, height: 100, fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true }),
    sharp(thumbBuffer).stats(),
  ]);

  const hashBytes = rgbaToThumbHash(rgbaResult.info.width, rgbaResult.info.height, rgbaResult.data);
  const thumbhash = Buffer.from(hashBytes).toString('base64');
  const dominantColor = rgbToHex(stats.dominant.r, stats.dominant.g, stats.dominant.b);

  return { thumbhash, dominantColor };
}

/**
 * Processes an image buffer into 640w WebP thumbnail, <=1920w WebP (or raw GIF) display copy,
 * base64 ThumbHash, and dominant #RRGGBB color while enforcing pixel-bomb limits and EXIF rotation.
 */
export async function processImageBuffer(
  inputBuffer: Buffer,
  signature: DetectedImageSignature,
  options: ProcessImageOptions = {},
): Promise<ProcessedImageResult> {
  const limitInputPixels = options.limitInputPixels ?? MAX_SHARP_INPUT_PIXELS;

  try {
    if (signature.mediaType === 'gif') {
      const gifMeta = await sharp(inputBuffer, {
        animated: false,
        page: 0,
        limitInputPixels,
      }).metadata();

      const width = gifMeta.width ?? 0;
      const height = gifMeta.pageHeight ?? gifMeta.height ?? 0;
      if (width <= 0 || height <= 0) {
        throw new ImageProcessingError('INVALID_IMAGE_DATA', 400, 'Unable to read GIF dimensions');
      }
      if (width * height > limitInputPixels) {
        throw new ImageProcessingError(
          'PIXEL_LIMIT_EXCEEDED',
          422,
          `GIF dimensions (${width}x${height}) exceed pixel limit of ${limitInputPixels}`,
        );
      }

      const thumbBuffer = await sharp(inputBuffer, {
        animated: false,
        page: 0,
        limitInputPixels,
      })
        .resize({ width: 640, withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();

      const { thumbhash, dominantColor } = await computeThumbHashAndColor(thumbBuffer);

      return {
        width,
        height,
        thumbBuffer,
        thumbMimeType: 'image/webp',
        displayBuffer: inputBuffer,
        displayMimeType: 'image/gif',
        thumbhash,
        dominantColor,
      };
    }

    // Static images: inspect metadata, enforce pixel limit, auto-rotate EXIF, and strip metadata.
    const meta = await sharp(inputBuffer, { limitInputPixels }).metadata();
    const rawWidth = meta.width ?? 0;
    const rawHeight = meta.height ?? 0;
    if (rawWidth <= 0 || rawHeight <= 0) {
      throw new ImageProcessingError('INVALID_IMAGE_DATA', 400, 'Unable to read image dimensions');
    }
    if (rawWidth * rawHeight > limitInputPixels) {
      throw new ImageProcessingError(
        'PIXEL_LIMIT_EXCEEDED',
        422,
        `Image dimensions (${rawWidth}x${rawHeight}) exceed pixel limit of ${limitInputPixels}`,
      );
    }

    const swapped = isOrientationSwappingDimensions(meta.orientation);
    const width = swapped ? rawHeight : rawWidth;
    const height = swapped ? rawWidth : rawHeight;

    const thumbBuffer = await sharp(inputBuffer, { limitInputPixels })
      .rotate()
      .resize({ width: 640, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();

    const displayBuffer = await sharp(inputBuffer, { limitInputPixels })
      .rotate()
      .resize({ width: 1920, withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer();

    const { thumbhash, dominantColor } = await computeThumbHashAndColor(thumbBuffer);

    return {
      width,
      height,
      thumbBuffer,
      thumbMimeType: 'image/webp',
      displayBuffer,
      displayMimeType: 'image/webp',
      thumbhash,
      dominantColor,
    };
  } catch (err) {
    if (err instanceof ImageProcessingError) {
      throw err;
    }
    if (isPixelLimitError(err)) {
      throw new ImageProcessingError(
        'PIXEL_LIMIT_EXCEEDED',
        422,
        `Input image exceeds maximum pixel limit of ${limitInputPixels}`,
      );
    }
    throw new ImageProcessingError(
      'INVALID_IMAGE_DATA',
      400,
      err instanceof Error ? `Failed to decode image: ${err.message}` : 'Failed to decode image',
    );
  }
}
