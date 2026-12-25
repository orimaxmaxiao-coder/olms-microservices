import { useEffect, useState } from 'react';
import { api } from '../api.js';

export { progressOf } from '../lib.js';
import { progressOf } from '../lib.js';

export function Bar({ percent, small }) {
  if (percent === null || percent === undefined) return <span className="muted small">—</span>;
  const tone = percent >= 80 ? 'ok' : percent >= 50 ? 'mid' : 'low';
  return (
    <span className={`progress ${small ? 'small' : ''}`} role="progressbar" aria-valuenow={percent} aria-valuemin="0" aria-valuemax="100" aria-label={`Progress ${percent}%`}>
      <span className={`fill ${tone}`} style={{ width: `${percent}%` }} />
      <span className="label mono">{percent}%</span>
    </span>
  );
}

export function StudentProgress({ courseId, bare }) {
  const [p, setP] = useState(null);
  useEffect(() => {
    Promise.all([
      api(`/assignments/mine/${courseId}`),
      api(`/quizzes/course/${courseId}`),
      api(`/attendance/course/${courseId}`).catch(() => ({ present: 0, total: 0 }))
    ]).then(([a, q, att]) => {
      const parts = {
        submitted: a.assignments.filter((x) => x.submitted).length, assignments: a.assignments.length,
        quizzesDone: q.filter((x) => x.done).length, quizzes: q.length,
        attended: att.present || 0, sessions: att.total || 0
      };
      setP({ ...parts, percent: progressOf(parts) });
    }).catch(() => setP(null));
  }, [courseId]);
  if (!p) return null;
  if (bare) {
    return (
      <div className="hero-progress">
        <div className="row small" style={{ justifyContent: 'space-between', gap: 8 }}>
          <strong>My progress</strong>
          <span className="muted">Assignments {p.submitted}/{p.assignments} · Quizzes {p.quizzesDone}/{p.quizzes} · Attendance {p.attended}/{p.sessions}</span>
        </div>
        <Bar percent={p.percent} />
      </div>
    );
  }
  return (
    <div className="panel progress-card">
      <div className="section-head">
        <strong>My progress</strong>
        <span className="muted small">
          Assignments {p.submitted}/{p.assignments} · Quizzes {p.quizzesDone}/{p.quizzes} · Attendance {p.attended}/{p.sessions}
        </span>
      </div>
      <Bar percent={p.percent} />
    </div>
  );
}
