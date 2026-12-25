// course-service: classes, enrollments, final grades, end course,
//                 announcements and course materials (NEW). Owns course_db.
// Consumes: user.registered
// Publishes: course.created, course.updated, course.ended, enrollment.created,
//            enrollment.dropped (NEW), announcement.created (NEW), material.uploaded (NEW), module.deleted (NEW),
//            course.copied (NEW: other services copy their assignments / quizzes)
// Consumes (NEW): user.updated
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
import { GRADE_POINTS, gpaOf, cleanUrl } from './lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GRADES = ['A', 'B+', 'B', 'C+', 'C', 'D+', 'D', 'F'];
// NEW: grade points for GPA (4.00 scale)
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
app.use('/course-files', express.static(uploadDir));

const COURSE_SQL = `
  SELECT c.*, u.username AS teacher_name,
         (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) AS enrolled
  FROM courses c LEFT JOIN users u ON u.id = c.teacher_id`;

const basic = (c) => ({
  id: c.id, code: c.code, name: c.name, credits: c.credits, seats: c.seats,
  enrolled: Number(c.enrolled), status: c.status, teacher: c.teacher_name || '',
  fee: Number(c.fee || 0) // NEW (SRS FR-05): 0 = free, otherwise a payment proof is needed
});
const event = (c) => ({ id: c.id, code: c.code, name: c.name, teacherId: c.teacher_id, status: c.status });

async function loadOwnCourse(req, res) {
  const c = await one(`${COURSE_SQL} WHERE c.id = ?`, [req.params.id]);
  if (!c) { res.status(404).json({ message: 'Class not found' }); return null; }
  if (c.teacher_id !== req.user.id) { res.status(403).json({ message: 'This is not your class' }); return null; }
  return c;
}

// ids of the students in a class: put into events so other services know who to notify
async function studentIdsOf(courseId) {
  return (await query('SELECT student_id FROM enrollments WHERE course_id = ?', [courseId])).map((r) => r.student_id);
}

// a class page can be seen by its teacher or by a student enrolled in it
async function loadViewableCourse(req, res) {
  const c = await one(`${COURSE_SQL} WHERE c.id = ?`, [req.params.id]);
  if (!c) { res.status(404).json({ message: 'Class not found' }); return null; }
  const ok = req.user.role === 'teacher'
    ? c.teacher_id === req.user.id
    : Boolean(await one('SELECT id FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, req.user.id]));
  if (!ok) { res.status(403).json({ message: 'You are not in this class' }); return null; }
  return c;
}

const annOut = (a) => ({ id: a.id, title: a.title, body: a.body, createdAt: a.created_at });
// a material is an uploaded file, or (NEW) a link to a web page
const matOut = (m) => ({
  id: m.id, title: m.title, kind: m.url ? 'link' : 'file', fileName: m.file_name,
  fileUrl: m.url || `/course-files/${m.file_path}`, uploadedAt: m.uploaded_at, moduleId: m.module_id ?? null
});
const modOut = (m) => ({ id: m.id, title: m.title, description: m.description || '', position: m.position });
// a module id sent by the page must belong to this class (or be empty)
async function moduleIdFor(courseId, value) {
  const id = Number(value) || null;
  if (!id) return null;
  return (await one('SELECT id FROM modules WHERE id = ? AND course_id = ?', [id, courseId])) ? id : null;
}

app.get('/api/courses/health', healthHandler('course-service'));
app.use('/api/courses', requireAuth);

// student main page (open-assignment counts come from assignment-service)
app.get('/api/courses', requireRole('student'), wrap(async (req, res) => {
  const rows = await query(
    `SELECT c.*, u.username AS teacher_name,
            (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) AS enrolled,
            me.id AS my_enrollment, me.grade AS my_grade,
            (SELECT p.status FROM payment_requests p WHERE p.course_id = c.id AND p.student_id = ? ORDER BY p.id DESC LIMIT 1) AS my_payment,
            (SELECT p.note FROM payment_requests p WHERE p.course_id = c.id AND p.student_id = ? ORDER BY p.id DESC LIMIT 1) AS my_payment_note
     FROM courses c LEFT JOIN users u ON u.id = c.teacher_id
     LEFT JOIN enrollments me ON me.course_id = c.id AND me.student_id = ?
     ORDER BY c.code`, [req.user.id, req.user.id, req.user.id]);
  // the final grade is shown to the student only after the class has ended (before that it can still change)
  res.json(rows.map((c) => ({
    ...basic(c), isEnrolled: Boolean(c.my_enrollment),
    grade: c.status === 'ended' ? c.my_grade ?? null : null,
    hasGrade: Boolean(c.my_grade),
    payment: c.my_payment || null, paymentNote: c.my_payment_note || ''
  })));
}));

// NEW: admin sees every class
app.get('/api/courses/all', requireRole('admin'), wrap(async (req, res) => {
  const rows = await query(`${COURSE_SQL} ORDER BY c.status, c.code`);
  res.json(rows.map(basic));
}));

// NEW: student transcript — every class I am in, its grade, and my GPA (credits-weighted)
app.get('/api/courses/transcript', requireRole('student'), wrap(async (req, res) => {
  const rows = await query(
    `SELECT c.*, u.username AS teacher_name, e.grade, e.enrolled_at
     FROM enrollments e JOIN courses c ON c.id = e.course_id LEFT JOIN users u ON u.id = c.teacher_id
     WHERE e.student_id = ? ORDER BY c.status DESC, c.code`, [req.user.id]);
  // only ended classes have a final grade the student can see; only those count for the GPA
  const { gpa, credits } = gpaOf(rows);
  res.json({
    courses: rows.map((r) => ({
      id: r.id, code: r.code, name: r.name, credits: r.credits, teacher: r.teacher_name || '', status: r.status,
      grade: r.status === 'ended' ? r.grade || null : null,
      gradePoint: r.status === 'ended' && r.grade ? GRADE_POINTS[r.grade] : null
    })),
    gradedCredits: credits,
    totalCredits: rows.reduce((s, r) => s + r.credits, 0),
    gpa,
    scale: GRADE_POINTS
  });
}));

// teacher main page
app.get('/api/courses/mine', requireRole('teacher'), wrap(async (req, res) => {
  const rows = await query(`${COURSE_SQL} WHERE c.teacher_id = ? ORDER BY c.code`, [req.user.id]);
  res.json(rows.map(basic));
}));

app.post('/api/courses', requireRole('teacher'), wrap(async (req, res) => {
  const { code, name, credits, seats } = req.body;
  const fee = Math.max(0, Number(req.body.fee) || 0);
  if (!code || !name || !credits || !seats) return res.status(400).json({ message: 'Fill in class ID, name, credits and seats' });
  if (await one('SELECT id FROM courses WHERE code = ?', [code])) return res.status(409).json({ message: `Class ${code} already exists` });
  const r = await query('INSERT INTO courses (code, name, credits, seats, teacher_id, fee) VALUES (?, ?, ?, ?, ?, ?)', [code, name, credits, seats, req.user.id, fee]);
  publish('course.created', { id: r.insertId, code, name, teacherId: req.user.id, status: 'open' });
  res.status(201).json({ id: r.insertId });
}));

// class information page: course + students + grades (scores come from assignment-service)
app.get('/api/courses/:id/summary', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  const students = await query(
    `SELECT e.student_id, e.grade, u.username, u.user_id
     FROM enrollments e LEFT JOIN users u ON u.id = e.student_id
     WHERE e.course_id = ? ORDER BY u.user_id`, [c.id]);
  res.json({
    course: basic(c),
    students: students.map((s) => ({ studentId: s.student_id, username: s.username || `#${s.student_id}`, userId: s.user_id || '', grade: s.grade })),
    stats: { students: students.length, graded: students.filter((s) => s.grade).length }
  });
}));

app.put('/api/courses/:id', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const name = req.body.name ?? c.name;
  const credits = req.body.credits ?? c.credits;
  const seats = req.body.seats ?? c.seats;
  const fee = req.body.fee === undefined ? Number(c.fee || 0) : Math.max(0, Number(req.body.fee) || 0);
  if (seats < Number(c.enrolled)) return res.status(400).json({ message: `Seats cannot be less than the ${c.enrolled} students already enrolled` });
  await query('UPDATE courses SET name = ?, credits = ?, seats = ?, fee = ? WHERE id = ?', [name, credits, seats, fee, c.id]);
  publish('course.updated', event({ ...c, name }));
  res.json({ message: 'Class updated' });
}));

app.post('/api/courses/:id/enroll', requireRole('student'), wrap(async (req, res) => {
  const c = await one(`${COURSE_SQL} WHERE c.id = ?`, [req.params.id]);
  if (!c) return res.status(404).json({ message: 'Class not found' });
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  if (await one('SELECT id FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, req.user.id])) {
    return res.status(409).json({ message: 'You are already enrolled' });
  }
  if (Number(c.enrolled) >= c.seats) return res.status(400).json({ message: 'This class is full' });
  if (Number(c.fee) > 0) return res.status(402).json({ message: `This class has a fee of ${Number(c.fee)} THB. Upload your payment proof to enroll.` });
  await addEnrollment(c, req.user.id);
  res.status(201).json({ message: 'Enrolled' });
}));

async function addEnrollment(c, studentId) {
  await query('INSERT INTO enrollments (student_id, course_id) VALUES (?, ?)', [studentId, c.id]);
  const me = await one('SELECT username FROM users WHERE id = ?', [studentId]);
  publish('enrollment.created', {
    courseId: c.id, studentId,
    teacherId: c.teacher_id, courseCode: c.code, courseName: c.name, studentName: me?.username || ''
  });
}

// ---------- NEW (SRS FR-05): paid classes — the student sends a payment proof, an admin approves it ----------
const payOut = (p) => ({
  id: p.id, courseId: p.course_id, code: p.code, name: p.name, studentId: p.student_id, student: p.username || `#${p.student_id}`,
  userId: p.user_id || '', amount: Number(p.amount), fileName: p.file_name, fileUrl: `/api/courses/payments/${p.id}/file`,
  status: p.status, note: p.note || '', createdAt: p.created_at, decidedAt: p.decided_at
});
const PAY_SQL = `SELECT p.*, c.code, c.name, u.username, u.user_id FROM payment_requests p
  JOIN courses c ON c.id = p.course_id LEFT JOIN users u ON u.id = p.student_id`;

app.post('/api/courses/:id/payment', requireRole('student'), upload.single('file'), wrap(async (req, res) => {
  const c = await one(`${COURSE_SQL} WHERE c.id = ?`, [req.params.id]);
  if (!c) return res.status(404).json({ message: 'Class not found' });
  if (!req.file) return res.status(400).json({ message: 'Choose your payment proof (image or PDF) first' });
  if (!/\.(png|jpe?g|pdf)$/i.test(req.file.originalname)) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ message: 'The payment proof must be a PNG, JPG or PDF file' });
  }
  const reject = (code, message) => { fs.unlink(req.file.path, () => {}); return res.status(code).json({ message }); };
  if (c.status === 'ended') return reject(400, 'This class has ended');
  if (!(Number(c.fee) > 0)) return reject(400, 'This class is free; just click Enroll');
  if (await one('SELECT id FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, req.user.id])) return reject(409, 'You are already enrolled');
  if (await one("SELECT id FROM payment_requests WHERE course_id = ? AND student_id = ? AND status = 'pending'", [c.id, req.user.id])) {
    return reject(409, 'Your payment proof is already waiting for approval');
  }
  if (Number(c.enrolled) >= c.seats) return reject(400, 'This class is full');
  const r = await query('INSERT INTO payment_requests (course_id, student_id, amount, file_name, file_path) VALUES (?, ?, ?, ?, ?)',
    [c.id, req.user.id, c.fee, req.file.originalname, req.file.filename]);
  publish('payment.submitted', { id: r.insertId, courseId: c.id, courseCode: c.code, studentId: req.user.id, amount: Number(c.fee) });
  res.status(201).json({ message: 'Payment proof sent. You will be enrolled when an administrator approves it.' });
}));

app.get('/api/courses/payments', requireRole('admin'), wrap(async (req, res) => {
  const rows = await query(`${PAY_SQL} ORDER BY p.status = 'pending' DESC, p.id DESC LIMIT 200`);
  res.json(rows.map(payOut));
}));

app.get('/api/courses/payments/:id/file', wrap(async (req, res) => {
  const p = await one('SELECT * FROM payment_requests WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ message: 'Payment proof not found' });
  if (req.user.role !== 'admin' && req.user.id !== p.student_id) return res.status(403).json({ message: 'You cannot see this payment proof' });
  res.download(path.join(uploadDir, p.file_path), p.file_name);
}));

async function decide(req, res, approve) {
  const p = await one(`${PAY_SQL} WHERE p.id = ?`, [req.params.id]);
  if (!p) return res.status(404).json({ message: 'Payment proof not found' });
  if (p.status !== 'pending') return res.status(409).json({ message: `This payment proof was already ${p.status}` });
  const note = String(req.body?.note || '').trim().slice(0, 255);
  if (approve) {
    const c = await one(`${COURSE_SQL} WHERE c.id = ?`, [p.course_id]);
    if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
    if (Number(c.enrolled) >= c.seats) return res.status(400).json({ message: 'This class is full; reject the proof or add seats first' });
    if (!(await one('SELECT id FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, p.student_id]))) await addEnrollment(c, p.student_id);
  } else if (!note) {
    return res.status(400).json({ message: 'Write the reason for rejecting' });
  }
  await query('UPDATE payment_requests SET status = ?, note = ?, decided_at = NOW() WHERE id = ?', [approve ? 'approved' : 'rejected', note || null, p.id]);
  publish(approve ? 'payment.approved' : 'payment.rejected', { id: p.id, courseId: p.course_id, courseCode: p.code, courseName: p.name, studentId: p.student_id, note });
  res.json({ message: approve ? `${p.username || 'The student'} is now enrolled in ${p.code}` : 'Payment proof rejected' });
}
app.post('/api/courses/payments/:id/approve', requireRole('admin'), wrap((req, res) => decide(req, res, true)));
app.post('/api/courses/payments/:id/reject', requireRole('admin'), wrap((req, res) => decide(req, res, false)));

// NEW: drop a class (only while the class is open and before a final grade is given)
app.delete('/api/courses/:id/enroll', requireRole('student'), wrap(async (req, res) => {
  const c = await one(`${COURSE_SQL} WHERE c.id = ?`, [req.params.id]);
  if (!c) return res.status(404).json({ message: 'Class not found' });
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended; you cannot drop it' });
  const e = await one('SELECT * FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, req.user.id]);
  if (!e) return res.status(404).json({ message: 'You are not enrolled in this class' });
  if (e.grade) return res.status(400).json({ message: 'You already have a final grade; you cannot drop this class' });
  await query('DELETE FROM enrollments WHERE id = ?', [e.id]);
  const me = await one('SELECT username FROM users WHERE id = ?', [req.user.id]);
  publish('enrollment.dropped', {
    courseId: c.id, studentId: req.user.id,
    teacherId: c.teacher_id, courseCode: c.code, courseName: c.name, studentName: me?.username || ''
  });
  res.json({ message: 'Dropped' });
}));

// ---------- NEW: teacher removes a student ----------
app.delete('/api/courses/:id/students/:studentId', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const sid = Number(req.params.studentId);
  const r = await query('DELETE FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, sid]);
  if (!r.affectedRows) return res.status(404).json({ message: 'Student is not in this class' });
  const u = await one('SELECT username FROM users WHERE id = ?', [sid]);
  // same event as a student dropping: the other services remove the student from their copies
  publish('enrollment.dropped', {
    courseId: c.id, studentId: sid, teacherId: c.teacher_id, courseCode: c.code, courseName: c.name, studentName: u?.username || '', byTeacher: true
  });
  res.json({ message: `${u?.username || 'Student'} removed from the class` });
}));

// ---------- NEW: import students (the page reads the CSV and sends the student IDs) ----------
app.post('/api/courses/:id/import', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const ids = [...new Set((Array.isArray(req.body.userIds) ? req.body.userIds : []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 500);
  if (ids.length === 0) return res.status(400).json({ message: 'No student IDs found in the file' });
  const out = { added: [], already: [], notFound: [], notStudent: [], full: [] };
  let enrolled = Number(c.enrolled);
  for (const uid of ids) {
    const u = await one('SELECT * FROM users WHERE user_id = ?', [uid]);
    if (!u) { out.notFound.push(uid); continue; }
    if (u.role !== 'student') { out.notStudent.push(uid); continue; }
    if (await one('SELECT id FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, u.id])) { out.already.push(u.username); continue; }
    if (enrolled >= c.seats) { out.full.push(u.username); continue; }
    await query('INSERT INTO enrollments (student_id, course_id) VALUES (?, ?)', [u.id, c.id]);
    enrolled++;
    publish('enrollment.created', {
      courseId: c.id, studentId: u.id, teacherId: c.teacher_id, courseCode: c.code, courseName: c.name, studentName: u.username, byTeacher: true
    });
    out.added.push(u.username);
  }
  res.json(out);
}));

// ---------- NEW: copy a class (modules + materials here; assignments and quizzes via the course.copied event) ----------
app.post('/api/courses/:id/copy', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  const code = String(req.body.code || '').trim();
  const name = String(req.body.name || '').trim() || c.name;
  const shiftDays = Math.max(-3650, Math.min(3650, Math.round(Number(req.body.shiftDays) || 0)));
  if (!code) return res.status(400).json({ message: 'Give the new class an ID (e.g. 977-110-2)' });
  if (await one('SELECT id FROM courses WHERE code = ?', [code])) return res.status(409).json({ message: `Class ${code} already exists` });
  const r = await query('INSERT INTO courses (code, name, credits, seats, teacher_id) VALUES (?, ?, ?, ?, ?)', [code, name, c.credits, c.seats, req.user.id]);
  const toId = r.insertId;
  const moduleMap = {};
  for (const m of await query('SELECT * FROM modules WHERE course_id = ? ORDER BY position, id', [c.id])) {
    const mr = await query('INSERT INTO modules (course_id, title, description, position) VALUES (?, ?, ?, ?)', [toId, m.title, m.description, m.position]);
    moduleMap[m.id] = mr.insertId;
  }
  for (const m of await query('SELECT * FROM materials WHERE course_id = ?', [c.id])) {
    await query('INSERT INTO materials (course_id, title, file_name, file_path, url, module_id) VALUES (?, ?, ?, ?, ?, ?)',
      [toId, m.title, m.file_name, m.file_path, m.url ?? null, m.module_id ? moduleMap[m.module_id] ?? null : null]);
  }
  publish('course.created', { id: toId, code, name, teacherId: req.user.id, status: 'open' });
  // "id" is the new class too, so services that only keep a copy of classes simply upsert it
  publish('course.copied', { id: toId, fromId: c.id, toId, code, name, teacherId: req.user.id, status: 'open', shiftDays, moduleMap });
  res.status(201).json({ id: toId, message: `Copied to ${code}` });
}));

// ---------- NEW: search classes, materials and announcements (part of the site-wide search) ----------
app.get('/api/courses/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const like = `%${q}%`;
  const mine = req.user.role === 'teacher'
    ? 'SELECT id FROM courses WHERE teacher_id = ?'
    : req.user.role === 'student' ? 'SELECT course_id FROM enrollments WHERE student_id = ?' : 'SELECT id FROM courses WHERE ? > 0';
  const courses = await query(
    `SELECT * FROM courses WHERE (code LIKE ? OR name LIKE ?) AND (id IN (${mine}) ${req.user.role === 'student' ? "OR status = 'open'" : ''}) ORDER BY code LIMIT 20`,
    [like, like, req.user.id]);
  const materials = await query(
    `SELECT m.*, c.code FROM materials m JOIN courses c ON c.id = m.course_id WHERE m.course_id IN (${mine}) AND (m.title LIKE ? OR m.file_name LIKE ?) LIMIT 20`,
    [req.user.id, like, like]);
  const anns = await query(
    `SELECT a.*, c.code FROM announcements a JOIN courses c ON c.id = a.course_id WHERE a.course_id IN (${mine}) AND (a.title LIKE ? OR a.body LIKE ?) ORDER BY a.created_at DESC LIMIT 20`,
    [req.user.id, like, like]);
  res.json([
    ...courses.map((x) => ({ type: 'course', id: x.id, courseId: x.id, courseCode: x.code, title: x.name, text: x.status === 'ended' ? 'Ended' : '', date: null })),
    ...materials.map((x) => ({ type: 'material', id: x.id, courseId: x.course_id, courseCode: x.code, title: x.title, text: x.file_name, url: x.url || `/course-files/${x.file_path}`, date: x.uploaded_at })),
    ...anns.map((x) => ({ type: 'announcement', id: x.id, courseId: x.course_id, courseCode: x.code, title: x.title, text: x.body, date: x.created_at }))
  ]);
}));

// ---------- NEW: announcements ----------
app.get('/api/courses/:id/announcements', wrap(async (req, res) => {
  const c = await loadViewableCourse(req, res);
  if (!c) return;
  const rows = await query('SELECT * FROM announcements WHERE course_id = ? ORDER BY created_at DESC, id DESC', [c.id]);
  res.json(rows.map(annOut));
}));

app.post('/api/courses/:id/announcements', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const title = String(req.body.title || '').trim();
  const body = String(req.body.body || '').trim();
  if (!title || !body) return res.status(400).json({ message: 'Fill in the title and the message' });
  const r = await query('INSERT INTO announcements (course_id, title, body) VALUES (?, ?, ?)', [c.id, title, body]);
  publish('announcement.created', {
    id: r.insertId, courseId: c.id, courseCode: c.code, courseName: c.name, title, studentIds: await studentIdsOf(c.id)
  });
  res.status(201).json({ id: r.insertId });
}));

app.delete('/api/courses/:id/announcements/:annId', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  const r = await query('DELETE FROM announcements WHERE id = ? AND course_id = ?', [req.params.annId, c.id]);
  if (!r.affectedRows) return res.status(404).json({ message: 'Announcement not found' });
  res.json({ message: 'Deleted' });
}));

// ---------- NEW: course materials ----------
app.get('/api/courses/:id/materials', wrap(async (req, res) => {
  const c = await loadViewableCourse(req, res);
  if (!c) return;
  const rows = await query('SELECT * FROM materials WHERE course_id = ? ORDER BY uploaded_at DESC, id DESC', [c.id]);
  res.json(rows.map(matOut));
}));

app.post('/api/courses/:id/materials', requireRole('teacher'), upload.single('file'), wrap(async (req, res) => {
  const discard = () => req.file && fs.unlink(req.file.path, () => {}); // multer saved it before our checks
  const c = await loadOwnCourse(req, res);
  if (!c) return discard();
  if (!req.file) return res.status(400).json({ message: 'Choose a file first' });
  if (c.status === 'ended') { discard(); return res.status(400).json({ message: 'This class has ended' }); }
  const title = String(req.body.title || '').trim() || req.file.originalname;
  const r = await query('INSERT INTO materials (course_id, title, file_name, file_path, module_id) VALUES (?, ?, ?, ?, ?)',
    [c.id, title, req.file.originalname, req.file.filename, await moduleIdFor(c.id, req.body.moduleId)]);
  publish('material.uploaded', {
    id: r.insertId, courseId: c.id, courseCode: c.code, courseName: c.name, title, studentIds: await studentIdsOf(c.id)
  });
  res.status(201).json({ id: r.insertId });
}));

// NEW: share a link (a video, an article, a Google Drive folder...) as course material
app.post('/api/courses/:id/materials/link', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const u = cleanUrl(req.body.url);
  if (!u) return res.status(400).json({ message: 'Enter a full web address that starts with http:// or https://' });
  const title = String(req.body.title || '').trim().slice(0, 150) || u.hostname;
  const r = await query('INSERT INTO materials (course_id, title, file_name, file_path, url, module_id) VALUES (?, ?, ?, ?, ?, ?)',
    [c.id, title, u.hostname.replace(/^www\./, ''), '', u.href.slice(0, 500), await moduleIdFor(c.id, req.body.moduleId)]);
  publish('material.uploaded', {
    id: r.insertId, courseId: c.id, courseCode: c.code, courseName: c.name, title, studentIds: await studentIdsOf(c.id)
  });
  res.status(201).json({ id: r.insertId });
}));

// NEW: move a material into a week/module
app.put('/api/courses/:id/materials/:matId/module', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  const r = await query('UPDATE materials SET module_id = ? WHERE id = ? AND course_id = ?', [await moduleIdFor(c.id, req.body.moduleId), req.params.matId, c.id]);
  if (!r.affectedRows) return res.status(404).json({ message: 'Material not found' });
  res.json({ message: 'Moved' });
}));

// ---------- NEW: weeks / modules ----------
app.get('/api/courses/:id/modules', wrap(async (req, res) => {
  const c = await loadViewableCourse(req, res);
  if (!c) return;
  res.json((await query('SELECT * FROM modules WHERE course_id = ? ORDER BY position, id', [c.id])).map(modOut));
}));

app.post('/api/courses/:id/modules', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const title = String(req.body.title || '').trim();
  if (!title) return res.status(400).json({ message: 'Give the module a title (e.g. Week 4: Testing)' });
  const { p } = await one('SELECT COALESCE(MAX(position), 0) AS p FROM modules WHERE course_id = ?', [c.id]);
  const r = await query('INSERT INTO modules (course_id, title, description, position) VALUES (?, ?, ?, ?)', [c.id, title, String(req.body.description || '').trim(), Number(p) + 1]);
  res.status(201).json({ id: r.insertId });
}));

app.put('/api/courses/:id/modules/:modId', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  const m = await one('SELECT * FROM modules WHERE id = ? AND course_id = ?', [req.params.modId, c.id]);
  if (!m) return res.status(404).json({ message: 'Module not found' });
  const title = String(req.body.title ?? m.title).trim() || m.title;
  const description = String(req.body.description ?? m.description ?? '').trim();
  await query('UPDATE modules SET title = ?, description = ? WHERE id = ?', [title, description, m.id]);
  // move up / down: swap position with the neighbour
  if (req.body.move === 'up' || req.body.move === 'down') {
    const n = await one(
      req.body.move === 'up'
        ? 'SELECT * FROM modules WHERE course_id = ? AND (position < ? OR (position = ? AND id < ?)) ORDER BY position DESC, id DESC LIMIT 1'
        : 'SELECT * FROM modules WHERE course_id = ? AND (position > ? OR (position = ? AND id > ?)) ORDER BY position, id LIMIT 1',
      [c.id, m.position, m.position, m.id]);
    if (n) {
      const a = m.position === n.position ? (req.body.move === 'up' ? n.position + 1 : n.position - 1) : n.position;
      await query('UPDATE modules SET position = ? WHERE id = ?', [a, m.id]);
      await query('UPDATE modules SET position = ? WHERE id = ?', [m.position, n.id]);
    }
  }
  res.json({ message: 'Module saved' });
}));

app.delete('/api/courses/:id/modules/:modId', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  const m = await one('SELECT * FROM modules WHERE id = ? AND course_id = ?', [req.params.modId, c.id]);
  if (!m) return res.status(404).json({ message: 'Module not found' });
  await query('UPDATE materials SET module_id = NULL WHERE module_id = ?', [m.id]);
  await query('DELETE FROM modules WHERE id = ?', [m.id]);
  // assignment-service and quiz-service move their items out of this module
  publish('module.deleted', { id: m.id, courseId: c.id, title: m.title });
  res.json({ message: 'Module deleted. Its items are kept, now outside any module.' });
}));

app.delete('/api/courses/:id/materials/:matId', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  const m = await one('SELECT * FROM materials WHERE id = ? AND course_id = ?', [req.params.matId, c.id]);
  if (!m) return res.status(404).json({ message: 'Material not found' });
  await query('DELETE FROM materials WHERE id = ?', [m.id]);
  // a copied class shares the same file, so only delete the file when no other material uses it; links have no file
  if (m.file_path && !(await one('SELECT id FROM materials WHERE file_path = ? LIMIT 1', [m.file_path]))) fs.unlink(path.join(uploadDir, m.file_path), () => {});
  res.json({ message: 'Deleted' });
}));

app.put('/api/courses/:id/grades/:studentId', requireRole('teacher'), wrap(async (req, res) => {
  const c = await loadOwnCourse(req, res);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'Class has ended; grades are locked' });
  const grade = req.body.grade || null;
  if (grade !== null && !GRADES.includes(grade)) return res.status(400).json({ message: 'Invalid grade' });
  const r = await query('UPDATE enrollments SET grade = ? WHERE course_id = ? AND student_id = ?', [grade, c.id, req.params.studentId]);
  if (!r.affectedRows) return res.status(404).json({ message: 'Student is not in this class' });
  res.json({ message: 'Grade saved', grade });
}));

app.post('/api/courses/:id/end', requireRole(['teacher', 'admin']), wrap(async (req, res) => {
  // the class's teacher, or (NEW) an admin, can end a class
  const c = req.user.role === 'admin' ? await one(`${COURSE_SQL} WHERE c.id = ?`, [req.params.id]) : await loadOwnCourse(req, res);
  if (!c) return req.user.role === 'admin' ? res.status(404).json({ message: 'Class not found' }) : undefined;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has already ended' });
  await query("UPDATE courses SET status = 'ended' WHERE id = ?", [c.id]);
  // assignment-service locks scores; notification-service tells the students to check their grade
  publish('course.ended', { ...event({ ...c, status: 'ended' }), studentIds: await studentIdsOf(c.id) });
  res.json({ message: 'Class ended' });
}));

app.use(errorHandler);

async function handleEvent(key, data) {
  if (key === 'user.registered' || key === 'user.updated') {
    await query('INSERT INTO users (id, username, user_id, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE username = VALUES(username)', [data.id, data.username, data.userId, data.role]);
  }
}

async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM courses')).n > 0) return;
  await query(`INSERT IGNORE INTO users (id, username, user_id, role) VALUES
    (1,'Liu','1234567890','teacher'), (2,'Xiao Ma','6730613037','student'), (3,'Shine Bo Bo','6730613035','student')`);
  await query(`INSERT INTO courses (id, code, name, credits, seats, teacher_id, status) VALUES
    (1,'977-110','Software Engineering',3,40,1,'open'), (2,'977-111','Web Design',3,30,1,'open'),
    (3,'977-112','Database Systems',3,40,1,'open'),    (4,'977-100','Intro to Computing',3,30,1,'ended')`);
  await query(`INSERT INTO enrollments (student_id, course_id, grade) VALUES (2,1,'B+'), (3,1,NULL), (2,2,NULL), (2,4,'A'), (3,4,'D')`);
  await query("UPDATE courses SET fee = 1500 WHERE id = 3"); // NEW (SRS FR-05): one paid sample class
  console.log('[seed] sample courses created');
}

// NEW: sample announcements + one material for class 977-110 (also for databases made by the older version)
async function seedExtrasIfEmpty() {
  if (!(await one('SELECT id FROM courses WHERE id = 1'))) return;
  if ((await one('SELECT COUNT(*) AS n FROM announcements')).n === 0) {
    const at = (days) => new Date(Date.now() + days * 864e5);
    await query('INSERT INTO announcements (course_id, title, body, created_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)', [
      1, 'Welcome to Software Engineering', 'Please read the course outline in Materials before our first lab.', at(-14),
      1, 'App design deadline', 'Remember to upload your UI design as a PDF before the deadline. Late work is accepted for 2 days.', at(-2)
    ]);
  }
  if ((await one('SELECT COUNT(*) AS n FROM materials')).n === 0) {
    const t = 'Course outline - Software Engineering';
    const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 500 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${44 + t.length}>>stream\nBT /F1 18 Tf 40 100 Td (${t}) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
    // real-looking PDFs from seed-files/ (the one-line placeholder only if the folder is missing)
    const seedFile = (name) => {
      const src = path.join(__dirname, 'seed-files', name);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(uploadDir, name));
      else fs.writeFileSync(path.join(uploadDir, name), pdf);
    };
    for (const f of ['sample-outline.pdf', 'sample-week1-slides.pdf', 'sample-week2-slides.pdf']) seedFile(f);
    await query(`INSERT INTO materials (course_id, title, file_name, file_path, module_id, uploaded_at) VALUES
      (1, 'Course outline', 'course-outline.pdf', 'sample-outline.pdf', 1, NOW() - INTERVAL 14 DAY),
      (1, 'Week 1 slides: Software process', 'week1-software-process.pdf', 'sample-week1-slides.pdf', 1, NOW() - INTERVAL 13 DAY),
      (1, 'Week 2 slides: UI design and microservices', 'week2-ui-design-microservices.pdf', 'sample-week2-slides.pdf', 2, NOW() - INTERVAL 4 DAY)`);
  }
  // NEW: three weeks for 977-110 (ids 1-3 are used by assignment-service and quiz-service seed data)
  if ((await one('SELECT COUNT(*) AS n FROM modules')).n === 0) {
    await query(`INSERT INTO modules (id, course_id, title, description, position) VALUES
      (1, 1, 'Week 1: Software process', 'Waterfall, Scrum and setting up your tools.', 1),
      (2, 1, 'Week 2: Design', 'UI design and microservice architecture.', 2),
      (3, 1, 'Week 3: Project start', 'Form your team and start the group project.', 3)`);
    await query('UPDATE materials SET module_id = 1 WHERE course_id = 1 AND module_id IS NULL');
  }
}

await initDb(path.join(__dirname, 'schema.sql'));
await ensureColumn('materials', 'module_id', 'INT NULL'); // NEW column for databases made by the older version
await ensureColumn('materials', 'url', 'VARCHAR(500) NULL'); // NEW: link materials
// NEW (SRS FR-05): fee column; an older database also gets the paid sample class 977-112 once, when the column is added
const hadFee = await one("SELECT 1 AS ok FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses' AND COLUMN_NAME = 'fee'");
await ensureColumn('courses', 'fee', 'DECIMAL(10,2) NOT NULL DEFAULT 0');
if (!hadFee) await query("UPDATE courses SET fee = 1500 WHERE code = '977-112'");
await connectMq();
await subscribe('course-service.events', ['user.*'], handleEvent);
await seedIfEmpty();
await seedExtrasIfEmpty();
const PORT = process.env.PORT || 4002;
app.listen(PORT, () => console.log(`course-service on :${PORT}`));
