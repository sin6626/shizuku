import { OWNER_NAME_MAX_LENGTH, type AdminOwnerResponse } from '@shizuku/shared';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { ApiClientError, apiClient, formatApiErrorMessage } from '../../lib/api';
import { markAdminUnauthenticated } from '../../lib/auth-store';
import { settingsCache } from '../../lib/settings-cache';
import { ErrorState } from '../ErrorState';
import { notify } from '../ui/toaster';
import { Tip } from '../ui/tooltip';

const PROVIDER_LABELS = { github: 'GitHub', google: 'Google' } as const;

/**
 * The face and name on the public top bar. Both come from the last GitHub / Google sign-in;
 * the name can be written over here, and cleared to follow the sign-in again.
 */
export function OwnerPanel() {
  const navigate = useNavigate();
  const [owner, setOwner] = useState<AdminOwnerResponse | null>(settingsCache.owner);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  /** What is typed; null until the field is touched, so a fresh answer can still fill it. */
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    apiClient.library
      .owner(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          settingsCache.owner = res;
          setOwner(res);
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
        setLoadError(formatApiErrorMessage(err, '署名加载失败，请稍后重试'));
      });
    return () => controller.abort();
  }, [navigate, reloadTick]);

  const saved = owner?.customName ?? '';
  const value = draft ?? saved;
  const trimmed = value.trim();

  const save = async (customName: string | null) => {
    if (saving) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await apiClient.library.updateOwner({ customName });
      settingsCache.owner = res;
      setOwner(res);
      setDraft(null);
      notify({ kind: 'done', message: customName === null ? '已改回登录名' : '已保存' });
    } catch (err: unknown) {
      setSaveError(formatApiErrorMessage(err, '保存失败，请重试'));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    // An emptied field means the same as going back to the sign-in name
    void save(trimmed.length > 0 ? trimmed : null);
  };

  return (
    <section className="sz-panel" aria-labelledby="owner-title" data-testid="owner-panel">
      <header className="sz-panel-head">
        <h2 id="owner-title">公开页署名</h2>
        <p>没有公开合集时写在公开页顶栏</p>
      </header>

      <div className="sz-panel-body">
        {loadError ? (
          <ErrorState compact message={loadError} onRetry={() => setReloadTick((tick) => tick + 1)} />
        ) : (
          <>
            {saveError && (
              <p role="alert" data-testid="owner-save-error">
                {saveError}
              </p>
            )}
            <form onSubmit={handleSubmit} className="sz-byline" data-testid="owner-form">
              {owner?.avatarUrl && owner.provider !== null ? (
                <Tip label={`头像来自上一次用 ${PROVIDER_LABELS[owner.provider]} 登录的账号`}>
                  {/* The same blue and white as the face on the wall, developing where the pointer meets it */}
                  <span className="sz-byline-face sz-cyan" data-testid="owner-face">
                    <img src={owner.avatarUrl} alt="头像" draggable={false} className="sz-mono" />
                    <img src={owner.avatarUrl} alt="" draggable={false} className="sz-color" />
                  </span>
                </Tip>
              ) : (
                <span className="sz-byline-face sz-byline-seal" data-testid="owner-face" aria-hidden="true">
                  雫
                </span>
              )}
              <input
                type="text"
                value={value}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={owner?.loginName ?? '名字'}
                aria-label="公开页上的名字"
                maxLength={OWNER_NAME_MAX_LENGTH}
                disabled={owner === null}
                data-testid="owner-name-input"
                className="sz-field"
              />
              <button
                type="submit"
                disabled={owner === null || saving || trimmed === saved}
                data-testid="owner-save"
                data-tone="primary"
                className="sz-btn"
              >
                {saving ? '保存中…' : '保存'}
              </button>
              {owner?.customName != null && (
                <button
                  type="button"
                  onClick={() => void save(null)}
                  disabled={saving}
                  data-testid="owner-follow-login"
                  className="sz-btn"
                >
                  改回登录名
                </button>
              )}
            </form>
            {owner !== null && owner.avatarUrl === null && (
              <p className="sz-byline-note">还没有头像。用 GitHub 或 Google 登录后，会换成那个账号的头像。</p>
            )}
            {owner !== null && (
              <p className="sz-byline-preview" data-testid="owner-preview">
                公开页上写作
                <b>{trimmed || owner.loginName}</b>
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
