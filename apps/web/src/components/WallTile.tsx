import type { PublicMediaDTO } from '@shizuku/shared';
import { Check, CircleAlert, Link2 } from 'kubai-icons-react/line';
import { useState } from 'react';
import { Link } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import type { RectBox } from '../lib/lightbox-math';
import { useCopyLink } from '../lib/use-copy-link';
import { useTileLink } from '../lib/use-tile-link';
import { Icon } from './Icon';
import { MediaPrint } from './MediaPrint';

export interface WallTileProps {
  readonly item: PublicMediaDTO;
  readonly renderedWidth: number;
  readonly eager?: boolean;
  readonly onActionError: (message: string) => void;
  readonly onOpenLightbox: (item: PublicMediaDTO, originRect: RectBox | null) => void;
}

/** A public picture. GIFs rest on their first frame and only play under the pointer or keyboard focus. */
export function WallTile({
  item,
  renderedWidth,
  eager,
  onActionError,
  onOpenLightbox,
}: WallTileProps) {
  const [active, setActive] = useState(false);
  const { hiddenMediaId } = useLightboxVisibility();
  const hidden = hiddenMediaId === item.id;
  const link = useTileLink((rect) => onOpenLightbox(item, rect));
  const { state: copyState, copy } = useCopyLink(onActionError);
  const gifPlaying = item.mediaType === 'gif' && active;
  const path = `/m/${encodeURIComponent(item.id)}`;
  const copyLabel =
    copyState === 'copied' ? '已复制公开链接' : copyState === 'error' ? '复制失败' : '复制公开链接';

  return (
    <article
      className={`relative h-full w-full ${hidden ? 'invisible' : ''}`}
      data-testid={`media-card-${item.id}`}
      data-media-type={item.mediaType}
      data-gif-playing={gifPlaying}
      data-lightbox-hidden={hidden}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setActive(false);
        }
      }}
    >
      <MediaPrint item={item} renderedWidth={renderedWidth} gifPlaying={gifPlaying} eager={eager}>
        <Link
          {...link}
          to={path}
          data-testid={`media-tile-${item.id}`}
          data-flip-id={item.id}
          data-has-thumbhash={item.thumbhash.length > 0}
          aria-label={item.title ?? '查看图片'}
          className="sz-hit"
        />
        <div className="sz-notch sz-label" data-pinned={copyState !== 'idle'}>
          {item.title && <span>{item.title}</span>}
          <button
            type="button"
            onClick={() => void copy(path)}
            data-testid={`copy-link-btn-${item.id}`}
            data-copy-state={copyState}
            aria-label={copyLabel}
            title={copyLabel}
          >
            <Icon
              icon={copyState === 'copied' ? Check : copyState === 'error' ? CircleAlert : Link2}
            />
          </button>
        </div>
      </MediaPrint>
    </article>
  );
}
