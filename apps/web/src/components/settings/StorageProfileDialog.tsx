import type { StorageProfileDTO, StorageTestResult } from '@shizuku/shared';
import { Lock } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { apiClient } from '../../lib/api';
import {
  describeStorageError,
  storageTestFromError,
} from '../../lib/storage-copy';
import {
  EMPTY_DRAFT,
  buildCreateInput,
  buildTestInput,
  buildUpdateInput,
  draftFromProfile,
  needsNewSecret,
  onlyNameChanged,
  validateDraft,
  type StorageDraft,
} from '../../lib/storage-draft';
import { ConfirmDialog } from '../ConfirmDialog';
import { Icon } from '../Icon';
import { Dialog, DialogActions } from '../ui/dialog';
import { Segmented } from '../ui/segmented';
import { Switch } from '../ui/switch';
import { notify } from '../ui/toaster';
import { StorageTestReport } from './StorageTestReport';

export interface StorageProfileDialogProps {
  readonly open: boolean;
  /** Null adds a new one. */
  readonly profile: StorageProfileDTO | null;
  readonly onClose: () => void;
  readonly onSaved: (profile: StorageProfileDTO) => void;
}

function Field({
  label,
  hint,
  wide = false,
  pair = false,
  children,
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly wide?: boolean;
  /** Stays side by side even on a phone: short values that belong together. */
  readonly pair?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <label className="sz-storage-field" data-wide={wide || undefined} data-pair={pair || undefined}>
      <span className="sz-label-text">{label}</span>
      {children}
      {hint && <span className="sz-storage-hint">{hint}</span>}
    </label>
  );
}

/**
 * Add or edit a storage profile. Both buttons test first; a save the server refuses keeps the
 * dialog, the input and the checks on screen. Closing with unsaved input asks once.
 */
export function StorageProfileDialog({ open, profile, onClose, onSaved }: StorageProfileDialogProps) {
  const [draft, setDraft] = useState<StorageDraft>(EMPTY_DRAFT);
  const [initial, setInitial] = useState<StorageDraft>(EMPTY_DRAFT);
  const [result, setResult] = useState<StorageTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const start = profile ? draftFromProfile(profile) : EMPTY_DRAFT;
    setDraft(start);
    setInitial(start);
    setResult(null);
    setError(null);
    setDiscardOpen(false);
  }, [open, profile]);

  const editing = profile !== null;
  const locked = editing && profile.mediaCount > 0;
  const r2 = draft.provider === 'r2';
  const secretRequired = needsNewSecret(draft, profile);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const testInput = buildTestInput(draft, profile);
  const canTest = testInput !== null || (editing && onlyNameChanged(draft, profile));
  const busy = testing || saving;

  const set = <K extends keyof StorageDraft>(key: K, value: StorageDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setResult(null);
    setError(null);
  };

  const requestClose = () => {
    if (busy) {
      return;
    }
    if (dirty) {
      setDiscardOpen(true);
    } else {
      onClose();
    }
  };

  const handleTest = async () => {
    const problem = validateDraft(draft, profile);
    if (problem) {
      setError(problem);
      return;
    }
    setTesting(true);
    setError(null);
    try {
      const next =
        testInput !== null
          ? await apiClient.library.storage.testDraft(testInput)
          : await apiClient.library.storage.testSaved(profile?.id ?? '');
      setResult(next);
    } catch (err: unknown) {
      setError(describeStorageError(err, '测试没能完成，请稍后重试'));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    const problem = validateDraft(draft, profile);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = profile
        ? await apiClient.library.storage.update(profile.id, buildUpdateInput(draft, profile))
        : await apiClient.library.storage.create(buildCreateInput(draft));
      notify({ kind: 'done', message: `${profile ? '已保存' : '已添加'}「${saved.profile.name}」` });
      onSaved(saved.profile);
    } catch (err: unknown) {
      const refused = storageTestFromError(err);
      if (refused) {
        setResult(refused);
      }
      // A refused test speaks through its checks; only other failures need a line of their own
      setError(refused ? null : describeStorageError(err, '保存失败，请重试'));
    } finally {
      setSaving(false);
    }
  };

  const title = !profile
    ? '新增图床'
    : profile.status === 'locked'
      ? `重新填写「${profile.name}」的密钥`
      : `编辑「${profile.name}」`;

  return (
    <Dialog
      open={open}
      onClose={requestClose}
      title={title}
      size="lg"
      busy={saving}
      initialFocus={nameRef}
      testId="storage-dialog"
      panelTestId="storage-dialog-panel"
    >
      <form onSubmit={handleSave} className="sz-storage-form" noValidate>
        {locked ? (
          <p className="sz-storage-lock" data-testid="storage-dialog-locked">
            <Icon icon={Lock} />
            <span>
              里面已有 {profile.mediaCount} 张图，地址、桶和寻址方式不能改。要换桶，新增一个图床再切换。
            </span>
          </p>
        ) : (
          <Segmented
            label="图床类型"
            value={draft.provider}
            onChange={(next) => set('provider', next)}
            className="sz-seg-fill"
            options={[
              { value: 'r2', label: 'Cloudflare R2', testId: 'storage-provider-r2' },
              { value: 's3', label: '通用 S3', testId: 'storage-provider-s3' },
            ]}
          />
        )}

        <div className="sz-storage-fields">
          <Field label="名称" wide>
            <input
              ref={nameRef}
              className="sz-field"
              value={draft.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="比如「备用 R2」"
              maxLength={60}
              data-testid="storage-field-name"
            />
          </Field>

          {r2 ? (
            <Field label="Account ID" hint="Cloudflare 控制台 R2 页右侧的 32 位账户 ID" wide>
              <input
                className="sz-field sz-code-field"
                value={draft.accountId}
                onChange={(e) => set('accountId', e.target.value)}
                placeholder="0123456789abcdef0123456789abcdef"
                disabled={locked}
                spellCheck={false}
                autoComplete="off"
                data-testid="storage-field-account"
              />
            </Field>
          ) : (
            <>
              <Field label="Endpoint" wide>
                <input
                  className="sz-field sz-code-field"
                  value={draft.endpoint}
                  onChange={(e) => set('endpoint', e.target.value)}
                  placeholder="https://s3.us-east-1.amazonaws.com"
                  disabled={locked}
                  inputMode="url"
                  spellCheck={false}
                  autoComplete="off"
                  data-testid="storage-field-endpoint"
                />
              </Field>
              <Field label="Region">
                <input
                  className="sz-field sz-code-field"
                  value={draft.region}
                  onChange={(e) => set('region', e.target.value)}
                  placeholder="us-east-1"
                  spellCheck={false}
                  autoComplete="off"
                  data-testid="storage-field-region"
                />
              </Field>
              <div className="sz-storage-switch">
                <span className="sz-label-text">路径风格寻址</span>
                <div>
                  <span className="sz-storage-hint">MinIO 要开，OSS、COS 要关</span>
                  <Switch
                    checked={draft.forcePathStyle}
                    onCheckedChange={(next) => set('forcePathStyle', next)}
                    disabled={locked}
                    label="路径风格寻址"
                    testId="storage-field-path-style"
                  />
                </div>
              </div>
            </>
          )}

          <Field label="Access Key ID">
            <input
              className="sz-field sz-code-field"
              value={draft.accessKeyId}
              onChange={(e) => set('accessKeyId', e.target.value)}
              placeholder={profile?.accessKeyIdMasked ? `不改就留空（${profile.accessKeyIdMasked}）` : ''}
              spellCheck={false}
              autoComplete="off"
              data-testid="storage-field-access-key"
            />
          </Field>
          <Field
            label="Secret Access Key"
            hint={
              editing && !secretRequired ? (
                <span data-testid="storage-secret-keep">
                  留空保持原密钥不变（Access Key {profile.accessKeyIdMasked ?? '****'}）
                </span>
              ) : undefined
            }
          >
            <input
              type="password"
              className="sz-field sz-code-field"
              value={draft.secretAccessKey}
              onChange={(e) => set('secretAccessKey', e.target.value)}
              placeholder={
                !editing
                  ? ''
                  : profile.status === 'locked'
                    ? '原密钥解不开，需要重新填写'
                    : secretRequired
                      ? '换了地址或 Key ID，需要重新填写'
                      : '留空则保持原密钥'
              }
              autoComplete="new-password"
              spellCheck={false}
              data-testid="storage-field-secret"
            />
          </Field>

          <Field label="私有桶" pair>
            <input
              className="sz-field sz-code-field"
              value={draft.privateBucket}
              onChange={(e) => set('privateBucket', e.target.value)}
              placeholder="shizuku-private"
              disabled={locked}
              spellCheck={false}
              autoComplete="off"
              data-testid="storage-field-private-bucket"
            />
          </Field>
          <Field label="公开桶" pair>
            <input
              className="sz-field sz-code-field"
              value={draft.publicBucket}
              onChange={(e) => set('publicBucket', e.target.value)}
              placeholder="shizuku-public"
              disabled={locked}
              spellCheck={false}
              autoComplete="off"
              data-testid="storage-field-public-bucket"
            />
          </Field>
          <Field label="公开域名" wide>
            <input
              className="sz-field sz-code-field"
              value={draft.publicBaseUrl}
              onChange={(e) => set('publicBaseUrl', e.target.value)}
              placeholder="https://media.example.com"
              inputMode="url"
              spellCheck={false}
              autoComplete="off"
              data-testid="storage-field-public-url"
            />
          </Field>
        </div>

        <StorageTestReport
          result={result}
          testing={testing || saving}
          testId="storage-dialog-report"
          idleHint={
            canTest
              ? '保存前会先按这几项测一遍，没通过不会存。'
              : '改了设置：点「保存」会先按新设置测一遍，没通过不会存。'
          }
        />

        <p role="alert" className="sz-storage-error" data-testid="storage-dialog-error">
          {error}
        </p>

        <DialogActions>
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={busy || !canTest}
            data-testid="storage-dialog-test"
            className="sz-btn sz-storage-test-btn"
          >
            {testing ? '测试中…' : '测试连通'}
          </button>
          <button
            type="submit"
            disabled={busy}
            data-testid="storage-dialog-save"
            data-tone="primary"
            className="sz-btn"
          >
            {saving ? '测试并保存…' : '保存'}
          </button>
        </DialogActions>
      </form>

      <ConfirmDialog
        open={discardOpen}
        title="还没保存，确定关掉吗？"
        description="刚填的内容会丢掉，图床不会有任何改动。"
        confirmLabel="不保存，关掉"
        cancelLabel="继续填写"
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </Dialog>
  );
}
