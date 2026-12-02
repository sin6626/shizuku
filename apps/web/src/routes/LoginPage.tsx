import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { BrandMark } from '../components/BrandMark';
import { ErrorState } from '../components/ErrorState';
import { apiClient, formatApiErrorMessage, formatLoginErrorMessage } from '../lib/api';

export function LoginPage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sessionCheckError, setSessionCheckError] = useState<string | null>(null);
  const [sessionCheckTick, setSessionCheckTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setSessionCheckError(null);
    apiClient.auth
      .me(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted && res.authenticated) {
          void navigate('/library', { replace: true });
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setSessionCheckError(formatApiErrorMessage(err, '无法检查当前登录状态，请稍后重试'));
        }
      });
    return () => controller.abort();
  }, [navigate, sessionCheckTick]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await apiClient.auth.login(password);
      void navigate('/library', { replace: true });
    } catch (err: unknown) {
      setErrorMessage(formatLoginErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="login-page"
      className="flex min-h-screen w-full items-center justify-center bg-[#FFFFFF] px-6 py-12 text-[#181818]"
    >
      <div className="w-full max-w-[340px] space-y-8">
        <div className="flex justify-center">
          <BrandMark to="" size="md" />
        </div>

        {sessionCheckError && (
          <ErrorState
            compact
            message={sessionCheckError}
            onRetry={() => setSessionCheckTick((prev) => prev + 1)}
          />
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-password" className="sr-only">
              管理口令
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="管理口令"
              required
              className="h-12 w-full rounded-[8px] border border-[rgba(24,24,24,0.12)] bg-[#FFFFFF] px-4 text-[14px] text-[#181818] placeholder:text-[#6A6A6A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          {errorMessage && (
            <p role="alert" className="text-[14px] text-[#DC2626]">
              {errorMessage}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            data-testid="login-submit-btn"
            className="inline-flex h-12 w-full items-center justify-center rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {submitting ? '验证中…' : '进入私人图库'}
          </button>
        </form>

        <div className="text-center">
          <Link to="/" className="text-[14px] text-[#6A6A6A] hover:text-[#1D4ED8]">
            返回公开图墙
          </Link>
        </div>
      </div>
    </div>
  );
}
