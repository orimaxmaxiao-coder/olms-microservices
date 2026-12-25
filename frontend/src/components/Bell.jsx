import { useEffect, useRef, useState } from 'react';
import { api, formatDate } from '../api.js';

// NEW: notification bell in the top bar (data from notification-service).
// Checks for new messages every 15 seconds; clicking a message opens that class.
export default function Bell({ onOpenCourse }) {
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const box = useRef(null);

  const load = () =>
    api('/notifications')
      .then((d) => { setData(d); setError(null); })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);

  // close when clicking outside
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  async function openItem(n) {
    setOpen(false);
    if (!n.read) await api(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
    load();
    if (n.courseId) onOpenCourse(n.courseId);
  }

  async function readAll() {
    await api('/notifications/read-all', { method: 'POST' }).catch(() => {});
    load();
  }

  return (
    <div className="bell" ref={box}>
      <button
        className="btn sm bell-btn"
        type="button"
        aria-label={`Notifications, ${data.unread} unread`}
        aria-expanded={open}
        onClick={() => { setOpen(!open); if (!open) load(); }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {data.unread > 0 && <span className="badge">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>

      {open && (
        <div className="bell-panel" role="dialog" aria-label="Notifications">
          <div className="bell-head">
            <strong>Notifications</strong>
            {data.unread > 0 && <button className="linkish" type="button" onClick={readAll}>Mark all as read</button>}
          </div>
          {error && <div className="flash err" style={{ margin: 10 }}>{error}</div>}
          <ul>
            {data.items.map((n) => (
              <li key={n.id}>
                <button type="button" className={n.read ? '' : 'unread'} onClick={() => openItem(n)}>
                  <span className="t">{n.title}</span>
                  {n.body && <span className="b">{n.body}</span>}
                  <span className="d">{formatDate(n.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
          {data.items.length === 0 && !error && <p className="muted small" style={{ padding: '12px 14px', margin: 0 }}>No notifications yet.</p>}
        </div>
      )}
    </div>
  );
}
