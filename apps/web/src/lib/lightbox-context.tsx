import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

interface LightboxVisibilityContextValue {
  readonly hiddenMediaId: string | null;
  readonly setHiddenMediaId: (id: string | null) => void;
  readonly requestFocusOnReveal: (id: string) => void;
}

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

  return (
    <LightboxVisibilityContext.Provider
      value={{ hiddenMediaId, setHiddenMediaId, requestFocusOnReveal }}
    >
      {children}
    </LightboxVisibilityContext.Provider>
  );
}

export function useLightboxVisibility(): LightboxVisibilityContextValue {
  return useContext(LightboxVisibilityContext);
}

/**
 * A reload starts the feed over. While the viewer shows a picture from further down, the page behind keeps loading
 * until it has that picture too. `loadMore` is null while there is nothing to load or a request is under way.
 */
export function useLoadUntilShown(
  items: readonly { readonly id: string }[],
  loadMore: (() => void) | null,
): void {
  const { hiddenMediaId } = useLightboxVisibility();
  const missing =
    hiddenMediaId !== null && items.length > 0 && !items.some((item) => item.id === hiddenMediaId);
  useEffect(() => {
    if (missing) {
      loadMore?.();
    }
  }, [loadMore, missing]);
}
