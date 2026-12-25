import { useEffect, useState } from 'react';
import { api, toLocalInput } from '../../api.js';
import { Flash } from '../../components/ui.jsx';

// teacher writes a quiz (quiz-service). NEW: five question types and an optional week/module.
export const TYPE_LABEL = {
  single: 'Single choice',
  truefalse: 'True / False',
  multiple: 'Multiple answers',
  fill: 'Fill in the blank',
  short: 'Short answer (you grade)'
};
const newQuestion = (type = 'single') => ({
  type, text: '', points: 1,
  options: type === 'single' || type === 'multiple' ? ['', '', '', ''] : [],
  correctIndex: null, correct: [], accepted: ['']
});

// quizId given = edit an existing quiz (NEW)
export default function QuizBuilder({ courseId, quizId, go }) {
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [modules, setModules] = useState([]);
  const [questions, setQuestions] = useState([newQuestion()]);
  const [timeLimit, setTimeLimit] = useState('');
  const [shuffle, setShuffle] = useState(false);
  const [pickCount, setPickCount] = useState('');
  const [attempts, setAttempts] = useState(0); // > 0 = students answered, questions are locked
  const [loaded, setLoaded] = useState(!quizId);
  const [msg, setMsg] = useState(null);
  const locked = attempts > 0;

  useEffect(() => {
    api(`/courses/${courseId}/modules`).then(setModules).catch(() => setModules([]));
  }, [courseId]);
  // NEW: edit mode - load the quiz with its questions and answers
  useEffect(() => {
    if (!quizId) return;
    api(`/quizzes/${quizId}/edit`).then((d) => {
      setTitle(d.quiz.title);
      setStart(toLocalInput(d.quiz.startDate));
      setEnd(toLocalInput(d.quiz.dueDate));
      setModuleId(d.quiz.moduleId ? String(d.quiz.moduleId) : '');
      setTimeLimit(d.quiz.timeLimit ? String(d.quiz.timeLimit) : '');
      setShuffle(d.quiz.shuffle);
      setPickCount(d.quiz.pickCount ? String(d.quiz.pickCount) : '');
      setAttempts(d.attempts);
      setQuestions(d.questions.map((q) => ({
        ...newQuestion(q.type), text: q.text, points: q.points,
        options: q.type === 'single' || q.type === 'multiple' ? q.options : [],
        correctIndex: q.correctIndex, correct: q.correct || [], accepted: q.accepted?.length ? q.accepted : ['']
      })));
      setLoaded(true);
    }).catch((e) => setMsg({ type: 'err', text: e.message }));
  }, [quizId]);

  const setQ = (i, patch) => setQuestions(questions.map((q, k) => (k === i ? { ...q, ...patch } : q)));
  const changeType = (i, type) => setQuestions(questions.map((q, k) => (k === i ? { ...newQuestion(type), text: q.text, points: q.points } : q)));
  const setOpt = (i, j, value) => setQ(i, { options: questions[i].options.map((o, k) => (k === j ? value : o)) });
  const removeOpt = (i, j) => {
    const q = questions[i];
    const shift = (x) => (x > j ? x - 1 : x);
    setQ(i, {
      options: q.options.filter((_, k) => k !== j),
      correctIndex: q.correctIndex === j ? null : q.correctIndex === null ? null : shift(q.correctIndex),
      correct: q.correct.filter((x) => x !== j).map(shift)
    });
  };
  const toggleCorrect = (i, j) => {
    const c = questions[i].correct;
    setQ(i, { correct: c.includes(j) ? c.filter((x) => x !== j) : [...c, j] });
  };
  const total = questions.reduce((s, q) => s + (Number(q.points) || 0), 0);

  async function save(e) {
    e.preventDefault();
    setMsg(null);
    if (!title.trim() || !start || !end) return setMsg({ type: 'err', text: 'Fill in the title, start time and end time.' });
    if (new Date(start) >= new Date(end)) return setMsg({ type: 'err', text: 'End time must be after start time.' });
    if (pickCount && Number(pickCount) > questions.length) return setMsg({ type: 'err', text: `Random pick cannot be more than the ${questions.length} questions.` });
    for (const [i, q] of (locked ? [] : questions).entries()) {
      const n = i + 1;
      if (!q.text.trim()) return setMsg({ type: 'err', text: `Question ${n} has no text.` });
      if ((q.type === 'single' || q.type === 'multiple') && (q.options.length < 2 || q.options.some((o) => !o.trim()))) {
        return setMsg({ type: 'err', text: `Question ${n}: fill in every choice (at least 2), or remove the empty ones.` });
      }
      if ((q.type === 'single' || q.type === 'truefalse') && q.correctIndex === null) return setMsg({ type: 'err', text: `Question ${n}: pick the correct answer.` });
      if (q.type === 'multiple' && q.correct.length === 0) return setMsg({ type: 'err', text: `Question ${n}: tick at least one correct choice.` });
      if (q.type === 'fill' && !q.accepted.some((a) => a.trim())) return setMsg({ type: 'err', text: `Question ${n}: type at least one accepted answer.` });
    }
    const body = {
      courseId,
      title: title.trim(),
      moduleId: moduleId ? Number(moduleId) : null,
      startDate: new Date(start).toISOString(),
      dueDate: new Date(end).toISOString(),
      timeLimit: Number(timeLimit) || null,
      shuffle,
      pickCount: Number(pickCount) || null,
      ...(locked ? {} : {
        questions: questions.map((q) => ({
          type: q.type, text: q.text.trim(), points: Number(q.points) || 1,
          options: q.options.map((o) => o.trim()), correctIndex: q.correctIndex, correct: q.correct,
          accepted: q.accepted.map((a) => a.trim()).filter(Boolean)
        }))
      })
    };
    try {
      if (quizId) await api(`/quizzes/${quizId}`, { method: 'PUT', body });
      else await api('/quizzes', { method: 'POST', body });
      go(quizId ? { page: 'quiz-results', id: quizId, courseId } : { page: 'class', id: courseId });
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  return (
    <form className="stack" style={{ gap: 20 }} onSubmit={save} noValidate>
      <nav className="crumbs" aria-label="Breadcrumb">
        <button type="button" onClick={() => go({ page: 'classes' })}>My classes</button>
        <span>›</span>
        <button type="button" onClick={() => go({ page: 'class', id: courseId })}>Class</button>
        <span>›</span>
        <span>{quizId ? 'Edit quiz' : 'New quiz'}</span>
      </nav>
      <div className="page-head">
        <span className="eyebrow">Teacher · five question types · graded automatically except short answers</span>
        <h2>{quizId ? 'Edit quiz' : 'New quiz'}</h2>
      </div>
      {!loaded && <Flash msg={msg || { type: 'ok', text: 'Loading…' }} />}
      {locked && <div className="flash err">{attempts} student(s) already answered, so the questions are locked. You can still change the title, the times, the module and the time limit.</div>}

      <div className="panel stack" style={{ padding: 20, maxWidth: 760 }}>
        <div className="field">
          <label htmlFor="qz-title">Title :</label>
          <input id="qz-title" type="text" placeholder="Quiz 3: Testing" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="qz-start">Start time :</label>
          <input id="qz-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="qz-end">End time :</label>
          <input id="qz-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        {modules.length > 0 && (
          <div className="field">
            <label htmlFor="qz-module">Week / module :</label>
            <select id="qz-module" value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
              <option value="">— not in a module —</option>
              {modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="qz-limit">Time limit :</label>
          <span className="row small" style={{ gap: 8 }}>
            <input id="qz-limit" className="score-input" type="number" min="0" max="600" placeholder="none" value={timeLimit} onChange={(e) => setTimeLimit(e.target.value)} />
            minutes after the student opens the quiz (empty = no limit)
          </span>
        </div>
        <div className="field">
          <span style={{ fontWeight: 500, fontSize: 14 }}>Order :</span>
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={shuffle} disabled={locked} onChange={(e) => setShuffle(e.target.checked)} />
            Shuffle questions and choices for every student
          </label>
        </div>
        <div className="field">
          <label htmlFor="qz-pick">Question bank :</label>
          <span className="row small" style={{ gap: 8 }}>
            Each student gets
            <input id="qz-pick" className="score-input" type="number" min="1" max={questions.length} placeholder="all" value={pickCount} disabled={locked} onChange={(e) => setPickCount(e.target.value)} />
            random question(s) of the {questions.length} below (empty = all)
          </span>
        </div>
        <p className="muted small" style={{ margin: 0 }}>Each student can take the quiz once, between the start and end time. Short answers are graded by you after they submit.</p>
      </div>

      {questions.map((q, i) => (
        <fieldset key={i} className="panel stack question" style={{ maxWidth: 760 }} disabled={locked}>
          <div className="section-head">
            <legend><strong>Question {i + 1}</strong></legend>
            <span className="row" style={{ gap: 8 }}>
              <select aria-label={`Question ${i + 1} type`} value={q.type} onChange={(e) => changeType(i, e.target.value)} style={{ width: 'auto' }}>
                {Object.entries(TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <label className="small" htmlFor={`pts-${i}`}>Points</label>
              <input id={`pts-${i}`} className="score-input" type="number" min="1" max="100" value={q.points} onChange={(e) => setQ(i, { points: e.target.value })} />
              {questions.length > 1 && (
                <button className="linkish" type="button" onClick={() => setQuestions(questions.filter((_, k) => k !== i))}>Remove</button>
              )}
            </span>
          </div>
          <textarea aria-label={`Question ${i + 1} text`} placeholder={q.type === 'fill' ? 'Write the sentence, use ____ for the blank' : 'Type the question'} value={q.text} onChange={(e) => setQ(i, { text: e.target.value })} style={{ minHeight: 60 }} />

          {(q.type === 'single' || q.type === 'multiple') && (
            <div className="stack" style={{ gap: 8 }}>
              <span className="muted small">{q.type === 'single' ? 'Choices — select the correct one' : 'Choices — tick every correct one (students must tick exactly these)'}</span>
              {q.options.map((o, j) => (
                <div key={j} className="choice-edit">
                  {q.type === 'single' ? (
                    <input type="radio" name={`correct-${i}`} aria-label={`Choice ${j + 1} is correct`} checked={q.correctIndex === j} onChange={() => setQ(i, { correctIndex: j })} />
                  ) : (
                    <input type="checkbox" aria-label={`Choice ${j + 1} is correct`} checked={q.correct.includes(j)} onChange={() => toggleCorrect(i, j)} />
                  )}
                  <input type="text" aria-label={`Question ${i + 1} choice ${j + 1}`} placeholder={`Choice ${String.fromCharCode(65 + j)}`} value={o} onChange={(e) => setOpt(i, j, e.target.value)} />
                  {q.options.length > 2 && <button className="linkish" type="button" onClick={() => removeOpt(i, j)} aria-label={`Remove choice ${j + 1}`}>✕</button>}
                </div>
              ))}
              {q.options.length < 6 && (
                <button className="linkish" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setQ(i, { options: [...q.options, ''] })}>+ Add choice</button>
              )}
            </div>
          )}

          {q.type === 'truefalse' && (
            <div className="row">
              <span className="muted small">Correct answer:</span>
              {['True', 'False'].map((label, j) => (
                <label key={label} className={`choice ${q.correctIndex === j ? 'picked' : ''}`} style={{ padding: '6px 14px' }}>
                  <input type="radio" name={`tf-${i}`} checked={q.correctIndex === j} onChange={() => setQ(i, { correctIndex: j })} /> {label}
                </label>
              ))}
            </div>
          )}

          {q.type === 'fill' && (
            <div className="stack" style={{ gap: 8 }}>
              <span className="muted small">Accepted answers — capital letters and extra spaces are ignored</span>
              {q.accepted.map((a, j) => (
                <div key={j} className="choice-edit" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
                  <input type="text" aria-label={`Accepted answer ${j + 1}`} placeholder={j === 0 ? 'Compose' : 'another spelling'} value={a} onChange={(e) => setQ(i, { accepted: q.accepted.map((x, k) => (k === j ? e.target.value : x)) })} />
                  {q.accepted.length > 1 && <button className="linkish" type="button" onClick={() => setQ(i, { accepted: q.accepted.filter((_, k) => k !== j) })}>✕</button>}
                </div>
              ))}
              {q.accepted.length < 6 && <button className="linkish" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setQ(i, { accepted: [...q.accepted, ''] })}>+ Add accepted answer</button>}
            </div>
          )}

          {q.type === 'short' && <p className="muted small" style={{ margin: 0 }}>Students write a few sentences. You give 0–{q.points} point(s) on the quiz results page.</p>}
        </fieldset>
      ))}

      <Flash msg={msg} />
      <div className="row" style={{ maxWidth: 760, justifyContent: 'space-between' }}>
        <span className="row" style={{ gap: 8 }}>
          {!locked && <button className="btn" type="button" onClick={() => setQuestions([...questions, newQuestion()])}>+ Add question</button>}
        </span>
        <span className="row">
          <span className="muted small">{questions.length} question(s) · {total} point(s)</span>
          <button className="btn" type="button" onClick={() => go(quizId ? { page: 'quiz-results', id: quizId, courseId } : { page: 'class', id: courseId })}>Cancel</button>
          <button className="btn primary" type="submit" disabled={!loaded}>{quizId ? 'Save changes' : 'Create quiz'}</button>
        </span>
      </div>
    </form>
  );
}
