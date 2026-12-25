import { useState } from 'react';
import { api, lastError } from '../api.js';
import Icon from './Icon.jsx';

// NEW (SRS MR-03): "Report issue" — sends the problem with the page, browser and last error to the administrator.
export default function ReportIssue({ me, page }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function send(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api('/audit/issues', {
        method: 'POST',
        body: { description: text, page: page || window.location.pathname, browser: navigator.userAgent, lastError: lastError(), username: me?.username }
      });
      setMsg({ type: 'ok', text: r.message });
      setText('');
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="btn sm icon-only" type="button" title="Report issue" aria-label="Report issue" onClick={() => { setOpen(true); setMsg(null); }}>
        <Icon name="alert" size={16} />
      </button>
      {open && (
        <div className="modal-back" role="presentation" onClick={() => setOpen(false)}>
          <form className="panel modal stack" role="dialog" aria-label="Report issue" onClick={(e) => e.stopPropagation()} onSubmit={send}>
            <h3 style={{ margin: 0 }}>Report issue</h3>
            <p className="muted small" style={{ margin: 0 }}>Describe what went wrong. Your name, this page, your browser and the last error message are sent with it.</p>
            <textarea rows="5" value={text} onChange={(e) => setText(e.target.value)} placeholder="What happened? What did you expect?" aria-label="Problem description" />
            {lastError() && <div className="muted small">Last error: <span className="mono">{lastError()}</span></div>}
            {msg && <div className={`flash ${msg.type}`}>{msg.text}</div>}
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" type="button" onClick={() => setOpen(false)}>Close</button>
              <button className="btn primary" type="submit" disabled={busy || text.trim().length < 5}>Send report</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
