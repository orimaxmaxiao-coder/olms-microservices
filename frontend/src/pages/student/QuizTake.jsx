import { useEffect, useRef, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash } from '../../components/ui.jsx';
import QuizAnswer, { verdict } from '../../components/QuizAnswer.jsx';
import { TYPE_LABEL } from '../teacher/QuizBuilder.jsx';

// an answer counts as given when it is not empty
const given = (a) => a !== null && a !== undefined && a !== '' && !(Array.isArray(a) && a.length === 0);
const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// student takes a quiz (once), then sees the score and the correct answers.
// NEW: questions/choices can come shuffled or randomly picked (each has its bank "index"), and a time limit
// with a countdown that hands the quiz in by itself when the time is up.
export default function QuizTake({ quizId, courseId, review, go }) {
  const [data, setData] = useState(null);       // questions to answer
  const [result, setResult] = useState(null);   // review after finishing
  const [answers, setAnswers] = useState({});   // bank index -> answer
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState(null);
  const [now, setNow] = useState(Date.now());
  const sent = useRef(false);
  const latest = useRef(answers);
  latest.current = answers;

  const loadReview = () => api(`/quizzes/${quizId}/review`).then(setResult);
  const setAnswer = (index, value) => setAnswers({ ...answers, [index]: value });

  useEffect(() => {
    (review ? loadReview() : api(`/quizzes/${quizId}/take`).then(setData))
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  }, [quizId, review]);

  async function submit(auto = false) {
    if (sent.current) return;
    sent.current = true;
    setConfirming(false);
    try {
      await api(`/quizzes/${quizId}/attempt`, { method: 'POST', body: { answers: latest.current } });
      if (auto) setMsg({ type: 'ok', text: 'Time is up — your answers were handed in automatically.' });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
    await loadReview().catch(() => {});
    window.scrollTo(0, 0);
  }

  // countdown for a timed quiz; hand in automatically at 0
  const deadline = data?.deadline ? new Date(data.deadline).getTime() : null;
  useEffect(() => {
    if (!deadline || result) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline, result]);
  useEffect(() => {
    if (deadline && !result && now >= deadline) submit(true);
  }, [now, deadline, result]);

  const info = result || data;
  const crumbs = (
    <nav className="crumbs" aria-label="Breadcrumb">
      <button type="button" onClick={() => go({ page: 'classes' })}>Enroll in classes</button>
      <span>›</span>
      <button type="button" onClick={() => go({ page: 'course', courseId })}>{info ? `${info.course.code} ${info.course.name}` : 'Class'}</button>
      <span>›</span>
      <span>{info ? info.quiz.title : 'Quiz'}</span>
    </nav>
  );
  if (!info) {
    return (
      <>
        {crumbs}
        <Flash msg={msg} />
        {msg && <button className="btn" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => go({ page: 'course', courseId })}>Back to class</button>}
      </>
    );
  }

  // ----- review: score + my answers next to the correct ones -----
  if (result) {
    return (
      <>
        {crumbs}
        <div className="page-head">
          <span className="eyebrow">Quiz result · finished {formatDate(result.submittedAt)}</span>
          <h2>{result.quiz.title}</h2>
        </div>
        <Flash msg={msg} />
        <div className="panel quiz-score">
          <span className="k">Your score</span>
          <span className="v">{result.score}<span className="muted"> / {result.maxScore}</span></span>
        </div>
        {result.needsGrading && <div className="flash ok">Your written answers are waiting for the teacher. The score will go up when they are graded.</div>}
        {result.quiz.pickCount && <p className="muted small" style={{ margin: 0 }}>You got {result.questions.length} random questions from the question bank.</p>}
        {result.questions.map((q, i) => (
          <div key={q.index ?? i} className="panel stack question" style={{ gap: 8 }}>
            <div className="section-head">
              <strong>{i + 1}. {q.text}</strong>
              {verdict(q)}
            </div>
            <QuizAnswer q={q} />
          </div>
        ))}
        <button className="btn" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => go({ page: 'course', courseId })}>Back to class</button>
      </>
    );
  }

  // ----- taking the quiz -----
  const total = data.questions.length;
  const answered = data.questions.filter((q) => given(answers[q.index])).length;
  const left = deadline ? deadline - now : null;
  return (
    <>
      {crumbs}
      <div className="page-head">
        <span className="eyebrow">
          Quiz · closes {formatDate(data.quiz.dueDate)} · one attempt
          {data.quiz.shuffle ? ' · your own question order' : ''}{data.quiz.pickCount ? ` · ${total} random questions` : ''}
        </span>
        <h2>{data.quiz.title}</h2>
      </div>
      {deadline && (
        <div className={`quiz-timer ${left < 60000 ? 'urgent' : ''}`} role="timer" aria-live="off">
          <span>⏱ Time left</span>
          <strong className="mono">{clock(left)}</strong>
          <span className="muted small">The quiz is handed in by itself when the time runs out.</span>
        </div>
      )}
      <Flash msg={msg} />
      {data.questions.map((q, n) => {
        const a = answers[q.index];
        return (
          <fieldset key={q.index} className="panel stack question" style={{ gap: 10 }}>
            <legend className="sr-only">Question {n + 1}</legend>
            <div className="section-head">
              <strong>{n + 1}. {q.text}</strong>
              <span className="muted small">{q.points} pt</span>
            </div>
            <span className="muted small">{TYPE_LABEL[q.type] || ''}{q.type === 'multiple' ? ' — tick every correct answer' : ''}</span>
            {(q.type === 'single' || q.type === 'truefalse') && (
              <div className="stack" style={{ gap: 6 }}>
                {q.choices.map((c, k) => (
                  <label key={c.i} className={`choice ${a === c.i ? 'picked' : ''}`}>
                    <input type="radio" name={`q-${q.index}`} checked={a === c.i} onChange={() => setAnswer(q.index, c.i)} />
                    <span>{q.type === 'truefalse' ? c.text : `${String.fromCharCode(65 + k)}. ${c.text}`}</span>
                  </label>
                ))}
              </div>
            )}
            {q.type === 'multiple' && (
              <div className="stack" style={{ gap: 6 }}>
                {q.choices.map((c, k) => {
                  const list = a || [];
                  return (
                    <label key={c.i} className={`choice ${list.includes(c.i) ? 'picked' : ''}`}>
                      <input type="checkbox" checked={list.includes(c.i)} onChange={() => setAnswer(q.index, list.includes(c.i) ? list.filter((x) => x !== c.i) : [...list, c.i])} />
                      <span>{String.fromCharCode(65 + k)}. {c.text}</span>
                    </label>
                  );
                })}
              </div>
            )}
            {q.type === 'fill' && (
              <input type="text" aria-label={`Answer for question ${n + 1}`} placeholder="Type your answer" value={a ?? ''} onChange={(e) => setAnswer(q.index, e.target.value)} style={{ maxWidth: 360 }} />
            )}
            {q.type === 'short' && (
              <textarea aria-label={`Answer for question ${n + 1}`} placeholder="Write your answer (the teacher will grade it)" maxLength={2000} value={a ?? ''} onChange={(e) => setAnswer(q.index, e.target.value)} />
            )}
          </fieldset>
        );
      })}
      {confirming ? (
        <div className="confirm" role="alertdialog" aria-label="Confirm submit quiz">
          <span>
            Submit your answers? You answered <strong>{answered} of {total}</strong>. You cannot change them afterwards.
          </span>
          <span className="row">
            <button className="btn primary sm" type="button" onClick={() => submit(false)}>Yes, submit</button>
            <button className="btn sm" type="button" onClick={() => setConfirming(false)}>Keep answering</button>
          </span>
        </div>
      ) : (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <span className="muted small">{answered}/{total} answered</span>
          <button className="btn primary" type="button" onClick={() => setConfirming(true)}>Submit quiz</button>
        </div>
      )}
    </>
  );
}
