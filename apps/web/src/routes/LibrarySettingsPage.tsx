import type { AdminCollectionDTO, ApiTokenSummary } from '@shizuku/shared';
import { Check, Copy, KeyRound, LogOut, Plus, ShieldOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCollectionModal } from '../components/CreateCollectionModal';
import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { LibraryShell } from '../components/LibraryShell';
import { formatTimestampLabel } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { copyTextToClipboard } from '../lib/clipboard';
import { useAdminGate } from './useAdminGate';

type CreatableScope = 'read' | 'write';

interface CreatedTokenBanner {
  readonly id: string;
  readonly name: string;
  readonly plainToken: string;
}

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

  const [createColOpen, setCreateColOpen] = useState(false);

  // Create API token form state
  const [tokenName, setTokenName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<CreatableScope[]>(['read']);
  const [creatingToken, setCreatingToken] = useState(false);
  const [createTokenError, setCreateTokenError] = useState<string | null>(null);
  const [createdBanner, setCreatedBanner] = useState<CreatedTokenBanner | null>(null);
  const [copiedPlainToken, setCopiedPlainToken] = useState(false);
  const [copyTokenError, setCopyTokenError] = useState<string | null>(null);

  // Revoke confirmation dialog state
  const [revokeTarget, setRevokeTarget] = useState<ApiTokenSummary | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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

  const toggleScope = (scope: CreatableScope) => {
    setSelectedScopes((prev) => {
      if (prev.includes(scope)) {
        if (prev.length === 1) {
          return prev;
        }
        return prev.filter((item) => item !== scope);
      }
      return [...prev, scope];
    });
  };

  const handleCreateToken = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = tokenName.trim();
    if (!trimmed || creatingToken || selectedScopes.length === 0) {
      return;
    }
    setCreatingToken(true);
    setCreateTokenError(null);
    setCopyTokenError(null);
    setCopiedPlainToken(false);
    try {
      const res = await apiClient.library.createToken({
        name: trimmed,
        scopes: [...selectedScopes],
      });
      setTokens((prev) => [res.token, ...prev]);
      setCreatedBanner({
        id: res.token.id,
        name: res.token.name,
        plainToken: res.plainToken,
      });
      setTokenName('');
    } catch (err: unknown) {
      setCreateTokenError(formatApiErrorMessage(err, '创建 API Token 失败，请重试'));
    } finally {
      setCreatingToken(false);
    }
  };

  const handleCopyPlainToken = async () => {
    if (!createdBanner) {
      return;
    }
    setCopyTokenError(null);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    try {
      await copyTextToClipboard(createdBanner.plainToken);
      setCopiedPlainToken(true);
      copyTimerRef.current = window.setTimeout(() => setCopiedPlainToken(false), 1800);
    } catch (err: unknown) {
      setCopyTokenError(err instanceof Error ? err.message : '复制失败，请手动选中复制');
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget || revoking) {
      return;
    }
    setRevoking(true);
    setRevokeError(null);
    try {
      const revoked = await apiClient.library.revokeToken(revokeTarget.id);
      setTokens((prev) =>
        prev.map((item) =>
          item.id === revoked.id ? { ...item, revokedAt: revoked.revokedAt } : item,
        ),
      );
      if (createdBanner?.id === revoked.id) {
        setCreatedBanner(null);
      }
      setRevokeTarget(null);
    } catch (err: unknown) {
      setRevokeError(formatApiErrorMessage(err, '吊销 API Token 失败，请重试'));
    } finally {
      setRevoking(false);
    }
  };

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
      <LibraryShell
        collections={collections}
        activeNav="settings"
        headerTitle="设置与 API Token"
        onOpenCreateCollection={() => setCreateColOpen(true)}
      >
        <div className="max-w-[720px] space-y-10">
          {collectionsError && (
            <ErrorState
              compact
              message={collectionsError}
              onRetry={() => setCollectionsReloadTick((prev) => prev + 1)}
            />
          )}

          {/* Create API Token form */}
          <section className="space-y-4">
            <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
              新建 API Token
            </h2>

            <form
              onSubmit={handleCreateToken}
              data-testid="create-token-form"
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <div className="min-w-0 flex-1 space-y-2">
                <label
                  htmlFor="api-token-name"
                  className="block text-[14px] font-medium text-[#6A6A6A]"
                >
                  Token 名称
                </label>
                <input
                  id="api-token-name"
                  type="text"
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder="例如：Raycast 只读检索"
                  maxLength={80}
                  required
                  data-testid="token-name-input"
                  className="h-10 w-full rounded-[8px] bg-[#F5F5F7] px-3 text-[14px] text-[#181818] placeholder:text-[#6A6A6A] focus:bg-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div className="space-y-2">
                <div className="text-[14px] font-medium text-[#6A6A6A]">权限作用域</div>
                <div className="flex items-center gap-2">
                  {(['read', 'write'] as const).map((scope) => {
                    const active = selectedScopes.includes(scope);
                    return (
                      <button
                        key={scope}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleScope(scope)}
                        data-testid={`token-scope-${scope}`}
                        className={`inline-flex h-10 items-center rounded-[8px] px-3 text-[14px] font-medium whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-[rgba(29,78,216,0.12)] text-[#1D4ED8]'
                            : 'bg-[#F5F5F7] text-[#6A6A6A] hover:text-[#181818]'
                        }`}
                      >
                        {scope === 'read' ? 'read · 读取' : 'write · 写入'}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={creatingToken || tokenName.trim().length === 0}
                data-testid="create-token-submit"
                className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium whitespace-nowrap text-[#FFFFFF] hover:bg-[#1E40AF] disabled:opacity-60"
              >
                <Icon icon={Plus} />
                <span>{creatingToken ? '创建中…' : '创建 Token'}</span>
              </button>
            </form>

            {createTokenError && (
              <p role="alert" data-testid="create-token-error" className="text-[14px] text-[#DC2626]">
                {createTokenError}
              </p>
            )}

            {/* One-time plaintext reveal banner (never persisted) */}
            {createdBanner && (
              <div
                role="status"
                data-testid="created-token-banner"
                className="space-y-4 rounded-[16px] bg-[#F6F8FD] p-6 ring-1 ring-[rgba(29,78,216,0.12)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-[14px] font-semibold text-[#181818]">
                      <Icon icon={KeyRound} className="text-[#1D4ED8]" />
                      <span>已创建「{createdBanner.name}」</span>
                    </div>
                    <p className="text-[14px] text-[#6A6A6A]">
                      请立即复制并妥善保存此明文 Token，关闭或刷新页面后将不再显示。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreatedBanner(null)}
                    aria-label="收起明文提示"
                    data-testid="created-token-dismiss"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[#F5F5F7] hover:text-[#181818]"
                  >
                    <Icon icon={X} />
                  </button>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code
                    data-testid="created-token-plain"
                    className="block min-w-0 flex-1 select-all break-all rounded-[8px] bg-[#FFFFFF] px-4 py-2 font-mono text-[14px] leading-6 text-[#181818] ring-1 ring-[rgba(24,24,24,0.08)]"
                  >
                    {createdBanner.plainToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyPlainToken()}
                    data-testid="created-token-copy"
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium whitespace-nowrap text-[#FFFFFF] transition duration-150 hover:bg-[#1E40AF] active:scale-[0.98]"
                  >
                    <Icon icon={copiedPlainToken ? Check : Copy} />
                    <span>{copiedPlainToken ? '已复制' : '复制明文'}</span>
                  </button>
                </div>

                {copyTokenError && (
                  <p role="alert" className="text-[14px] text-[#DC2626]">
                    {copyTokenError}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Existing API Tokens list */}
          <section className="space-y-4 border-t border-[rgba(24,24,24,0.08)] pt-8">
            <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
              已有 API Token
            </h2>

            {tokensError ? (
              <ErrorState
                compact
                message={tokensError}
                onRetry={() => setTokensReloadTick((prev) => prev + 1)}
              />
            ) : tokens.length > 0 ? (
              <ul data-testid="token-list" className="divide-y divide-[rgba(24,24,24,0.08)]">
                {tokens.map((token) => {
                  const revoked = token.revokedAt !== null;
                  return (
                    <li
                      key={token.id}
                      data-testid={`token-row-${token.id}`}
                      data-token-status={revoked ? 'revoked' : 'active'}
                      className="flex flex-col gap-3 py-4 text-[14px] sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-[#181818]">{token.name}</span>
                          <span
                            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12px] font-medium ${
                              revoked
                                ? 'bg-[#F5F5F7] text-[#6A6A6A]'
                                : 'bg-[rgba(29,78,216,0.08)] text-[#1D4ED8]'
                            }`}
                          >
                            {!revoked && <span className="h-2 w-2 rounded-full bg-[#1D4ED8]" />}
                            <span>{revoked ? '已吊销' : '生效中'}</span>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-[#6A6A6A]">
                          <span className="font-mono text-[#181818]">{token.tokenPrefix}…</span>
                          <span>作用域：{token.scopes.join(', ')}</span>
                          <span className="tabular-nums">
                            创建于 {formatTimestampLabel(token.createdAt, '未知')}
                          </span>
                          <span className="tabular-nums">
                            最近使用：{formatTimestampLabel(token.lastUsedAt, '未使用')}
                          </span>
                        </div>
                      </div>

                      {!revoked && (
                        <button
                          type="button"
                          onClick={() => {
                            setRevokeError(null);
                            setRevokeTarget(token);
                          }}
                          data-testid={`revoke-token-btn-${token.id}`}
                          className="inline-flex h-9 shrink-0 items-center justify-center gap-2 self-start rounded-[8px] px-3 text-[14px] font-medium whitespace-nowrap text-[#DC2626] hover:bg-[rgba(220,38,38,0.08)] sm:self-center"
                        >
                          <Icon icon={ShieldOff} />
                          <span>吊销</span>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : !tokensLoading ? (
              <p className="text-[14px] text-[#6A6A6A]">暂无 API Token</p>
            ) : null}
          </section>

          {/* Account session logout */}
          <section className="space-y-3 border-t border-[rgba(24,24,24,0.08)] pt-8">
            {logoutError && (
              <p role="alert" className="text-[14px] text-[#DC2626]">
                {logoutError}
              </p>
            )}
            <button
              type="button"
              onClick={handleLogout}
              data-testid="settings-logout-btn"
              className="inline-flex h-10 items-center gap-2 rounded-[8px] px-4 text-[14px] font-medium text-[#DC2626] hover:bg-[rgba(220,38,38,0.08)]"
            >
              <Icon icon={LogOut} />
              <span>退出登录</span>
            </button>
          </section>
        </div>
      </LibraryShell>

      <CreateCollectionModal
        open={createColOpen}
        onClose={() => setCreateColOpen(false)}
        onCreated={() => setCollectionsReloadTick((prev) => prev + 1)}
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        title={`吊销「${revokeTarget?.name ?? ''}」？`}
        description="吊销后使用该 Token 的所有请求会立即返回 401，且无法恢复。"
        confirmLabel="立即吊销"
        tone="danger"
        busy={revoking}
        errorMessage={revokeError}
        onConfirm={() => void handleConfirmRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
