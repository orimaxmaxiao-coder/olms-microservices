import { useState } from 'react';
import Icon from './Icon.jsx';
import { currentTheme, setTheme } from '../theme.js';

// NEW (SRS LAF-03): one button that switches between light and dark mode.
export default function ThemeToggle({ floating = false }) {
  const [theme, set] = useState(currentTheme());
  const next = theme === 'dark' ? 'light' : 'dark';
  const label = `Switch to ${next} mode`;
  return (
    <button
      className={`btn sm theme-toggle${floating ? ' floating' : ''}`}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={theme === 'dark'}
      onClick={() => { setTheme(next); set(next); }}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
    </button>
  );
}
