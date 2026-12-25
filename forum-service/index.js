// forum-service (NEW): a discussion board for every class. Owns forum_db.
// Consumes: user.registered/updated, course.created/updated/ended/copied, enrollment.created/dropped
// Publishes: forum.thread_created, forum.replied (notification-service tells the people involved)
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, query, one } from './common/db.js';
import { connectMq, publish, subscribe } from './common/mq.js';
import { healthHandler } from './common/health.js';
import { requireAuth, requireRole, wrap, errorHandler } from './common/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

const nameOf = async (id) => (await one('SELECT username FROM users WHERE id = ?', [id]))?.username || `#${id}`;
const membersOf = async (c) => [c.teacher_id, ...(await query('SELECT student_id FROM enrollments WHERE course_id = ?', [c.id])).map((r) => r.student_id)];

// the class's teacher or a student in the class
async function memberCourse(req, res, courseId) {
  const c = await one('SELECT * FROM courses WHERE id = ?', [courseId]);
  if (!c) { res.status(404).json({ message: 'Class not found' }); return null; }
  const ok = c.teacher_id === req.user.id || Boolean(await one('SELECT 1 AS ok FROM enrollments WHERE course_id = ? AND student_id = ?', [c.id, req.user.id]));
  if (!ok) { res.status(403).json({ message: 'You are not in this class' }); return null; }
  return c;
}
async function loadThread(req, res) {
  const t = await one('SELECT * FROM threads WHERE id = ?', [req.params.id]);
  if (!t) { res.status(404).json({ message: 'Thread not found' }); return null; }
  const c = await memberCourse(req, res, t.course_id);
  if (!c) return null;
  return { t, c };
}
const cleanText = (v, max) => String(v || '').trim().slice(0, max);

app.get('/api/forum/health', healthHandler('forum-service'));
app.use('/api/forum', requireAuth, requireRole(['student', 'teacher']));

// threads of a class: pinned first, then the most recently active
app.get('/api/forum/course/:courseId', wrap(async (req, res) => {
  const c = await memberCourse(req, res, req.params.courseId);
  if (!c) return;
  const rows = await query(
    `SELECT t.*, u.username AS author, u.role AS author_role, (SELECT COUNT(*) FROM posts p WHERE p.thread_id = t.id) AS replies
     FROM threads t LEFT JOIN users u ON u.id = t.author_id
     WHERE t.course_id = ? ORDER BY t.pinned DESC, t.last_activity DESC`, [c.id]);
  res.json({
    locked: c.status === 'ended', isTeacher: c.teacher_id === req.user.id,
    threads: rows.map((t) => ({
      id: t.id, title: t.title, preview: t.body.slice(0, 140), author: t.author || `#${t.author_id}`, authorRole: t.author_role || '',
      pinned: Boolean(t.pinned), replies: Number(t.replies), createdAt: t.created_at, lastActivity: t.last_activity
    }))
  });
}));

app.post('/api/forum/course/:courseId', wrap(async (req, res) => {
  const c = await memberCourse(req, res, req.params.courseId);
  if (!c) return;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended; the board is read-only' });
  const title = cleanText(req.body.title, 150), body = cleanText(req.body.body, 5000);
  if (!title || !body) return res.status(400).json({ message: 'Write a title and a question' });
  const r = await query('INSERT INTO threads (course_id, author_id, title, body) VALUES (?, ?, ?, ?)', [c.id, req.user.id, title, body]);
  publish('forum.thread_created', {
    id: r.insertId, courseId: c.id, courseCode: c.code, title, authorId: req.user.id, authorName: await nameOf(req.user.id),
    notifyIds: (await membersOf(c)).filter((id) => id !== req.user.id)
  });
  res.status(201).json({ id: r.insertId });
}));

app.get('/api/forum/threads/:id', wrap(async (req, res) => {
  const x = await loadThread(req, res);
  if (!x) return;
  const { t, c } = x;
  const posts = await query(
    `SELECT p.*, u.username, u.role FROM posts p LEFT JOIN users u ON u.id = p.author_id WHERE p.thread_id = ? ORDER BY p.id`, [t.id]);
  const author = await one('SELECT username, role FROM users WHERE id = ?', [t.author_id]);
  const isTeacher = c.teacher_id === req.user.id;
  res.json({
    course: { id: c.id, code: c.code, name: c.name, locked: c.status === 'ended' },
    isTeacher,
    thread: {
      id: t.id, title: t.title, body: t.body, pinned: Boolean(t.pinned), createdAt: t.created_at,
      author: author?.username || `#${t.author_id}`, authorRole: author?.role || '', canDelete: isTeacher || t.author_id === req.user.id
    },
    posts: posts.map((p) => ({
      id: p.id, body: p.body, createdAt: p.created_at, author: p.username || `#${p.author_id}`, authorRole: p.role || '',
      mine: p.author_id === req.user.id, canDelete: isTeacher || p.author_id === req.user.id
    }))
  });
}));

app.post('/api/forum/threads/:id/replies', wrap(async (req, res) => {
  const x = await loadThread(req, res);
  if (!x) return;
  const { t, c } = x;
  if (c.status === 'ended') return res.status(400).json({ message: 'This class has ended; the board is read-only' });
  const body = cleanText(req.body.body, 5000);
  if (!body) return res.status(400).json({ message: 'Write a reply first' });
  const r = await query('INSERT INTO posts (thread_id, author_id, body) VALUES (?, ?, ?)', [t.id, req.user.id, body]);
  await query('UPDATE threads SET last_activity = CURRENT_TIMESTAMP WHERE id = ?', [t.id]);
  // tell the person who asked, everyone who replied before, and the teacher (not the one replying)
  const before = (await query('SELECT DISTINCT author_id FROM posts WHERE thread_id = ?', [t.id])).map((p) => p.author_id);
  const notifyIds = [...new Set([t.author_id, c.teacher_id, ...before])].filter((id) => id !== req.user.id);
  publish('forum.replied', {
    threadId: t.id, courseId: c.id, courseCode: c.code, title: t.title, authorId: req.user.id, authorName: await nameOf(req.user.id),
    preview: body.slice(0, 80), notifyIds
  });
  res.status(201).json({ id: r.insertId });
}));

app.put('/api/forum/threads/:id/pin', wrap(async (req, res) => {
  const x = await loadThread(req, res);
  if (!x) return;
  if (x.c.teacher_id !== req.user.id) return res.status(403).json({ message: 'Only the teacher can pin threads' });
  await query('UPDATE threads SET pinned = ? WHERE id = ?', [req.body.pinned ? 1 : 0, x.t.id]);
  res.json({ message: req.body.pinned ? 'Pinned' : 'Unpinned' });
}));

app.delete('/api/forum/threads/:id', wrap(async (req, res) => {
  const x = await loadThread(req, res);
  if (!x) return;
  if (x.c.teacher_id !== req.user.id && x.t.author_id !== req.user.id) return res.status(403).json({ message: 'You can only delete your own thread' });
  await query('DELETE FROM threads WHERE id = ?', [x.t.id]);
  res.json({ message: 'Thread deleted' });
}));

app.delete('/api/forum/posts/:id', wrap(async (req, res) => {
  const p = await one('SELECT p.*, t.course_id FROM posts p JOIN threads t ON t.id = p.thread_id WHERE p.id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ message: 'Reply not found' });
  const c = await memberCourse(req, res, p.course_id);
  if (!c) return;
  if (c.teacher_id !== req.user.id && p.author_id !== req.user.id) return res.status(403).json({ message: 'You can only delete your own reply' });
  await query('DELETE FROM posts WHERE id = ?', [p.id]);
  res.json({ message: 'Reply deleted' });
}));

// part of the site-wide search
app.get('/api/forum/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const like = `%${q}%`;
  const rows = await query(
    `SELECT t.*, c.code FROM threads t JOIN courses c ON c.id = t.course_id
     WHERE (c.teacher_id = ? OR c.id IN (SELECT course_id FROM enrollments WHERE student_id = ?))
       AND (t.title LIKE ? OR t.body LIKE ? OR t.id IN (SELECT thread_id FROM posts WHERE body LIKE ?))
     ORDER BY t.last_activity DESC LIMIT 20`, [req.user.id, req.user.id, like, like, like]);
  res.json(rows.map((t) => ({ type: 'thread', id: t.id, courseId: t.course_id, courseCode: t.code, title: t.title, text: t.body, date: t.last_activity })));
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

// sample data: a pinned thread from the teacher and a question from Xiao Ma with replies
async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM users')).n > 0) return;
  await query(`INSERT IGNORE INTO users (id, username, user_id, role) VALUES
    (1,'Liu','1234567890','teacher'), (2,'Xiao Ma','6730613037','student'), (3,'Shine Bo Bo','6730613035','student')`);
  await query(`INSERT IGNORE INTO courses (id, code, name, teacher_id, status) VALUES
    (1,'977-110','Software Engineering',1,'open'), (2,'977-111','Web Design',1,'open'),
    (3,'977-112','Database Systems',1,'open'),    (4,'977-100','Intro to Computing',1,'ended')`);
  await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (2,1), (3,1), (2,2), (2,4)');
  const at = (hours) => new Date(Date.now() + hours * 3600e3);
  await query('INSERT INTO threads (id, course_id, author_id, title, body, pinned, created_at, last_activity) VALUES (1, 1, 1, ?, ?, 1, ?, ?), (2, 1, 2, ?, ?, 0, ?, ?)', [
    'How to ask good questions here', 'Write a clear title, say what you tried, and paste the error message. Be kind to each other.', at(-200), at(-200),
    'RabbitMQ: connection refused in Docker', 'My service says ECONNREFUSED when it starts. I use amqp://localhost:5672. What is wrong?', at(-30), at(-5)
  ]);
  await query('INSERT INTO posts (thread_id, author_id, body, created_at) VALUES (2, 3, ?, ?), (2, 1, ?, ?)', [
    'I had the same problem! I think localhost is the container itself.', at(-20),
    'Right: inside Docker Compose use the service name, amqp://rabbitmq:5672, and wait until RabbitMQ is healthy.', at(-5)
  ]);
  console.log('[seed] sample forum threads created');
}

await initDb(path.join(__dirname, 'schema.sql'));
await connectMq();
await subscribe('forum-service.events', ['user.*', 'course.*', 'enrollment.*'], handleEvent);
await seedIfEmpty();
const PORT = process.env.PORT || 4009;
app.listen(PORT, () => console.log(`forum-service on :${PORT}`));
