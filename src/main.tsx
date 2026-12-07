import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import '@fontsource-variable/m-plus-2';
import '@fontsource-variable/space-grotesk';
import './theme/tokens.css';
import './app.css';
import { initTheme } from './theme/theme';
import { APP_NAME } from './brand';

initTheme();
document.title = APP_NAME;

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// ホーム画面に追加して使えるように（開発中は古い画面が残って紛らわしいので、本番だけ）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
