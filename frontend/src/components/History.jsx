import { useState } from 'react';
import { api, formatDate } from '../api.js';
import { FileTag } from './ui.jsx';

// NEW: list of the files a student submitted for one assignment
export function FileList({ files }) {
  if (!files || files.length === 0) return <span className="muted small">Not submitted</span>;
  return (
    <span className="file-list">
      {files.map((f, i) => <FileTag key={i} name={f.name} url={f.url} />)}
    </span>
  );
}

// NEW: "History (n)" toggle that loads every version from assignment-service
export function History({ url, versions }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  if (!versions || versions < 2) return null;

  function toggle() {
    if (!open && !list) api(url).then(setList).catch((e) => setError(e.message));
    setOpen(!open);
  }

  return (
    <div className="history">
      <button className="linkish" type="button" onClick={toggle} aria-expanded={open}>
        {open ? 'Hide history' : `History (${versions} versions)`}
      </button>
      {open && (
        <ol className="versions">
          {error && <li className="muted small">{error}</li>}
          {(list || []).map((v) => (
            <li key={v.version}>
              <span className="window">
                v{v.version} · {formatDate(v.submittedAt)} {v.isLate && <span className="pill late">Late</span>}
              </span>
              <FileList files={v.files} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
