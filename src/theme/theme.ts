import { useSyncExternalStore } from 'react';

/** 選べる色。最初の cyan が標準 */
export const THEMES = [
  { id: 'cyan', name: 'カーボン×アイスシアン', bg: '#090b0f', accent: '#5ce1ff' },
  { id: 'lime', name: '夜のインディゴ×ライム', bg: '#0b0c13', accent: '#c6f432' },
  { id: 'teal', name: '深いティール×サーモン', bg: '#081417', accent: '#ff9473' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];
export const DEFAULT_THEME: ThemeId = 'cyan';
/** index.html の描画前スクリプトも同じキーを読む */
export const THEME_KEY = 'ms-theme';

const isTheme = (v: unknown): v is ThemeId => THEMES.some((t) => t.id === v);

export function currentTheme(): ThemeId {
  const v = document.documentElement.dataset.theme;
  return isTheme(v) ? v : DEFAULT_THEME;
}

const listeners = new Set<() => void>();

export function applyTheme(id: ThemeId) {
  const t = THEMES.find((x) => x.id === id) ?? THEMES[0];
  document.documentElement.dataset.theme = t.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bg);
}

export function setTheme(id: ThemeId) {
  applyTheme(id);
  try { localStorage.setItem(THEME_KEY, id); } catch { /* プライベートモードなど */ }
  listeners.forEach((f) => f());
}

export function initTheme() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* 無視 */ }
  applyTheme(isTheme(saved) ? saved : DEFAULT_THEME);
}

export function useTheme(): [ThemeId, (id: ThemeId) => void] {
  const id = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, currentTheme, () => DEFAULT_THEME);
  return [id, setTheme];
}
