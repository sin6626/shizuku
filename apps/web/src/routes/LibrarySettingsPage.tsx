import type { AdminCollectionDTO, ApiTokenSummary } from '@shizuku/shared';
import { KeyRound, LogOut, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCollectionModal } from '../components/CreateCollectionModal';
import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { LibraryShell } from '../components/LibraryShell';
import { StoragePanel } from '../components/settings/StoragePanel';
import { CopyButton } from '../components/ui/copy-button';
import { Segmented } from '../components/ui/segmented';
import { Tip } from '../components/ui/tooltip';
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
  const [discardOpen, setDiscardOpen] = useState(false);

  // Revoke confirmation dialog state
  const [revokeTarget, setRevokeTarget] = useState<ApiTokenSummary | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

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
    return <div className="min-h-screen" />;
  }

  if (gate.status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <ErrorState
          message={gate.errorMessage ?? '无法校验登录状态，请稍后重试'}
          onRetry={gate.retry}
        />
      </div>
    );
  }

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
    try {
      await copyTextToClipboard(createdBanner.plainToken);
      setCopiedPlainToken(true);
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

  const scopeText = (scopes: readonly string[]) =>
    !scopes.includes('write') ? '只读' : scopes.includes('read') ? '读写' : '只写';
  const writable = selectedScopes.includes('write');

  return (
    <div data-testid="library-settings-page">
      <LibraryShell
        collections={collections}
        activeNav="settings"
        onOpenCreateCollection={() => setCreateColOpen(true)}
      >
        <div className="sz-settings">
          {collectionsError && (
            <ErrorState
              compact
              message={collectionsError}
              onRetry={() => setCollectionsReloadTick((prev) => prev + 1)}
            />
          )}

          <h1>设置</h1>

          <StoragePanel />

          <section className="sz-panel" aria-labelledby="tokens-title">
            <header className="sz-panel-head">
              <span className="sz-panel-icon" aria-hidden="true">
                <Icon icon={KeyRound} />
              </span>
              <div>
                <h2 id="tokens-title">API Token</h2>
                <p>手机收图和整理助手都靠它登录。</p>
              </div>
            </header>

            {createdBanner && (
              <div role="status" data-testid="created-token-banner" className="sz-fresh">
                <div>
                  <p>
                    「{createdBanner.name}」只显示这一次
                    {copyTokenError && <span role="alert">，{copyTokenError}</span>}
                  </p>
                  <code data-testid="created-token-plain" onCopy={() => setCopiedPlainToken(true)}>
                    {createdBanner.plainToken}
                  </code>
                </div>
                <CopyButton
                  copied={copiedPlainToken}
                  onCopy={() => void handleCopyPlainToken()}
                  testId="created-token-copy"
                />
                <Tip label="收起">
                  <button
                    type="button"
                    onClick={() => (copiedPlainToken ? setCreatedBanner(null) : setDiscardOpen(true))}
                    aria-label="收起"
                    data-testid="created-token-dismiss"
                    className="sz-icon-btn"
                  >
                    <Icon icon={X} />
                  </button>
                </Tip>
              </div>
            )}

            {tokensError ? (
              <ErrorState
                compact
                message={tokensError}
                onRetry={() => setTokensReloadTick((prev) => prev + 1)}
              />
            ) : tokens.length > 0 ? (
              <ul data-testid="token-list" className="sz-token-list">
                {tokens.map((token) => {
                  const revoked = token.revokedAt !== null;
                  return (
                    <li
                      key={token.id}
                      data-testid={`token-row-${token.id}`}
                      data-token-status={revoked ? 'revoked' : 'active'}
                    >
                      <b>{token.name}</b>
                      <code>{token.tokenPrefix}…</code>
                      <span className="sz-scope" data-scope={revoked ? 'revoked' : token.scopes.includes('write') ? 'write' : 'read'}>
                        {revoked ? '已吊销' : scopeText(token.scopes)}
                      </span>
                      <time className="tabular-nums">
                        {formatTimestampLabel(token.lastUsedAt, '还没用过')}
                      </time>
                      {revoked ? (
                        <span />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setRevokeError(null);
                            setRevokeTarget(token);
                          }}
                          data-testid={`revoke-token-btn-${token.id}`}
                          data-tone="danger"
                          className="sz-btn"
                        >
                          吊销
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : !tokensLoading ? (
              <p className="sz-panel-empty">还没有 Token。</p>
            ) : null}

            <form onSubmit={handleCreateToken} data-testid="create-token-form" className="sz-token-form">
              <input
                type="text"
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder="新 Token 的名称，比如「我的手机」"
                aria-label="Token 名称"
                maxLength={80}
                required
                data-testid="token-name-input"
                className="sz-field"
              />
              <Segmented
                label="权限"
                value={writable ? 'write' : 'read'}
                onChange={(next) => setSelectedScopes(next === 'write' ? ['read', 'write'] : ['read'])}
                options={[
                  { value: 'read', label: '只读', testId: 'token-scope-read' },
                  { value: 'write', label: '读写', testId: 'token-scope-write' },
                ]}
              />
              <button
                type="submit"
                disabled={creatingToken || tokenName.trim().length === 0}
                data-testid="create-token-submit"
                data-tone="primary"
                className="sz-btn"
              >
                <Icon icon={Plus} />
                {creatingToken ? '创建中…' : '新建'}
              </button>
            </form>
            {createTokenError && (
              <p role="alert" data-testid="create-token-error">
                {createTokenError}
              </p>
            )}
          </section>

          <section className="sz-panel sz-session" aria-label="会话">
            <div>
              <h2>会话</h2>
              {logoutError ? <p role="alert">{logoutError}</p> : <p>这台浏览器已登录</p>}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              data-testid="settings-logout-btn"
              className="sz-btn"
            >
              <Icon icon={LogOut} />
              退出登录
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
        open={discardOpen}
        title="还没复制，确定关掉吗？"
        description="这串 Token 只显示这一次，关掉就找不回来了，只能吊销后重新建一个。"
        confirmLabel="仍然关掉"
        cancelLabel="回去复制"
        tone="danger"
        onConfirm={() => {
          setDiscardOpen(false);
          setCreatedBanner(null);
        }}
        onCancel={() => setDiscardOpen(false)}
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        title={`吊销「${revokeTarget?.name ?? ''}」？`}
        description="用它登录的设备和脚本会立刻失效，无法恢复。"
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
