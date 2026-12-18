import type {
  StorageProfileDTO,
  StorageProfilesListResponse,
  StorageTestResult,
} from '@shizuku/shared';
import {
  ArrowLeftRight,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash,
  Unplug,
} from 'kubai-icons-react/line';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { ApiClientError, apiClient } from '../../lib/api';
import { useReducedMotionFlag } from '../../lib/motion';
import { settingsCache } from '../../lib/settings-cache';
import {
  STORAGE_SOURCE_LABELS,
  describeStorageError,
  storageDeleteBlock,
  storageKindLabel,
  storageTestFromError,
} from '../../lib/storage-copy';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorState } from '../ErrorState';
import { Icon } from '../Icon';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../ui/menu';
import { notify } from '../ui/toaster';
import { Tip } from '../ui/tooltip';
import { StorageProfileDialog } from './StorageProfileDialog';
import { StorageTestReport } from './StorageTestReport';
import '../../styles/storage-settings.css';

interface Probe {
  readonly id: string;
  readonly testing: boolean;
  readonly result: StorageTestResult | null;
}

/** Unfolds to its own height and folds away; whatever sits above it never moves. */
function Reveal({ show, children }: { readonly show: boolean; readonly children: ReactNode }) {
  const reduced = useReducedMotionFlag();
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          className="sz-reveal"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={
            reduced
              ? { duration: 0.15, ease: 'linear' }
              : {
                  height: { type: 'spring', stiffness: 380, damping: 40, mass: 0.9 },
                  opacity: { duration: 0.22, ease: 'easeOut' },
                }
          }
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Fact({
  label,
  wide = false,
  children,
}: {
  readonly label: string;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div data-wide={wide || undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const SHORT_BLOCK = (profile: StorageProfileDTO) =>
  profile.source === 'env'
    ? '内置'
    : profile.isActive
      ? '使用中'
      : profile.mediaCount > 0
        ? `${profile.mediaCount} 张图`
        : '上传中';

/**
 * Where new pictures go, every place pictures have gone, and the tools to add, switch, test and
 * remove them. Pictures always stay readable from the storage they were saved to.
 */
export function StoragePanel() {
  const navigate = useNavigate();
  const [list, setList] = useState<StorageProfilesListResponse | null>(settingsCache.storage);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [dialog, setDialog] = useState<{ readonly profile: StorageProfileDTO | null } | null>(null);
  const [activateTarget, setActivateTarget] = useState<StorageProfileDTO | null>(null);
  const [activating, setActivating] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);
  const [activateTest, setActivateTest] = useState<StorageTestResult | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StorageProfileDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    apiClient.library.storage
      .list(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          settingsCache.storage = res;
          setList(res);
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
        setLoadError(describeStorageError(err, '图床列表加载失败，请重试'));
      });
    return () => controller.abort();
  }, [navigate, reloadTick]);

  const runTest = async (profile: StorageProfileDTO) => {
    if (probe?.testing) {
      return;
    }
    setProbe({ id: profile.id, testing: true, result: probe?.id === profile.id ? probe.result : null });
    try {
      const result = await apiClient.library.storage.testSaved(profile.id);
      // The checks unfold right under the storage; a toast would only say it twice
      setProbe({ id: profile.id, testing: false, result });
    } catch (err: unknown) {
      setProbe(null);
      notify({ kind: 'error', message: describeStorageError(err, '测试没能完成，请稍后重试') });
    }
  };

  const handleActivate = async () => {
    if (!activateTarget || activating) {
      return;
    }
    setActivating(true);
    setActivateError(null);
    setActivateTest(null);
    try {
      await apiClient.library.storage.activate(activateTarget.id);
      notify({ kind: 'done', message: `已切换到「${activateTarget.name}」` });
      setActivateTarget(null);
      setProbe(null);
      reload();
    } catch (err: unknown) {
      const refused = storageTestFromError(err);
      setActivateTest(refused);
      setActivateError(
        refused ? '连通测试没通过，没有切换。' : describeStorageError(err, '切换失败，请重试'),
      );
    } finally {
      setActivating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleting) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiClient.library.storage.remove(deleteTarget.id);
      notify({ kind: 'done', message: `已删除「${deleteTarget.name}」` });
      setDeleteTarget(null);
      reload();
    } catch (err: unknown) {
      setDeleteError(describeStorageError(err, '删除失败，请重试'));
    } finally {
      setDeleting(false);
    }
  };

  const items = list?.items ?? [];
  const active = items.find((item) => item.isActive) ?? null;
  const lockedNames = items.filter((item) => item.status === 'locked').map((item) => item.name);
  const activeProbe = active && probe?.id === active.id ? probe : null;

  return (
    <section className="sz-panel sz-storage" aria-labelledby="storage-title" data-testid="storage-panel">
      <header className="sz-panel-head">
        <h2 id="storage-title">图床</h2>
        <p>新上传的图存到当前图床，已有的图留在原处。</p>
      </header>

      <div className="sz-panel-body">
        {loadError ? (
          <ErrorState compact message={loadError} onRetry={reload} />
        ) : active === null ? (
          <div className="sz-storage-loading" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        ) : (
          <>
            {lockedNames.length > 0 && (
              <p className="sz-storage-locked" role="note" data-testid="storage-locked-note">
                <Icon icon={KeyRound} />
                <span>
                  「{lockedNames.join('」「')}」的密钥解不开了，可能是服务器换过加密密钥。重新填写 Secret
                  Access Key 就能恢复，里面的图不受影响。
                </span>
              </p>
            )}

            <div className="sz-storage-now" data-testid="storage-active-card">
              <div className="sz-storage-now-head">
                <div>
                  <span className="sz-storage-eyebrow">
                    <i aria-hidden="true" />
                    当前图床
                  </span>
                  <h3 data-testid="storage-active-name">
                    {active.name}
                    <span className="sz-storage-badge" data-source={active.source} data-testid="storage-active-source">
                      {STORAGE_SOURCE_LABELS[active.source]}
                    </span>
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => void runTest(active)}
                  disabled={probe?.testing}
                  data-testid="storage-active-test"
                  data-tone="quiet"
                  className="sz-btn sz-storage-test-btn"
                >
                  <Icon icon={Unplug} />
                  {activeProbe?.testing ? '测试中…' : '测试连通'}
                </button>
              </div>

              <dl className="sz-storage-facts">
                {storageKindLabel(active) !== active.name && (
                  <Fact label="类型">
                    <span data-testid="storage-active-kind">{storageKindLabel(active)}</span>
                  </Fact>
                )}
                <Fact label="已存图片">
                  <span className="tabular-nums" data-testid="storage-active-count">
                    {active.mediaCount} 张
                  </span>
                </Fact>
                {active.kind === 's3' && (
                  <>
                    <Fact label="私有桶">
                      <code>{active.privateBucket}</code>
                    </Fact>
                    <Fact label="公开桶">
                      <code>{active.publicBucket}</code>
                    </Fact>
                  </>
                )}
                {active.accessKeyIdMasked && (
                  <Fact label="Access Key">
                    <code>{active.accessKeyIdMasked}</code>
                  </Fact>
                )}
                <Fact label="公开域名" wide>
                  <code title={active.publicBaseUrl}>{active.publicBaseUrl}</code>
                </Fact>
              </dl>
              {active.source === 'env' && (
                <p className="sz-storage-note">由服务器的 .env 提供，网页里不能改。</p>
              )}

              <Reveal show={activeProbe !== null}>
                <StorageTestReport
                  result={activeProbe?.result ?? null}
                  testing={activeProbe?.testing ?? false}
                  testId="storage-active-report"
                />
              </Reveal>
            </div>

            <div className="sz-storage-all">
              <h3 className="sz-storage-eyebrow">全部图床</h3>
              <ul className="sz-storage-list" data-testid="storage-list">
                {items.map((profile) => (
                  <StorageRow
                    key={profile.id}
                    profile={profile}
                    probe={!profile.isActive && probe?.id === profile.id ? probe : null}
                    testBusy={probe?.testing ?? false}
                    onActivate={() => {
                      setActivateError(null);
                      setActivateTest(null);
                      setActivateTarget(profile);
                    }}
                    onTest={() => void runTest(profile)}
                    onEdit={() => setDialog({ profile })}
                    onDelete={() => {
                      setDeleteError(null);
                      setDeleteTarget(profile);
                    }}
                  />
                ))}
              </ul>
              <button
                type="button"
                onClick={() => setDialog({ profile: null })}
                data-testid="storage-add-btn"
                data-tone="quiet"
                className="sz-btn sz-storage-add"
              >
                <Icon icon={Plus} />
                新增图床
              </button>
            </div>
          </>
        )}
      </div>

      <StorageProfileDialog
        open={dialog !== null}
        profile={dialog?.profile ?? null}
        onClose={() => setDialog(null)}
        onSaved={() => {
          setDialog(null);
          setProbe(null);
          reload();
        }}
      />

      <ConfirmDialog
        open={activateTarget !== null}
        title={`把新图存到「${activateTarget?.name ?? ''}」？`}
        description="之后上传的图会存进这里。已有的图留在原来的图床，照常能看，不受影响。"
        confirmLabel="切换"
        tone="primary"
        busy={activating}
        errorMessage={activateError}
        onConfirm={() => void handleActivate()}
        onCancel={() => setActivateTarget(null)}
      >
        {activateTest && (
          <div className="sz-storage-confirm-report">
            <StorageTestReport result={activateTest} testing={false} testId="storage-activate-report" />
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`删除「${deleteTarget?.name ?? ''}」？`}
        description="只是从 Shizuku 里移除这条配置，桶里的文件不会动。"
        confirmLabel="删除"
        tone="danger"
        busy={deleting}
        errorMessage={deleteError}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </section>
  );
}

interface StorageRowProps {
  readonly profile: StorageProfileDTO;
  readonly probe: Probe | null;
  readonly testBusy: boolean;
  readonly onActivate: () => void;
  readonly onTest: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

function StorageRow({ profile, probe, testBusy, onActivate, onTest, onEdit, onDelete }: StorageRowProps) {
  const locked = profile.status === 'locked';
  const custom = profile.source === 'custom';
  const deleteBlock = storageDeleteBlock(profile);
  const deleteItem = (
    <MenuItem
      disabled={deleteBlock !== null}
      onClick={onDelete}
      data-testid="storage-action-delete"
      data-block={deleteBlock ?? undefined}
      className="sz-menu-danger"
    >
      <Icon icon={Trash} />
      <span className="sz-menu-label">删除</span>
      {deleteBlock && <span className="sz-menu-meta">{SHORT_BLOCK(profile)}</span>}
    </MenuItem>
  );
  return (
    <li
      data-testid={`storage-row-${profile.id}`}
      data-active={profile.isActive || undefined}
      data-status={profile.status}
    >
      <span className="sz-storage-row-name">
        <b>{profile.name}</b>
        <span className="sz-storage-badge" data-source={profile.source}>
          {STORAGE_SOURCE_LABELS[profile.source]}
        </span>
      </span>
      <span className="sz-storage-row-kind">
        {locked ? <em>密钥解不开</em> : storageKindLabel(profile) !== profile.name && storageKindLabel(profile)}
      </span>
      <code className="sz-storage-row-bucket">{profile.privateBucket ?? '本机目录'}</code>
      <span className="sz-storage-row-count tabular-nums">{profile.mediaCount} 张</span>
      <span className="sz-storage-row-end">
        {profile.isActive ? (
          <span className="sz-storage-current">使用中</span>
        ) : (
          !locked && (
            <button
              type="button"
              onClick={onActivate}
              data-testid={`storage-row-activate-${profile.id}`}
              data-tone="quiet"
              className="sz-btn sz-storage-activate"
            >
              设为当前
            </button>
          )
        )}
        <Menu>
          <Tip label="更多操作">
            <MenuTrigger
              aria-label={`「${profile.name}」的操作`}
              data-testid={`storage-row-menu-${profile.id}`}
              className="sz-icon-btn sz-storage-row-more"
            >
              <Icon icon={MoreHorizontal} />
            </MenuTrigger>
          </Tip>
          <MenuContent aria-label={`「${profile.name}」的操作`} className="sz-storage-menu w-[220px]">
            {!profile.isActive && !locked && (
              <MenuItem onClick={onActivate} data-testid="storage-action-activate">
                <Icon icon={ArrowLeftRight} />
                <span className="sz-menu-label">设为当前</span>
              </MenuItem>
            )}
            {!locked && (
              <MenuItem onClick={onTest} disabled={testBusy} data-testid="storage-action-test">
                <Icon icon={Unplug} />
                <span className="sz-menu-label">测试连通</span>
              </MenuItem>
            )}
            {custom && (
              <MenuItem onClick={onEdit} data-testid="storage-action-edit">
                <Icon icon={locked ? KeyRound : Pencil} />
                <span className="sz-menu-label">{locked ? '重新填写密钥' : '编辑'}</span>
              </MenuItem>
            )}
            <MenuSeparator />
            {deleteBlock ? (
              <Tip label={deleteBlock} side="left">
                {deleteItem}
              </Tip>
            ) : (
              deleteItem
            )}
          </MenuContent>
        </Menu>
      </span>
      <div className="sz-storage-row-report">
        <Reveal show={probe !== null}>
          <StorageTestReport
            result={probe?.result ?? null}
            testing={probe?.testing ?? false}
            testId={`storage-row-report-${profile.id}`}
          />
        </Reveal>
      </div>
    </li>
  );
}
