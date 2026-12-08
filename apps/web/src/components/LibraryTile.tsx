import { TRASH_RETENTION_DAYS, type AdminMediaDTO } from '@shizuku/shared';
import { Check, Copy, Loader2, Lock, RotateCcw, Trash2 } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { Link } from 'react-router';

import { copyImageUrlToClipboard } from '../lib/clipboard';
import { useLightboxVisibility } from '../lib/lightbox-context';
import type { RectBox } from '../lib/lightbox-math';
import { useHold } from '../lib/use-hold';
import { useTileLink } from '../lib/use-tile-link';
import { Drop } from './Drop';
import { Icon } from './Icon';
import { MediaPrint } from './MediaPrint';

const DAY_MS = 86_400_000;
const NARROW_TILE_PX = 92;

export interface LibraryTileActions {
  readonly onOpenLightbox: (item: AdminMediaDTO, originRect: RectBox | null) => void;
  readonly onActionError: (message: string) => void;
  readonly onToggleSelect: (item: AdminMediaDTO, shiftKey: boolean) => void;
  readonly onRestoreItem?: (item: AdminMediaDTO) => void;
  readonly onRequestPurgeItem?: (item: AdminMediaDTO) => void;
}

export interface LibraryTileProps extends LibraryTileActions {
  readonly item: AdminMediaDTO;
  readonly renderedWidth: number;
  readonly selected: boolean;
  readonly selectionMode: boolean;
  /** Say who can see it. Only the rarer kind says so; the rest go without saying. */
  readonly marked: boolean;
  /** Private, yet shown by a public collection: the words for that (see `shownByCollections`). */
  readonly carried: string | null;
}

type CopyState = 'idle' | 'busy' | 'copied';

export function LibraryTile({
  item,
  renderedWidth,
  selected,
  selectionMode,
  marked,
  carried,
  onOpenLightbox,
  onActionError,
  onToggleSelect,
  onRestoreItem,
  onRequestPurgeItem,
}: LibraryTileProps) {
  const [active, setActive] = useState(false);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const { hiddenMediaId } = useLightboxVisibility();
  const link = useTileLink((rect) => onOpenLightbox(item, rect));
  const hold = useHold(() => onToggleSelect(item, false));
  const isPublic = item.visibility === 'public';
  const seenBy = isPublic ? '已公开' : (carried ?? '只有自己');
  const trashed = item.deletedAt !== null;
  const gifPlaying = item.mediaType === 'gif' && active && !selectionMode && !trashed;

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (hold.consume()) {
      event.preventDefault();
      return;
    }
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && (event.shiftKey || selectionMode)) {
      event.preventDefault();
      onToggleSelect(item, event.shiftKey);
      return;
    }
    link.onClick(event);
  };

  const handleCopy = async () => {
    setCopyState('busy');
    try {
      await copyImageUrlToClipboard(item.displayUrl);
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 1600);
    } catch (err: unknown) {
      setCopyState('idle');
      console.error('[copy image]', err);
      onActionError('复制失败，点开图片后可以右键另存');
    }
  };

  return (
    <article
      className={`sz-lib-tile ${hiddenMediaId === item.id ? 'invisible' : ''}`}
      data-testid={`library-card-${item.id}`}
      data-media-visibility={item.visibility}
      data-selected={selected}
      data-trashed={trashed}
      data-gif-playing={gifPlaying}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setActive(false);
        }
      }}
    >
      <MediaPrint
        item={item}
        renderedWidth={renderedWidth}
        gifPlaying={gifPlaying}
        keepMono={trashed}
        mode="library"
      >
        <Link
          {...hold.props}
          ref={link.ref}
          draggable={false}
          onClick={handleClick}
          to={`/m/${encodeURIComponent(item.id)}`}
          data-testid={`media-tile-${item.id}`}
          data-flip-id={item.id}
          aria-label={item.title ?? '查看图片'}
          className="sz-hit"
        />
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={`选择 ${item.title ?? '图片'}`}
          data-testid={`library-select-btn-${item.id}`}
          onClick={(event) => onToggleSelect(item, event.shiftKey)}
          className="sz-pick"
        >
          <Check size={14} strokeWidth={2} />
        </button>

        {trashed ? (
          <div className="sz-notch sz-trash">
            <span className="tabular-nums">
              还剩{' '}
              {Math.max(
                0,
                Math.ceil(TRASH_RETENTION_DAYS - (Date.now() - (item.deletedAt ?? 0)) / DAY_MS),
              )}{' '}
              天
            </span>
            {onRestoreItem && (
              <button
                type="button"
                onClick={() => onRestoreItem(item)}
                data-testid={`trash-restore-btn-${item.id}`}
                aria-label="放回图库"
                title="放回图库"
              >
                <Icon icon={RotateCcw} />
              </button>
            )}
            {onRequestPurgeItem && (
              <button
                type="button"
                onClick={() => onRequestPurgeItem(item)}
                data-testid={`trash-purge-btn-${item.id}`}
                data-tone="danger"
                aria-label="彻底删除"
                title="彻底删除"
              >
                <Icon icon={Trash2} />
              </button>
            )}
          </div>
        ) : (
          <>
            {marked && (
              <span
                data-testid={`library-visibility-mark-${item.id}`}
                title={seenBy}
                className="sz-notch sz-seen-by"
              >
                {isPublic || carried ? <Drop /> : <Lock size={11} strokeWidth={2} />}
                <span className="sr-only">{seenBy}</span>
              </span>
            )}
            {renderedWidth >= NARROW_TILE_PX && (
              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={copyState === 'busy'}
                data-testid={`library-tile-action-${item.id}`}
                data-pinned={copyState !== 'idle'}
                aria-label="复制图片"
                title="复制图片"
                className="sz-tile-copy"
              >
                {copyState === 'busy' ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : copyState === 'copied' ? (
                  <Check size={15} />
                ) : (
                  <Copy size={15} strokeWidth={1.6} />
                )}
              </button>
            )}
          </>
        )}
      </MediaPrint>
    </article>
  );
}
