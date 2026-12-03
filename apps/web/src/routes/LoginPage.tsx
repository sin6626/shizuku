import type { PublicMediaDTO } from '@shizuku/shared';
import { ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { useContentWidth } from '../components/PositionedGrid';
import { apiClient, formatApiErrorMessage, formatLoginErrorMessage } from '../lib/api';
import { computeSpreads } from '../lib/gallery-layout';
import { useReducedMotionFlag } from '../lib/motion';

import '../styles/login.css';

const FRIEZE_SIZE = { phone: 5, wide: 10 } as const;
const DEVELOP_MS = 700;

/** Pictures light up in a scattered order, one per character typed. */
function developOrder(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i).sort(
    (a, z) => ((a * 7 + 4) % 11) - ((z * 7 + 4) % 11),
  );
}

/** The public wall in blue and white, waiting to be let in. Purely decorative: no pictures, no frieze. */
function Frieze({ developed }: { readonly developed: number }) {
  const [ref, width] = useContentWidth<HTMLDivElement>();
  const [items, setItems] = useState<readonly PublicMediaDTO[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    apiClient.public.wall({ limit: FRIEZE_SIZE.wide }, controller.signal).then(
      (res) => setItems(res.items),
      (err: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('[shizuku] Login frieze unavailable', err);
        }
      },
    );
    return () => controller.abort();
  }, []);

  const phone = width < 700;
  const layout = useMemo(
    () =>
      computeSpreads(items.slice(0, phone ? FRIEZE_SIZE.phone : FRIEZE_SIZE.wide), width, {
        gap: phone ? 4 : 6,
        target: window.innerHeight * 0.64,
        minWidth: 100,
        maxItems: FRIEZE_SIZE.wide,
        maxColumns: phone ? 2 : 6,
        single: true,
      }),
    [items, phone, width],
  );
  const order = developOrder(layout.tiles.length);

  return (
    <div ref={ref} className="sz-frieze" aria-hidden="true">
      <div style={{ height: layout.height }}>
        {layout.tiles.map((tile, index) => (
          <div
            key={tile.item.id}
            className="sz-print sz-cyan"
            data-testid="login-frieze-print"
            data-developed={order.indexOf(index) < developed}
            style={{ left: tile.x, top: tile.y, width: tile.w, height: tile.h }}
          >
            {[0, 1].map((layer) => (
              <img
                key={layer}
                src={tile.item.thumbUrl}
                srcSet={
                  tile.item.mediaType === 'image'
                    ? `${tile.item.thumbUrl} 640w, ${tile.item.displayUrl} 1920w`
                    : undefined
                }
                sizes={`${Math.round(tile.w)}px`}
                alt=""
                className={layer === 0 ? 'sz-mono' : 'sz-develop'}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const reducedMotion = useReducedMotionFlag();
  const [admitted, setAdmitted] = useState(false);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sessionCheckError, setSessionCheckError] = useState<string | null>(null);
  const [sessionCheckTick, setSessionCheckTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setSessionCheckError(null);
    apiClient.auth
      .me(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted && res.authenticated) {
          void navigate('/library', { replace: true });
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setSessionCheckError(formatApiErrorMessage(err, '无法检查当前登录状态，请稍后重试'));
        }
      });
    return () => controller.abort();
  }, [navigate, sessionCheckTick]);

  // Let the wall finish developing before going in
  useEffect(() => {
    if (!admitted) {
      return;
    }
    const timer = window.setTimeout(
      () => void navigate('/library', { replace: true }),
      reducedMotion ? 0 : DEVELOP_MS,
    );
    return () => window.clearTimeout(timer);
  }, [admitted, navigate, reducedMotion]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await apiClient.auth.login(password);
      setAdmitted(true);
    } catch (err: unknown) {
      setErrorMessage(formatLoginErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main data-testid="login-page" className="sz-login">
      <Frieze developed={admitted ? FRIEZE_SIZE.wide : password.length} />

      {sessionCheckError && (
        <div className="px-5">
          <ErrorState
            compact
            message={sessionCheckError}
            onRetry={() => setSessionCheckTick((prev) => prev + 1)}
          />
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <img src="/icon-light.svg" alt="Shizuku" width={56} height={56} />
        <div>
          <input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="口令"
            aria-label="管理口令"
            aria-invalid={errorMessage !== null}
            aria-describedby={errorMessage ? 'login-error' : undefined}
            required
          />
          {errorMessage && (
            <p id="login-error" role="alert">
              {errorMessage}
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={submitting || admitted}
          data-testid="login-submit-btn"
          data-tone="primary"
          className="sz-btn"
        >
          {submitting ? '核对中…' : '进入'}
          <Icon icon={ArrowRight} />
        </button>
        <Link to="/">回到图墙</Link>
      </form>
    </main>
  );
}
