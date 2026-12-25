// notification-service (NEW): turns events from the other services into messages in each user's bell (🔔).
// Owns notification_db. It never calls another service and never reads another service's database:
// every event already carries the ids of the people to notify (studentIds / teacherId).
// Consumes: assignment.created, submission.created, submission.scored, announcement.created,
//           material.uploaded, course.ended, enrollment.created, enrollment.dropped,
//           assignment.updated, forum.thread_created, forum.replied (NEW),
//           quiz.created, quiz.submitted (from quiz-service), attendance.opened (from attendance-service)
// Publishes: nothing
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, query, one } from './common/db.js';
import { connectMq, subscribe } from './common/mq.js';
import { healthHandler } from './common/health.js';
import { requireAuth, wrap, errorHandler } from './common/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

const out = (n) => ({
  id: n.id, type: n.type, title: n.title, body: n.body, courseId: n.course_id,
  read: Boolean(n.is_read), createdAt: n.created_at
});

app.get('/api/notifications/health', healthHandler('notification-service'));
app.use('/api/notifications', requireAuth);

// my latest 30 messages + how many are unread
app.get('/api/notifications', wrap(async (req, res) => {
  const rows = await query('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 30', [req.user.id]);
  const { n } = await one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', [req.user.id]);
  res.json({ unread: Number(n), items: rows.map(out) });
}));

app.post('/api/notifications/read-all', wrap(async (req, res) => {
  await query('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', [req.user.id]);
  res.json({ message: 'All marked as read' });
}));

app.post('/api/notifications/:id/read', wrap(async (req, res) => {
  await query('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ message: 'Marked as read' });
}));

app.use(errorHandler);

// ---------- events -> notifications ----------
async function notify(userIds, type, title, body, courseId) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  for (const uid of ids) {
    await query('INSERT INTO notifications (user_id, type, title, body, course_id) VALUES (?, ?, ?, ?, ?)', [uid, type, title, body || '', courseId || null]);
  }
  if (ids.length) console.log(`[notify] ${type} -> ${ids.length} user(s)`);
}

async function handleEvent(key, d) {
  const code = d.courseCode || '';
  switch (key) {
    case 'assignment.created':
      return notify(d.studentIds, key, `New assignment in ${code}: ${d.title}`,
        d.lateDays > 0 ? `Late work accepted for ${d.lateDays} day(s) after the deadline.` : 'Submit it before the deadline.', d.courseId);
    case 'submission.scored':
      return notify(d.studentIds, key, `Your score for ${d.title} (${code}) is ready`,
        'Open the class to see your score and the teacher\'s feedback.', d.courseId);
    case 'submission.created':
      return notify([d.teacherId], key, `${d.studentName || 'A student'} submitted ${d.title}${d.isLate ? ' (late)' : ''}`,
        `${code} · ${d.fileName}`, d.courseId);
    case 'announcement.created':
      return notify(d.studentIds, key, `New announcement in ${code}: ${d.title}`, d.courseName || '', d.courseId);
    case 'material.uploaded':
      return notify(d.studentIds, key, `New material in ${code}: ${d.title}`, d.courseName || '', d.courseId);
    case 'course.ended':
      return notify(d.studentIds, key, `${d.code} ${d.name} has ended`, 'Your final grade is now in "Ended classes".', d.id);
    case 'enrollment.created':
      if (d.byTeacher) return notify([d.studentId], key, `You were added to ${code}`, d.courseName || '', d.courseId);
      return notify([d.teacherId], key, `${d.studentName || 'A student'} enrolled in ${code}`, d.courseName || '', d.courseId);
    case 'quiz.created':
      return notify(d.studentIds, key, `New quiz in ${code}: ${d.title}`, `${d.questions} question(s). You can take it once.`, d.courseId);
    case 'quiz.graded':
      return notify(d.studentIds, key, `Your ${d.title} (${code}) is fully graded: ${d.score}/${d.maxScore}`, 'The teacher has given points for your written answers.', d.courseId);
    case 'quiz.submitted':
      return notify([d.teacherId], key, `${d.studentName || 'A student'} finished ${d.title}: ${d.score}/${d.maxScore}`, code, d.courseId);
    case 'attendance.opened':
      return notify(d.studentIds, key, `Check-in is open in ${code}: ${d.title}`,
        `Enter the code shown in class within ${d.minutes} minute(s).`, d.courseId);
    case 'attendance.closed': // NEW (SRS G-02)
      return notify(d.absentIds, key, `You missed the check-in in ${code}: ${d.title}`,
        'Your attendance rate goes down. Talk to your teacher if you had a reason.', d.courseId);
    case 'payment.approved': // NEW (SRS FR-05)
      return notify([d.studentId], key, `Payment approved: you are enrolled in ${code}`, d.courseName || '', d.courseId);
    case 'payment.rejected':
      return notify([d.studentId], key, `Payment proof for ${code} was rejected`, d.note ? `Reason: ${d.note}` : 'Please send a new proof.', null);
    case 'enrollment.dropped':
      if (d.byTeacher) return notify([d.studentId], key, `You were removed from ${code}`, d.courseName || '', null);
      return notify([d.teacherId], key, `${d.studentName || 'A student'} dropped ${code}`, d.courseName || '', d.courseId);
    case 'assignment.updated':
      return notify(d.studentIds, key, `Deadline changed in ${code}: ${d.title}`, 'Check the new due date on the class page.', d.courseId);
    case 'forum.thread_created':
      return notify(d.notifyIds, key, `New question in ${code}: ${d.title}`, `by ${d.authorName || 'someone'}`, d.courseId);
    case 'forum.replied':
      return notify(d.notifyIds, key, `${d.authorName || 'Someone'} replied in ${code}: ${d.title}`, d.preview || '', d.courseId);
    default:
      return undefined; // other events are not shown to users
  }
}

// a few sample messages so the bell is not empty in the demo (users 1 = Liu, 2 = Xiao Ma, 3 = Shine Bo Bo)
async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM notifications')).n > 0) return;
  const at = (days) => new Date(Date.now() + days * 864e5);
  const rows = [
    [2, 'announcement.created', 'New announcement in 977-110: App design deadline', 'Software Engineering', 1, 0, at(-2)],
    [2, 'submission.scored', 'Your score for App design (977-110) is ready', 'Open the class to see your score and the teacher\'s feedback.', 1, 0, at(-1)],
    [3, 'announcement.created', 'New announcement in 977-110: App design deadline', 'Software Engineering', 1, 0, at(-2)],
    [1, 'submission.created', 'Shine Bo Bo submitted App design', '977-110 · app design bobo.pdf', 1, 0, at(-1)]
  ];
  for (const r of rows) {
    await query('INSERT INTO notifications (user_id, type, title, body, course_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', r);
  }
  console.log('[seed] sample notifications created');
}

await initDb(path.join(__dirname, 'schema.sql'));
await connectMq();
await subscribe('notification-service.events', [
  'assignment.created', 'submission.*', 'announcement.*', 'material.*', 'course.ended', 'enrollment.*', 'quiz.*', 'attendance.opened', 'attendance.closed', 'assignment.updated', 'forum.*', 'payment.*'
], handleEvent);
await seedIfEmpty();
const PORT = process.env.PORT || 4004;
app.listen(PORT, () => console.log(`notification-service on :${PORT}`));
