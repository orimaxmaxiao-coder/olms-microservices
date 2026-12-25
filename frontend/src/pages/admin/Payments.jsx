import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash } from '../../components/ui.jsx';
import { t, useLang } from '../../i18n.js';

// NEW (SRS FR-05): administrator checks payment proofs for paid classes and approves or rejects them
export default function Payments({ onChange }) {
  useLang();
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState(null);
  const [reason, setReason] = useState({});

  const load = () => api('/courses/payments').then(setRows).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => { load(); }, []);

  async function decide(p, approve) {
    setMsg(null);
    try {
      const r = await api(`/courses/payments/${p.id}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: { note: reason[p.id] || '' } });
      setMsg({ type: 'ok', text: r.message });
      load();
      onChange?.();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  // the proof is protected (login token), so it is fetched and opened as a blob
  async function view(p) {
    try {
      const res = await fetch(p.fileUrl, { headers: { Authorization: `Bearer ${localStorage.getItem('olms_token')}` } });
      if (!res.ok) throw new Error('Cannot open the payment proof');
      window.open(URL.createObjectURL(await res.blob()), '_blank', 'noopener');
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  const pending = rows.filter((r) => r.status === 'pending').length;
  return (
    <div className="stack">
      <Flash msg={msg} />
      <p className="muted small" style={{ margin: 0 }}>{t('{n} payment proof(s) waiting. Approving enrolls the student at once; rejecting needs a reason that the student will see.', { n: pending })}</p>
      <div className="panel table-box">
        <table>
          <thead><tr><th>Sent</th><th>Student</th><th>Class</th><th className="c">Amount</th><th>Proof</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="window">{formatDate(p.createdAt)}</td>
                <td><strong>{p.student}</strong><div className="mono small muted">{p.userId}</div></td>
                <td><span className="mono">{p.code}</span> {p.name}</td>
                <td className="c mono">{p.amount.toLocaleString()} THB</td>
                <td><button className="row-link" type="button" onClick={() => view(p)}>{p.fileName}</button></td>
                <td>
                  {p.status === 'pending' && <span className="pill warn">Pending</span>}
                  {p.status === 'approved' && <span className="pill ok">Approved</span>}
                  {p.status === 'rejected' && <span className="pill late" title={p.note}>Rejected</span>}
                </td>
                <td>
                  {p.status === 'pending' ? (
                    <span className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <button className="btn primary sm" type="button" onClick={() => decide(p, true)}>Approve</button>
                      <input type="text" placeholder="Reason to reject" aria-label="Reason to reject" value={reason[p.id] || ''} onChange={(e) => setReason({ ...reason, [p.id]: e.target.value })} style={{ maxWidth: 170 }} />
                      <button className="btn danger sm" type="button" onClick={() => decide(p, false)}>Reject</button>
                    </span>
                  ) : <span className="muted small">{p.note || formatDate(p.decidedAt)}</span>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan="7" className="muted">No payment proofs yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
