import type { AdminCollectionDTO, ApiTokenSummary } from '@shizuku/shared';
import { LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { LibraryShell } from '../components/LibraryShell';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { useAdminGate } from './useAdminGate';

export function LibrarySettingsPage() {
  const gate = useAdminGate();
  const navigate = useNavigate();
  const [collections, setCollections] = useState<AdminCollectionDTO[]>([]);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<ApiTokenSummary[]>([]);
  const [tokensError, setTokensError] = useState<string | null>(null);
  const [tokensLoading, setTokensLoading] = useState(true);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [tokensReloadTick, setTokensReloadTick] = useState(0);

  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const controller = new AbortController();
    setCollectionsError(null);
    apiClient.library
      .collections(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCollections(res.items);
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
        setCollectionsError(formatApiErrorMessage(err, '合集清单加载失败，请重试'));
      });
    return () => controller.abort();
  }, [gate.status, navigate, collectionsReloadTick]);

  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const controller = new AbortController();
    setTokensLoading(true);
    setTokensError(null);
    apiClient.library
      .tokens(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setTokens(res.items);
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
        setTokensError(formatApiErrorMessage(err, 'API Token 列表加载失败，请稍后重试'));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setTokensLoading(false);
        }
      });
    return () => controller.abort();
  }, [gate.status, navigate, tokensReloadTick]);

  if (gate.status === 'checking') {
    return <div className="min-h-screen w-full bg-[#FFFFFF]" />;
  }

  if (gate.status === 'error') {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-[#FFFFFF]">
        <ErrorState
          message={gate.errorMessage ?? '无法校验登录状态，请稍后重试'}
          onRetry={gate.retry}
        />
      </div>
    );
  }

  const handleLogout = async () => {
    setLogoutError(null);
    try {
      await apiClient.auth.logout();
      void navigate('/login', { replace: true });
    } catch (err: unknown) {
      setLogoutError(formatApiErrorMessage(err, '退出登录失败，请重试'));
    }
  };

  return (
    <div data-testid="library-settings-page">
      <LibraryShell collections={collections} activeNav="settings" headerTitle="设置与 API Token">
        <div className="max-w-[680px] space-y-10">
          {collectionsError && (
            <ErrorState
              compact
              message={collectionsError}
              onRetry={() => setCollectionsReloadTick((prev) => prev + 1)}
            />
          )}

          <section className="space-y-4">
            <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
              API Token
            </h2>

            {tokensError ? (
              <ErrorState
                compact
                message={tokensError}
                onRetry={() => setTokensReloadTick((prev) => prev + 1)}
              />
            ) : tokens.length > 0 ? (
              <ul className="divide-y divide-[rgba(24,24,24,0.08)]">
                {tokens.map((token) => (
                  <li
                    key={token.id}
                    className="flex items-center justify-between gap-4 py-4 text-[14px]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#181818]">{token.name}</div>
                      <div className="mt-1 font-mono text-[13px] text-[#6A6A6A]">
                        {token.tokenPrefix} · {token.scopes.join(', ')}
                      </div>
                    </div>
                    <span className="shrink-0 text-[13px] text-[#6A6A6A]">
                      {token.revokedAt ? '已吊销' : '生效中'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : !tokensLoading ? (
              <p className="text-[14px] text-[#6A6A6A]">暂无 API Token</p>
            ) : null}
          </section>

          <section className="space-y-3 border-t border-[rgba(24,24,24,0.08)] pt-8">
            {logoutError && (
              <p role="alert" className="text-[14px] text-[#DC2626]">
                {logoutError}
              </p>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex h-10 items-center gap-2 rounded-[8px] px-4 text-[14px] font-medium text-[#DC2626] hover:bg-[rgba(220,38,38,0.08)]"
            >
              <Icon icon={LogOut} />
              <span>退出登录</span>
            </button>
          </section>
        </div>
      </LibraryShell>
    </div>
  );
}
