import type { PublicMediaDTO } from '@shizuku/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

interface LightboxVisibilityContextValue {
  readonly hiddenMediaId: string | null;
  readonly setHiddenMediaId: (id: string | null) => void;
  readonly requestFocusOnReveal: (id: string) => void;
}

/** The feed a page behind the viewer is showing, live: it keeps growing while the viewer turns through it. */
export interface LightboxFeed {
  readonly items: readonly PublicMediaDTO[];
  readonly total: number;
  readonly hasMore: boolean;
  /** The last page failed; the page behind offers a retry, the viewer does not ask again by itself. */
  readonly error: string | null;
  readonly load: () => void;
}

const LightboxFeedContext = createContext<{
  readonly feed: LightboxFeed | null;
  readonly setFeed: (feed: LightboxFeed | null) => void;
}>({ feed: null, setFeed: () => undefined });

const LightboxVisibilityContext = createContext<LightboxVisibilityContextValue>({
  hiddenMediaId: null,
  setHiddenMediaId: () => undefined,
  requestFocusOnReveal: () => undefined,
});

function focusTileByMediaId(mediaId: string): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(mediaId) : mediaId;
  const tile = document.querySelector<HTMLElement>(`[data-testid="media-tile-${escaped}"]`);
  if (!tile) {
    return false;
  }
  tile.focus({ preventScroll: true });
  return document.activeElement === tile;
}

export function LightboxVisibilityProvider({ children }: { readonly children: ReactNode }) {
  const [hiddenMediaId, setHiddenMediaId] = useState<string | null>(null);
  const [feed, setFeed] = useState<LightboxFeed | null>(null);
  const pendingFocusIdRef = useRef<string | null>(null);

  const requestFocusOnReveal = useCallback((id: string) => {
    pendingFocusIdRef.current = id;
  }, []);

  useEffect(() => {
    if (hiddenMediaId !== null) {
      return;
    }
    const pendingId = pendingFocusIdRef.current;
    if (!pendingId) {
      return;
    }
    pendingFocusIdRef.current = null;

    // Tile's `invisible` class has just been removed in this commit; focus now + re-verify next frame.
    focusTileByMediaId(pendingId);
    const rafId = requestAnimationFrame(() => {
      focusTileByMediaId(pendingId);
    });
    // That focus is for the keyboard. Someone who moves the mouse would only see a picture that stays lit.
    const letGo = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        return;
      }
      window.removeEventListener('pointermove', letGo);
      cancelAnimationFrame(rafId);
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused.dataset.testid === `media-tile-${pendingId}`) {
        focused.blur();
      }
    };
    window.addEventListener('pointermove', letGo);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', letGo);
    };
  }, [hiddenMediaId]);

  const visibility = useMemo(
    () => ({ hiddenMediaId, setHiddenMediaId, requestFocusOnReveal }),
    [hiddenMediaId, requestFocusOnReveal],
  );
  const offered = useMemo(() => ({ feed, setFeed }), [feed]);

  return (
    <LightboxVisibilityContext.Provider value={visibility}>
      <LightboxFeedContext.Provider value={offered}>{children}</LightboxFeedContext.Provider>
    </LightboxVisibilityContext.Provider>
  );
}

export function useLightboxVisibility(): LightboxVisibilityContextValue {
  return useContext(LightboxVisibilityContext);
}

/** The page behind the viewer offers its feed; the viewer turns through it and asks it for more near the end. */
export function useOfferLightboxFeed(feed: LightboxFeed): void {
  const { setFeed } = useContext(LightboxFeedContext);
  const { items, total, hasMore, error, load } = feed;
  useEffect(() => {
    setFeed({ items, total, hasMore, error, load });
  }, [error, hasMore, items, load, setFeed, total]);
  useEffect(() => () => setFeed(null), [setFeed]);
}

export function useLightboxFeed(): LightboxFeed | null {
  return useContext(LightboxFeedContext).feed;
}
