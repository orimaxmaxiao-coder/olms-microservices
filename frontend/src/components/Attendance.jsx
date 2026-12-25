import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { Flash } from './ui.jsx';
import { Title } from './Icon.jsx';

// NEW: attendance (attendance-service)

const left = (closesAt) => {
  const s = Math.max(0, Math.round((new Date(closesAt) - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// re-render every second while something is counting down
function useTick(active) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
}

// ---------- teacher ----------
export function TeacherAttendance({ courseId, canEdit }) {
  const [data, setData] = useState(null);
  const [live, setLive] = useState(null);        // the open check-in (code, present list)
  const [openId, setOpenId] = useState(null);    // a finished check-in expanded below
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState({ title: '', minutes: 10 });
  const [msg, setMsg] = useState(null);

  const load = () =>
    api(`/attendance/course/${courseId}`)
      .then((d) => {
        setData(d);
        const open = d.sessions.find((s) => s.open);
        if (open) return api(`/attendance/sessions/${open.id}`).then(setLive);
        setLive(null);
        return null;
      })
      .catch((e) => setMsg({ type: 'err', text: e.message }));

  useEffect(() => {
    load();
  }, [courseId]);
  // while a check-in is open, refresh the present list every 3 seconds
  useEffect(() => {
    if (!live?.open) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [live?.id, live?.open]);
  useTick(Boolean(live?.open));
  useEffect(() => {
    if (live?.open && new Date(live.closesAt) <= new Date()) load(); // time is up
  });

  async function start(e) {
    e.preventDefault();
    setMsg(null);
    try {
      await api('/attendance/sessions', { method: 'POST', body: { courseId, title: form.title.trim(), minutes: Number(form.minutes) || 10 } });
      setForm({ title: '', minutes: 10 });
      await load();
      setTimeout(load, 1500); // pick up the live panel even if the first answer was a moment early
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }
  async function close() {
    await api(`/attendance/sessions/${live.id}/close`, { method: 'POST' }).catch((e) => setMsg({ type: 'err', text: e.message }));
    load();
  }
  async function toggle(sessionId, st, refresh) {
    try {
      await api(`/attendance/sessions/${sessionId}/students/${st.studentId}`, { method: 'PUT', body: { present: !st.present } });
      await refresh();
      load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  const showDetail = (id) => {
    if (openId === id) { setOpenId(null); return; }
    setOpenId(id);
    setDetail(null);
    api(`/attendance/sessions/${id}`).then(setDetail).catch((e) => setMsg({ type: 'err', text: e.message }));
  };

  if (!data) return <Flash msg={msg} />;
  const presentNow = live ? live.students.filter((s) => s.present).length : 0;

  const roster = (d, refresh) => (
    <ul className="roster">
      {d.students.map((st) => (
        <li key={st.studentId} className={st.present ? 'present' : ''}>
          <span><strong>{st.username}</strong> <span className="mono small muted">{st.userId}</span></span>
          <span className="row" style={{ gap: 8 }}>
            {st.present ? <span className="pill ok">Present{st.byTeacher ? ' (by teacher)' : ''}</span> : <span className="pill">Absent</span>}
            {!d.locked && (
              <button className="linkish" type="button" onClick={() => toggle(d.id, st, refresh)}>{st.present ? 'Mark absent' : 'Mark present'}</button>
            )}
          </span>
        </li>
      ))}
      {d.students.length === 0 && <li className="muted small">No students enrolled.</li>}
    </ul>
  );

  return (
    <section className="stack">
      <Title icon="check" tone="teal">Attendance</Title>
      <Flash msg={msg} />

      {live?.open ? (
        <div className="panel checkin-live">
          <div className="stack" style={{ gap: 4, alignItems: 'center' }}>
            <span className="eyebrow">{live.title} · show this code to the class</span>
            <span className="big-code mono" aria-label={`Check-in code ${live.code.split('').join(' ')}`}>{live.code}</span>
            <span className="muted">Closes in <strong className="mono">{left(live.closesAt)}</strong> · <strong>{presentNow}</strong> / {live.students.length} checked in</span>
            <button className="btn danger sm" type="button" onClick={close}>Close check-in now</button>
          </div>
          {roster(live, () => Promise.resolve())}
        </div>
      ) : canEdit && (
        <form className="panel row" style={{ padding: 16 }} onSubmit={start} noValidate>
          <input type="text" aria-label="Check-in title" placeholder="Title (e.g. Week 3 lecture)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} style={{ flex: '1 1 220px', width: 'auto' }} />
          <label className="row small" style={{ gap: 6 }}>
            Open for
            <input className="score-input" type="number" min="1" max="180" value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} aria-label="Minutes open" />
            minutes
          </label>
          <button className="btn primary sm" type="submit">Start check-in</button>
        </form>
      )}

      <div className="two-col">
        <div className="panel table-box">
          <table style={{ minWidth: 0 }}>
            <thead><tr><th>Check-in</th><th className="c">Present</th><th /></tr></thead>
            <tbody>
              {data.sessions.map((s) => (
                <tr key={s.id}>
                  <td>
                    <strong>{s.title}</strong> {s.open && <span className="pill ok">Open</span>}
                    <div className="window">{formatDate(s.opensAt)}</div>
                    {openId === s.id && detail && roster(detail, () => api(`/attendance/sessions/${s.id}`).then(setDetail))}
                  </td>
                  <td className="c mono">{s.present}/{s.total}</td>
                  <td>{!s.open && <button className="linkish" type="button" onClick={() => showDetail(s.id)}>{openId === s.id ? 'Hide' : 'Details'}</button>}</td>
                </tr>
              ))}
              {data.sessions.length === 0 && <tr><td colSpan="3" className="muted">No check-ins yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="panel table-box">
          <table style={{ minWidth: 0 }}>
            <thead><tr><th>Student</th><th className="c">Attended</th><th className="c">Rate</th></tr></thead>
            <tbody>
              {data.students.map((st) => (
                <tr key={st.studentId}>
                  <td><strong>{st.username}</strong><div className="mono small muted">{st.userId}</div></td>
                  <td className="c mono">{st.present}/{st.sessions}</td>
                  <td className="c mono">
                    {st.rate === null ? '—' : <span className={st.rate < 80 ? 'rate-low' : ''}>{st.rate}%</span>}
                  </td>
                </tr>
              ))}
              {data.students.length === 0 && <tr><td colSpan="3" className="muted">No students enrolled.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

// ---------- student ----------
export function StudentAttendance({ courseId }) {
  const [data, setData] = useState(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState(null);

  const load = () => api(`/attendance/course/${courseId}`).then(setData).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
    const t = setInterval(load, 15000); // notice a newly opened check-in
    return () => clearInterval(t);
  }, [courseId]);
  useTick(Boolean(data?.openSession && !data.openSession.checkedIn));

  async function checkIn(e) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setMsg({ type: 'err', text: 'The code has 6 digits.' });
    try {
      await api('/attendance/check-in', { method: 'POST', body: { courseId, code: code.trim() } });
      setMsg(null); // the green "You are checked in" line below says it
      setCode('');
      load();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  if (!data) return <Flash msg={msg} />;
  const open = data.openSession;

  return (
    <section className="stack">
      <div className="section-head">
        <Title icon="check" tone="teal">Attendance</Title>
        <span className="muted small">
          {data.total ? <>Attended <strong>{data.present}/{data.total}</strong> · <span className={data.rate < 80 ? 'rate-low' : ''}>{data.rate}%</span></> : 'No finished check-ins yet'}
        </span>
      </div>
      <Flash msg={msg} />
      {open && !open.checkedIn && (
        <form className="panel checkin-box" onSubmit={checkIn} noValidate>
          <div className="stack" style={{ gap: 2 }}>
            <strong>Check-in is open: {open.title}</strong>
            <span className="muted small">Closes in <span className="mono">{left(open.closesAt)}</span></span>
          </div>
          <input className="code-input mono" type="text" inputMode="numeric" maxLength={6} autoComplete="off" placeholder="000000" aria-label="Check-in code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <button className="btn primary" type="submit">Check in</button>
        </form>
      )}
      {open && open.checkedIn && <div className="flash ok">You are checked in for {open.title}. ✓</div>}
      <div className="panel table-box">
        <table style={{ minWidth: 0 }}>
          <thead><tr><th>Check-in</th><th>Date</th><th>Status</th></tr></thead>
          <tbody>
            {data.sessions.map((s) => (
              <tr key={s.id}>
                <td>{s.title}</td>
                <td className="window">{formatDate(s.opensAt)}</td>
                <td>{s.status === 'present' ? <span className="pill ok">Present</span> : s.status === 'open' ? <span className="pill warn">Open now</span> : <span className="pill late">Absent</span>}</td>
              </tr>
            ))}
            {data.sessions.length === 0 && <tr><td colSpan="3" className="muted">No check-ins yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
