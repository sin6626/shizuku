import { MotionConfig } from 'motion/react';
import { BrowserRouter, Route, Routes } from 'react-router';

import { LibraryCollectionPage } from './routes/LibraryCollectionPage';
import { LibraryPage } from './routes/LibraryPage';
import { LibrarySettingsPage } from './routes/LibrarySettingsPage';
import { LoginPage } from './routes/LoginPage';
import { MediaDetailPage } from './routes/MediaDetailPage';
import { NotFoundPage } from './routes/NotFoundPage';
import { PublicCollectionPage } from './routes/PublicCollectionPage';
import { PublicWallPage } from './routes/PublicWallPage';

export const APP_ROUTE_PATHS = [
  '/',
  '/c/:slug',
  '/m/:id',
  '/login',
  '/library',
  '/library/collections/:slug',
  '/library/settings',
] as const;

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<PublicWallPage />} />
          <Route path="/c/:slug" element={<PublicCollectionPage />} />
          <Route path="/m/:id" element={<MediaDetailPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/library/collections/:slug" element={<LibraryCollectionPage />} />
          <Route path="/library/settings" element={<LibrarySettingsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  );
}
