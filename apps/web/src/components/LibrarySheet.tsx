import type {
  AdminCollectionDTO,
  AdminMediaDTO,
  AdminMediaDetailResponse,
  MediaUpdateInput,
  PublicMediaDTO,
  Visibility,
} from '@shizuku/shared';
import { Check, Copy, Trash } from 'kubai-icons-react/line';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import { formatFileSize, sanitizeExternalUrl } from '../lib/lightbox-math';
import { MOTION_CURVE_CSS, useReducedMotionFlag } from '../lib/motion';
import { DropNo, formatDropDate } from './DropNo';
import { ErrorState } from './ErrorState';
import { Icon } from './Icon';
import { Words } from './OwnerWords';
import { Segmented } from './ui/segmented';
import { TagInput } from './ui/tag-input';
import { notify } from './ui/toaster';

const VISIBILITY_OPTIONS = [
  { value: 'private', label: '私密' },
  { value: 'public', label: '公开' },
] as const;

const OCR_SAID = { done: '认完了', pending: '还在认', skipped: '不认字' } as const;

/**
 * Collections are asked for once per visit to the viewer, not once per picture. Once answered, the answer is there for
 * the first frame of the next sheet.
 */
let collectionsAsked: Promise<readonly AdminCollectionDTO[]> | null = null;
let collectionsKnown: readonly AdminCollectionDTO[] | null = null;
function askCollections(): Promise<readonly AdminCollectionDTO[]> {
  collectionsAsked ??= apiClient.library.collections().then(
    ({ items }) => (collectionsKnown = items),
    (err: unknown) => {
      collectionsAsked = null;
      throw err;
    },
  );
  return collectionsAsked;
}

/** The time a picture was kept, to the minute: 2026.12.19 · 21:40. */
function keptAt(epochMs: number): string {
  const date = new Date(epochMs);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${formatDropDate(epochMs)} · ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** A section's "saved" tick: shown for a moment each time `at` changes. */
function Saved({ at, label }: { readonly at: number; readonly label: string }) {
  if (!at) {
    return null;
  }
  return (
    <span key={at} role="status" className="sz-spec-saved">
      <Icon icon={Check} size={14} />
      已存
      <span className="sr-only">{label}已保存</span>
    </span>
  );
}

/** Not known yet: a quiet bar where the words will stand, as tall as they will be, so nothing moves when they come. */
function Pending({ height = 22, width = '40%' }: { readonly height?: number; readonly width?: string }) {
  return <span aria-hidden="true" className="sz-spec-wait" style={{ height, width }} />;
}

const sameTags = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

export interface LibrarySheetProps {
  /** The owner's record of the picture; null while it is on its way. */
  readonly media: AdminMediaDTO | null;
  /** The picture on show, known from the first frame: its title, tags, source and file fill the sheet meanwhile. */
  readonly picture: PublicMediaDTO;
  readonly drop: number | null;
  readonly wall: number;
  readonly metaError?: string | null;
  readonly onRetryMeta?: () => void;
  readonly onUpdated: (detail: AdminMediaDetailResponse) => void;
  readonly copyState: 'idle' | 'busy' | 'copied' | 'error';
  readonly onCopy: () => void;
  readonly onTrash: () => void;
}

/**
 * The owner's specification sheet beside the light table: one numbered section after another, always open, each saved
 * on its own as soon as it is left. The sections keep their places from one picture to the next; only what is written
 * in them comes in, section by section, rising a little out of a soft blur.
 */
export function LibrarySheet({
  media,
  picture,
  drop,
  wall,
  metaError,
  onRetryMeta,
  onUpdated,
  copyState,
  onCopy,
  onTrash,
}: LibrarySheetProps) {
  const reduced = useReducedMotionFlag();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [collections, setCollections] = useState(collectionsKnown);
  const [saved, setSaved] = useState<Readonly<Record<string, number>>>({});
  const known: PublicMediaDTO = media ?? picture;
  const [tags, setTags] = useState<readonly string[]>(known.tags);
  const [draft, setDraft] = useState('');
  const shownRef = useRef<PublicMediaDTO | null>(null);

  useEffect(() => {
    let live = true;
    askCollections().then(
      (items) => live && setCollections(items),
      () => live && setCollections([]),
    );
    return () => {
      live = false;
    };
  }, []);

  // A new picture: its tags, the sheet back at its top, and what is written coming in section by section
  useLayoutEffect(() => {
    const before = shownRef.current;
    shownRef.current = known;
    if (before?.id === known.id) {
      // A later word on the same picture (the viewer's own fetch, or a save): tags nobody has touched follow it
      setTags((now) => (sameTags(now, before.tags) ? known.tags : now));
      return;
    }
    const first = before === null;
    setTags(known.tags);
    setDraft('');
    setSaved({});
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    body.scrollTop = 0;
    if (first || reduced) {
      return;
    }
    [...body.querySelectorAll<HTMLElement>('[data-fill]')].forEach((el) => {
      const section = Number(el.closest<HTMLElement>('[data-section]')?.dataset.section ?? 0);
      el.animate(
        [
          { opacity: 0, transform: 'translateY(6px)', filter: 'blur(4px)' },
          { opacity: 1, transform: 'none', filter: 'blur(0px)' },
        ],
        { delay: section * 35, duration: 320, easing: MOTION_CURVE_CSS, fill: 'backwards' },
      );
    });
  }, [known, reduced]);

  const mark = (key: string) => setSaved((prev) => ({ ...prev, [key]: performance.now() }));

  const save = async (key: string, patch: MediaUpdateInput) => {
    onUpdated(await apiClient.library.updateMedia(known.id, patch));
    mark(key);
  };

  /** For what has no field of its own to hold an error: a toast, and the last saved value comes back. */
  const saveOrSay = async (key: string, patch: MediaUpdateInput, undo: () => void) => {
    try {
      await save(key, patch);
    } catch (err: unknown) {
      undo();
      notify({ kind: 'error', message: `没有存上：${formatApiErrorMessage(err, '请重试')}` });
    }
  };

  const changeTags = (next: string[], nextDraft: string) => {
    setDraft(nextDraft);
    const before = tags;
    if (sameTags(next, before)) {
      return;
    }
    setTags(next);
    void saveOrSay('tags', { tags: next }, () => setTags(before));
  };

  const toggleCollection = (id: string) => {
    if (!media) {
      return;
    }
    const before = media.collectionIds;
    const next = before.includes(id) ? before.filter((c) => c !== id) : [...before, id];
    void saveOrSay('collections', { collectionIds: next }, () => undefined).then(() => {
      // The counts beside the names have changed with it
      collectionsAsked = null;
      askCollections().then(setCollections, () => undefined);
    });
  };

  const setVisibility = (visibility: Visibility) => {
    if (!media || media.visibility === visibility) {
      return;
    }
    void saveOrSay('visibility', { visibility }, () => undefined);
  };

  const source = sanitizeExternalUrl(known.sourceUrl);
  // The original's address comes with the viewer's own fetch, not with the library's list
  const canCopy = Boolean(media?.originalUrl);

  return (
    <aside data-chrome data-testid="library-sheet" aria-label="这张图" className="sz-spec">
      <header className="sz-spec-head">
        {drop !== null && <DropNo n={drop} said={`第 ${drop} 滴，共 ${wall} 滴`} testId="lightbox-count" />}
        {media ? (
          <Segmented
            className="sz-seg-words"
            label="谁看得到"
            value={media.visibility}
            onChange={setVisibility}
            options={VISIBILITY_OPTIONS}
          />
        ) : (
          <Pending width="88px" />
        )}
        <Saved at={saved.visibility ?? 0} label="公开与否" />
      </header>

      <div ref={bodyRef} data-own-wheel className="sz-spec-body no-scrollbar">
        {metaError && onRetryMeta && <ErrorState compact message={metaError} onRetry={onRetryMeta} />}
        {known.title && (
          <h1 className="sr-only" data-testid="lightbox-title">
            {known.title}
          </h1>
        )}
        <section data-section={0} className="sz-spec-sec">
          <h2>标题</h2>
          <div data-fill>
            <Words
              key={`title-${known.id}`}
              singleLine
              value={known.title ?? ''}
              label="标题"
              placeholder="无题"
              testId="admin-title-input"
              onSave={(title) => save('title', { title: title || null })}
            />
          </div>
        </section>
        <section data-section={1} className="sz-spec-sec" aria-busy={!media}>
          <h2>
            备注<small>只有你看得到</small>
          </h2>
          {media ? (
            <div data-fill>
              <Words
                key={`note-${media.id}`}
                value={media.note ?? ''}
                label="备注"
                placeholder="写一句"
                testId="admin-note-input"
                onSave={(note) => save('note', { note: note || null })}
              />
            </div>
          ) : (
            <Pending height={52} width="72%" />
          )}
        </section>
        <section data-section={2} className="sz-spec-sec">
          <h2>标签</h2>
          <Saved at={saved.tags ?? 0} label="标签" />
          <div data-fill>
            <TagInput
              tags={tags}
              draft={draft}
              onChange={changeTags}
              placeholder="加标签 ↵"
              label="加标签"
              testId="admin-tags-input"
            />
          </div>
        </section>
        <section data-section={3} className="sz-spec-sec" aria-busy={!media || collections === null}>
          <h2>合集</h2>
          <Saved at={saved.collections ?? 0} label="合集" />
          <div data-fill className="sz-spec-cols" data-testid="admin-collections">
            {!media || collections === null ? (
              <Pending height={32} width="56%" />
            ) : collections.length === 0 ? (
              <p className="sz-spec-dim">还没有合集</p>
            ) : (
              collections.map((c) => (
                <label key={c.id} className="sz-spec-col">
                  <input
                    type="checkbox"
                    checked={media.collectionIds.includes(c.id)}
                    onChange={() => toggleCollection(c.id)}
                  />
                  <span className="sz-spec-col-name">{c.name}</span>
                  {c.visibility === 'private' && <span className="sz-spec-dim">私密合集</span>}
                  <span className="sz-spec-col-n">{c.mediaCount}</span>
                </label>
              ))
            )}
          </div>
        </section>
        <section data-section={4} className="sz-spec-sec">
          <h2>来源</h2>
          <div data-fill>
            <Words
              key={`source-${known.id}`}
              singleLine
              value={known.sourceUrl ?? ''}
              label="来源"
              placeholder="贴一个网址"
              testId="admin-source-input"
              onSave={(url) => save('source', { sourceUrl: url || null })}
            />
            <p className="sz-spec-dim">
              {media && (
                <>
                  {media.sourceApp ? `从 ${media.sourceApp} ` : ''}
                  {media.ingestSource === 'url' ? '按网址收进来' : '传上来'}
                </>
              )}
              {source && (
                <>
                  {media && ' · '}
                  <a href={source} target="_blank" rel="noopener noreferrer">
                    打开
                  </a>
                </>
              )}
            </p>
          </div>
        </section>
        <section data-section={5} className="sz-spec-sec" aria-busy={!media}>
          <details className="sz-spec-ocr">
            <summary>
              <h2>认出的字</h2>
              {media ? (
                <span className="sz-spec-dim" data-fill>
                  {media.ocrStatus === 'done' && !media.ocrText ? '没有字' : OCR_SAID[media.ocrStatus]}
                </span>
              ) : (
                <Pending width="48px" />
              )}
            </summary>
            {media?.ocrText && <p data-fill>{media.ocrText}</p>}
          </details>
        </section>
        <section data-section={6} className="sz-spec-sec">
          <h2>档案</h2>
          <dl data-fill className="sz-spec-file">
            <dt>收进来</dt>
            <dd>{keptAt(known.createdAt)}</dd>
            <dt>尺寸</dt>
            <dd>
              {known.width} × {known.height}
            </dd>
            <dt>原图</dt>
            <dd>
              {known.mimeType.replace('image/', '').toUpperCase()} · {formatFileSize(known.sizeBytes)}
            </dd>
          </dl>
        </section>
      </div>

      <footer className="sz-spec-foot">
        <button
          type="button"
          className="sz-btn"
          onClick={onCopy}
          disabled={copyState === 'busy' || !canCopy}
          data-testid="lightbox-copy-image-btn"
          data-copy-state={copyState}
        >
          <Icon icon={copyState === 'copied' ? Check : Copy} />
          {copyState === 'copied' ? '已复制' : '复制原图'}
        </button>
        <button
          type="button"
          className="sz-btn"
          data-tone="danger"
          onClick={onTrash}
          disabled={!media}
          data-testid="lightbox-trash-btn"
        >
          <Icon icon={Trash} />
          移到回收站
        </button>
      </footer>
    </aside>
  );
}
