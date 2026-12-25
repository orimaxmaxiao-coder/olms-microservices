// NEW (SRS LAF-03): light / dark theme chosen by the user.
// The choice is saved in this browser (localStorage) and applied to <html data-theme>,
// so it stays after logout, reload and the next visit. With no saved choice the system setting is used.
const KEY = 'olms_theme';

export function savedTheme() {
  try { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : null; } catch { return null; }
}

export function systemTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function currentTheme() {
  return savedTheme() || systemTheme();
}

export function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  else document.documentElement.removeAttribute('data-theme');
}

export function setTheme(theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* private mode: still applied for this page */ }
  applyTheme(theme);
}
