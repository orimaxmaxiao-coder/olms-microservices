import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { PageHead, Flash } from '../components/ui.jsx';

// NEW: site-wide search. API composition: the page asks four services at the same time and merges the answers.
const SOURCES = [
  ['course-service', '/courses/search'],
  ['assignment-service', '/assignments/search'],
  ['quiz-service', '/quizzes/search'],
  ['forum-service', '/forum/search']
];
const LABEL = { course: 'Classes', assignment: 'Assignments', quiz: 'Quizzes', material: 'Materials', announcement: 'Announcements', thread: 'Discussion' };
const ICON = { course: '🏫', assignment: '📝', quiz: '❓', material: '📄', announcement: '📢', thread: '💬' };

function mark(text, q) {
  if (!text || !q) return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}
const snippet = (text, q) => {
  if (!text) return '';
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  const s = Math.max(0, i - 40);
  return (s > 0 ? '…' : '') + text.slice(s, s + 140) + (text.length > s + 140 ? '…' : '');
};

export default function Search({ me, q, go }) {
  const [res, setRes] = useState(null);
  const [failed, setFailed] = useState([]);

  useEffect(() => {
    if (!q || q.trim().length < 2) { setRes([]); return; }
    setRes(null);
    Promise.allSettled(SOURCES.map(([, url]) => api(`${url}?q=${encodeURIComponent(q.trim())}`))).then((all) => {
      setFailed(SOURCES.filter((_, i) => all[i].status === 'rejected').map(([name]) => name));
      setRes(all.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])));
    });
  }, [q]);

  const teacher = me.role === 'teacher';
  const open = (r) => {
    if (r.type === 'material' && r.url) return window.open(r.url, '_blank', 'noopener');
    if (r.type === 'assignment' && teacher) return go({ page: 'assignment', id: r.id, courseId: r.courseId });
    if (r.type === 'quiz' && teacher) return go({ page: 'quiz-results', id: r.id, courseId: r.courseId });
    return go(teacher ? { page: 'class', id: r.courseId } : { page: 'course', courseId: r.courseId });
  };
  const groups = Object.keys(LABEL).map((t) => [t, (res || []).filter((r) => r.type === t)]).filter(([, l]) => l.length);

  return (
    <>
      <PageHead role="Search" title={`Results for “${q || ''}”`} />
      {failed.length > 0 && <Flash msg={{ type: 'err', text: `Some results are missing: ${failed.join(', ')} did not answer. The rest still works.` }} />}
      {res === null && <p className="muted">Searching…</p>}
      {res && res.length === 0 && <div className="panel empty">Nothing found{q && q.trim().length < 2 ? ' — type at least 2 letters' : ''}.</div>}
      {groups.map(([type, list]) => (
        <section key={type} className="stack" style={{ gap: 8 }}>
          <h3>{ICON[type]} {LABEL[type]} <span className="muted small">({list.length})</span></h3>
          <div className="panel">
            <ul className="threads">
              {list.map((r) => (
                <li key={`${r.type}-${r.id}`}>
                  <button type="button" onClick={() => open(r)}>
                    <span className="t">{mark(r.title, q)}</span>
                    {r.text && <span className="b">{mark(snippet(r.text, q), q)}</span>}
                    <span className="d mono">{r.courseCode}{r.date ? ` · ${formatDate(r.date)}` : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ))}
    </>
  );
}
