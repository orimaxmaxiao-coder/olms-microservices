// message-service (NEW): private one-to-one messages between people who share a class. Owns message_db.
// Consumes: user.registered, course.created/updated/ended, enrollment.created/dropped
// Publishes: message.sent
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

// everyone who shares at least one class with me: the teacher of my classes, my classmates, my students
async function contactsOf(me) {
  const rows = await query(
    `SELECT u.id, u.username, u.user_id, u.role, GROUP_CONCAT(DISTINCT c.code ORDER BY c.code) AS codes
     FROM courses c
     JOIN (SELECT course_id FROM enrollments WHERE student_id = ? UNION SELECT id FROM courses WHERE teacher_id = ?) mine ON mine.course_id = c.id
     JOIN users u ON u.id = c.teacher_id OR u.id IN (SELECT e.student_id FROM enrollments e WHERE e.course_id = c.id)
     WHERE u.id <> ?
     GROUP BY u.id, u.username, u.user_id, u.role
     ORDER BY u.role DESC, u.username`, [me, me, me]);
  return rows.map((r) => ({ id: r.id, username: r.username, userId: r.user_id, role: r.role, courses: r.codes ? r.codes.split(',') : [] }));
}
const canMessage = async (me, other) => (await contactsOf(me)).find((c) => c.id === Number(other)) || null;
const msgOut = (m, me) => ({ id: m.id, fromId: m.from_id, toId: m.to_id, mine: m.from_id === me, body: m.body, sentAt: m.sent_at, readAt: m.read_at });

app.get('/api/messages/health', healthHandler('message-service'));
app.use('/api/messages', requireAuth, requireRole(['student', 'teacher']));

app.get('/api/messages/contacts', wrap(async (req, res) => {
  res.json(await contactsOf(req.user.id));
}));

// my conversations: the other person, the last message, how many unread
app.get('/api/messages/threads', wrap(async (req, res) => {
  const me = req.user.id;
  const rows = await query(
    `SELECT m.*, IF(m.from_id = ?, m.to_id, m.from_id) AS other FROM messages m
     JOIN (SELECT MAX(id) AS id FROM messages WHERE from_id = ? OR to_id = ? GROUP BY IF(from_id = ?, to_id, from_id)) last ON last.id = m.id
     ORDER BY m.id DESC`, [me, me, me, me]);
  const unread = await query('SELECT from_id, COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL GROUP BY from_id', [me]);
  const users = rows.length ? await query(`SELECT * FROM users WHERE id IN (${rows.map(() => '?').join(',')})`, rows.map((r) => r.other)) : [];
  res.json(rows.map((r) => {
    const u = users.find((x) => x.id === r.other);
    return {
      with: { id: r.other, username: u?.username || `#${r.other}`, userId: u?.user_id || '', role: u?.role || '' },
      last: msgOut(r, me), unread: Number(unread.find((x) => x.from_id === r.other)?.n || 0)
    };
  }));
}));

app.get('/api/messages/unread', wrap(async (req, res) => {
  const { n } = await one('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL', [req.user.id]);
  res.json({ count: Number(n) });
}));

// the conversation with one person (newest 200), and mark what they sent me as read
app.get('/api/messages/with/:userId', wrap(async (req, res) => {
  const me = req.user.id, other = Number(req.params.userId);
  const contact = await canMessage(me, other);
  const old = await one('SELECT id FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) LIMIT 1', [me, other, other, me]);
  if (!contact && !old) return res.status(403).json({ message: 'You can only message people who share a class with you' });
  const rows = await query(
    `SELECT * FROM (SELECT * FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY id DESC LIMIT 200) t ORDER BY id`,
    [me, other, other, me]);
  await query('UPDATE messages SET read_at = CURRENT_TIMESTAMP(3) WHERE from_id = ? AND to_id = ? AND read_at IS NULL', [other, me]);
  const u = await one('SELECT * FROM users WHERE id = ?', [other]);
  res.json({
    with: { id: other, username: u?.username || `#${other}`, userId: u?.user_id || '', role: u?.role || '', courses: contact?.courses || [] },
    canReply: Boolean(contact),
    messages: rows.map((m) => msgOut(m, me))
  });
}));

app.post('/api/messages/with/:userId', wrap(async (req, res) => {
  const me = req.user.id, other = Number(req.params.userId);
  const body = String(req.body.body || '').trim();
  if (!body) return res.status(400).json({ message: 'Write a message first' });
  if (body.length > 2000) return res.status(400).json({ message: 'A message can be at most 2000 characters' });
  if (!(await canMessage(me, other))) return res.status(403).json({ message: 'You can only message people who share a class with you' });
  const r = await query('INSERT INTO messages (from_id, to_id, body) VALUES (?, ?, ?)', [me, other, body]);
  const sender = await one('SELECT username FROM users WHERE id = ?', [me]);
  publish('message.sent', { id: r.insertId, fromId: me, fromName: sender?.username || '', toId: other, preview: body.slice(0, 80) });
  res.status(201).json({ id: r.insertId });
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

// sample data: Liu and Xiao Ma already talked (the last message is unread for Xiao Ma)
async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM users')).n > 0) return;
  await query(`INSERT IGNORE INTO users (id, username, user_id, role) VALUES
    (1,'Liu','1234567890','teacher'), (2,'Xiao Ma','6730613037','student'), (3,'Shine Bo Bo','6730613035','student')`);
  await query(`INSERT IGNORE INTO courses (id, code, name, teacher_id, status) VALUES
    (1,'977-110','Software Engineering',1,'open'), (2,'977-111','Web Design',1,'open'),
    (3,'977-112','Database Systems',1,'open'),    (4,'977-100','Intro to Computing',1,'ended')`);
  await query('INSERT IGNORE INTO enrollments (student_id, course_id) VALUES (2,1), (3,1), (2,2), (2,4)');
  const at = (hours) => new Date(Date.now() + hours * 3600e3);
  await query('INSERT INTO messages (from_id, to_id, body, sent_at, read_at) VALUES (2, 1, ?, ?, ?), (1, 2, ?, ?, NULL)', [
    'Teacher, can our group use MongoDB instead of MySQL for the project?', at(-20), at(-19),
    'Please use MySQL, it is required for this course. Ask me in class if you need help with the setup.', at(-18)
  ]);
  console.log('[seed] sample messages created');
}

await initDb(path.join(__dirname, 'schema.sql'));
await connectMq();
await subscribe('message-service.events', ['user.*', 'course.*', 'enrollment.*'], handleEvent);
await seedIfEmpty();
const PORT = process.env.PORT || 4008;
app.listen(PORT, () => console.log(`message-service on :${PORT}`));
