// NEW: shows one question with the student's answer and the correct answer (review + teacher grading)
const L = (j) => String.fromCharCode(65 + j);

// no answer at all (nothing chosen, nothing typed) - the same label for every question type
export const unanswered = (q) => q.myAnswer === null || q.myAnswer === undefined || (Array.isArray(q.myAnswer) ? q.myAnswer.length === 0 : String(q.myAnswer).trim() === '');

export function verdict(q) {
  if (unanswered(q)) return <span className="pill late">No answer · 0/{q.points}</span>;
  if (q.type === 'short') {
    return q.manualPoints === null
      ? <span className="pill warn">Waiting for the teacher · ?/{q.points}</span>
      : <span className="pill ok">Graded · {q.manualPoints}/{q.points}</span>;
  }
  return q.correct ? <span className="pill ok">Correct · +{q.points}</span> : <span className="pill late">Wrong · 0/{q.points}</span>;
}

export default function QuizAnswer({ q, who = 'your' }) {
  if (q.type === 'single' || q.type === 'truefalse' || q.type === 'multiple') {
    const right = q.type === 'multiple' ? q.correctChoices || [] : [q.correctIndex];
    const mine = q.type === 'multiple' ? q.myAnswer || [] : q.myAnswer === null ? [] : [q.myAnswer];
    return (
      <>
        <ul className="choices">
          {q.options.map((o, j) => (
            <li key={j} className={right.includes(j) ? 'right' : mine.includes(j) ? 'wrong' : ''}>
              {q.type === 'truefalse' ? o : `${L(j)}. ${o}`}
              {mine.includes(j) && <span className="muted small"> ← {who} answer</span>}
              {right.includes(j) && <span className="pill ok">Correct answer</span>}
            </li>
          ))}
        </ul>
        {mine.length === 0 && <span className="muted small">No answer.</span>}
      </>
    );
  }
  if (q.type === 'fill') {
    return (
      <div className="stack" style={{ gap: 4 }}>
        <div className={`answer-box ${unanswered(q) ? '' : q.correct ? 'right' : 'wrong'}`}>{unanswered(q) ? <span className="muted">No answer</span> : q.myAnswer}</div>
        <span className="muted small">Accepted: {(q.accepted || []).join(' / ')}</span>
      </div>
    );
  }
  return <div className="answer-box">{q.myAnswer ?? <span className="muted">No answer</span>}</div>;
}
