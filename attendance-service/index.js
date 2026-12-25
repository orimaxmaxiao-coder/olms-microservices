// attendance-service (NEW): in-class check-in with a 6-digit code. Owns attendance_db.
// Consumes: user.registered, course.created/updated/ended, enrollment.created/dropped
// Publishes: attendance.opened, attendance.checked_in
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, query, one } from './common/db.js';
import { connectMq, publish, subscribe } from './common/mq.js';
import { healthHandler } from './common/health.js';
import { requireAuth, requireRole, wrap, errorHandler } from './common/auth.js';
import { isOpen, newCode, pct, tooManyWrong, addWrong } from './lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

const isEnrolled = (studentId, courseId) => one('SELECT 1 AS ok FROM enrollments WHERE student_id = ? AND course_id = ?', [studentId, courseId]);
const rosterOf = (courseId) => query(
  `SELECT e.student_id, u.username, u.user_id FROM enrollments e LEFT JOIN users u ON u.id = e.student_id
   WHERE e.course_id = ? ORDER BY u.user_id`, [courseId]);
async function ownCourse(req, res, courseId) {
  const c = await one('SELECT * FROM courses WHERE id = ?', [courseId]);
  if (!c) { res.status(404).json({ message: 'Class not found' }); return null; }
  if (c.teacher_id !== req.user.id) { res.status(403).json({ message: 'This is not your class' }); return null; }
  return c;
}
async function ownSession(req, res) {
  const s = await one(
    `SELECT s.*, c.code AS course_code, c.name AS course_name, c.status AS course_status, c.teacher_id
     FROM sessions s JOIN courses c ON c.id = s.course_id WHERE s.id = ?`, [req.params.id]);
  if (!s) { res.status(404).json({ message: 'Check-in not found' }); return null; }
  if (s.teacher_id !== req.user.id) { res.status(403).json({ message: 'This is not your class' }); return null; }
  return s;
}

app.get('/api/attendance/health', healthHandler('attendance-service'));
app.use('/api/attendance', requireAuth);

// ---------- teacher ----------
// open a check-in: random 6-digit code, open for N minutes
app.post('/api/attendance/sessions', requireRole('teacher'), wrap(async (req, res) => {
  const c = await ownCourse(req, res, req.body.courseId);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  if (await one('SELECT id FROM sessions WHERE course_id = ? AND opens_at <= UTC_TIMESTAMP() AND closes_at >= UTC_TIMESTAMP()', [c.id])) {
    return res.status(409).json({ message: 'A check-in is already open for this class. Close it first.' });
  }
  const minutes = Math.max(1, Math.min(180, Math.floor(Number(req.body.minutes) || 10)));
  const title = String(req.body.title || '').trim() || `Class ${new Date().toISOString().slice(0, 10)}`;
  // DATETIME keeps whole seconds and MySQL ROUNDS .5 s up, which could put opens_at a moment in the future:
  // start one whole second in the past so the check-in is open immediately
  const opens = new Date(Math.floor(Date.now() / 1000) * 1000 - 1000);
  const closes = new Date(opens.getTime() + 1000 + minutes * 60000);
  const code = newCode();
  const r = await query('INSERT INTO sessions (course_id, title, code, opens_at, closes_at) VALUES (?, ?, ?, ?, ?)', [c.id, title, code, opens, closes]);
  publish('attendance.opened', {
    id: r.insertId, courseId: c.id, courseCode: c.code, title, closesAt: closes, minutes,
    studentIds: (await rosterOf(c.id)).map((x) => x.student_id)
  });
  res.status(201).json({ id: r.insertId, code, closesAt: closes });
}));

// one check-in: code, time left, who is present / absent
app.get('/api/attendance/sessions/:id', requireRole('teacher'), wrap(async (req, res) => {
  const s = await ownSession(req, res);
  if (!s) return;
  const roster = await rosterOf(s.course_id);
  const checks = await query('SELECT * FROM checkins WHERE session_id = ?', [s.id]);
  res.json({
    id: s.id, courseId: s.course_id, courseCode: s.course_code, title: s.title, code: s.code,
    opensAt: s.opens_at, closesAt: s.closes_at, open: isOpen(s), locked: s.course_status === 'ended',
    students: roster.map((st) => {
      const c = checks.find((x) => x.student_id === st.student_id);
      return { studentId: st.student_id, username: st.username || `#${st.student_id}`, userId: st.user_id || '', present: Boolean(c), checkedAt: c?.checked_at || null, byTeacher: Boolean(c?.by_teacher) };
    })
  });
}));

app.post('/api/attendance/sessions/:id/close', requireRole('teacher'), wrap(async (req, res) => {
  const s = await ownSession(req, res);
  if (!s) return;
  if (!isOpen(s)) return res.status(400).json({ message: 'This check-in is already closed' });
  await query('UPDATE sessions SET closes_at = UTC_TIMESTAMP() WHERE id = ?', [s.id]);
  // NEW (SRS G-02): tell the students who did not check in
  const came = (await query('SELECT student_id FROM checkins WHERE session_id = ?', [s.id])).map((r) => r.student_id);
  const absentIds = (await rosterOf(s.course_id)).map((r) => r.student_id).filter((id) => !came.includes(id));
  const c = await one('SELECT * FROM courses WHERE id = ?', [s.course_id]);
  if (absentIds.length) publish('attendance.closed', { sessionId: s.id, courseId: s.course_id, courseCode: c?.code || '', title: s.title, absentIds });
  res.json({ message: 'Check-in closed' });
}));

// teacher corrects one student (forgot phone, came late with a reason ...)
app.put('/api/attendance/sessions/:id/students/:studentId', requireRole('teacher'), wrap(async (req, res) => {
  const s = await ownSession(req, res);
  if (!s) return;
  if (s.course_status === 'ended') return res.status(400).json({ message: 'This class has ended; attendance is locked' });
  const sid = Number(req.params.studentId);
  if (!(await isEnrolled(sid, s.course_id))) return res.status(404).json({ message: 'Student is not in this class' });
  if (req.body.present) {
    await query('INSERT IGNORE INTO checkins (session_id, student_id, checked_at, by_teacher) VALUES (?, ?, UTC_TIMESTAMP(), 1)', [s.id, sid]);
  } else {
    await query('DELETE FROM checkins WHERE session_id = ? AND student_id = ?', [s.id, sid]);
  }
  res.json({ message: req.body.present ? 'Marked present' : 'Marked absent' });
}));

// ---------- NEW (SRS G-02): student — check-ins I missed in my open classes ----------
app.get('/api/attendance/mine/absences', requireRole('student'), wrap(async (req, res) => {
  const rows = await query(
    `SELECT c.id AS course_id, c.code, c.name, s.id AS session_id, s.title, s.closes_at,
            (SELECT 1 FROM checkins x WHERE x.session_id = s.id AND x.student_id = ?) AS came
     FROM enrollments e JOIN courses c ON c.id = e.course_id JOIN sessions s ON s.course_id = c.id
     WHERE e.student_id = ? AND c.status = 'open' AND s.closes_at < UTC_TIMESTAMP()
     ORDER BY s.closes_at DESC`, [req.user.id, req.user.id]);
  const byCourse = new Map();
  for (const r of rows) {
    const k = byCourse.get(r.course_id) || { courseId: r.course_id, code: r.code, name: r.name, sessions: 0, missed: 0, lastMissed: null };
    k.sessions++;
    if (!r.came) { k.missed++; if (!k.lastMissed) k.lastMissed = { title: r.title, closedAt: r.closes_at }; }
    byCourse.set(r.course_id, k);
  }
  res.json([...byCourse.values()].filter((k) => k.missed > 0).map((k) => ({ ...k, rate: pct(k.sessions - k.missed, k.sessions) })));
}));

// ---------- both roles: attendance of one class ----------
app.get('/api/attendance/course/:courseId', wrap(async (req, res) => {
  const c = await one('SELECT * FROM courses WHERE id = ?', [req.params.courseId]);
  if (!c) return res.status(404).json({ message: 'Class not found' });
  const sessions = await query('SELECT * FROM sessions WHERE course_id = ? ORDER BY opens_at DESC', [c.id]);
  const checks = sessions.length
    ? await query(`SELECT * FROM checkins WHERE session_id IN (${sessions.map(() => '?').join(',')})`, sessions.map((s) => s.id))
    : [];
  const now = new Date();

  if (req.user.role === 'teacher') {
    if (c.teacher_id !== req.user.id) return res.status(403).json({ message: 'This is not your class' });
    const roster = await rosterOf(c.id);
    const closed = sessions.filter((s) => !isOpen(s, now));
    return res.json({
      locked: c.status === 'ended',
      sessions: sessions.map((s) => ({
        id: s.id, title: s.title, opensAt: s.opens_at, closesAt: s.closes_at, open: isOpen(s, now),
        code: isOpen(s, now) ? s.code : null, present: checks.filter((x) => x.session_id === s.id).length, total: roster.length
      })),
      // attendance rate per student over the finished check-ins
      students: roster.map((st) => {
        const n = closed.filter((s) => checks.some((x) => x.session_id === s.id && x.student_id === st.student_id)).length;
        return { studentId: st.student_id, username: st.username || `#${st.student_id}`, userId: st.user_id || '', present: n, sessions: closed.length, rate: pct(n, closed.length) };
      })
    });
  }
  if (req.user.role !== 'student') return res.status(403).json({ message: 'Only teachers and students can do this' });
  if (!(await isEnrolled(req.user.id, c.id))) return res.status(403).json({ message: 'You are not enrolled in this class' });
  const mine = (s) => checks.find((x) => x.session_id === s.id && x.student_id === req.user.id);
  const open = sessions.find((s) => isOpen(s, now) && c.status === 'open');
  const closed = sessions.filter((s) => !isOpen(s, now));
  const present = closed.filter((s) => mine(s)).length;
  res.json({
    openSession: open ? { id: open.id, title: open.title, closesAt: open.closes_at, checkedIn: Boolean(mine(open)) } : null,
    sessions: sessions.map((s) => ({
      id: s.id, title: s.title, opensAt: s.opens_at, closesAt: s.closes_at, open: isOpen(s, now),
      status: mine(s) ? 'present' : isOpen(s, now) ? 'open' : 'absent', checkedAt: mine(s)?.checked_at || null
    })),
    present, total: closed.length, rate: pct(present, closed.length)
  });
}));

// ---------- student ----------
app.post('/api/attendance/check-in', requireRole('student'), wrap(async (req, res) => {
  const courseId = Number(req.body.courseId);
  const code = String(req.body.code || '').trim();
  if (!(await isEnrolled(req.user.id, courseId))) return res.status(403).json({ message: 'You are not enrolled in this class' });
  if (tooManyWrong(req.user.id)) return res.status(429).json({ message: 'Too many wrong codes. Wait one minute and try again.' });
  const c = await one('SELECT * FROM courses WHERE id = ?', [courseId]);
  if (!c || c.status === 'ended') return res.status(400).json({ message: 'This class has ended' });
  const s = await one('SELECT * FROM sessions WHERE course_id = ? AND opens_at <= UTC_TIMESTAMP() AND closes_at >= UTC_TIMESTAMP() ORDER BY id DESC LIMIT 1', [courseId]);
  if (!s) return res.status(400).json({ message: 'No check-in is open for this class right now' });
  if (!/^\d{6}$/.test(code) || code !== s.code) {
    addWrong(req.user.id);
    return res.status(400).json({ message: 'Wrong code. Check the code on the screen.' });
  }
  if (await one('SELECT id FROM checkins WHERE session_id = ? AND student_id = ?', [s.id, req.user.id])) {
    return res.status(409).json({ message: 'You have already checked in' });
  }
  await query('INSERT INTO checkins (session_id, student_id, checked_at) VALUES (?, ?, UTC_TIMESTAMP())', [s.id, req.user.id]);
  const me = await one('SELECT username FROM users WHERE id = ?', [req.user.id]);
  publish('attendance.checked_in', {
    sessionId: s.id, courseId, courseCode: c.code, title: s.title, teacherId: c.teacher_id,
    studentId: req.user.id, studentName: me?.username || ''
  });
  res.status(201).json({ message: `Checked in for ${s.title}` });
}));

app.use(errorHandler);

// ---------- events from other services ----------
async function handleEvent(key, d) {
  if (key === 'user.registered' || key === 'user.updated') {
    await query('INSERT INTO users (id, username, user_id, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE username = VALUES(username)', [d.id, d.username, d.userId, d.role]);
  } else if (key.startsWith('course.')) {
    await query(
      `INSERT INTO courses (id, code, name, teacher_id, status) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE code = VALUES(code), name = VALUES(name), status = VALUES(status)`,
      [d.id, d.code, d.name, d.teacherId, d.status]);
  } else if (key === 'enrollment.created') {
    await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (?, ?)', [d.studentId, d.courseId]);
  } else if (key === 'enrollment.dropped') {
    await query('DELETE FROM enrollments WHERE student_id = ? AND course_id = ?', [d.studentId, d.courseId]);
  }
}

// sample data: two past check-ins in 977-110 (Xiao Ma came to both, Shine Bo Bo to one)
async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM sessions')).n > 0) return;
  await query(`INSERT IGNORE INTO users (id, username, user_id, role) VALUES
    (1,'Liu','1234567890','teacher'), (2,'Xiao Ma','6730613037','student'), (3,'Shine Bo Bo','6730613035','student')`);
  await query(`INSERT IGNORE INTO courses (id, code, name, teacher_id, status) VALUES
    (1,'977-110','Software Engineering',1,'open'), (2,'977-111','Web Design',1,'open'),
    (3,'977-112','Database Systems',1,'open'),    (4,'977-100','Intro to Computing',1,'ended')`);
  await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (2,1), (3,1), (2,2), (2,4)');
  const at = (days, min = 0) => new Date(Date.now() + days * 864e5 + min * 60000);
  await query('INSERT INTO sessions (id, course_id, title, code, opens_at, closes_at) VALUES (1, 1, ?, ?, ?, ?), (2, 1, ?, ?, ?, ?)', [
    'Week 1 lecture', newCode(), at(-14), at(-14, 10),
    'Week 2 lecture', newCode(), at(-7), at(-7, 10)
  ]);
  await query('INSERT INTO checkins (session_id, student_id, checked_at) VALUES (1, 2, ?), (1, 3, ?), (2, 2, ?)', [at(-14, 2), at(-14, 3), at(-7, 1)]);
  console.log('[seed] sample attendance created');
}

await initDb(path.join(__dirname, 'schema.sql'));
await connectMq();
await subscribe('attendance-service.events', ['user.*', 'course.*', 'enrollment.*'], handleEvent);
await seedIfEmpty();
const PORT = process.env.PORT || 4007;
app.listen(PORT, () => console.log(`attendance-service on :${PORT}`));
