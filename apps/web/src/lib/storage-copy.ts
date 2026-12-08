import {
  StorageTestResultSchema,
  type StorageCheckId,
  type StorageCheckReason,
  type StorageProfileDTO,
  type StorageTestResult,
} from '@shizuku/shared';

import { ApiClientError, formatApiErrorMessage } from './api';

/** What each connectivity check is called, in the order the server runs them. */
export const STORAGE_CHECK_LABELS: Record<StorageCheckId, string> = {
  endpoint: '地址',
  privateWrite: '写入私有桶',
  privateRead: '读取私有桶',
  publicCopy: '复制到公开桶',
  publicUrl: '公开域名',
  cors: '网页直传',
  cleanup: '清理',
};

export const STORAGE_CHECK_ORDER = Object.keys(STORAGE_CHECK_LABELS) as StorageCheckId[];

export const STORAGE_REASON_COPY: Record<StorageCheckReason, string> = {
  ENDPOINT_INVALID: 'Endpoint 不是合法的 https 地址',
  ENDPOINT_BLOCKED: '这个地址指向本机或内网，不能用作图床',
  DNS_FAILED: '找不到这个域名，检查 Endpoint 有没有拼错',
  CONNECTION_FAILED: '连不上这个地址',
  TLS_FAILED: '证书校验没通过',
  TIMEOUT: '对方太久没回应',
  INVALID_ACCESS_KEY: 'Access Key ID 不对',
  SIGNATURE_MISMATCH: 'Secret Access Key 不对',
  ACCESS_DENIED: '这把钥匙没有这个桶的读写权限',
  BUCKET_NOT_FOUND: '找不到这个桶，检查桶名',
  PUBLIC_URL_UNREACHABLE: '公开域名打不开',
  PUBLIC_URL_DENIED: '公开域名拒绝访问，公开桶需要允许匿名读或绑定公开域名',
  PUBLIC_URL_NOT_FOUND: '公开域名上找不到刚放进公开桶的文件，域名可能没绑到这个桶',
  PUBLIC_URL_MISMATCH: '公开域名返回的不是公开桶里的内容',
  CORS_NOT_ALLOWED: '私有桶没允许本站直传，网页上传会失败（手机上传不受影响）',
  CLEANUP_FAILED: '测试文件没删干净，可以到桶里手动删掉 probe/ 目录',
  UNKNOWN: '没认出来的错误，看服务器日志',
};

export const STORAGE_SOURCE_LABELS: Record<StorageProfileDTO['source'], string> = {
  env: '环境变量',
  custom: '自定义',
};

export function storageKindLabel(profile: Pick<StorageProfileDTO, 'kind' | 'provider'>): string {
  if (profile.kind === 'local-mock') {
    return '本地模拟存储';
  }
  return profile.provider === 'r2' ? 'Cloudflare R2' : 'S3 兼容';
}

/** One line for a finished test: the toast and the line above the checks. */
export function summarizeStorageTest(result: StorageTestResult): string {
  const failed = result.checks.filter((check) => check.status === 'fail').length;
  const warned = result.checks.filter((check) => check.status === 'warn').length;
  if (failed > 0) {
    return `有 ${failed} 项没通过`;
  }
  return warned > 0 ? `连通正常，有 ${warned} 项提醒` : '连通正常';
}

/** A save or switch the server refused after testing carries the test along: show it, not a bare error. */
export function storageTestFromError(err: unknown): StorageTestResult | null {
  if (!(err instanceof ApiClientError) || err.code !== 'STORAGE_TEST_FAILED') {
    return null;
  }
  const parsed = StorageTestResultSchema.safeParse(err.details?.test);
  return parsed.success ? parsed.data : null;
}

const LOCKED_COPY = '这个图床的密钥解不开了，重新填写 Secret Access Key 再试';

const CONFLICT_COPY: Record<string, string> = {
  NAME_TAKEN: '已经有同名的图床了，换个名字',
  LIMIT_REACHED: '自定义图床最多 20 个，先删掉不用的',
  IN_USE: '里面已经有图了，地址、桶和寻址方式不能改',
  ACTIVE: '正在使用的图床不能删，先切到别的图床',
  ENV_READONLY: '内置图床由服务器的 .env 提供，网页里不能改',
  LOCKED: LOCKED_COPY,
};

export const STORAGE_FIELD_LABELS: Record<string, string> = {
  name: '名称',
  endpoint: 'Endpoint',
  region: 'Region',
  accessKeyId: 'Access Key ID',
  secretAccessKey: 'Secret Access Key',
  privateBucket: '私有桶',
  publicBucket: '公开桶',
  publicBaseUrl: '公开域名',
};

/** Plain words for a storage request that did not get through. */
export function describeStorageError(err: unknown, fallback: string): string {
  if (!(err instanceof ApiClientError)) {
    return fallback;
  }
  if (err.code === 'CONFLICT') {
    const reason = typeof err.details?.reason === 'string' ? err.details.reason : '';
    return CONFLICT_COPY[reason] ?? fallback;
  }
  if (err.code === 'VALIDATION_ERROR') {
    if (/Secret Access Key/.test(err.message)) {
      return /decrypt/.test(err.message)
        ? LOCKED_COPY
        : '换了地址或 Access Key ID，需要重新填写 Secret Access Key';
    }
    if (/distinct/.test(err.message)) {
      return '私有桶和公开桶必须是两个不同的桶';
    }
    return '有一项填得不对，检查一下再保存';
  }
  if (err.code === 'NOT_FOUND') {
    return '这个图床已经不在了，刷新页面看看';
  }
  if (err.code === 'STORAGE_TEST_FAILED') {
    return '连通测试没通过，看下面的检查结果';
  }
  return formatApiErrorMessage(err, fallback);
}

/** Why a row cannot be deleted, or null when it can. */
export function storageDeleteBlock(profile: StorageProfileDTO): string | null {
  if (profile.source === 'env') {
    return '内置图床由服务器的 .env 提供，不能删';
  }
  if (profile.isActive) {
    return '正在使用，先切到别的图床';
  }
  if (profile.mediaCount > 0) {
    return `里面还有 ${profile.mediaCount} 张图，不能删`;
  }
  return profile.deletable ? null : '还有上传没完成，稍后再删';
}

const R2_ENDPOINT = /^https:\/\/([a-f0-9]{32})\.r2\.cloudflarestorage\.com\/?$/i;

export function r2Endpoint(accountId: string): string {
  return `https://${accountId.trim().toLowerCase()}.r2.cloudflarestorage.com`;
}

/** The account id inside an R2 endpoint, or null when the endpoint is not one. */
export function r2AccountId(endpoint: string | null): string | null {
  return endpoint ? (R2_ENDPOINT.exec(endpoint)?.[1]?.toLowerCase() ?? null) : null;
}
