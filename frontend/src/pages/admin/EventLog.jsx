import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash } from '../../components/ui.jsx';

// NEW: every RabbitMQ event stored by audit-service, newest first
export default function EventLog() {
  const [data, setData] = useState({ counts: [], items: [] });
  const [type, setType] = useState('');
  const [openId, setOpenId] = useState(null);
  const [msg, setMsg] = useState(null);

  const load = () =>
    api(`/audit/events?limit=200${type ? `&type=${encodeURIComponent(type)}` : ''}`)
      .then((d) => { setData(d); setMsg(null); })
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [type]);

  const total = data.counts.reduce((s, c) => s + c.count, 0);
  const groups = [...new Set(data.counts.map((c) => c.type.split('.')[0]))];

  // one short line describing the event
  const summary = (e) => {
    const p = e.payload || {};
    const who = p.studentName || p.username || '';
    const what = p.title || p.name || p.fileName || '';
    const where = p.courseCode || p.code || '';
    return [who, what, where].filter(Boolean).join(' · ');
  };

  return (
    <>
      <Flash msg={msg} />
      <div className="toolbar">
        <div className="seg" role="tablist" aria-label="Event type">
          <button type="button" role="tab" aria-selected={type === ''} onClick={() => setType('')}>All<span className="count">{total}</span></button>
          {groups.map((g) => (
            <button key={g} type="button" role="tab" aria-selected={type === g} onClick={() => setType(g)}>
              {g}<span className="count">{data.counts.filter((c) => c.type.startsWith(`${g}.`)).reduce((s, c) => s + c.count, 0)}</span>
            </button>
          ))}
        </div>
        <span className="muted small">Updates every 5 seconds</span>
      </div>

      <div className="panel table-box">
        <table>
          <thead><tr><th>Time</th><th>Event</th><th>Details</th><th /></tr></thead>
          <tbody>
            {data.items.map((e) => (
              <tr key={e.id}>
                <td className="window">{formatDate(e.receivedAt)}</td>
                <td><span className="pill mono">{e.type}</span></td>
                <td>
                  {summary(e) || <span className="muted small">—</span>}
                  {openId === e.id && <pre className="json">{JSON.stringify(e.payload, null, 2)}</pre>}
                </td>
                <td><button className="linkish" type="button" onClick={() => setOpenId(openId === e.id ? null : e.id)}>{openId === e.id ? 'Hide' : 'JSON'}</button></td>
              </tr>
            ))}
            {data.items.length === 0 && <tr><td colSpan="4" className="muted">No events yet. Use the system (enroll, submit, score…) and they appear here.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
