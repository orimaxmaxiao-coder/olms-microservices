import { useEffect, useState } from 'react';
import { api, getSession } from '../../api.js';
import { PageHead, Flash, courseColor } from '../../components/ui.jsx';
import { t, useLang } from '../../i18n.js';

const EMPTY = { code: '', name: '', credits: 3, seats: 40, fee: 0 };

// Teacher main page: Active / Ended tabs. The create form stays hidden until "+ Create class" is clicked.
export default function TeacherClasses({ me, go, initialTab }) {
  useLang();
  const [courses, setCourses] = useState([]);
  const [tab, setTab] = useState(initialTab || 'open');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  // classes from course-service + assignment counts from assignment-service
  const load = () =>
    Promise.all([api('/courses/mine'), api('/assignments/counts')])
      .then(([list, counts]) => setCourses(list.map((c) => ({ ...c, assignments: counts[c.id] || 0 }))))
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, []);

  async function create(e) {
    e.preventDefault();
    setMsg(null);
    const body = { code: form.code.trim(), name: form.name.trim(), credits: Number(form.credits), seats: Number(form.seats), fee: Math.max(0, Number(form.fee) || 0) };
    if (!body.code || !body.name || !body.credits || !body.seats) {
      return setMsg({ type: 'err', text: 'Fill in class ID, name, credits and seats.' });
    }
    try {
      await api('/courses', { method: 'POST', body });
      setMsg({ type: 'ok', text: `Class ${body.code} ${body.name} created.` });
      setForm(EMPTY);
      setShowCreate(false);
      setTab('open');
      load();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  const open = courses.filter((c) => c.status === 'open');
  const ended = courses.filter((c) => c.status === 'ended');
  const list = tab === 'open' ? open : ended;

  return (
    <>
      <PageHead role="Teacher" title="My classes"
        sub={t('Welcome back, {name}. Here are the classes you teach.', { name: getSession()?.user?.username || '' })}
        side={{ main: open.length, label: t('Active classes'), sub: t('{n} students enrolled', { n: open.reduce((n, c) => n + (c.enrolled || 0), 0) }), good: true }} />
      <div className="toolbar">
        <div className="seg" role="tablist" aria-label="Class status">
          <button type="button" role="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}>
            Active classes<span className="count">{open.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'ended'} onClick={() => setTab('ended')}>
            Ended classes<span className="count">{ended.length}</span>
          </button>
        </div>
        {!showCreate && (
          <button className="btn primary" type="button" onClick={() => { setShowCreate(true); setMsg(null); }}>
            + Create class
          </button>
        )}
      </div>

      <Flash msg={msg} />

      {showCreate && (
        <form className="panel stack" style={{ padding: 20, maxWidth: 560 }} onSubmit={create} noValidate>
          <h3>Create a class</h3>
          <div className="field">
            <label htmlFor="c-code">Class ID :</label>
            <input id="c-code" type="text" placeholder="977-110" value={form.code} onChange={set('code')} />
          </div>
          <div className="field">
            <label htmlFor="c-name">Name :</label>
            <input id="c-name" type="text" placeholder="Software Engineering" value={form.name} onChange={set('name')} />
          </div>
          <div className="field">
            <label htmlFor="c-credits">Credits :</label>
            <input id="c-credits" type="number" min="1" max="10" value={form.credits} onChange={set('credits')} />
          </div>
          <div className="field">
            <label htmlFor="c-teacher">Teacher :</label>
            <input id="c-teacher" type="text" value={me.username} disabled />
          </div>
          <div className="field">
            <label htmlFor="c-seats">Seats full :</label>
            <input id="c-seats" type="number" min="1" value={form.seats} onChange={set('seats')} />
          </div>
          <div className="field">
            <label htmlFor="c-fee">Fee (THB) :</label>
            <input id="c-fee" type="number" min="0" step="100" value={form.fee} onChange={set('fee')} />
            <span className="muted small">0 = free. With a fee, students send a payment proof and an admin approves it.</span>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" type="button" onClick={() => { setShowCreate(false); setForm(EMPTY); }}>Cancel</button>
            <button className="btn primary" type="submit">Create</button>
          </div>
        </form>
      )}

      <div className="cards">
        {list.map((c) => (
          <button key={c.id} type="button" className="panel course clickable" style={{ '--course': courseColor(c.code) }} onClick={() => go({ page: 'class', id: c.id })}>
            <div className="top">
              <span className="mono">{c.code}</span>
              <span>{c.credits} credits</span>
              {c.status === 'ended' && <span className="pill">Ended</span>}
            </div>
            <div className="name">{c.name}</div>
            <div className="meta">
              <span>Students <span className="mono">{c.enrolled}/{c.seats}</span></span>
              <span>Assignments <span className="mono">{c.assignments}</span></span>
            </div>
          </button>
        ))}
      </div>
      {list.length === 0 && (
        <div className="panel empty">
          {tab === 'open' ? 'No active classes. Click "+ Create class" to add one.' : 'No ended classes yet.'}
        </div>
      )}
    </>
  );
}
