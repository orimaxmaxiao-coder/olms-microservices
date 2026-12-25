import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash, STATUS } from '../../components/ui.jsx';
import QuizAnswer, { verdict } from '../../components/QuizAnswer.jsx';
import { TYPE_LABEL } from './QuizBuilder.jsx';
import Icon, { Title } from '../../components/Icon.jsx';

// NEW: one student's answers; the teacher gives points for short answers
function GradePanel({ quizId, studentId, locked, onSaved }) {
  const [d, setD] = useState(null);
  const [pts, setPts] = useState({});
  const [msg, setMsg] = useState(null);
  const load = () => api(`/quizzes/${quizId}/attempts/${studentId}`).then((x) => {
    setD(x);
    setPts(Object.fromEntries(x.questions.map((q, i) => [i, q.manualPoints ?? ''])));
  }).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => { load(); }, [studentId]);

  async function save() {
    const scores = {};
    d.questions.forEach((q, i) => { if (q.type === 'short') scores[i] = pts[i] === '' ? null : Number(pts[i]); });
    try {
      const r = await api(`/quizzes/${quizId}/attempts/${studentId}/manual`, { method: 'PUT', body: { scores } });
      setMsg({ type: 'ok', text: `${r.message}. Score now ${r.score}/${r.maxScore}.` });
      load();
      onSaved();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  if (!d) return <Flash msg={msg} />;
  const hasShort = d.questions.some((q) => q.type === 'short');
  return (
    <div className="stack grade-panel">
      <Flash msg={msg} />
      {d.questions.map((q, i) => (
        <div key={i} className="stack" style={{ gap: 6 }}>
          <div className="section-head">
            <strong>{i + 1}. {q.text}</strong>
            {q.type === 'short' ? (
              <label className="row small" style={{ gap: 6 }}>
                Points
                <input className="score-input" type="number" min="0" max={q.points} step="0.5" disabled={locked} aria-label={`Points for question ${i + 1}`}
                  value={pts[i]} onChange={(e) => setPts({ ...pts, [i]: e.target.value })} />
                / {q.points}
              </label>
            ) : verdict(q)}
          </div>
          <QuizAnswer q={q} who={`${d.username}'s`} />
        </div>
      ))}
      {hasShort && !locked && <button className="btn primary sm" type="button" style={{ alignSelf: 'flex-end' }} onClick={save}>Save points</button>}
    </div>
  );
}

// NEW: teacher sees every student's quiz score + how many got each question right
export default function QuizResults({ quizId, courseId, go }) {
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [grading, setGrading] = useState(null); // studentId whose answers are open

  const load = () => api(`/quizzes/${quizId}/results`).then(setData).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, [quizId]);

  async function remove() {
    try {
      await api(`/quizzes/${quizId}`, { method: 'DELETE' });
      go({ page: 'class', id: courseId });
    } catch (e) {
      setConfirmDelete(false);
      setMsg({ type: 'err', text: e.message });
    }
  }

  if (!data) return <Flash msg={msg} />;
  const { course, quiz, questions, rows, maxScore, average, needsGrading } = data;
  const finished = rows.filter((r) => r.score !== null).length;

  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb">
        <button type="button" onClick={() => go({ page: 'classes' })}>My classes</button>
        <span>›</span>
        <button type="button" onClick={() => go({ page: 'class', id: courseId })}>{course.code} {course.name}</button>
        <span>›</span>
        <span>{quiz.title}</span>
      </nav>
      <div className="section-head">
        <div className="page-head">
          <span className="eyebrow">
            Quiz · {maxScore === null ? `random ${quiz.pickCount} questions per student` : `max ${maxScore} point(s)`}
            {quiz.timeLimit ? ` · ${quiz.timeLimit} min limit` : ''}{quiz.shuffle ? ' · shuffled' : ''}
          </span>
          <h2>{quiz.title} {STATUS[quiz.status]}</h2>
          <span className="window">Open {formatDate(quiz.startDate)} – {formatDate(quiz.dueDate)}</span>
        </div>
        {course.status !== 'ended' && (
          <span className="row">
            <button className="btn" type="button" onClick={() => go({ page: 'quiz-edit', id: quizId, courseId })}>Edit quiz</button>
            <button className="btn danger" type="button" onClick={() => setConfirmDelete(true)}>Delete quiz</button>
          </span>
        )}
      </div>
      {confirmDelete && (
        <div className="confirm" role="alertdialog" aria-label="Confirm delete quiz">
          <span>Delete <strong>{quiz.title}</strong> and all {finished} answer(s)?</span>
          <span className="row">
            <button className="btn danger sm" type="button" onClick={remove}>Yes, delete</button>
            <button className="btn sm" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </span>
        </div>
      )}
      <Flash msg={msg} />

      <div className="stats">
        <div className="panel stat tone-ok"><span className="si"><Icon name="check" size={18} /></span><span className="k">Finished</span><span className="v">{finished}<span className="muted small"> / {rows.length}</span></span></div>
        <div className="panel stat tone-accent"><span className="si"><Icon name="percent" size={18} /></span><span className="k">Average</span><span className="v">{average === null ? '—' : average}{maxScore !== null && <span className="muted small"> / {maxScore}</span>}</span></div>
        <div className={`panel stat tone-warn ${needsGrading ? 'hot-warn' : ''}`}><span className="si"><Icon name="clock" size={18} /></span><span className="k">Needs grading</span><span className="v" style={{ color: needsGrading ? 'var(--warn)' : undefined }}>{needsGrading}</span></div>
        <div className="panel stat tone-violet"><span className="si"><Icon name="quiz" size={18} /></span><span className="k">Questions</span><span className="v">{questions.length}</span></div>
      </div>

      <section className="stack">
        <Title icon="users" tone="ok">Students</Title>
        <div className="panel table-box">
          <table>
            <thead><tr><th>Student</th><th>Finished at</th><th className="c">Score</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.studentId}>
                  <td colSpan={grading === r.studentId ? 4 : 1}>
                    <strong>{r.username}</strong><div className="mono small muted">{r.userId}</div>
                    {grading === r.studentId && (
                      <GradePanel quizId={quizId} studentId={r.studentId} locked={course.status === 'ended'} onSaved={load} />
                    )}
                  </td>
                  {grading !== r.studentId && (
                    <>
                      <td className="window">{r.submittedAt ? formatDate(r.submittedAt) : <span className="muted small">Not taken</span>}</td>
                      <td className="c mono">
                        {r.score === null ? '—' : <strong>{r.score}/{r.maxScore}</strong>}
                        {r.needsGrading && <div><span className="pill warn">Needs grading</span></div>}
                      </td>
                      <td>
                        {r.submittedAt && (
                          <button className={`btn sm ${r.needsGrading ? 'primary' : ''}`} type="button" onClick={() => setGrading(r.studentId)}>
                            {r.needsGrading ? 'Grade' : 'Answers'}
                          </button>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
              {grading && <tr><td colSpan="4"><button className="linkish" type="button" onClick={() => setGrading(null)}>Close answers</button></td></tr>}
              {rows.length === 0 && <tr><td colSpan="4" className="muted">No students enrolled.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="stack">
        <Title icon="quiz" tone="warn">Questions</Title>
        {questions.map((q, i) => (
          <div key={i} className="panel stack question" style={{ gap: 8 }}>
            <div className="section-head">
              <strong>{i + 1}. {q.text}</strong>
              <span className="muted small">
                {TYPE_LABEL[q.type]} · {q.points} pt{q.correctCount === null ? ' · graded by you' : ` · ${q.correctCount}/${q.askedCount ?? finished} correct`}
              </span>
            </div>
            {q.type === 'fill' && <div className="answer-box right">Accepted: {(q.accepted || []).join(' / ')}</div>}
            {q.type === 'short' && <span className="muted small">Open answer — click “Grade” next to a student above.</span>}
            {(q.type === 'single' || q.type === 'truefalse' || q.type === 'multiple') && (
              <ul className="choices">
                {q.options.map((o, j) => {
                  const right = q.type === 'multiple' ? (q.correctChoices || []).includes(j) : j === q.correctIndex;
                  return (
                    <li key={j} className={right ? 'right' : ''}>
                      {q.type === 'truefalse' ? o : `${String.fromCharCode(65 + j)}. ${o}`} {right && <span className="pill ok">Correct answer</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </section>
    </>
  );
}
