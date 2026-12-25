// assignment-service: assignments (with start/end time), submissions, scores,
//                     teacher feedback (NEW), late submissions (NEW), several files per submission
//                     + version history (NEW), calendar (NEW), groups + group assignments (NEW),
//                     week/module of each assignment (NEW). Owns assignment_db.
// Consumes: user.registered/updated, course.created/updated/ended/copied, enrollment.created/dropped, module.deleted
// Publishes: assignment.created/updated/deleted, submission.created, submission.scored
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { initDb, query, one, ensureColumn } from './common/db.js';
import { connectMq, publish, subscribe } from './common/mq.js';
import { healthHandler } from './common/health.js';
import { requireAuth, requireRole, wrap, errorHandler } from './common/auth.js';
import { lateUntil, windowStatus } from './lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/[^\w.\-]/g, '_')}`)
  }),
  limits: { fileSize: 100 * 1024 * 1024 }
});

const app = express();
app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(uploadDir));

// SQL: students can still submit (on time or late)
const ACCEPTING_SQL = 'a.start_date <= UTC_TIMESTAMP() AND DATE_ADD(a.due_date, INTERVAL a.late_days DAY) >= UTC_TIMESTAMP()';
const studentIdsOf = async (courseId) =>
  (await query('SELECT student_id FROM enrollments WHERE course_id = ?', [courseId])).map((r) => r.student_id);
const isEnrolled = (studentId, courseId) => one('SELECT 1 AS ok FROM enrollments WHERE student_id = ? AND course_id = ?', [studentId, courseId]);

// ---------- NEW: submission versions (several files, every re-upload kept) ----------
const fileOut = (f) => ({ name: f.file_name, url: `/uploads/${f.file_path}` });

// files of the newest version; older databases without versions fall back to the single-file columns
async function latestFiles(assignmentId, studentId, s) {
  const v = await one('SELECT * FROM submission_versions WHERE assignment_id = ? AND student_id = ? ORDER BY version DESC LIMIT 1', [assignmentId, studentId]);
  if (v) {
    const files = await query('SELECT * FROM submission_files WHERE version_id = ? ORDER BY id', [v.id]);
    return { version: v.version, files: files.map(fileOut) };
  }
  if (s?.file_name) return { version: 1, files: [{ name: s.file_name, url: `/uploads/${s.file_path}` }] };
  return { version: 0, files: [] };
}

async function historyOf(assignmentId, studentId) {
  const versions = await query('SELECT * FROM submission_versions WHERE assignment_id = ? AND student_id = ? ORDER BY version DESC', [assignmentId, studentId]);
  const out = [];
  for (const v of versions) {
    const files = await query('SELECT * FROM submission_files WHERE version_id = ? ORDER BY id', [v.id]);
    out.push({ version: v.version, submittedAt: v.submitted_at, isLate: Boolean(v.is_late), files: files.map(fileOut) });
  }
  return out;
}

// ---------- NEW: groups ----------
// my group in a class: { id, name, members: [{ studentId, username }] } or null
async function groupOf(studentId, courseId) {
  const g = await one(
    `SELECT g.* FROM student_groups g JOIN group_members m ON m.group_id = g.id
     WHERE g.course_id = ? AND m.student_id = ?`, [courseId, studentId]);
  if (!g) return null;
  const members = await query(
    `SELECT m.student_id, u.username, u.user_id FROM group_members m LEFT JOIN users u ON u.id = m.student_id
     WHERE m.group_id = ? ORDER BY u.user_id`, [g.id]);
  return { id: g.id, name: g.name, members: members.map((x) => ({ studentId: x.student_id, username: x.username || `#${x.student_id}`, userId: x.user_id || '' })) };
}
async function groupsOfCourse(courseId) {
  const groups = await query('SELECT * FROM student_groups WHERE course_id = ? ORDER BY name', [courseId]);
  const members = await query(
    `SELECT m.group_id, m.student_id, u.username, u.user_id FROM group_members m
     JOIN student_groups g ON g.id = m.group_id LEFT JOIN users u ON u.id = m.student_id
     WHERE g.course_id = ? ORDER BY u.user_id`, [courseId]);
  return groups.map((g) => ({
    id: g.id, name: g.name,
    members: members.filter((m) => m.group_id === g.id).map((m) => ({ studentId: m.student_id, username: m.username || `#${m.student_id}`, userId: m.user_id || '' }))
  }));
}
const assignmentExtra = (a) => ({ isGroup: Boolean(a.is_group), moduleId: a.module_id ?? null });

async function ownAssignment(req, res) {
  const a = await one(
    `SELECT a.*, c.code, c.name AS course_name, c.status AS course_status, c.teacher_id
     FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = ?`, [req.params.assignmentId]);
  if (!a) { res.status(404).json({ message: 'Assignment not found' }); return null; }
  if (a.teacher_id !== req.user.id) { res.status(403).json({ message: 'This is not your class' }); return null; }
  return a;
}

app.get('/api/assignments/health', healthHandler('assignment-service'));
app.use(['/api/assignments', '/api/submissions'], requireAuth);

// ---------- teacher ----------
app.post('/api/assignments', requireRole('teacher'), wrap(async (req, res) => {
  const { courseId, title, startDate, dueDate, maxScore, instructions } = req.body;
  const lateDays = Math.max(0, Math.min(30, Math.floor(Number(req.body.lateDays) || 0)));
  if (!courseId || !title || !startDate || !dueDate) return res.status(400).json({ message: 'Title, start time and end time are required' });
  const start = new Date(startDate), due = new Date(dueDate);
  if (Number.isNaN(+start) || Number.isNaN(+due)) return res.status(400).json({ message: 'Invalid start or end time' });
  if (start >= due) return res.status(400).json({ message: 'End time must be after start time' });
  const c = await one('SELECT * FROM courses WHERE id = ?', [courseId]);
  if (!c || c.teacher_id !== req.user.id) return res.status(403).json({ message: 'This is not your class' });
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const r = await query('INSERT INTO assignments (course_id, title, instructions, start_date, due_date, max_score, late_days, is_group, module_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [c.id, title, instructions || '', start, due, Number(maxScore) || 10, lateDays, req.body.isGroup ? 1 : 0, Number(req.body.moduleId) || null]);
  publish('assignment.created', {
    id: r.insertId, courseId: c.id, courseCode: c.code, title, startDate: start, dueDate: due, lateDays,
    studentIds: await studentIdsOf(c.id)
  });
  res.status(201).json({ id: r.insertId });
}));

// NEW: edit an assignment (any field can be left out)
app.put('/api/assignments/:assignmentId', requireRole('teacher'), wrap(async (req, res) => {
  const a = await ownAssignment(req, res);
  if (!a) return;
  if (a.course_status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const b = req.body;
  const title = b.title === undefined ? a.title : String(b.title).trim();
  if (!title) return res.status(400).json({ message: 'Title cannot be empty' });
  const start = b.startDate === undefined ? new Date(a.start_date) : new Date(b.startDate);
  const due = b.dueDate === undefined ? new Date(a.due_date) : new Date(b.dueDate);
  if (Number.isNaN(+start) || Number.isNaN(+due)) return res.status(400).json({ message: 'Invalid start or end time' });
  if (start >= due) return res.status(400).json({ message: 'End time must be after start time' });
  const maxScore = b.maxScore === undefined ? a.max_score : Math.floor(Number(b.maxScore));
  if (!Number.isFinite(maxScore) || maxScore < 1) return res.status(400).json({ message: 'Max score must be at least 1' });
  const { top } = await one('SELECT MAX(score) AS top FROM submissions WHERE assignment_id = ?', [a.id]);
  if (top !== null && maxScore < Number(top)) return res.status(400).json({ message: `Max score cannot be lower than a score already given (${top})` });
  const lateDays = b.lateDays === undefined ? a.late_days : Math.max(0, Math.min(30, Math.floor(Number(b.lateDays) || 0)));
  const isGroup = b.isGroup === undefined ? a.is_group : (b.isGroup ? 1 : 0);
  const moduleId = b.moduleId === undefined ? a.module_id : Number(b.moduleId) || null;
  const instructions = b.instructions === undefined ? a.instructions : String(b.instructions);
  await query('UPDATE assignments SET title = ?, instructions = ?, start_date = ?, due_date = ?, max_score = ?, late_days = ?, is_group = ?, module_id = ? WHERE id = ?',
    [title, instructions, start, due, maxScore, lateDays, isGroup, moduleId, a.id]);
  const dueChanged = +due !== +new Date(a.due_date) || lateDays !== a.late_days;
  publish('assignment.updated', {
    id: a.id, courseId: a.course_id, courseCode: a.code, title, dueDate: due, lateDays, dueChanged,
    studentIds: dueChanged ? await studentIdsOf(a.course_id) : []
  });
  res.json({ message: 'Assignment updated' });
}));

// NEW: delete an assignment with all its submissions and files
app.delete('/api/assignments/:assignmentId', requireRole('teacher'), wrap(async (req, res) => {
  const a = await ownAssignment(req, res);
  if (!a) return;
  if (a.course_status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const { n } = await one('SELECT COUNT(*) AS n FROM submissions WHERE assignment_id = ? AND file_name IS NOT NULL', [a.id]);
  await query('DELETE FROM assignments WHERE id = ?', [a.id]); // submissions, versions and file rows go too (ON DELETE CASCADE)
  publish('assignment.deleted', { id: a.id, courseId: a.course_id, courseCode: a.code, title: a.title, submissions: Number(n) });
  res.json({ message: `Assignment deleted (${n} submission(s) removed)` });
}));

// NEW: search assignments in my classes (part of the site-wide search)
app.get('/api/assignments/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const like = `%${q}%`;
  const rows = req.user.role === 'teacher'
    ? await query(
        `SELECT a.*, c.code FROM assignments a JOIN courses c ON c.id = a.course_id
         WHERE c.teacher_id = ? AND (a.title LIKE ? OR a.instructions LIKE ?) ORDER BY a.due_date DESC LIMIT 20`, [req.user.id, like, like])
    : await query(
        `SELECT a.*, c.code FROM assignments a JOIN courses c ON c.id = a.course_id
         JOIN enrollments e ON e.course_id = a.course_id AND e.student_id = ?
         WHERE a.start_date <= UTC_TIMESTAMP() AND (a.title LIKE ? OR a.instructions LIKE ?) ORDER BY a.due_date DESC LIMIT 20`, [req.user.id, like, like]);
  res.json(rows.map((a) => ({ type: 'assignment', id: a.id, courseId: a.course_id, courseCode: a.code, title: a.title, text: a.instructions || '', date: a.due_date })));
}));

// NEW: move an assignment into a week/module (or out of it: moduleId null)
app.put('/api/assignments/:assignmentId/module', requireRole('teacher'), wrap(async (req, res) => {
  const a = await ownAssignment(req, res);
  if (!a) return;
  await query('UPDATE assignments SET module_id = ? WHERE id = ?', [Number(req.body.moduleId) || null, a.id]);
  res.json({ message: 'Moved' });
}));

// ---------- NEW: groups (teacher manages, student sees their own) ----------
async function teacherCourse(req, res, courseId) {
  const c = await one('SELECT * FROM courses WHERE id = ?', [courseId]);
  if (!c || c.teacher_id !== req.user.id) { res.status(403).json({ message: 'This is not your class' }); return null; }
  return c;
}
// check a list of students for a group: enrolled, and not already in ANOTHER group of this class
async function checkMembers(courseId, studentIds, exceptGroupId) {
  const ids = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(Number).filter(Boolean))];
  for (const sid of ids) {
    if (!(await isEnrolled(sid, courseId))) return [`Student #${sid} is not in this class`];
    const other = await one(
      `SELECT g.name FROM group_members m JOIN student_groups g ON g.id = m.group_id
       WHERE g.course_id = ? AND m.student_id = ? AND g.id <> ?`, [courseId, sid, exceptGroupId || 0]);
    if (other) {
      const u = await one('SELECT username FROM users WHERE id = ?', [sid]);
      return [`${u?.username || `Student #${sid}`} is already in ${other.name}`];
    }
  }
  return [null, ids];
}

app.get('/api/assignments/groups/:courseId', wrap(async (req, res) => {
  const courseId = Number(req.params.courseId);
  if (req.user.role === 'student') {
    if (!(await isEnrolled(req.user.id, courseId))) return res.status(403).json({ message: 'You are not enrolled in this class' });
    return res.json({ myGroup: await groupOf(req.user.id, courseId) });
  }
  const c = await teacherCourse(req, res, courseId);
  if (!c) return;
  const groups = await groupsOfCourse(c.id);
  const inGroup = new Set(groups.flatMap((g) => g.members.map((m) => m.studentId)));
  const roster = await query(
    `SELECT e.student_id, u.username, u.user_id FROM enrollments e LEFT JOIN users u ON u.id = e.student_id
     WHERE e.course_id = ? ORDER BY u.user_id`, [c.id]);
  res.json({
    groups,
    ungrouped: roster.filter((r) => !inGroup.has(r.student_id)).map((r) => ({ studentId: r.student_id, username: r.username || `#${r.student_id}`, userId: r.user_id || '' }))
  });
}));

app.post('/api/assignments/groups/:courseId', requireRole('teacher'), wrap(async (req, res) => {
  const c = await teacherCourse(req, res, req.params.courseId);
  if (!c) return;
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ message: 'Give the group a name' });
  if (await one('SELECT id FROM student_groups WHERE course_id = ? AND name = ?', [c.id, name])) return res.status(409).json({ message: `${name} already exists` });
  const [err, ids] = await checkMembers(c.id, req.body.studentIds);
  if (err) return res.status(400).json({ message: err });
  const r = await query('INSERT INTO student_groups (course_id, name) VALUES (?, ?)', [c.id, name]);
  for (const sid of ids) await query('INSERT INTO group_members (group_id, student_id) VALUES (?, ?)', [r.insertId, sid]);
  res.status(201).json({ id: r.insertId });
}));

// random groups of N for every student who is not in a group yet
app.post('/api/assignments/groups/:courseId/auto', requireRole('teacher'), wrap(async (req, res) => {
  const c = await teacherCourse(req, res, req.params.courseId);
  if (!c) return;
  const size = Math.max(2, Math.min(10, Math.floor(Number(req.body.size) || 3)));
  const free = (await query(
    `SELECT e.student_id FROM enrollments e WHERE e.course_id = ? AND e.student_id NOT IN
       (SELECT m.student_id FROM group_members m JOIN student_groups g ON g.id = m.group_id WHERE g.course_id = ?)`, [c.id, c.id]))
    .map((r) => r.student_id).sort(() => Math.random() - 0.5);
  if (free.length === 0) return res.status(400).json({ message: 'Every student is already in a group' });
  const used = new Set((await query('SELECT name FROM student_groups WHERE course_id = ?', [c.id])).map((g) => g.name));
  let n = 1, made = 0;
  for (let i = 0; i < free.length; i += size) {
    while (used.has(`Group ${n}`)) n++;
    const r = await query('INSERT INTO student_groups (course_id, name) VALUES (?, ?)', [c.id, `Group ${n}`]);
    used.add(`Group ${n}`);
    for (const sid of free.slice(i, i + size)) await query('INSERT INTO group_members (group_id, student_id) VALUES (?, ?)', [r.insertId, sid]);
    made++;
  }
  res.status(201).json({ message: `Made ${made} group(s) of up to ${size}` });
}));

async function ownGroup(req, res) {
  const g = await one('SELECT g.*, c.teacher_id FROM student_groups g JOIN courses c ON c.id = g.course_id WHERE g.id = ?', [req.params.groupId]);
  if (!g) { res.status(404).json({ message: 'Group not found' }); return null; }
  if (g.teacher_id !== req.user.id) { res.status(403).json({ message: 'This is not your class' }); return null; }
  return g;
}
app.put('/api/assignments/group/:groupId', requireRole('teacher'), wrap(async (req, res) => {
  const g = await ownGroup(req, res);
  if (!g) return;
  const name = String(req.body.name ?? g.name).trim() || g.name;
  if (name !== g.name && await one('SELECT id FROM student_groups WHERE course_id = ? AND name = ?', [g.course_id, name])) {
    return res.status(409).json({ message: `${name} already exists` });
  }
  const [err, ids] = await checkMembers(g.course_id, req.body.studentIds, g.id);
  if (err) return res.status(400).json({ message: err });
  await query('UPDATE student_groups SET name = ? WHERE id = ?', [name, g.id]);
  await query('DELETE FROM group_members WHERE group_id = ?', [g.id]);
  for (const sid of ids) await query('INSERT INTO group_members (group_id, student_id) VALUES (?, ?)', [g.id, sid]);
  res.json({ message: 'Group saved' });
}));
app.delete('/api/assignments/group/:groupId', requireRole('teacher'), wrap(async (req, res) => {
  const g = await ownGroup(req, res);
  if (!g) return;
  await query('DELETE FROM student_groups WHERE id = ?', [g.id]);
  res.json({ message: 'Group deleted' });
}));

// number of assignments per class (teacher main page)
app.get('/api/assignments/counts', requireRole('teacher'), wrap(async (req, res) => {
  const rows = await query(
    `SELECT c.id, COUNT(a.id) AS n FROM courses c LEFT JOIN assignments a ON a.course_id = c.id
     WHERE c.teacher_id = ? GROUP BY c.id`, [req.user.id]);
  res.json(Object.fromEntries(rows.map((r) => [r.id, Number(r.n)])));
}));

// class information page: assignments + every student's scores
app.get('/api/assignments/course/:courseId/summary', requireRole('teacher'), wrap(async (req, res) => {
  const c = await one('SELECT * FROM courses WHERE id = ?', [req.params.courseId]);
  if (!c || c.teacher_id !== req.user.id) return res.status(403).json({ message: 'This is not your class' });
  const now = new Date();
  const assignments = await query('SELECT * FROM assignments WHERE course_id = ? ORDER BY start_date', [c.id]);
  const subs = await query('SELECT s.* FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE a.course_id = ?', [c.id]);
  const roster = await query('SELECT student_id FROM enrollments WHERE course_id = ?', [c.id]);
  const started = assignments.filter((a) => windowStatus(a, now) !== 'upcoming');
  const totalMax = started.reduce((s, a) => s + a.max_score, 0);

  const scores = {};
  for (const { student_id: sid } of roster) {
    const cells = {};
    let total = 0;
    for (const a of assignments) {
      const s = subs.find((x) => x.assignment_id === a.id && x.student_id === sid);
      cells[a.id] = { score: s?.score ?? null, submitted: Boolean(s?.file_name) };
      if (windowStatus(a, now) !== 'upcoming') total += s?.score || 0;
    }
    scores[sid] = { cells, total, percent: totalMax ? Math.round((total / totalMax) * 1000) / 10 : null };
  }
  const percents = Object.values(scores).map((s) => s.percent).filter((p) => p !== null);

  res.json({
    totalMax,
    averagePercent: percents.length ? Math.round((percents.reduce((a, b) => a + b, 0) / percents.length) * 10) / 10 : null,
    assignments: assignments.map((a) => {
      const these = subs.filter((x) => x.assignment_id === a.id);
      return {
        id: a.id, title: a.title, instructions: a.instructions || '', startDate: a.start_date, dueDate: a.due_date,
        maxScore: a.max_score, lateDays: a.late_days, status: windowStatus(a, now), ...assignmentExtra(a),
        submitted: these.filter((x) => x.file_name).length, scored: these.filter((x) => x.score !== null).length,
        late: these.filter((x) => x.file_name && x.is_late).length
      };
    }),
    scores
  });
}));

// assignment page: list of students with files and scores
app.get('/api/submissions/assignment/:assignmentId', requireRole('teacher'), wrap(async (req, res) => {
  const a = await ownAssignment(req, res);
  if (!a) return;
  const rows = await query(
    `SELECT e.student_id, u.username, u.user_id, s.file_name, s.file_path, s.submitted_at, s.score, s.is_late, s.feedback
     FROM enrollments e LEFT JOIN users u ON u.id = e.student_id
     LEFT JOIN submissions s ON s.assignment_id = ? AND s.student_id = e.student_id
     WHERE e.course_id = ? ORDER BY u.user_id`, [a.id, a.course_id]);
  const latest = await Promise.all(rows.map((r) => latestFiles(a.id, r.student_id, r)));
  const groups = a.is_group ? await groupsOfCourse(a.course_id) : [];
  const groupOfStudent = (sid) => groups.find((g) => g.members.some((m) => m.studentId === sid)) || null;
  res.json({
    course: { id: a.course_id, code: a.code, name: a.course_name, status: a.course_status },
    assignment: {
      id: a.id, title: a.title, instructions: a.instructions || '', startDate: a.start_date, dueDate: a.due_date,
      maxScore: a.max_score, lateDays: a.late_days, lateUntil: lateUntil(a), status: windowStatus(a), ...assignmentExtra(a)
    },
    rows: rows.map((r, i) => ({
      studentId: r.student_id, username: r.username || `#${r.student_id}`, userId: r.user_id || '',
      fileName: r.file_name || null, fileUrl: r.file_path ? `/uploads/${r.file_path}` : null,
      files: latest[i].files, version: latest[i].version,
      group: groupOfStudent(r.student_id) ? { id: groupOfStudent(r.student_id).id, name: groupOfStudent(r.student_id).name } : null,
      submittedAt: r.submitted_at || null, score: r.score ?? null,
      isLate: Boolean(r.file_name && r.is_late), feedback: r.feedback || ''
    }))
  });
}));

// NEW: one student's submission history (teacher)
app.get('/api/submissions/assignment/:assignmentId/student/:studentId/history', requireRole('teacher'), wrap(async (req, res) => {
  const a = await ownAssignment(req, res);
  if (!a) return;
  res.json(await historyOf(a.id, Number(req.params.studentId)));
}));

app.put('/api/submissions/assignment/:assignmentId/scores', requireRole('teacher'), wrap(async (req, res) => {
  const a = await ownAssignment(req, res);
  if (!a) return;
  if (a.course_status === 'ended') return res.status(400).json({ message: 'Class has ended; scores are locked' });
  const list = Array.isArray(req.body.scores) ? req.body.scores : [];
  for (const it of list) {
    if (it.score === null || it.score === '') continue;
    const n = Number(it.score);
    if (!Number.isFinite(n) || n < 0 || n > a.max_score) return res.status(400).json({ message: `Scores must be numbers from 0 to ${a.max_score}` });
  }
  const changed = []; // students whose score or feedback really changed -> notification-service tells them
  for (const it of list) {
    if (!(await isEnrolled(it.studentId, a.course_id))) continue;
    const score = it.score === null || it.score === '' ? null : Number(it.score);
    const feedback = typeof it.feedback === 'string' ? it.feedback.trim() || null : undefined; // undefined = keep old
    const old = await one('SELECT score, feedback FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, it.studentId]);
    const newFeedback = feedback === undefined ? old?.feedback ?? null : feedback;
    if ((old?.score ?? null) === score && (old?.feedback ?? null) === newFeedback) continue;
    await query(
      `INSERT INTO submissions (assignment_id, student_id, score, feedback) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE score = VALUES(score), feedback = VALUES(feedback)`,
      [a.id, it.studentId, score, newFeedback]);
    if (score !== null || newFeedback) changed.push(it.studentId);
  }
  publish('submission.scored', {
    assignmentId: a.id, courseId: a.course_id, courseCode: a.code, title: a.title, maxScore: a.max_score,
    count: changed.length, studentIds: changed
  });
  res.json({ message: 'Scores saved', changed: changed.length });
}));

// ---------- student ----------
// how many assignments are open right now in each of my classes ("Submit work (n)" button)
app.get('/api/assignments/open-counts', requireRole('student'), wrap(async (req, res) => {
  const rows = await query(
    `SELECT a.course_id, COUNT(*) AS n FROM assignments a
     JOIN enrollments e ON e.course_id = a.course_id AND e.student_id = ?
     JOIN courses c ON c.id = a.course_id AND c.status = 'open'
     WHERE ${ACCEPTING_SQL}
     GROUP BY a.course_id`, [req.user.id]);
  res.json(Object.fromEntries(rows.map((r) => [r.course_id, Number(r.n)])));
}));

app.get('/api/assignments/open/:courseId', requireRole('student'), wrap(async (req, res) => {
  const c = await one('SELECT * FROM courses WHERE id = ?', [req.params.courseId]);
  if (!c) return res.status(404).json({ message: 'Class not found' });
  if (!(await isEnrolled(req.user.id, c.id))) return res.status(403).json({ message: 'You are not enrolled in this class' });
  const list = c.status === 'open'
    ? await query(
        `SELECT a.*, s.file_name, s.file_path, s.submitted_at, s.score, s.is_late, s.feedback FROM assignments a
         LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = ?
         WHERE a.course_id = ? AND ${ACCEPTING_SQL}
         ORDER BY a.due_date`, [req.user.id, c.id])
    : [];
  const latestOpen = await Promise.all(list.map((a) => latestFiles(a.id, req.user.id, a)));
  const myGroupOpen = await groupOf(req.user.id, c.id);
  res.json({
    myGroup: myGroupOpen,
    course: { id: c.id, code: c.code, name: c.name },
    assignments: list.map((a, i) => ({
      files: latestOpen[i].files, version: latestOpen[i].version, ...assignmentExtra(a),
      id: a.id, title: a.title, instructions: a.instructions || '', startDate: a.start_date, dueDate: a.due_date, maxScore: a.max_score,
      submitted: Boolean(a.file_name), fileName: a.file_name || null, fileUrl: a.file_path ? `/uploads/${a.file_path}` : null,
      submittedAt: a.submitted_at || null, score: a.score ?? null,
      status: windowStatus(a), lateDays: a.late_days, lateUntil: lateUntil(a),
      isLate: Boolean(a.file_name && a.is_late), feedback: a.feedback || ''
    }))
  });
}));

// NEW: every assignment of one class that has started, with my file, score, feedback and late flag
app.get('/api/assignments/mine/:courseId', requireRole('student'), wrap(async (req, res) => {
  const c = await one('SELECT * FROM courses WHERE id = ?', [req.params.courseId]);
  if (!c) return res.status(404).json({ message: 'Class not found' });
  if (!(await isEnrolled(req.user.id, c.id))) return res.status(403).json({ message: 'You are not enrolled in this class' });
  const now = new Date();
  const rows = await query(
    `SELECT a.*, s.file_name, s.file_path, s.submitted_at, s.score, s.is_late, s.feedback FROM assignments a
     LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = ?
     WHERE a.course_id = ? AND a.start_date <= UTC_TIMESTAMP()
     ORDER BY a.due_date`, [req.user.id, c.id]);
  const latestMine = await Promise.all(rows.map((a) => latestFiles(a.id, req.user.id, a)));
  const assignments = rows.map((a, i) => ({
    files: latestMine[i].files, version: latestMine[i].version, ...assignmentExtra(a),
    id: a.id, title: a.title, instructions: a.instructions || '', startDate: a.start_date, dueDate: a.due_date,
    maxScore: a.max_score, lateDays: a.late_days, lateUntil: lateUntil(a),
    status: c.status === 'ended' ? 'closed' : windowStatus(a, now),
    submitted: Boolean(a.file_name), fileName: a.file_name || null, fileUrl: a.file_path ? `/uploads/${a.file_path}` : null,
    submittedAt: a.submitted_at || null, score: a.score ?? null, isLate: Boolean(a.file_name && a.is_late), feedback: a.feedback || ''
  }));
  const totalMax = assignments.reduce((s, a) => s + a.maxScore, 0);
  const total = assignments.reduce((s, a) => s + (a.score || 0), 0);
  res.json({
    course: { id: c.id, code: c.code, name: c.name, status: c.status },
    myGroup: await groupOf(req.user.id, c.id),
    assignments,
    total, totalMax, percent: totalMax ? Math.round((total / totalMax) * 1000) / 10 : null
  });
}));

// up to 10 files per submission ("files"); "file" is still accepted from the older page
const uploadFiles = upload.fields([{ name: 'files', maxCount: 10 }, { name: 'file', maxCount: 1 }]);

app.post('/api/submissions/:assignmentId', requireRole('student'), uploadFiles, wrap(async (req, res) => {
  const files = [...(req.files?.files || []), ...(req.files?.file || [])];
  const reject = (status, message) => {
    for (const f of files) fs.unlink(f.path, () => {}); // multer already saved them
    return res.status(status).json({ message });
  };
  if (files.length === 0) return res.status(400).json({ message: 'Choose at least one file first' });
  const a = await one('SELECT * FROM assignments WHERE id = ?', [req.params.assignmentId]);
  if (!a) return reject(404, 'Assignment not found');
  if (!(await isEnrolled(req.user.id, a.course_id))) return reject(403, 'You are not enrolled in this class');
  const c = await one('SELECT * FROM courses WHERE id = ?', [a.course_id]);
  if (c?.status === 'ended') return reject(400, 'This class has ended');
  const state = windowStatus(a);
  if (state === 'upcoming') return reject(400, 'This assignment has not started yet');
  if (state === 'closed') return reject(400, 'The submission time has ended');
  const isLate = state === 'late' ? 1 : 0;
  const summary = files.length === 1 ? files[0].originalname : `${files[0].originalname} (+${files.length - 1} more)`;

  // group assignment: one member submits for everyone in the group (students without a group submit alone)
  const group = a.is_group ? await groupOf(req.user.id, a.course_id) : null;
  const forStudents = group ? group.members.map((m) => m.studentId) : [req.user.id];
  let version = 0;
  for (const sid of forStudents) {
    // keep the old version, add a new one
    const prev = await one('SELECT MAX(version) AS v FROM submission_versions WHERE assignment_id = ? AND student_id = ?', [a.id, sid]);
    const v = (prev?.v || 0) + 1;
    if (sid === req.user.id) version = v;
    const vr = await query('INSERT INTO submission_versions (assignment_id, student_id, version, submitted_at, is_late) VALUES (?, ?, ?, UTC_TIMESTAMP(), ?)',
      [a.id, sid, v, isLate]);
    for (const f of files) {
      await query('INSERT INTO submission_files (version_id, file_name, file_path) VALUES (?, ?, ?)', [vr.insertId, f.originalname, f.filename]);
    }
    // the submissions row always points at the newest version (score + feedback stay)
    await query(
      `INSERT INTO submissions (assignment_id, student_id, file_name, file_path, submitted_at, is_late) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), ?)
       ON DUPLICATE KEY UPDATE file_name = VALUES(file_name), file_path = VALUES(file_path), submitted_at = UTC_TIMESTAMP(), is_late = VALUES(is_late)`,
      [a.id, sid, summary, files[0].filename, isLate]);
  }
  const me = await one('SELECT username FROM users WHERE id = ?', [req.user.id]);
  publish('submission.created', {
    assignmentId: a.id, courseId: a.course_id, courseCode: c?.code || '', title: a.title, teacherId: c?.teacher_id,
    studentId: req.user.id, studentName: group ? `${me?.username || ''} (${group.name})` : me?.username || '',
    groupId: group?.id || null, forStudents, fileName: summary, files: files.length, version, isLate: Boolean(isLate)
  });
  res.status(201).json({ message: isLate ? 'Submitted (late)' : 'Submitted', isLate: Boolean(isLate), version, group: group?.name || null, members: forStudents.length });
}));

// NEW: my submission history for one assignment (student)
app.get('/api/submissions/:assignmentId/history', requireRole('student'), wrap(async (req, res) => {
  const a = await one('SELECT * FROM assignments WHERE id = ?', [req.params.assignmentId]);
  if (!a) return res.status(404).json({ message: 'Assignment not found' });
  if (!(await isEnrolled(req.user.id, a.course_id))) return res.status(403).json({ message: 'You are not enrolled in this class' });
  res.json(await historyOf(a.id, req.user.id));
}));

// NEW: calendar — teacher: assignments of my classes; student: started assignments of classes I am in
app.get('/api/assignments/calendar', wrap(async (req, res) => {
  const rows = req.user.role === 'teacher'
    ? await query(
        `SELECT a.*, c.code, c.status AS course_status, NULL AS file_name FROM assignments a JOIN courses c ON c.id = a.course_id
         WHERE c.teacher_id = ? ORDER BY a.due_date`, [req.user.id])
    : await query(
        `SELECT a.*, c.code, c.status AS course_status, s.file_name FROM assignments a JOIN courses c ON c.id = a.course_id
         JOIN enrollments e ON e.course_id = a.course_id AND e.student_id = ?
         LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = ?
         WHERE a.start_date <= UTC_TIMESTAMP() ORDER BY a.due_date`, [req.user.id, req.user.id]);
  res.json(rows.map((a) => ({
    type: 'assignment', id: a.id, courseId: a.course_id, courseCode: a.code, title: a.title,
    startDate: a.start_date, dueDate: a.due_date, lateUntil: a.late_days > 0 ? lateUntil(a) : null,
    status: a.course_status === 'ended' ? 'closed' : windowStatus(a),
    done: req.user.role === 'student' ? Boolean(a.file_name) : null
  })));
}));

app.use(errorHandler);

// ---------- events from other services ----------
async function handleEvent(key, d) {
  if (key === 'user.registered' || key === 'user.updated') {
    await query('INSERT INTO users (id, username, user_id, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE username = VALUES(username)', [d.id, d.username, d.userId, d.role]);
  } else if (key === 'course.copied') {
    // NEW: copy the assignments of the old class into the new one (dates moved by shiftDays, no submissions)
    const shift = (d.shiftDays || 0) * 864e5;
    const list = await query('SELECT * FROM assignments WHERE course_id = ?', [d.fromId]);
    for (const a of list) {
      await query('INSERT INTO assignments (course_id, title, instructions, start_date, due_date, max_score, late_days, is_group, module_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        d.toId, a.title, a.instructions, new Date(+new Date(a.start_date) + shift), new Date(+new Date(a.due_date) + shift),
        a.max_score, a.late_days, a.is_group, a.module_id ? d.moduleMap?.[a.module_id] ?? null : null
      ]);
    }
  } else if (key.startsWith('course.')) {
    await query(
      `INSERT INTO courses (id, code, name, teacher_id, status) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE code = VALUES(code), name = VALUES(name), status = VALUES(status)`,
      [d.id, d.code, d.name, d.teacherId, d.status]);
  } else if (key === 'enrollment.created') {
    await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (?, ?)', [d.studentId, d.courseId]);
  } else if (key === 'enrollment.dropped') {
    // the student left the class: remove them from the roster copy (their old files stay on disk)
    await query('DELETE FROM enrollments WHERE student_id = ? AND course_id = ?', [d.studentId, d.courseId]);
    await query(
      'DELETE m FROM group_members m JOIN student_groups g ON g.id = m.group_id WHERE g.course_id = ? AND m.student_id = ?',
      [d.courseId, d.studentId]); // and from their group
  } else if (key === 'module.deleted') {
    await query('UPDATE assignments SET module_id = NULL WHERE module_id = ?', [d.id]);
  }
}

async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM assignments')).n > 0) return;
  await query(`INSERT IGNORE INTO users (id, username, user_id, role) VALUES
    (1,'Liu','1234567890','teacher'), (2,'Xiao Ma','6730613037','student'), (3,'Shine Bo Bo','6730613035','student')`);
  await query(`INSERT IGNORE INTO courses (id, code, name, teacher_id, status) VALUES
    (1,'977-110','Software Engineering',1,'open'), (2,'977-111','Web Design',1,'open'),
    (3,'977-112','Database Systems',1,'open'),    (4,'977-100','Intro to Computing',1,'ended')`);
  await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (2,1), (3,1), (2,2), (2,4)');
  const at = (days) => new Date(Date.now() + days * 864e5);
  await query('INSERT INTO assignments (id, course_id, title, instructions, start_date, due_date, max_score, late_days) VALUES (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?)', [
    1, 1, 'Lab 1', 'Install Node.js and VSCode', at(-20), at(-10), 5, 0,
    2, 1, 'App design', 'Give your UI design by pdf', at(-3), at(4), 10, 2,
    3, 1, 'Lab 2', 'Upload your React project as a .zip', at(5), at(12), 10, 0
  ]);
  const pdf = (t) => `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${44 + t.length}>>stream\nBT /F1 18 Tf 40 100 Td (${t}) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
  // sample files: real-looking PDFs from seed-files/ (a one-line placeholder if the folder is missing)
  const seedFile = (name, text) => {
    const src = path.join(__dirname, 'seed-files', name);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(uploadDir, name));
    else fs.writeFileSync(path.join(uploadDir, name), pdf(text));
  };
  seedFile('sample-lab1.pdf', 'Lab 1 - Xiao Ma');
  seedFile('sample-lab1-bobo.pdf', 'Lab 1 - Shine Bo Bo');
  seedFile('sample-app.pdf', 'App design - Xiao Ma');
  seedFile('sample-app-bobo.pdf', 'App design - Shine Bo Bo');
  await query(`INSERT INTO submissions (assignment_id, student_id, file_name, file_path, submitted_at, score) VALUES
    (1,2,'lab1.pdf','sample-lab1.pdf',?,5), (1,3,'lab1 bobo.pdf','sample-lab1-bobo.pdf',?,5),
    (2,2,'app design.pdf','sample-app.pdf',?,9), (2,3,'app design bobo.pdf','sample-app-bobo.pdf',?,NULL)`, [at(-12), at(-11), at(-1), at(-1)]);
  await query("UPDATE submissions SET feedback = 'Clear layout. Add a page for the grade report next time.' WHERE assignment_id = 2 AND student_id = 2");
  await query("UPDATE submissions SET feedback = 'Good, everything installed.' WHERE assignment_id = 1");
  // NEW: versions for the sample files (Xiao Ma uploaded App design twice -> 2 versions, the newest has 2 files)
  seedFile('sample-app-v1.pdf', 'App design - first draft');
  seedFile('sample-screens.pdf', 'App design - screens');
  const versions = [
    [1, 2, 1, at(-12), [['lab1.pdf', 'sample-lab1.pdf']]],
    [1, 3, 1, at(-11), [['lab1 bobo.pdf', 'sample-lab1-bobo.pdf']]],
    [2, 2, 1, at(-2), [['app design draft.pdf', 'sample-app-v1.pdf']]],
    [2, 2, 2, at(-1), [['app design.pdf', 'sample-app.pdf'], ['screens.pdf', 'sample-screens.pdf']]],
    [2, 3, 1, at(-1), [['app design bobo.pdf', 'sample-app-bobo.pdf']]]
  ];
  for (const [aid, sid, v, when, files] of versions) {
    const r = await query('INSERT INTO submission_versions (assignment_id, student_id, version, submitted_at) VALUES (?, ?, ?, ?)', [aid, sid, v, when]);
    for (const [name, file] of files) await query('INSERT INTO submission_files (version_id, file_name, file_path) VALUES (?, ?, ?)', [r.insertId, name, file]);
  }
  await query("UPDATE submissions SET file_name = 'app design.pdf (+1 more)' WHERE assignment_id = 2 AND student_id = 2");
  // NEW: weeks/modules (ids from course-service seed) + one group assignment and one group
  await query('UPDATE assignments SET module_id = 1 WHERE id = 1');
  await query('UPDATE assignments SET module_id = 2 WHERE id = 2');
  await query('UPDATE assignments SET module_id = 3 WHERE id = 3');
  await query('INSERT INTO assignments (id, course_id, title, instructions, start_date, due_date, max_score, late_days, is_group, module_id) VALUES (4, 1, ?, ?, ?, ?, 20, 0, 1, 3)',
    ['Group project proposal', 'One member uploads the proposal for the whole group (PDF, 2-3 pages).', at(-1), at(9)]);
  await query("INSERT INTO student_groups (id, course_id, name) VALUES (1, 1, 'Team Alpha')");
  await query('INSERT INTO group_members (group_id, student_id) VALUES (1, 2), (1, 3)');
  console.log('[seed] sample assignments created');
}

await initDb(path.join(__dirname, 'schema.sql'));
// NEW columns for databases created by the older version
await ensureColumn('assignments', 'late_days', 'INT NOT NULL DEFAULT 0');
await ensureColumn('submissions', 'is_late', 'TINYINT(1) NOT NULL DEFAULT 0');
await ensureColumn('submissions', 'feedback', 'TEXT NULL');
await ensureColumn('assignments', 'is_group', 'TINYINT(1) NOT NULL DEFAULT 0');
await ensureColumn('assignments', 'module_id', 'INT NULL');
await connectMq();
await subscribe('assignment-service.events', ['user.*', 'course.*', 'enrollment.*', 'module.deleted'], handleEvent); // course.* includes course.copied
await seedIfEmpty();
const PORT = process.env.PORT || 4003;
app.listen(PORT, () => console.log(`assignment-service on :${PORT}`));
