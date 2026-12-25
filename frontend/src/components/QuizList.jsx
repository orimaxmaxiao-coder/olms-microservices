import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { Flash, STATUS } from './ui.jsx';
import { Title } from './Icon.jsx';

// NEW: quizzes of one class (quiz-service). Teacher: results + new quiz. Student: take / review.
export default function QuizList({ courseId, role, canEdit, go }) {
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    api(`/quizzes/course/${courseId}`).then(setList).catch((e) => setMsg({ type: 'err', text: e.message }));
  }, [courseId]);

  const teacher = role === 'teacher';

  return (
    <section className="stack">
      <div className="section-head">
        <Title icon="quiz" tone="warn">Quizzes</Title>
        {teacher && canEdit && (
          <button className="btn primary sm" type="button" onClick={() => go({ page: 'quiz-new', courseId })}>+ New quiz</button>
        )}
      </div>
      <Flash msg={msg} />
      <div className="panel table-box">
        <table>
          <thead>
            <tr>
              <th>Quiz</th>
              <th>Open from – until</th>
              <th>Status</th>
              <th className="c">Questions</th>
              {teacher ? <th className="c">Finished</th> : <th className="c">My score</th>}
              {teacher ? <th className="c">Average</th> : <th />}
            </tr>
          </thead>
          <tbody>
            {(list || []).map((q) => (
              <tr key={q.id}>
                <td>
                  {teacher ? (
                    <button className="row-link" type="button" onClick={() => go({ page: 'quiz-results', id: q.id, courseId })}>{q.title}</button>
                  ) : (
                    <strong>{q.title}</strong>
                  )}
                </td>
                <td className="window">{formatDate(q.startDate)} – {formatDate(q.dueDate)}</td>
                <td>{STATUS[q.status]}</td>
                <td className="c mono">
                  {q.questions}
                  {(q.timeLimit || q.pickCount || q.shuffle) && (
                    <div className="small muted">{[q.timeLimit && `⏱ ${q.timeLimit} min`, q.pickCount && 'random', q.shuffle && 'shuffled'].filter(Boolean).join(' · ')}</div>
                  )}
                </td>
                {teacher ? (
                  <>
                    <td className="c mono">{q.attempts}/{q.students}</td>
                    <td className="c mono">
                      {q.average === null ? '—' : q.maxScore === null ? q.average : `${q.average}/${q.maxScore}`}
                      {q.needsGrading > 0 && <div><span className="pill warn">{q.needsGrading} to grade</span></div>}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="c mono">{q.done ? <><strong>{q.score}/{q.maxScore}</strong>{q.needsGrading && <div className="muted small">+ written answers pending</div>}</> : <span className="muted small">—</span>}</td>
                    <td>
                      {q.done ? (
                        <button className="btn sm" type="button" onClick={() => go({ page: 'quiz', id: q.id, courseId, review: true })}>Review</button>
                      ) : q.status === 'open' ? (
                        <button className="btn primary sm" type="button" onClick={() => go({ page: 'quiz', id: q.id, courseId })}>Take quiz</button>
                      ) : (
                        <span className="muted small">Missed</span>
                      )}
                    </td>
                  </>
                )}
              </tr>
            ))}
            {list && list.length === 0 && (
              <tr><td colSpan="6" className="muted">{teacher ? 'No quizzes yet.' : 'No quizzes have started yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
