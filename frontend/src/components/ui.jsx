// Small shared pieces used by every page

// assignment window: upcoming -> open -> late (only when late work is allowed) -> closed
export const STATUS = {
  upcoming: <span className="pill">Upcoming</span>,
  open: <span className="pill ok">Open</span>,
  late: <span className="pill late">Late period</span>,
  closed: <span className="pill warn">Closed</span>
};

// NEW (1.1, LAF-01): every page starts with the PSU banner (blue gradient, gold line, emblem watermark).
// side = optional summary card on the right: { main, of, label, sub, good, onClick }
export function PageHead({ role, title, sub, side }) {
  return (
    <section className={`page-head admin-hero ${sub || side ? '' : 'compact'}`}>
      <img src="/psu-logo.png" alt="" className="hero-mark" aria-hidden="true" />
      <div className="hero-text">
        <span className="hero-eyebrow"><span>{role}</span> · <span>Prince of Songkla University</span></span>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      {side && (
        <button type="button" className={`hero-health ${side.good === undefined ? '' : side.good ? 'good' : 'bad'}`} onClick={side.onClick} disabled={!side.onClick}>
          <span className="pulse" aria-hidden="true" />
          <span className="hh-main">{side.main}{side.of !== undefined && <small> / {side.of}</small>}</span>
          <span className="hh-label">{side.label}</span>
          {side.sub && <span className="hh-sub">{side.sub}</span>}
        </button>
      )}
    </section>
  );
}

// msg = { type: 'ok' | 'err', text }
export function Flash({ msg }) {
  if (!msg) return null;
  return (
    <div className={`flash ${msg.type}`} role="status">
      {msg.text}
    </div>
  );
}

export function FileTag({ name, url }) {
  const icon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </svg>
  );
  return url ? (
    <a className="file" href={url} target="_blank" rel="noreferrer">{icon}{name}</a>
  ) : (
    <span className="file">{icon}{name}</span>
  );
}

// In-page confirmation (instead of window.confirm)
export function ConfirmEnd({ course, onYes, onNo }) {
  if (!course) return null;
  return (
    <div className="confirm" role="alertdialog" aria-label="Confirm end course">
      <span>
        End <strong>{course.code} {course.name}</strong>? Scores will be locked and students will see their final grades.
      </span>
      <span className="row">
        <button className="btn danger sm" type="button" onClick={onYes}>Yes, end course</button>
        <button className="btn sm" type="button" onClick={onNo}>Cancel</button>
      </span>
    </div>
  );
}

// File chooser with English text. The browser's own <input type="file"> shows its button and
// "no file chosen" in the computer's language, so the real input is hidden and we draw our own.
export function FilePicker({ id, files = [], onChange, multiple = false, accept, label, ariaLabel }) {
  const names = files.map((f) => f.name);
  return (
    <span className="file-picker">
      <label className="btn sm" htmlFor={id}>{label || (multiple ? 'Choose files' : 'Choose file')}</label>
      <input
        id={id}
        className="visually-hidden"
        type="file"
        multiple={multiple}
        accept={accept}
        aria-label={ariaLabel}
        onChange={(e) => { onChange([...e.target.files]); e.target.value = ''; }}
      />
      <span className="muted small file-names" title={names.join(', ')}>
        {names.length === 0 ? 'No file chosen' : names.length === 1 ? names[0] : `${names.length} files: ${names.join(', ')}`}
      </span>
    </span>
  );
}

// a steady colour per class (same class = same colour on every page), from 6 palette colours
export function courseColor(code = '') {
  let h = 0;
  for (const ch of String(code).replace(/-copy$/, '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `var(--c${(h % 6) + 1})`;
}

// NEW: turn web addresses in plain text (announcements, forum posts) into links that open in a new tab
const URL_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
export function Linkify({ text }) {
  if (!text) return null;
  return String(text).split(URL_RE).map((part, i) => (i % 2 === 1
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-link">{part}</a>
    : part));
}
