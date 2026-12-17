import {
  ALLOWED_IMAGE_MIME_TYPE_SET,
  MAX_UPLOAD_BYTES,
  type AdminMediaDTO,
  type AllowedImageMimeType,
  type Visibility,
} from '@shizuku/shared';

import { apiClient, formatApiErrorMessage } from './api';
import { formatFileSize } from './lightbox-math';

export const HEIC_UNSUPPORTED_MESSAGE =
  '当前浏览器暂不支持直接解析 HEIC，建议通过 Android 端一键分享收图（硬件自动转码）或先转为 JPG/PNG/WebP 后上传';

export type UploadItemStage =
  | 'queued'
  | 'hashing'
  | 'uploading'
  | 'completing'
  | 'uploaded'
  | 'deduplicated'
  | 'restored'
  | 'error';

/** Nothing is wrong with the line: this file will never be taken, however often it is sent. */
export class UnsuitableFileError extends Error {}

export interface UploadResult {
  readonly status: 'uploaded' | 'deduplicated' | 'restored';
  readonly media: AdminMediaDTO;
}

export interface FileValidationOutcome {
  readonly ok: true;
  readonly mimeType: AllowedImageMimeType;
}

export interface FileValidationError {
  readonly ok: false;
  readonly reason: 'empty' | 'too_large' | 'heic_unsupported' | 'unsupported_type';
  readonly message: string;
}

export function isHeicLikeFile(file: { readonly name: string; readonly type: string }): boolean {
  const lowerType = file.type.trim().toLowerCase();
  if (
    lowerType === 'image/heic' ||
    lowerType === 'image/heif' ||
    lowerType === 'image/heic-sequence' ||
    lowerType === 'image/heif-sequence'
  ) {
    return true;
  }
  return /\.(heic|heif)$/i.test(file.name.trim());
}

export function inferMimeFromFilename(filename: string): AllowedImageMimeType | null {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lower.endsWith('.png')) {
    return 'image/png';
  }
  if (lower.endsWith('.webp')) {
    return 'image/webp';
  }
  if (lower.endsWith('.gif')) {
    return 'image/gif';
  }
  return null;
}

function sniffMimeFromBytes(bytes: Uint8Array): AllowedImageMimeType | 'heic' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // ISO Base Media File Format `ftyp` box for HEIC/HEIF (`heic`, `heix`, `hevc`, `mif1`, `msf1`)
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/i.test(brand)) {
      return 'heic';
    }
  }
  return null;
}

export async function validateUploadFile(
  file: File,
): Promise<FileValidationOutcome | FileValidationError> {
  if (isHeicLikeFile(file)) {
    return {
      ok: false,
      reason: 'heic_unsupported',
      message: HEIC_UNSUPPORTED_MESSAGE,
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      reason: 'empty',
      message: '文件为空，无法上传',
    };
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      reason: 'too_large',
      message: `文件大小（${formatFileSize(file.size)}）超过 25 MB 上限，无法上传`,
    };
  }

  let sniffed: AllowedImageMimeType | 'heic' | null = null;
  try {
    const headerBuf = await file.slice(0, 16).arrayBuffer();
    sniffed = sniffMimeFromBytes(new Uint8Array(headerBuf));
  } catch {
    sniffed = null;
  }

  if (sniffed === 'heic') {
    return {
      ok: false,
      reason: 'heic_unsupported',
      message: HEIC_UNSUPPORTED_MESSAGE,
    };
  }

  if (sniffed) {
    return { ok: true, mimeType: sniffed };
  }

  const normalizedType = file.type.trim().toLowerCase();
  if (ALLOWED_IMAGE_MIME_TYPE_SET.has(normalizedType)) {
    return { ok: true, mimeType: normalizedType as AllowedImageMimeType };
  }

  const inferred = inferMimeFromFilename(file.name);
  if (inferred) {
    return { ok: true, mimeType: inferred };
  }

  return {
    ok: false,
    reason: 'unsupported_type',
    message: '仅支持 JPG、PNG、WebP 与 GIF 图片格式',
  };
}

export async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle?.digest) {
    throw new Error('当前浏览器上下文不支持 SHA-256 哈希计算');
  }
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/** Names cameras, phones, chat apps and the clipboard make up; none of them says what the picture is. */
const MADE_UP_NAMES = [
  /^(image|unnamed|untitled|download|未命名|下载|无标题)[\s_\-\d().]*$/i,
  // After the device prefix only numbers, separators and the suffixes devices add (IMG-…-WA0001, PXL_….MP)
  /^(img|dsc[nf]?|pxl|mvimg|pict?|vid|wp|photo|mmexport|wechatimg)[\s_-]?\d[\d\s_\-().:]*(?:[_.-](?:wa|mp|hdr|edited?)\d*[\d\s_\-().:]*)*$/i,
  // A screenshot keeps nothing a person typed after it worth a title (Android appends the app: Screenshot_…_Chrome)
  /^(screen\s?shot|screen\s?recording|snapshot|pasted[\s_-]?image|snipaste|weixin image|微信图片|qq图片|屏幕截图|屏幕快照|截屏|截图)(?=$|[^\p{L}])/iu,
  // Only numbers: a timestamp or a counter. A real title like "1984" is lost too, which is the lesser harm
  /^[\d\s_\-.:()]+$/,
  /^(?=.*\d)(?=.*[a-z])[a-z\d]{16,}$/i,
  /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i,
];

/** The file name as a title, unless it is one of the names devices make up. */
export function titleFromFileName(filename: string): string | null {
  const cleaned = filename.trim().replace(/\.[^.]+$/, '').trim();
  if (!cleaned || MADE_UP_NAMES.some((pattern) => pattern.test(cleaned))) {
    return null;
  }
  return cleaned.slice(0, 180);
}

export interface UploadFileOptions {
  readonly collectionIds?: readonly string[];
  readonly visibility?: Visibility;
  readonly signal?: AbortSignal;
  readonly onStageChange?: (stage: UploadItemStage) => void;
}

/**
 * Full browser-side upload loop:
 * validate (size / HEIC / MIME) -> SHA-256 -> uploads/init -> direct R2/Mock Presigned PUT -> uploads/complete.
 */
export async function uploadImageFile(
  file: File,
  options: UploadFileOptions = {},
): Promise<UploadResult> {
  const validation = await validateUploadFile(file);
  if (!validation.ok) {
    throw new UnsuitableFileError(validation.message);
  }

  options.onStageChange?.('hashing');
  const sha256 = await computeBlobSha256Hex(file);

  const title = titleFromFileName(file.name);
  const initPayload = {
    sha256,
    mimeType: validation.mimeType,
    sizeBytes: file.size,
    visibility: options.visibility ?? ('private' as const),
    sourceApp: 'web',
    ...(title ? { title } : {}),
    ...(options.collectionIds && options.collectionIds.length > 0
      ? { collectionIds: [...options.collectionIds] }
      : {}),
  };

  let initRes;
  try {
    initRes = await apiClient.library.uploadsInit(initPayload, options.signal);
  } catch (err: unknown) {
    throw new Error(formatApiErrorMessage(err, '初始化上传失败，请稍后重试'));
  }

  if (initRes.status === 'deduplicated') {
    return { status: 'deduplicated', media: initRes.media };
  }
  if (initRes.status === 'restored') {
    return { status: 'restored', media: initRes.media };
  }

  options.onStageChange?.('uploading');
  let putResponse: Response;
  try {
    putResponse = await fetch(initRes.putUrl, {
      method: 'PUT',
      mode: 'cors',
      credentials: 'omit',
      headers: {
        'Content-Type': initRes.requiredHeaders['content-type'],
      },
      body: file,
      signal: options.signal,
    });
  } catch (err: unknown) {
    throw new Error('对象存储直传失败，请检查网络连接或存储桶 CORS 配置', { cause: err });
  }

  if (!putResponse.ok) {
    if (putResponse.status === 413) {
      throw new UnsuitableFileError('文件大小超过 25 MB 上限，上传已被拒绝');
    }
    throw new Error(`对象存储直传失败（HTTP ${putResponse.status}）`);
  }

  options.onStageChange?.('completing');
  try {
    const completeRes = await apiClient.library.uploadsComplete(
      { uploadId: initRes.uploadId },
      options.signal,
    );
    return { status: 'uploaded', media: completeRes.media };
  } catch (err: unknown) {
    throw new Error(formatApiErrorMessage(err, '图片入库处理失败，请稍后重试'));
  }
}

export function extractClipboardImageFiles(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) {
    return [];
  }
  const files: File[] = [];
  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i]!;
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file && (file.type.startsWith('image/') || isHeicLikeFile(file))) {
          files.push(file);
        }
      }
    }
  }
  if (files.length === 0 && clipboardData.files) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i]!;
      if (file.type.startsWith('image/') || isHeicLikeFile(file)) {
        files.push(file);
      }
    }
  }
  return files;
}
