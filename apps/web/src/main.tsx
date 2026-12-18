import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import './index.css';
import { App } from './App';
import { startThemeSync } from './lib/theme';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

startThemeSync();
// The display voice's Chinese comes in a hundred slices, described by 100 KB of @font-face: not worth holding up the
// first paint for, so it arrives just after (font-display: swap either way)
void import('lxgw-wenkai-screen-webfont/lxgwwenkaigbscreen.css');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
