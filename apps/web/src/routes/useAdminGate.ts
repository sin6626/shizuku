import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';

export interface AdminGateState {
  readonly status: 'checking' | 'authenticated' | 'error';
  readonly errorMessage: string | null;
  readonly retry: () => void;
}

export function useAdminGate(): AdminGateState {
  const navigate = useNavigate();
  const [status, setStatus] = useState<'checking' | 'authenticated' | 'error'>('checking');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => {
    setStatus('checking');
    setErrorMessage(null);
    setAttempt((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('checking');
    setErrorMessage(null);

    apiClient.auth
      .me(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) {
          return;
        }
        if (res.authenticated) {
          setStatus('authenticated');
        } else {
          void navigate('/login', { replace: true });
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          void navigate('/login', { replace: true });
          return;
        }
        setErrorMessage(formatApiErrorMessage(err, '无法校验登录状态，请稍后重试'));
        setStatus('error');
      });

    return () => controller.abort();
  }, [navigate, attempt]);

  return { status, errorMessage, retry };
}
