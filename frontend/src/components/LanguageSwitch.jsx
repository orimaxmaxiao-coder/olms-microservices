import { useState } from 'react';
import { LANGS, currentLang, setLang } from '../i18n.js';

// NEW (SRS UH-03): EN / ไทย / 中文 — takes effect at once, remembered in this browser
export default function LanguageSwitch() {
  const [lang, set] = useState(currentLang());
  return (
    <div className="lang-switch" role="group" aria-label="Language" data-no-i18n>
      {LANGS.map(([code, label]) => (
        <button key={code} type="button" className={lang === code ? 'on' : ''} aria-pressed={lang === code} onClick={() => { setLang(code); set(code); }}>
          {label}
        </button>
      ))}
    </div>
  );
}
