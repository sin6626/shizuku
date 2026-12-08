import { MotionConfig } from 'motion/react';
import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router';

import { Toaster } from './components/ui/toaster';
import { TooltipProvider } from './components/ui/tooltip';
import { LightboxVisibilityProvider } from './lib/lightbox-context';
import type { LightboxRouteState } from './lib/lightbox-math';
import { LibraryCollectionPage } from './routes/LibraryCollectionPage';
import { LibraryLayout } from './routes/LibraryLayout';
import { LibraryPage } from './routes/LibraryPage';
import { LibrarySettingsPage } from './routes/LibrarySettingsPage';
import { MediaDetailPage, MediaLightboxModalRoute } from './routes/MediaDetailPage';
import { NotFoundPage } from './routes/NotFoundPage';
import { PublicCollectionPage } from './routes/PublicCollectionPage';
import { PublicWallPage } from './routes/PublicWallPage';

const LoginPage = lazy(() =>
  import('./routes/LoginPage').then((mod) => ({ default: mod.LoginPage })),
);

export const APP_ROUTE_PATHS = [
  '/',
  '/c/:slug',
  '/m/:id',
  '/login',
  '/library',
  '/library/collections/:slug',
  '/library/settings',
] as const;

function RouteChunkFallback() {
  return <div className="min-h-screen w-full bg-[var(--color-bg)]" />;
}

function AppRoutes() {
  const location = useLocation();
  const state = (location.state as LightboxRouteState | null) ?? null;
  const backgroundLocation = state?.backgroundLocation;

  return (
    <Suspense fallback={<RouteChunkFallback />}>
      <Routes location={backgroundLocation ?? location}>
        <Route path="/" element={<PublicWallPage />} />
        <Route path="/c/:slug" element={<PublicCollectionPage />} />
        <Route path="/m/:id" element={<MediaDetailPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/library" element={<LibraryLayout />}>
          <Route index element={<LibraryPage />} />
          <Route path="collections/:slug" element={<LibraryCollectionPage />} />
          <Route path="settings" element={<LibrarySettingsPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>

      {backgroundLocation && (
        <Routes>
          <Route path="/m/:id" element={<MediaLightboxModalRoute />} />
        </Routes>
      )}
    </Suspense>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <LightboxVisibilityProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </LightboxVisibilityProvider>
        <Toaster />
      </TooltipProvider>
    </MotionConfig>
  );
}
