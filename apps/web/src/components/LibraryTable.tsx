import type { PublicMediaDTO } from '@shizuku/shared';
import { ArrowLeft } from 'kubai-icons-react/line';
import { useLayoutEffect, useRef } from 'react';

import { useReducedMotionFlag } from '../lib/motion';
import { Icon } from './Icon';

export interface LibraryTableBarProps {
  readonly index: number;
  readonly wall: number;
  readonly onBack: () => void;
}

/** Along the top of the light table: back to the library, where this picture is in the column, and the keys. */
export function LibraryTableBar({ index, wall, onBack }: LibraryTableBarProps) {
  return (
    <div data-chrome className="sz-table-bar">
      <button type="button" className="sz-table-back" onClick={onBack} data-testid="lightbox-back-btn" title="回私库（Esc）">
        <Icon icon={ArrowLeft} />
        私库
      </button>
      {index >= 0 && (
        <span className="sz-table-where" data-testid="library-viewer-position">
          {index + 1} / {wall}
        </span>
      )}
      <span className="sz-table-keys" aria-hidden="true">
        <kbd>←</kbd> <kbd>→</kbd> 换图 · <kbd>Esc</kbd> 回私库
      </span>
    </div>
  );
}

export interface LibraryStripProps {
  readonly items: readonly PublicMediaDTO[];
  readonly index: number;
  /** The title as the owner has it now, which the list may not have caught up with yet. */
  readonly shownTitle: string | null | undefined;
  readonly onSelect: (index: number) => void;
}

const FRAME_HEIGHT = 64;

/**
 * The column's wall along the foot of the light table, as a strip of film: the picture on show in colour with a cobalt
 * ring, the rest blue and white, and a dot on every picture still without a title, so the owner sees what is left to
 * write. A frame clicked is the picture turned to; the strip keeps the one on show in view.
 */
export function LibraryStrip({ items, index, shownTitle, onSelect }: LibraryStripProps) {
  const reduced = useReducedMotionFlag();
  const stripRef = useRef<HTMLDivElement>(null);
  const placedRef = useRef(false);

  useLayoutEffect(() => {
    const frame = stripRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!frame) {
      return;
    }
    frame.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: placedRef.current && !reduced ? 'smooth' : 'instant',
    });
    placedRef.current = true;
  }, [index, reduced]);

  if (items.length < 2) {
    return null;
  }
  return (
    <div data-chrome className="sz-table-strip">
      <div ref={stripRef} data-own-wheel className="sz-table-frames no-scrollbar" data-testid="library-viewer-strip">
        {items.map((item, k) => {
          const title = k === index ? shownTitle : item.title;
          return (
            <button
              key={item.id}
              type="button"
              className="sz-table-frame"
              aria-current={k === index}
              aria-label={`${title || '无题'}${title ? '' : '，还没写标题'}`}
              data-bare={!title}
              data-testid={`library-viewer-frame-${item.id}`}
              style={{ width: (FRAME_HEIGHT * item.width) / Math.max(1, item.height) }}
              onClick={() => k !== index && onSelect(k)}
            >
              <span className="sz-cyan">
                <img src={item.thumbUrl} alt="" loading="lazy" draggable={false} className="sz-mono" />
              </span>
              <img src={item.thumbUrl} alt="" loading="lazy" draggable={false} className="sz-table-color" />
            </button>
          );
        })}
      </div>
      <span className="sz-table-legend" aria-hidden="true">
        <i />
        还没写标题
      </span>
    </div>
  );
}
