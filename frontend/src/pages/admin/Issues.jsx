import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash } from '../../components/ui.jsx';
import Icon from '../../components/Icon.jsx';

const FILTERS = [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All']];

// short browser name from the user agent, e.g. "Chrome 131 · Windows"
function browserName(ua = '') {
  const b = /Edg\/(\d+)/.exec(ua) ? `Edge ${/Edg\/(\d+)/.exec(ua)[1]}` : /Chrome\/(\d+)/.exec(ua) ? `Chrome ${/Chrome\/(\d+)/.exec(ua)[1]}`
    : /Firefox\/(\d+)/.exec(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)[1]}` : /Safari\//.test(ua) ? 'Safari' : ua.slice(0, 30);
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${b} · ${os}` : b;
}

// NEW (SRS MR-03): problems reported with the "Report issue" button
export default function Issues({ onChange }) {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('open');
  const [msg, setMsg] = useState(null);
  const load = () => api('/audit/issues').then(setRows).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => { load(); }, []);

  async function resolve(i) {
    try {
      const r = await api(`/audit/issues/${i.id}/resolve`, { method: 'PUT' });
      setMsg({ type: 'ok', text: r.message });
      load();
      onChange?.();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  const count = (f) => (f === 'all' ? rows.length : rows.filter((i) => i.status === f).length);
  const shown = rows.filter((i) => filter === 'all' || i.status === filter);

  return (
    <div className="stack">
      <Flash msg={msg} />
      <div className="issues-head">
        <div className="seg" role="tablist" aria-label="Issue status">
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>
              {label}<span className="count">{count(k)}</span>
            </button>
          ))}
        </div>
        <span className="muted small">Reported with the “Report issue” button. Page, browser and the last error are added automatically.</span>
      </div>

      {shown.length === 0 ? (
        <div className="panel empty issue-empty">
          <Icon name="check" size={22} />
          <div>{filter === 'open' ? 'No open issues. Everything reported has been resolved.' : 'No issues here.'}</div>
        </div>
      ) : (
        <ul className="issue-list">
          {shown.map((i) => (
            <li key={i.id} className={`panel issue ${i.status}`}>
              <div className="issue-avatar" data-no-i18n aria-hidden="true">{(i.username || '?').slice(0, 1).toUpperCase()}</div>
              <div className="issue-main">
                <div className="issue-top">
                  <strong data-no-i18n>{i.username}</strong>
                  <span className="pill">{i.role}</span>
                  <span className="window">{formatDate(i.createdAt)}</span>
                </div>
                <p className="issue-text" data-no-i18n>{i.description}</p>
                <div className="issue-ctx">
                  <span className="ctx-chip"><Icon name="layers" size={13} />Page <b className="mono" data-no-i18n>{i.page}</b></span>
                  <span className="ctx-chip" title={i.browser}><Icon name="server" size={13} /><span data-no-i18n>{browserName(i.browser)}</span></span>
                  {i.lastError && <span className="ctx-chip err"><Icon name="alert" size={13} /><span className="mono" data-no-i18n>{i.lastError}</span></span>}
                </div>
              </div>
              <div className="issue-side">
                {i.status === 'open' ? (
                  <>
                    <span className="pill warn">Open</span>
                    <button className="btn sm primary" type="button" onClick={() => resolve(i)}><Icon name="check" size={14} />Mark resolved</button>
                  </>
                ) : (
                  <>
                    <span className="pill ok">Resolved</span>
                    {i.resolvedAt && <span className="window">{formatDate(i.resolvedAt)}</span>}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
