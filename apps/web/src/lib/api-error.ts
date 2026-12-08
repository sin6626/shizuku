import type { ApiErrorCode } from '@shizuku/shared';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: ApiErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE',
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function formatApiErrorMessage(err: unknown, fallback = '加载失败，请稍后重试'): string {
  if (err instanceof ApiClientError) {
    if (err.status === 0 || err.code === 'NETWORK_ERROR') {
      return '网络连接失败，请检查服务是否可用后重试';
    }
    if (err.status === 401) {
      return '登录状态已失效，请重新登录';
    }
    if (err.status === 403) {
      return '没有权限执行此操作';
    }
    if (err.status === 413) {
      return '请求内容超出大小限制';
    }
    if (err.status === 429) {
      return '请求过于频繁，请稍后再试';
    }
    if (err.status >= 500) {
      return '服务端响应异常，请稍后重试';
    }
    if (err.code === 'INVALID_RESPONSE') {
      return '服务端返回数据格式异常，请稍后重试';
    }
    return err.message || fallback;
  }
  return fallback;
}
