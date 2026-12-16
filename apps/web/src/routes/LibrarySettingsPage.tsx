import type { ApiTokenSummary } from '@shizuku/shared';
import { LogOut, Plus, X } from 'kubai-icons-react/line';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { THEME_META } from '../components/ThemeMenu';
import { OwnerPanel } from '../components/settings/OwnerPanel';
import { StoragePanel } from '../components/settings/StoragePanel';
import { CopyButton } from '../components/ui/copy-button';
import { Segmented } from '../components/ui/segmented';
import { Tip } from '../components/ui/tooltip';
import { formatTimestampLabel } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { markAdminUnauthenticated } from '../lib/auth-store';
import { settingsCache } from '../lib/settings-cache';
import { THEME_PREFERENCES, useTheme } from '../lib/theme';
import { copyTextToClipboard } from '../lib/clipboard';
import { useLibraryWorkspace } from '../lib/library-workspace-context';

type CreatableScope = 'read' | 'write';

interface CreatedTokenBanner {
  readonly id: string;
  readonly name: string;
  readonly plainToken: string;
}

export function LibrarySettingsPage() {
  const { metaError, refreshMeta, setHasToolbar, setIsFetching, setUploadScope } =
    useLibraryWorkspace();
  const navigate = useNavigate();
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();

  const [tokens, setTokens] = useState<ApiTokenSummary[]>(settingsCache.tokens ?? []);
  const [tokensError, setTokensError] = useState<string | null>(null);
  const [tokensLoading, setTokensLoading] = useState(settingsCache.tokens === null);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [tokensReloadTick, setTokensReloadTick] = useState(0);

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
    setHasToolbar(false);
    setIsFetching(false);
    setUploadScope({ enabled: false, collectionId: undefined, targetLabel: '图库' });
  }, [setHasToolbar, setIsFetching, setUploadScope]);

  // Whatever the list shows is what the next visit starts from
  useEffect(() => {
    if (!tokensLoading) {
      settingsCache.tokens = tokens;
    }
  }, [tokens, tokensLoading]);

  useEffect(() => {
    const controller = new AbortController();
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
          markAdminUnauthenticated();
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
  }, [navigate, tokensReloadTick]);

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
    <div data-testid="library-settings-page" className="sz-settings">
      {metaError && <ErrorState compact message={metaError} onRetry={refreshMeta} />}

      <h1>设置</h1>

      <StoragePanel />

      <section className="sz-panel" aria-labelledby="tokens-title">
        <header className="sz-panel-head">
          <div>
            <h2 id="tokens-title">API Token</h2>
            <p>手机收图和整理助手都靠它登录。</p>
          </div>
        </header>

        <div className="sz-panel-body">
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
                    <span
                      className="sz-scope"
                      data-scope={
                        revoked ? 'revoked' : token.scopes.includes('write') ? 'write' : 'read'
                      }
                    >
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
          ) : (
            // While the first answer is on its way the line keeps its room, so nothing below jumps
            <p className="sz-panel-empty" aria-hidden={tokensLoading || undefined}>
              {tokensLoading ? '\u00a0' : '还没有 Token。'}
            </p>
          )}

          {createTokenError && (
            <p role="alert" data-testid="create-token-error">
              {createTokenError}
            </p>
          )}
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
              onChange={(next) =>
                setSelectedScopes(next === 'write' ? ['read', 'write'] : ['read'])
              }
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
        </div>
      </section>

      {/* Two small settings share a row on a desk, so the whole page still fits on the first screen */}
      <div className="sz-panel-pair">
        <section className="sz-panel" aria-labelledby="appearance-title" data-testid="appearance-panel">
          <header className="sz-panel-head">
            <h2 id="appearance-title">外观</h2>
          </header>
          <div className="sz-panel-body">
            <Segmented
              label="外观"
              value={themePreference}
              onChange={setThemePreference}
              className="sz-appearance"
              options={THEME_PREFERENCES.map((key) => ({
                value: key,
                testId: `appearance-${key}`,
                label: (
                  <>
                    <Icon icon={THEME_META[key].icon} />
                    {THEME_META[key].label}
                  </>
                ),
              }))}
            />
          </div>
        </section>

        <OwnerPanel />
      </div>

      <section className="sz-panel" aria-labelledby="session-title">
        <header className="sz-panel-head">
          <h2 id="session-title">会话</h2>
        </header>
        <div className="sz-panel-body sz-session">
          {logoutError ? <p role="alert">{logoutError}</p> : <p>这台浏览器已登录</p>}
          <button
            type="button"
            onClick={handleLogout}
            data-testid="settings-logout-btn"
            className="sz-btn"
          >
            <Icon icon={LogOut} />
            退出登录
          </button>
        </div>
      </section>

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
