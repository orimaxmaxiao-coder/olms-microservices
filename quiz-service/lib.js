// Pure quiz logic (no database, no network) - used by index.js and covered by the unit tests in tests/unit/

const TYPES = ['single', 'truefalse', 'multiple', 'fill', 'short'];
const windowStatus = (q, now = new Date()) =>
  now < new Date(q.start_date) ? 'upcoming' : now > new Date(q.due_date) ? 'closed' : 'open';

// ---------- NEW: per-student order / random pick (always the same for the same student and quiz) ----------
function rng(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) { h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
function shuffled(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// which questions this student gets, in which order, and the order of the choices
function planFor(quiz, questions, studentId) {
  const rand = rng(`${quiz.id}:${studentId}`);
  let order = questions.map((_, i) => i);
  if (quiz.pick_count && quiz.pick_count < questions.length) order = shuffled(order, rand).slice(0, quiz.pick_count).sort((x, y) => x - y);
  if (quiz.shuffle) order = shuffled(order, rand);
  const optionOrder = {};
  for (const i of order) {
    const qn = questions[i];
    const idx = qn.options.map((_, j) => j);
    optionOrder[i] = quiz.shuffle && (qn.type === 'single' || qn.type === 'multiple') ? shuffled(idx, rand) : idx;
  }
  return { order, optionOrder };
}
// minutes -> the moment this student's time runs out (never after the quiz closes)
const deadlineOf = (quiz, startedAt) =>
  new Date(Math.min(+new Date(startedAt) + quiz.time_limit * 60000, +new Date(quiz.due_date)));
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// ---------- grading ----------
// the student's answer, cleaned up for the question type
function cleanAnswer(qn, a) {
  if (qn.type === 'single' || qn.type === 'truefalse') return Number.isInteger(a) && a >= 0 && a < qn.options.length ? a : null;
  if (qn.type === 'multiple') {
    if (!Array.isArray(a)) return null;
    const list = [...new Set(a.filter((x) => Number.isInteger(x) && x >= 0 && x < qn.options.length))].sort((x, y) => x - y);
    return list.length ? list : null;
  }
  const text = String(a ?? '').trim().slice(0, 2000);
  return text || null; // fill / short
}
// true / false, or null = the teacher decides (short answer)
function isCorrect(qn, a) {
  if (qn.type === 'short') return null;
  if (a === null || a === undefined) return false;
  if (qn.type === 'single' || qn.type === 'truefalse') return a === qn.correct_index;
  if (qn.type === 'multiple') {
    const want = [...(qn.answer || [])].sort((x, y) => x - y);
    return want.length === a.length && want.every((x, i) => x === a[i]); // all-or-nothing
  }
  return (qn.answer || []).some((acc) => norm(acc) === norm(a)); // fill: any accepted answer, ignoring case and spaces
}
function totals(questions, answers, manual, picked) {
  let auto = 0, man = 0, pending = false;
  const asked = (i) => !picked || picked.includes(i); // NEW: random pick -> only the questions this student got count
  questions.forEach((qn, i) => {
    if (!asked(i)) return;
    if (qn.type === 'short') {
      const m = manual?.[i];
      if (m === undefined || m === null) { if (answers[i] !== null) pending = true; } // unanswered short = 0, nothing to grade
      else man += m;
    } else if (isCorrect(qn, answers[i])) auto += qn.points;
  });
  return { auto, score: auto + man, pending, max: questions.reduce((s, q, i) => s + (asked(i) ? q.points : 0), 0) };
}

// check one question from the quiz builder; returns [error, row]
function checkQuestion(qn, i) {
  const n = i + 1;
  const type = TYPES.includes(qn.type) ? qn.type : 'single';
  const text = String(qn.text || '').trim();
  const points = Math.max(1, Math.min(100, Math.floor(Number(qn.points) || 1)));
  if (!text) return [`Question ${n} has no text`];
  if (type === 'truefalse') {
    if (![0, 1].includes(qn.correctIndex)) return [`Question ${n}: pick True or False`];
    return [null, { type, text, options: ['True', 'False'], correctIndex: qn.correctIndex, answer: null, points }];
  }
  if (type === 'single' || type === 'multiple') {
    const opts = Array.isArray(qn.options) ? qn.options.map((o) => String(o).trim()) : [];
    if (opts.length < 2 || opts.some((o) => !o)) return [`Question ${n} needs at least 2 filled-in choices`];
    if (type === 'single') {
      if (!Number.isInteger(qn.correctIndex) || qn.correctIndex < 0 || qn.correctIndex >= opts.length) return [`Pick the correct answer for question ${n}`];
      return [null, { type, text, options: opts, correctIndex: qn.correctIndex, answer: null, points }];
    }
    const correct = Array.isArray(qn.correct) ? [...new Set(qn.correct.filter((x) => Number.isInteger(x) && x >= 0 && x < opts.length))].sort() : [];
    if (correct.length === 0) return [`Question ${n}: tick at least one correct choice`];
    return [null, { type, text, options: opts, correctIndex: -1, answer: correct, points }];
  }
  if (type === 'fill') {
    const accepted = (Array.isArray(qn.accepted) ? qn.accepted : []).map((x) => String(x).trim()).filter(Boolean);
    if (accepted.length === 0) return [`Question ${n}: type at least one accepted answer`];
    return [null, { type, text, options: [], correctIndex: -1, answer: accepted, points }];
  }
  return [null, { type, text, options: [], correctIndex: -1, answer: null, points }]; // short
}

// NEW: time limit / shuffle / random pick from the quiz form
function quizOptions(b, nQuestions) {
  const timeLimit = Number(b.timeLimit) > 0 ? Math.min(600, Math.floor(Number(b.timeLimit))) : null;
  const pickCount = Number(b.pickCount) > 0 ? Math.floor(Number(b.pickCount)) : null;
  if (pickCount && nQuestions && pickCount > nQuestions) return { error: `Random pick (${pickCount}) cannot be more than the ${nQuestions} questions in the bank` };
  return { timeLimit, shuffle: b.shuffle ? 1 : 0, pickCount: pickCount && pickCount < nQuestions ? pickCount : null };
}

export { TYPES, windowStatus, rng, shuffled, planFor, deadlineOf, norm, cleanAnswer, isCorrect, totals, checkQuestion, quizOptions };
