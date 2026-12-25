// quiz-service: online quizzes. Owns quiz_db.
//   question types: single, truefalse, multiple, fill (graded automatically) and short (graded by the teacher)
//   NEW: time limit, shuffled order, random pick from a question bank, edit, copy, search
// Consumes: user.registered/updated, course.created/updated/ended/copied, enrollment.created/dropped, module.deleted
// Publishes: quiz.created, quiz.submitted, quiz.graded
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, query, one, ensureColumn } from './common/db.js';
import { connectMq, publish, subscribe } from './common/mq.js';
import { healthHandler } from './common/health.js';
import { requireAuth, requireRole, wrap, errorHandler } from './common/auth.js';
import { TYPES, windowStatus, rng, shuffled, planFor, deadlineOf, norm, cleanAnswer, isCorrect, totals, checkQuestion, quizOptions } from './lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

const isEnrolled = (studentId, courseId) => one('SELECT 1 AS ok FROM enrollments WHERE student_id = ? AND course_id = ?', [studentId, courseId]);
const studentIdsOf = async (courseId) =>
  (await query('SELECT student_id FROM enrollments WHERE course_id = ?', [courseId])).map((r) => r.student_id);
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v); // mysql2 usually parses JSON columns already
const questionsOf = async (quizId) =>
  (await query('SELECT * FROM questions WHERE quiz_id = ? ORDER BY position', [quizId]))
    .map((q) => ({ ...q, type: q.type || 'single', options: parse(q.options) || [], answer: parse(q.answer) }));
const quizOut = (q, status) => ({
  id: q.id, courseId: q.course_id, moduleId: q.module_id ?? null, title: q.title, startDate: q.start_date, dueDate: q.due_date, status,
  timeLimit: q.time_limit ?? null, shuffle: Boolean(q.shuffle), pickCount: q.pick_count ?? null
});

async function loadQuiz(req, res) {
  const q = await one(
    `SELECT z.*, c.code, c.name AS course_name, c.status AS course_status, c.teacher_id
     FROM quizzes z JOIN courses c ON c.id = z.course_id WHERE z.id = ?`, [req.params.id]);
  if (!q) { res.status(404).json({ message: 'Quiz not found' }); return null; }
  if (req.user.role === 'teacher' && q.teacher_id !== req.user.id) { res.status(403).json({ message: 'This is not your class' }); return null; }
  if (req.user.role === 'student' && !(await isEnrolled(req.user.id, q.course_id))) {
    res.status(403).json({ message: 'You are not enrolled in this class' }); return null;
  }
  return q;
}
// a quiz in an ended class is always closed
const statusOf = (q) => (q.course_status === 'ended' ? 'closed' : windowStatus(q));

app.get('/api/quizzes/health', healthHandler('quiz-service'));
app.use('/api/quizzes', requireAuth);


// ---------- teacher ----------
async function saveQuestions(quizId, rows) {
  for (const [i, row] of rows.entries()) {
    await query('INSERT INTO questions (quiz_id, position, type, text, options, correct_index, answer, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      quizId, i + 1, row.type, row.text, JSON.stringify(row.options), row.correctIndex, row.answer ? JSON.stringify(row.answer) : null, row.points
    ]);
  }
}

app.post('/api/quizzes', requireRole('teacher'), wrap(async (req, res) => {
  const { courseId, title, startDate, dueDate, questions, moduleId } = req.body;
  const opts = quizOptions(req.body, Array.isArray(questions) ? questions.length : 0);
  if (opts.error) return res.status(400).json({ message: opts.error });
  const c = await one('SELECT * FROM courses WHERE id = ?', [courseId]);
  if (!c || c.teacher_id !== req.user.id) return res.status(403).json({ message: 'This is not your class' });
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  if (!String(title || '').trim() || !startDate || !dueDate) return res.status(400).json({ message: 'Title, start time and end time are required' });
  const start = new Date(startDate), due = new Date(dueDate);
  if (Number.isNaN(+start) || Number.isNaN(+due)) return res.status(400).json({ message: 'Invalid start or end time' });
  if (start >= due) return res.status(400).json({ message: 'End time must be after start time' });
  if (!Array.isArray(questions) || questions.length === 0) return res.status(400).json({ message: 'Add at least one question' });
  const rows = [];
  for (const [i, qn] of questions.entries()) {
    const [err, row] = checkQuestion(qn, i);
    if (err) return res.status(400).json({ message: err });
    rows.push(row);
  }
  const r = await query('INSERT INTO quizzes (course_id, title, start_date, due_date, module_id, time_limit, shuffle, pick_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [c.id, String(title).trim(), start, due, Number(moduleId) || null, opts.timeLimit, opts.shuffle, opts.pickCount]);
  await saveQuestions(r.insertId, rows);
  publish('quiz.created', {
    id: r.insertId, courseId: c.id, courseCode: c.code, title: String(title).trim(), startDate: start, dueDate: due,
    questions: rows.length, studentIds: await studentIdsOf(c.id)
  });
  res.status(201).json({ id: r.insertId });
}));

// NEW: move a quiz into a week/module (or out: moduleId null)
app.put('/api/quizzes/:id/module', requireRole('teacher'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  await query('UPDATE quizzes SET module_id = ? WHERE id = ?', [Number(req.body.moduleId) || null, q.id]);
  res.json({ message: 'Moved' });
}));

// NEW: the quiz with every question and answer, for the edit page
app.get('/api/quizzes/:id/edit', requireRole('teacher'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  const questions = await questionsOf(q.id);
  const { n } = await one('SELECT COUNT(*) AS n FROM attempts WHERE quiz_id = ?', [q.id]);
  res.json({
    course: { id: q.course_id, code: q.code, name: q.course_name, status: q.course_status },
    quiz: quizOut(q, statusOf(q)), attempts: Number(n),
    questions: questions.map((qn) => ({
      type: qn.type, text: qn.text, points: qn.points, options: qn.options,
      correctIndex: qn.correct_index >= 0 ? qn.correct_index : null,
      correct: qn.type === 'multiple' ? qn.answer || [] : [], accepted: qn.type === 'fill' ? qn.answer || [''] : ['']
    }))
  });
}));

// NEW: edit a quiz. Questions can only change while nobody has answered yet.
app.put('/api/quizzes/:id', requireRole('teacher'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  if (q.course_status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const b = req.body;
  const title = b.title === undefined ? q.title : String(b.title).trim();
  if (!title) return res.status(400).json({ message: 'Title cannot be empty' });
  const start = b.startDate === undefined ? new Date(q.start_date) : new Date(b.startDate);
  const due = b.dueDate === undefined ? new Date(q.due_date) : new Date(b.dueDate);
  if (Number.isNaN(+start) || Number.isNaN(+due)) return res.status(400).json({ message: 'Invalid start or end time' });
  if (start >= due) return res.status(400).json({ message: 'End time must be after start time' });
  const { n } = await one('SELECT COUNT(*) AS n FROM attempts WHERE quiz_id = ?', [q.id]);
  let rows = null;
  if (Array.isArray(b.questions)) {
    if (Number(n) > 0) return res.status(400).json({ message: `${n} student(s) already answered; only the title, times and module can change now` });
    if (b.questions.length === 0) return res.status(400).json({ message: 'Add at least one question' });
    rows = [];
    for (const [i, qn] of b.questions.entries()) {
      const [err, row] = checkQuestion(qn, i);
      if (err) return res.status(400).json({ message: err });
      rows.push(row);
    }
  }
  const nQuestions = rows ? rows.length : (await one('SELECT COUNT(*) AS n FROM questions WHERE quiz_id = ?', [q.id])).n;
  const merged = {
    timeLimit: b.timeLimit === undefined ? q.time_limit : b.timeLimit,
    shuffle: b.shuffle === undefined ? q.shuffle : b.shuffle,
    pickCount: b.pickCount === undefined ? q.pick_count : b.pickCount
  };
  // the way questions are picked / shuffled cannot change after students answered (their scores depend on it)
  if (Number(n) > 0 && (Boolean(merged.shuffle) !== Boolean(q.shuffle) || (Number(merged.pickCount) || null) !== (q.pick_count || null))) {
    return res.status(400).json({ message: 'Shuffle and random pick cannot change after students answered' });
  }
  const opts = quizOptions(merged, Number(nQuestions));
  if (opts.error) return res.status(400).json({ message: opts.error });
  await query('UPDATE quizzes SET title = ?, start_date = ?, due_date = ?, module_id = ?, time_limit = ?, shuffle = ?, pick_count = ? WHERE id = ?', [
    title, start, due, b.moduleId === undefined ? q.module_id : Number(b.moduleId) || null, opts.timeLimit, opts.shuffle, opts.pickCount, q.id
  ]);
  if (rows) {
    await query('DELETE FROM questions WHERE quiz_id = ?', [q.id]);
    await saveQuestions(q.id, rows);
  }
  res.json({ message: rows ? 'Quiz and questions updated' : 'Quiz updated' });
}));

// NEW: search quizzes in my classes (part of the site-wide search)
app.get('/api/quizzes/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const like = `%${q}%`;
  const rows = req.user.role === 'teacher'
    ? await query(`SELECT z.*, c.code FROM quizzes z JOIN courses c ON c.id = z.course_id WHERE c.teacher_id = ? AND z.title LIKE ? ORDER BY z.due_date DESC LIMIT 20`, [req.user.id, like])
    : await query(
        `SELECT z.*, c.code FROM quizzes z JOIN courses c ON c.id = z.course_id JOIN enrollments e ON e.course_id = z.course_id AND e.student_id = ?
         WHERE z.start_date <= UTC_TIMESTAMP() AND z.title LIKE ? ORDER BY z.due_date DESC LIMIT 20`, [req.user.id, like]);
  res.json(rows.map((z) => ({ type: 'quiz', id: z.id, courseId: z.course_id, courseCode: z.code, title: z.title, text: '', date: z.due_date })));
}));

const questionOut = (qn, withAnswer) => ({
  type: qn.type, text: qn.text, options: qn.options, points: qn.points,
  ...(withAnswer ? { correctIndex: qn.correct_index, correctChoices: qn.type === 'multiple' ? qn.answer : undefined, accepted: qn.type === 'fill' ? qn.answer : undefined } : {})
});

// teacher results: every question with the correct answer + every student's score
app.get('/api/quizzes/:id/results', requireRole('teacher'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  const questions = await questionsOf(q.id);
  const rows = await query(
    `SELECT e.student_id, u.username, u.user_id, a.score, a.max_score, a.answers, a.submitted_at, a.needs_grading, a.picked
     FROM enrollments e LEFT JOIN users u ON u.id = e.student_id
     LEFT JOIN attempts a ON a.quiz_id = ? AND a.student_id = e.student_id
     WHERE e.course_id = ? ORDER BY u.user_id`, [q.id, q.course_id]);
  const done = rows.filter((r) => r.score !== null);
  const wasAsked = (r, i) => { const p = parse(r.picked); return !p || p.includes(i); };
  // how many students got each automatically graded question right (out of those who got the question)
  const correctCounts = questions.map((qn, i) => (qn.type === 'short' ? null : done.filter((r) => wasAsked(r, i) && isCorrect(qn, parse(r.answers)[i] ?? null)).length));
  const askedCounts = questions.map((qn, i) => done.filter((r) => wasAsked(r, i)).length);
  res.json({
    course: { id: q.course_id, code: q.code, name: q.course_name, status: q.course_status },
    quiz: quizOut(q, statusOf(q)),
    maxScore: q.pick_count ? null : questions.reduce((s, x) => s + x.points, 0),
    average: done.length ? Math.round((done.reduce((s, r) => s + Number(r.score), 0) / done.length) * 10) / 10 : null,
    needsGrading: done.filter((r) => r.needs_grading).length,
    questions: questions.map((qn, i) => ({ ...questionOut(qn, true), correctCount: correctCounts[i], askedCount: askedCounts[i] })),
    rows: rows.map((r) => ({
      studentId: r.student_id, username: r.username || `#${r.student_id}`, userId: r.user_id || '',
      score: r.score === null || r.score === undefined ? null : Number(r.score), maxScore: r.max_score ?? null, submittedAt: r.submitted_at || null, needsGrading: Boolean(r.needs_grading)
    }))
  });
}));

// NEW: one student's answers (teacher), to grade short answers
app.get('/api/quizzes/:id/attempts/:studentId', requireRole('teacher'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  const a = await one('SELECT a.*, u.username FROM attempts a LEFT JOIN users u ON u.id = a.student_id WHERE a.quiz_id = ? AND a.student_id = ?', [q.id, req.params.studentId]);
  if (!a) return res.status(404).json({ message: 'This student has not taken the quiz' });
  const answers = parse(a.answers);
  const manual = parse(a.manual) || {};
  const picked = parse(a.picked);
  const questions = await questionsOf(q.id);
  res.json({
    studentId: a.student_id, username: a.username || '', score: Number(a.score), maxScore: a.max_score, needsGrading: Boolean(a.needs_grading),
    questions: questions.map((qn, i) => ({
      ...questionOut(qn, true), index: i, myAnswer: answers[i] ?? null, correct: isCorrect(qn, answers[i] ?? null), manualPoints: manual[i] ?? null
    })).filter((x) => !picked || picked.includes(x.index))
  });
}));

// NEW: teacher gives points for short answers -> score updated, student notified
app.put('/api/quizzes/:id/attempts/:studentId/manual', requireRole('teacher'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  if (q.course_status === 'ended') return res.status(400).json({ message: 'This class has ended; scores are locked' });
  const a = await one('SELECT * FROM attempts WHERE quiz_id = ? AND student_id = ?', [q.id, req.params.studentId]);
  if (!a) return res.status(404).json({ message: 'This student has not taken the quiz' });
  const questions = await questionsOf(q.id);
  const manual = { ...(parse(a.manual) || {}) };
  for (const [k, v] of Object.entries(req.body.scores || {})) {
    const i = Number(k);
    const qn = questions[i];
    if (!qn || qn.type !== 'short') return res.status(400).json({ message: `Question ${i + 1} is not a short-answer question` });
    if (parse(a.picked) && !parse(a.picked).includes(i)) return res.status(400).json({ message: `This student did not get question ${i + 1}` });
    if (v === null || v === '') { delete manual[i]; continue; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > qn.points) return res.status(400).json({ message: `Question ${i + 1}: points must be from 0 to ${qn.points}` });
    manual[i] = n;
  }
  const t = totals(questions, parse(a.answers), manual, parse(a.picked));
  await query('UPDATE attempts SET manual = ?, score = ?, needs_grading = ? WHERE id = ?', [JSON.stringify(manual), t.score, t.pending ? 1 : 0, a.id]);
  if (!t.pending) {
    publish('quiz.graded', { quizId: q.id, courseId: q.course_id, courseCode: q.code, title: q.title, studentIds: [a.student_id], score: t.score, maxScore: t.max });
  }
  res.json({ message: t.pending ? 'Saved (some answers still need points)' : 'Graded', score: t.score, maxScore: t.max, needsGrading: t.pending });
}));

app.delete('/api/quizzes/:id', requireRole('teacher'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  if (q.course_status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  await query('DELETE FROM quizzes WHERE id = ?', [q.id]);
  res.json({ message: 'Quiz deleted' });
}));

// calendar — quizzes of my classes (teacher: classes I teach; student: started quizzes of classes I am in)
app.get('/api/quizzes/calendar', wrap(async (req, res) => {
  const rows = req.user.role === 'teacher'
    ? await query(
        `SELECT z.*, c.code, c.status AS course_status, NULL AS done FROM quizzes z JOIN courses c ON c.id = z.course_id
         WHERE c.teacher_id = ? ORDER BY z.due_date`, [req.user.id])
    : await query(
        `SELECT z.*, c.code, c.status AS course_status, a.id AS done FROM quizzes z JOIN courses c ON c.id = z.course_id
         JOIN enrollments e ON e.course_id = z.course_id AND e.student_id = ?
         LEFT JOIN attempts a ON a.quiz_id = z.id AND a.student_id = ?
         WHERE z.start_date <= UTC_TIMESTAMP() ORDER BY z.due_date`, [req.user.id, req.user.id]);
  res.json(rows.map((q) => ({
    type: 'quiz', id: q.id, courseId: q.course_id, courseCode: q.code, title: q.title,
    startDate: q.start_date, dueDate: q.due_date, status: statusOf(q), done: req.user.role === 'student' ? Boolean(q.done) : null
  })));
}));

// NEW: progress — for every student, how many of the started quizzes they finished (teacher)
app.get('/api/quizzes/course/:courseId/progress', requireRole('teacher'), wrap(async (req, res) => {
  const c = await one('SELECT * FROM courses WHERE id = ?', [req.params.courseId]);
  if (!c || c.teacher_id !== req.user.id) return res.status(403).json({ message: 'This is not your class' });
  const started = await query('SELECT id FROM quizzes WHERE course_id = ? AND start_date <= UTC_TIMESTAMP()', [c.id]);
  const done = started.length
    ? await query(`SELECT student_id, COUNT(*) AS n FROM attempts WHERE quiz_id IN (${started.map(() => '?').join(',')}) GROUP BY student_id`, started.map((x) => x.id))
    : [];
  res.json({ total: started.length, done: Object.fromEntries(done.map((d) => [d.student_id, Number(d.n)])) });
}));

// ---------- both roles: quizzes of one class ----------
app.get('/api/quizzes/course/:courseId', wrap(async (req, res) => {
  const c = await one('SELECT * FROM courses WHERE id = ?', [req.params.courseId]);
  if (!c) return res.status(404).json({ message: 'Class not found' });
  const quizzes = await query(
    `SELECT z.*, (SELECT SUM(points) FROM questions WHERE quiz_id = z.id) AS max_score,
            (SELECT COUNT(*) FROM questions WHERE quiz_id = z.id) AS n_questions
     FROM quizzes z WHERE z.course_id = ? ORDER BY z.start_date`, [c.id]);
  const status = (q) => (c.status === 'ended' ? 'closed' : windowStatus(q));

  if (req.user.role === 'teacher') {
    if (c.teacher_id !== req.user.id) return res.status(403).json({ message: 'This is not your class' });
    const students = (await studentIdsOf(c.id)).length;
    const out = [];
    for (const q of quizzes) {
      const s = await one('SELECT COUNT(*) AS n, AVG(score) AS avg, SUM(needs_grading) AS ng FROM attempts WHERE quiz_id = ?', [q.id]);
      out.push({
        ...quizOut(q, status(q)), questions: Number(q.n_questions), maxScore: q.pick_count ? null : Number(q.max_score || 0),
        attempts: Number(s.n), students, average: s.avg === null ? null : Math.round(Number(s.avg) * 10) / 10, needsGrading: Number(s.ng || 0)
      });
    }
    return res.json(out);
  }
  if (req.user.role !== 'student') return res.status(403).json({ message: 'Only teachers and students can do this' });
  if (!(await isEnrolled(req.user.id, c.id))) return res.status(403).json({ message: 'You are not enrolled in this class' });
  const mine = await query('SELECT quiz_id, score, max_score, submitted_at, needs_grading FROM attempts WHERE student_id = ?', [req.user.id]);
  res.json(quizzes
    .filter((q) => status(q) !== 'upcoming')
    .map((q) => {
      const a = mine.find((x) => x.quiz_id === q.id);
      return {
        ...quizOut(q, status(q)), questions: q.pick_count || Number(q.n_questions), maxScore: a ? a.max_score : q.pick_count ? null : Number(q.max_score || 0),
        done: Boolean(a), score: a ? Number(a.score) : null, submittedAt: a ? a.submitted_at : null, needsGrading: Boolean(a?.needs_grading)
      };
    }));
}));

// ---------- student ----------
// questions WITHOUT the correct answers (only while the quiz is open and not yet done)
app.get('/api/quizzes/:id/take', requireRole('student'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  if (await one('SELECT id FROM attempts WHERE quiz_id = ? AND student_id = ?', [q.id, req.user.id])) {
    return res.status(409).json({ message: 'You have already finished this quiz' });
  }
  const st = statusOf(q);
  if (st !== 'open') return res.status(400).json({ message: st === 'upcoming' ? 'This quiz has not started yet' : 'This quiz is closed' });
  const questions = await questionsOf(q.id);
  const plan = planFor(q, questions, req.user.id);
  // NEW: timed quiz - the clock starts the first time the student opens it
  let deadline = null;
  if (q.time_limit) {
    await query('INSERT IGNORE INTO quiz_starts (quiz_id, student_id, started_at) VALUES (?, ?, UTC_TIMESTAMP())', [q.id, req.user.id]);
    const { started_at: startedAt } = await one('SELECT started_at FROM quiz_starts WHERE quiz_id = ? AND student_id = ?', [q.id, req.user.id]);
    deadline = deadlineOf(q, startedAt);
    if (Date.now() > +deadline + 5000) {
      // came back after the time ran out without submitting: hand in an empty attempt
      const t = totals(questions, questions.map(() => null), {}, plan.order);
      await query('INSERT IGNORE INTO attempts (quiz_id, student_id, answers, score, auto_score, max_score, needs_grading, picked, submitted_at) VALUES (?, ?, ?, 0, 0, ?, 0, ?, UTC_TIMESTAMP())',
        [q.id, req.user.id, JSON.stringify(questions.map(() => null)), t.max, JSON.stringify(plan.order)]);
      return res.status(409).json({ message: 'The time for this quiz ran out, so it was handed in without answers' });
    }
  }
  res.json({
    course: { id: q.course_id, code: q.code, name: q.course_name },
    quiz: quizOut(q, st),
    deadline,
    // questions in this student's order; "index" = the question's number in the bank, choices keep their own index "i"
    questions: plan.order.map((i) => {
      const qn = questions[i];
      return { ...questionOut(qn, false), index: i, choices: plan.optionOrder[i].map((j) => ({ i: j, text: qn.options[j] })) };
    })
  });
}));

// submit answers -> graded at once (short answers wait for the teacher)
app.post('/api/quizzes/:id/attempt', requireRole('student'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  if (statusOf(q) !== 'open') return res.status(400).json({ message: 'This quiz is closed' });
  if (await one('SELECT id FROM attempts WHERE quiz_id = ? AND student_id = ?', [q.id, req.user.id])) {
    return res.status(409).json({ message: 'You have already finished this quiz' });
  }
  const questions = await questionsOf(q.id);
  const plan = planFor(q, questions, req.user.id);
  // answers are sent per bank index (an array, or an object { "index": answer })
  const given = req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : [];
  let late = false;
  if (q.time_limit) {
    const s0 = await one('SELECT started_at FROM quiz_starts WHERE quiz_id = ? AND student_id = ?', [q.id, req.user.id]);
    if (!s0) return res.status(400).json({ message: 'Open the quiz first' });
    late = Date.now() > +deadlineOf(q, s0.started_at) + 60000; // one minute of grace for slow networks
  }
  const answers = questions.map((qn, i) => (!late && plan.order.includes(i) ? cleanAnswer(qn, given[i]) : null));
  const t = totals(questions, answers, {}, plan.order);
  const pickedJson = q.pick_count ? JSON.stringify([...plan.order].sort((x, y) => x - y)) : null;
  await query('INSERT INTO attempts (quiz_id, student_id, answers, score, auto_score, max_score, needs_grading, picked, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
    [q.id, req.user.id, JSON.stringify(answers), t.score, t.auto, t.max, t.pending ? 1 : 0, pickedJson]);
  if (late) {
    return res.status(400).json({ message: 'The time limit had passed, so your answers were not accepted (the quiz is handed in with 0 points)' });
  }
  const me = await one('SELECT username FROM users WHERE id = ?', [req.user.id]);
  publish('quiz.submitted', {
    quizId: q.id, courseId: q.course_id, courseCode: q.code, title: q.title, teacherId: q.teacher_id,
    studentId: req.user.id, studentName: me?.username || '', score: t.score, maxScore: t.max, needsGrading: t.pending
  });
  res.status(201).json({ score: t.score, maxScore: t.max, needsGrading: t.pending });
}));

// after finishing: my answers next to the correct answers
app.get('/api/quizzes/:id/review', requireRole('student'), wrap(async (req, res) => {
  const q = await loadQuiz(req, res);
  if (!q) return;
  const a = await one('SELECT * FROM attempts WHERE quiz_id = ? AND student_id = ?', [q.id, req.user.id]);
  if (!a) return res.status(404).json({ message: 'You have not taken this quiz yet' });
  const answers = parse(a.answers);
  const manual = parse(a.manual) || {};
  const picked = parse(a.picked);
  const questions = await questionsOf(q.id);
  res.json({
    course: { id: q.course_id, code: q.code, name: q.course_name },
    quiz: quizOut(q, statusOf(q)),
    score: Number(a.score), maxScore: a.max_score, submittedAt: a.submitted_at, needsGrading: Boolean(a.needs_grading),
    questions: questions.map((qn, i) => ({
      ...questionOut(qn, true), index: i, myAnswer: answers[i] ?? null, correct: isCorrect(qn, answers[i] ?? null), manualPoints: manual[i] ?? null
    })).filter((x) => !picked || picked.includes(x.index))
  });
}));

app.use(errorHandler);

// ---------- events from other services ----------
async function handleEvent(key, d) {
  if (key === 'user.registered' || key === 'user.updated') {
    await query('INSERT INTO users (id, username, user_id, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE username = VALUES(username)', [d.id, d.username, d.userId, d.role]);
  } else if (key === 'course.copied') {
    // NEW: copy the quizzes (with their questions, without answers) into the new class
    const shift = (d.shiftDays || 0) * 864e5;
    for (const z of await query('SELECT * FROM quizzes WHERE course_id = ?', [d.fromId])) {
      const r = await query('INSERT INTO quizzes (course_id, title, start_date, due_date, module_id, time_limit, shuffle, pick_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        d.toId, z.title, new Date(+new Date(z.start_date) + shift), new Date(+new Date(z.due_date) + shift),
        z.module_id ? d.moduleMap?.[z.module_id] ?? null : null, z.time_limit, z.shuffle, z.pick_count
      ]);
      await query(
        `INSERT INTO questions (quiz_id, position, type, text, options, correct_index, answer, points)
         SELECT ?, position, type, text, options, correct_index, answer, points FROM questions WHERE quiz_id = ?`, [r.insertId, z.id]);
    }
  } else if (key.startsWith('course.')) {
    await query(
      `INSERT INTO courses (id, code, name, teacher_id, status) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE code = VALUES(code), name = VALUES(name), status = VALUES(status)`,
      [d.id, d.code, d.name, d.teacherId, d.status]);
  } else if (key === 'enrollment.created') {
    await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (?, ?)', [d.studentId, d.courseId]);
  } else if (key === 'enrollment.dropped') {
    await query('DELETE FROM enrollments WHERE student_id = ? AND course_id = ?', [d.studentId, d.courseId]);
  } else if (key === 'module.deleted') {
    await query('UPDATE quizzes SET module_id = NULL WHERE module_id = ?', [d.id]);
  }
}

// sample data: same fixed ids as the other services' seed data
async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM quizzes')).n > 0) return;
  await query(`INSERT IGNORE INTO users (id, username, user_id, role) VALUES
    (1,'Liu','1234567890','teacher'), (2,'Xiao Ma','6730613037','student'), (3,'Shine Bo Bo','6730613035','student')`);
  await query(`INSERT IGNORE INTO courses (id, code, name, teacher_id, status) VALUES
    (1,'977-110','Software Engineering',1,'open'), (2,'977-111','Web Design',1,'open'),
    (3,'977-112','Database Systems',1,'open'),    (4,'977-100','Intro to Computing',1,'ended')`);
  await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (2,1), (3,1), (2,2), (2,4)');
  const at = (days) => new Date(Date.now() + days * 864e5);
  const addQuestions = async (quizId, list) => {
    for (const [i, [type, text, options, correctIndex, answer, points]] of list.entries()) {
      await query('INSERT INTO questions (quiz_id, position, type, text, options, correct_index, answer, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [quizId, i + 1, type, text, JSON.stringify(options), correctIndex, answer ? JSON.stringify(answer) : null, points]);
    }
  };
  // Quiz 1 (week 1 module): single choice only
  // Quiz 1: 10-minute time limit, questions and choices shuffled for every student
  await query('INSERT INTO quizzes (id, course_id, title, start_date, due_date, module_id, time_limit, shuffle) VALUES (1, 1, ?, ?, ?, 1, 10, 1)', ['Quiz 1: Software process', at(-2), at(5)]);
  await addQuestions(1, [
    ['single', 'Which model finishes each phase completely before starting the next one?', ['Waterfall', 'Scrum', 'Kanban', 'Spiral'], 0, null, 1],
    ['single', 'In Scrum, who owns and orders the product backlog?', ['Scrum Master', 'Product Owner', 'Development Team', 'Customer'], 1, null, 1],
    ['single', 'What does a microservice usually own by itself?', ['A shared database with all services', 'Its own database', 'The user interface only', 'Nothing'], 1, null, 2]
  ]);
  // Quiz 2 (week 2 module): every question type
  await query('INSERT INTO quizzes (id, course_id, title, start_date, due_date, module_id) VALUES (2, 1, ?, ?, ?, 2)', ['Quiz 2: Microservices (all question types)', at(-1), at(6)]);
  await addQuestions(2, [
    ['truefalse', 'Each microservice should have its own database.', ['True', 'False'], 0, null, 1],
    ['multiple', 'Which of these are message brokers? (tick all that apply)', ['RabbitMQ', 'MySQL', 'Kafka', 'React'], -1, [0, 2], 2],
    ['fill', 'The tool that starts all our containers with one command is Docker ______.', [], -1, ['Compose', 'docker compose', 'docker-compose'], 1],
    ['short', 'In one or two sentences, why do services talk through events instead of calling each other?', [], -1, null, 3],
    ['single', 'Which tool does OLMS use to send events between services?', ['MySQL', 'RabbitMQ', 'nginx', 'React'], 1, null, 1]
  ]);
  // Shine Bo Bo already took both (Xiao Ma has not, so the demo can show taking a quiz). Quiz 2 waits for the teacher.
  await query('INSERT INTO attempts (quiz_id, student_id, answers, score, auto_score, max_score, submitted_at) VALUES (1, 3, ?, 3, 3, 4, ?)', [JSON.stringify([0, 0, 1]), at(-1)]);
  await query('INSERT INTO attempts (quiz_id, student_id, answers, score, auto_score, max_score, needs_grading, submitted_at) VALUES (2, 3, ?, 3, 3, 8, 1, ?)',
    [JSON.stringify([0, [0], 'compose', 'So one service can keep working when another one is down.', 1]), at(-0.5)]);
  console.log('[seed] sample quizzes created');
}

await initDb(path.join(__dirname, 'schema.sql'));
// NEW columns for databases created by the older version
await ensureColumn('quizzes', 'module_id', 'INT NULL');
await ensureColumn('questions', 'type', "VARCHAR(12) NOT NULL DEFAULT 'single'");
await ensureColumn('questions', 'answer', 'JSON NULL');
await ensureColumn('attempts', 'auto_score', 'INT NOT NULL DEFAULT 0');
await ensureColumn('attempts', 'manual', 'JSON NULL');
await ensureColumn('attempts', 'needs_grading', 'TINYINT(1) NOT NULL DEFAULT 0');
await ensureColumn('attempts', 'picked', 'JSON NULL');
await ensureColumn('quizzes', 'time_limit', 'INT NULL');
await ensureColumn('quizzes', 'shuffle', 'TINYINT(1) NOT NULL DEFAULT 0');
await ensureColumn('quizzes', 'pick_count', 'INT NULL');
// scores were whole numbers in the older version; short answers can now get half points
const scoreCol = await one("SELECT DATA_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attempts' AND COLUMN_NAME = 'score'");
if (scoreCol && scoreCol.t !== 'decimal') {
  await query('ALTER TABLE attempts MODIFY score DECIMAL(6,2) NOT NULL');
  console.log('[db] attempts.score is now DECIMAL(6,2)');
}
await connectMq();
await subscribe('quiz-service.events', ['user.*', 'course.*', 'enrollment.*', 'module.deleted'], handleEvent);
await seedIfEmpty();
const PORT = process.env.PORT || 4005;
app.listen(PORT, () => console.log(`quiz-service on :${PORT}`));
