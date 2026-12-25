import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash, STATUS } from '../../components/ui.jsx';
import { FileList, History } from '../../components/History.jsx';
import AssignmentEditor from '../../components/AssignmentEditor.jsx';

// Assignment page: list of students, type a score (and NEW: feedback) for each, save all at once
export default function AssignmentScores({ assignmentId, courseId, go }) {
  const [data, setData] = useState(null);
  const [scores, setScores] = useState({});   // studentId -> text in the input
  const [feedback, setFeedback] = useState({}); // NEW: studentId -> teacher's comment
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState(null);
  const [editing, setEditing] = useState(false); // NEW: edit / delete the assignment

  const load = () =>
    api(`/submissions/assignment/${assignmentId}`)
      .then((d) => {
        setData(d);
        setScores(Object.fromEntries(d.rows.map((r) => [r.studentId, r.score === null ? '' : String(r.score)])));
        setFeedback(Object.fromEntries(d.rows.map((r) => [r.studentId, r.feedback || ''])));
        setDirty(false);
      })
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, [assignmentId]);

  // NEW: in a group assignment, a score / comment typed for one member is copied to the whole group
  const sameGroup = (id) => {
    const row = data.rows.find((r) => r.studentId === id);
    return data.assignment.isGroup && row?.group ? data.rows.filter((r) => r.group?.id === row.group.id).map((r) => r.studentId) : [id];
  };
  function change(id, value) {
    const next = { ...scores };
    for (const sid of sameGroup(id)) next[sid] = value;
    setScores(next);
    setDirty(true);
    setMsg(null);
  }
  function changeFeedback(id, value) {
    const next = { ...feedback };
    for (const sid of sameGroup(id)) next[sid] = value;
    setFeedback(next);
    setDirty(true);
    setMsg(null);
  }

  async function save(e) {
    e.preventDefault();
    const max = data.assignment.maxScore;
    const bad = data.rows.find((r) => {
      const v = scores[r.studentId];
      if (v === '') return false;
      const n = Number(v);
      return !Number.isFinite(n) || n < 0 || n > max;
    });
    if (bad) return setMsg({ type: 'err', text: `Score for ${bad.username} must be a number from 0 to ${max}.` });
    try {
      await api(`/submissions/assignment/${assignmentId}/scores`, {
        method: 'PUT',
        body: {
          scores: data.rows.map((r) => ({
            studentId: r.studentId,
            score: scores[r.studentId] === '' ? null : Number(scores[r.studentId]),
            feedback: feedback[r.studentId] ?? ''
          }))
        }
      });
      await load();
      setMsg({ type: 'ok', text: 'Scores and feedback saved. Students get a notification.' });
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  if (!data) return <Flash msg={msg} />;
  const { course, assignment, rows } = data;
  const locked = course.status === 'ended';
  const submitted = rows.filter((r) => r.fileName).length;

  return (
    <form className="stack" style={{ gap: 20 }} onSubmit={save} noValidate>
      <nav className="crumbs" aria-label="Breadcrumb">
        <button type="button" onClick={() => go({ page: 'classes' })}>My classes</button>
        <span>›</span>
        <button type="button" onClick={() => go({ page: 'class', id: courseId })}>{course.code} {course.name}</button>
        <span>›</span>
        <span>{assignment.title}</span>
      </nav>

      <div className="section-head">
        <div className="page-head">
          <span className="eyebrow">Assignment · max {assignment.maxScore}</span>
          <h2>{assignment.title} {STATUS[assignment.status]}</h2>
          <span className="window">
            Open {formatDate(assignment.startDate)} – {formatDate(assignment.dueDate)}
            {assignment.lateDays > 0 && ` · late work until ${formatDate(assignment.lateUntil)}`}
            {' '}· {submitted}/{rows.length} submitted
          </span>
          {assignment.instructions && <span className="muted small">{assignment.instructions}</span>}
        </div>
        {!locked && (
          <span className="row">
            <button className="btn" type="button" onClick={() => setEditing(!editing)}>{editing ? 'Close editor' : 'Edit assignment'}</button>
            <button className="btn primary" type="submit" disabled={!dirty}>Save scores</button>
          </span>
        )}
      </div>

      {editing && (
        <AssignmentEditor assignment={assignment} courseId={courseId} go={go} onClose={() => setEditing(false)}
          onSaved={(text) => { setEditing(false); load(); setMsg({ type: 'ok', text }); }} />
      )}
      <Flash msg={msg} />
      {locked && <div className="flash err">This class has ended. Scores are locked.</div>}

      <div className="panel table-box">
        <table>
          <thead>
            <tr>
              <th>Student</th>
              <th>Submitted file</th>
              <th>Submitted at</th>
              <th>Score / {assignment.maxScore}</th>
              <th>Feedback</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.studentId}>
                <td>
                  <strong>{r.username}</strong>
                  {r.group && <> <span className="pill">{r.group.name}</span></>}
                  <div className="mono small muted">{r.userId}</div>
                </td>
                <td>
                  <FileList files={r.files} />
                  {r.version > 0 && <span className="muted small"> v{r.version}</span>}
                  {r.isLate && <> <span className="pill late">Late</span></>}
                  <History url={`/submissions/assignment/${assignmentId}/student/${r.studentId}/history`} versions={r.version} />
                </td>
                <td className="window">{formatDate(r.submittedAt)}</td>
                <td>
                  <input
                    className="score-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={assignment.maxScore}
                    step="0.5"
                    aria-label={`Score for ${r.username}`}
                    value={scores[r.studentId] ?? ''}
                    disabled={locked}
                    onChange={(e) => change(r.studentId, e.target.value)}
                  />
                </td>
                <td style={{ minWidth: 220 }}>
                  <textarea
                    className="feedback-input"
                    rows="2"
                    aria-label={`Feedback for ${r.username}`}
                    placeholder="Comment for the student"
                    value={feedback[r.studentId] ?? ''}
                    disabled={locked}
                    onChange={(e) => changeFeedback(r.studentId, e.target.value)}
                  />
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan="5" className="muted">No students enrolled.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {!locked && rows.length > 0 && (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <span className="muted small">{dirty ? 'You have unsaved changes.' : 'Type a score and a comment for each student, then save.'}</span>
          <button className="btn primary" type="submit" disabled={!dirty}>Save scores</button>
        </div>
      )}
    </form>
  );
}
