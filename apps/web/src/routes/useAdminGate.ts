import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import {
  ensureAdminAuth,
  getAdminAuthSnapshot,
  subscribeAdminAuth,
} from '../lib/auth-store';

export interface AdminGateState {
  readonly status: 'checking' | 'authenticated' | 'error';
  readonly errorMessage: string | null;
  readonly retry: () => void;
}

export function useAdminGate(): AdminGateState {
  const navigate = useNavigate();
  const auth = useSyncExternalStore(
    subscribeAdminAuth,
    getAdminAuthSnapshot,
    getAdminAuthSnapshot,
  );

  const retry = useCallback(() => {
    void ensureAdminAuth(() => apiClient.auth.me(), { force: true });
  }, []);

  useEffect(() => {
    if (auth.status === 'unknown') {
      void ensureAdminAuth(() => apiClient.auth.me());
      return;
    }
    if (auth.status === 'unauthenticated') {
      void navigate('/login', { replace: true });
    }
  }, [auth.status, navigate]);

  if (auth.status === 'authenticated') {
    return { status: 'authenticated', errorMessage: null, retry };
  }
  if (auth.status === 'error') {
    return {
      status: 'error',
      errorMessage: auth.errorMessage ?? formatApiErrorMessage(null, '无法校验登录状态，请稍后重试'),
      retry,
    };
  }
  return { status: 'checking', errorMessage: null, retry };
}
