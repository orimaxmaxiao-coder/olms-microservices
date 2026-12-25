import { useEffect, useMemo, useState } from 'react';
import { api, formatDate } from '../api.js';
import { PageHead, Flash } from '../components/ui.jsx';
import { Title } from '../components/Icon.jsx';

// NEW: month calendar of assignment and quiz deadlines.
// Data from two services at once: assignment-service + quiz-service.
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export default function CalendarPage({ me, go }) {
  const [items, setItems] = useState([]);
  const [msg, setMsg] = useState(null);
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });

  useEffect(() => {
    Promise.all([api('/assignments/calendar'), api('/quizzes/calendar')])
      .then(([a, q]) => setItems([...a, ...q].sort((x, y) => new Date(x.dueDate) - new Date(y.dueDate))))
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  }, []);

  const byDay = useMemo(() => {
    const m = {};
    for (const it of items) (m[dayKey(new Date(it.dueDate))] ||= []).push(it);
    return m;
  }, [items]);

  // 6 weeks starting on the Monday before the 1st
  const first = new Date(month);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const today = dayKey(new Date());

  const open = (it) => go(me.role === 'teacher' ? { page: 'class', id: it.courseId } : { page: 'course', courseId: it.courseId });
  const shift = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  const now = new Date();
  const soon = items.filter((it) => new Date(it.dueDate) >= now && new Date(it.dueDate) <= new Date(now.getTime() + 14 * 864e5));

  // students: every item is done, still to do, or missed (deadline and late period over, not done)
  const student = me.role === 'student';
  const state = (it) => {
    if (!student) return '';
    if (it.done) return 'done';
    return new Date(it.lateUntil || it.dueDate) < now ? 'missed' : 'todo';
  };
  const MARK = { done: '✓ ', todo: '', missed: '! ' };

  const chip = (it) => {
    const st = state(it);
    return (
      <button
        key={`${it.type}-${it.id}`}
        type="button"
        className={`cal-item ${it.type} ${st}`}
        title={`${it.courseCode} · ${it.title} · due ${formatDate(it.dueDate)}${st ? ` · ${st === 'todo' ? 'to do' : st}` : ''}`}
        onClick={() => open(it)}
      >
        {MARK[st] || ''}{it.type === 'quiz' ? 'Quiz: ' : ''}{it.title}
      </button>
    );
  };

  return (
    <>
      <PageHead role={me.role === 'teacher' ? 'Teacher' : 'Student'} title="Calendar" />
      <Flash msg={msg} />

      <div className="cal-layout">
        <section className="panel cal">
          <div className="cal-head">
            <button className="btn sm" type="button" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
            <h3>{MONTHS[month.getMonth()]} {month.getFullYear()}</h3>
            <button className="btn sm" type="button" onClick={() => shift(1)} aria-label="Next month">›</button>
            <button className="btn sm" type="button" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>Today</button>
          </div>
          <div className="cal-grid" role="grid">
            {WEEKDAYS.map((w) => <div key={w} className="cal-wd">{w}</div>)}
            {days.map((d) => {
              const k = dayKey(d);
              return (
                <div key={k} className={`cal-day ${d.getMonth() !== month.getMonth() ? 'other' : ''} ${k === today ? 'today' : ''}`}>
                  <span className="n">{d.getDate()}</span>
                  {(byDay[k] || []).map(chip)}
                </div>
              );
            })}
          </div>
          <div className="row small muted" style={{ padding: '10px 14px' }}>
            {student ? (
              <>
                <span><span className="cal-dot assignment todo" /> Assignment to do</span>
                <span><span className="cal-dot quiz todo" /> Quiz to do</span>
                <span><span className="cal-dot done" /> ✓ Done</span>
                <span><span className="cal-dot missed" /> ! Missed</span>
              </>
            ) : (
              <>
                <span><span className="cal-dot assignment" /> Assignment deadline</span>
                <span><span className="cal-dot quiz" /> Quiz closes</span>
              </>
            )}
          </div>
        </section>

        <section className="panel board stack">
          <Title icon="clock" tone="warn">Next 14 days</Title>
          <ul className="feed">
            {soon.map((it) => (
              <li key={`${it.type}-${it.id}`} className={`soon-item ${state(it)}`}>
                <button className="row-link" type="button" onClick={() => open(it)}>{it.type === 'quiz' ? 'Quiz: ' : ''}{it.title}</button>
                <span className="window">{it.courseCode} · due {formatDate(it.dueDate)}{it.lateUntil ? ` · late until ${formatDate(it.lateUntil)}` : ''}</span>
                {student && (it.done ? <span className="pill ok">✓ Done</span> : <span className="pill todo">To do</span>)}
              </li>
            ))}
          </ul>
          {soon.length === 0 && <p className="muted small" style={{ margin: 0 }}>Nothing due in the next 14 days.</p>}
        </section>
      </div>
    </>
  );
}
