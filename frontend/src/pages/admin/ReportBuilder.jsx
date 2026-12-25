import { useEffect, useMemo, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash } from '../../components/ui.jsx';
import { t, useLang } from '../../i18n.js';

// NEW (SRS MR-01): visual report builder — the administrator picks a data source, columns, a filter and the sort order,
// previews the result, exports CSV and saves the setup as a reusable template (no developer needed).
const SOURCES = {
  users: { label: 'Users', load: () => api('/auth/users'), cols: { username: 'Name', userId: 'User ID', role: 'Role', active: 'Active', createdAt: 'Registered' } },
  classes: { label: 'Classes', load: () => api('/courses/all'), cols: { code: 'Class ID', name: 'Class name', teacher: 'Teacher', credits: 'Credits', seats: 'Seats', enrolled: 'Students', fee: 'Fee (THB)', status: 'Status' } },
  payments: { label: 'Payments', load: () => api('/courses/payments'), cols: { createdAt: 'Sent', student: 'Student', userId: 'User ID', code: 'Class ID', name: 'Class name', amount: 'Amount (THB)', status: 'Status', note: 'Note' } },
  issues: { label: 'Issue reports', load: () => api('/audit/issues'), cols: { createdAt: 'Reported', username: 'User', role: 'Role', page: 'Page', description: 'Problem', status: 'Status' } },
  events: { label: 'Events', load: () => api('/audit/events?limit=500').then((r) => r.items), cols: { id: 'ID', type: 'Event type', receivedAt: 'Time' } }
};
const DATE_COLS = ['createdAt', 'receivedAt'];
const show = (k, v) => (v === null || v === undefined ? '' : DATE_COLS.includes(k) ? formatDate(v) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));
const csvCell = (v) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export default function ReportBuilder() {
  useLang();
  const [source, setSource] = useState('users');
  const [cols, setCols] = useState(Object.keys(SOURCES.users.cols));
  const [filterCol, setFilterCol] = useState('');
  const [filterText, setFilterText] = useState('');
  const [sort, setSort] = useState({ col: '', dir: 'asc' });
  const [data, setData] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState(null);

  const loadTemplates = () => api('/audit/reports').then(setTemplates).catch(() => {});
  useEffect(() => { loadTemplates(); }, []);
  useEffect(() => {
    setData([]);
    SOURCES[source].load().then(setData).catch((e) => setMsg({ type: 'err', text: e.message }));
  }, [source]);

  function changeSource(s, config) {
    setSource(s);
    setCols(config?.columns || Object.keys(SOURCES[s].cols));
    setFilterCol(config?.filter?.col || '');
    setFilterText(config?.filter?.text || '');
    setSort(config?.sort || { col: '', dir: 'asc' });
  }

  const rows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    let r = data.filter((row) => !q || (filterCol ? [filterCol] : cols).some((c) => show(c, row[c]).toLowerCase().includes(q)));
    if (sort.col) {
      r = [...r].sort((a, b) => {
        const x = a[sort.col], y = b[sort.col];
        const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''));
        return sort.dir === 'asc' ? cmp : -cmp;
      });
    }
    return r;
  }, [data, cols, filterCol, filterText, sort]);

  const labels = SOURCES[source].cols;
  const config = { columns: cols, filter: { col: filterCol, text: filterText }, sort };

  function exportCsv(fileName) {
    const lines = [cols.map((c) => csvCell(labels[c])).join(',')].concat(rows.map((r) => cols.map((c) => csvCell(show(c, r[c]))).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(fileName || `report-${source}`).replace(/[^\w\-]+/g, '_')}.csv`;
    a.click();
  }

  async function save() {
    setMsg(null);
    try {
      const r = await api('/audit/reports', { method: 'POST', body: { name, source, config } });
      setMsg({ type: 'ok', text: r.message });
      setName('');
      loadTemplates();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  async function remove(t) {
    await api(`/audit/reports/${t.id}`, { method: 'DELETE' }).catch(() => {});
    loadTemplates();
  }

  const toggleCol = (c) => setCols(cols.includes(c) ? cols.filter((x) => x !== c) : Object.keys(labels).filter((x) => x === c || cols.includes(x)));

  return (
    <div className="stack">
      <Flash msg={msg} />
      <div className="panel stack report-builder">
        <div className="row" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field">
            <label htmlFor="rb-source">1. Data source</label>
            <select id="rb-source" value={source} onChange={(e) => changeSource(e.target.value)}>
              {Object.entries(SOURCES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rb-fcol">3. Filter</label>
            <span className="row" style={{ gap: 6 }}>
              <select id="rb-fcol" value={filterCol} onChange={(e) => setFilterCol(e.target.value)}>
                <option value="">Any column</option>
                {cols.map((c) => <option key={c} value={c}>{labels[c]}</option>)}
              </select>
              <input type="text" aria-label="Filter text" placeholder="contains…" value={filterText} onChange={(e) => setFilterText(e.target.value)} style={{ maxWidth: 160 }} />
            </span>
          </div>
          <div className="field">
            <label htmlFor="rb-sort">4. Sort by</label>
            <span className="row" style={{ gap: 6 }}>
              <select id="rb-sort" value={sort.col} onChange={(e) => setSort({ ...sort, col: e.target.value })}>
                <option value="">(as loaded)</option>
                {cols.map((c) => <option key={c} value={c}>{labels[c]}</option>)}
              </select>
              <select aria-label="Sort direction" value={sort.dir} onChange={(e) => setSort({ ...sort, dir: e.target.value })}>
                <option value="asc">A → Z</option>
                <option value="desc">Z → A</option>
              </select>
            </span>
          </div>
        </div>
        <fieldset className="col-pick">
          <legend>2. Columns</legend>
          {Object.entries(labels).map(([c, l]) => (
            <label key={c} className="check"><input type="checkbox" checked={cols.includes(c)} onChange={() => toggleCol(c)} /> {l}</label>
          ))}
        </fieldset>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn primary" type="button" disabled={!cols.length} onClick={() => exportCsv()}>{t('Export CSV ({n} rows)', { n: rows.length })}</button>
          <input type="text" aria-label="Report name" placeholder="Report name" value={name} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 220 }} />
          <button className="btn" type="button" disabled={!name.trim() || !cols.length} onClick={save}>Save as template</button>
        </div>
      </div>

      {templates.length > 0 && (
        <div className="panel stack">
          <strong>Saved report templates</strong>
          {templates.map((t) => (
            <div key={t.id} className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span><strong>{t.name}</strong> <span className="muted small">· {SOURCES[t.source]?.label} · {t.config.columns.length} columns</span></span>
              <span className="row" style={{ gap: 6 }}>
                <button className="btn sm" type="button" onClick={() => changeSource(t.source, t.config)}>Open</button>
                <button className="btn sm danger" type="button" onClick={() => remove(t)}>Delete</button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="panel table-box">
        <table>
          <thead><tr>{cols.map((c) => <th key={c}>{labels[c]}</th>)}</tr></thead>
          <tbody>
            {rows.slice(0, 50).map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => <td key={c}>{show(c, r[c])}</td>)}</tr>)}
            {rows.length === 0 && <tr><td colSpan={cols.length || 1} className="muted">No rows.</td></tr>}
          </tbody>
        </table>
        {rows.length > 50 && <p className="muted small">{t('Preview shows 50 of {n} rows; the CSV has all of them.', { n: rows.length })}</p>}
      </div>
    </div>
  );
}
