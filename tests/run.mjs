// OLMS automated API tests — no packages needed (Node 18+: fetch, FormData, Blob are built in).
// Runs against the API gateway (BASE_URL, default http://localhost:8080) and only uses NEW accounts and
// classes it creates itself, so the sample data is not changed.
// Writes tests/report/test-report.md and tests/report/test-report.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = Date.now().toString(36).slice(-5);
const results = [];
let counter = 0;

// ---------- tiny test framework ----------
class Fail extends Error {}
const expect = (cond, msg) => { if (!cond) throw new Fail(msg); };
const eq = (got, want, what) => expect(got === want, `${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// events travel through RabbitMQ, so some results appear a moment later
async function eventually(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(300);
  }
  throw new Fail(`${what} did not happen within ${ms / 1000}s${last ? ` (${last.message})` : ''}`);
}
async function test(area, service, name, expected, fn) {
  const id = `TC-${String(++counter).padStart(3, '0')}`;
  const t0 = Date.now();
  try {
    const actual = await fn();
    results.push({ id, area, service, name, expected, actual: actual || 'as expected', status: 'PASS', ms: Date.now() - t0 });
    console.log(`  \x1b[32mPASS\x1b[0m ${id} ${name}`);
  } catch (e) {
    results.push({ id, area, service, name, expected, actual: e.message, status: 'FAIL', ms: Date.now() - t0 });
    console.log(`  \x1b[31mFAIL\x1b[0m ${id} ${name}\n       ${e.message}`);
  }
}

// ---------- API helper ----------
async function api(p, token, { method = 'GET', body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + '/api' + p, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  let data = null;
  try { data = await r.json(); } catch { /* no JSON */ }
  return { status: r.status, data };
}
const iso = (minutesFromNow) => new Date(Date.now() + minutesFromNow * 60000).toISOString();
const file = (name, text) => new Blob([text], { type: 'text/plain' });

const u = {};       // accounts made by this run: { token, user }
const ids = {};     // things made by this run
const register = async (key, role, name) => {
  const r = await api('/auth/register', null, { method: 'POST', body: { role, username: `${name}_${RUN}`, userId: `${key}${RUN}`, password: 'secret1', confirmPassword: 'secret1' } });
  eq(r.status, 201, `register ${name}`);
  u[key] = r.data;
  return r;
};
const notified = (key, type, text) => eventually(async () => {
  const r = await api('/notifications', u[key].token);
  return r.data.items.find((n) => n.type === type && (!text || n.title.includes(text)));
}, `notification ${type} for ${key}`);

// ======================================================================
console.log(`\nOLMS API tests against ${BASE} (run ${RUN})\n`);

console.log('Health');
for (const [svc, p] of [['auth', 'auth'], ['course', 'courses'], ['assignment', 'assignments'], ['notification', 'notifications'], ['quiz', 'quizzes'],
  ['audit', 'audit'], ['attendance', 'attendance'], ['message', 'messages'], ['forum', 'forum']]) {
  await test('Health', `${svc}-service`, `${svc}-service is up with its database and RabbitMQ`, '200, db and mq connected', async () => {
    const r = await api(`/${p}/health`);
    eq(r.status, 200, 'status');
    expect(r.data.db && r.data.mq.connected, 'database or RabbitMQ not connected');
    return `200, up ${r.data.uptimeSec}s`;
  });
}

console.log('Accounts');
await test('Accounts', 'auth-service', 'Register a teacher and three students', '201 for each', async () => {
  await register('T', 'teacher', 'Teacher'); await register('A', 'student', 'Anna'); await register('B', 'student', 'Ben'); await register('C', 'student', 'Cai');
  return '4 accounts created';
});
await test('Accounts', 'auth-service', 'Register with a user ID that already exists', '409', async () => {
  const r = await api('/auth/register', null, { method: 'POST', body: { role: 'student', username: `Other_${RUN}`, userId: `A${RUN}`, password: 'secret1', confirmPassword: 'secret1' } });
  eq(r.status, 409, 'status');
});
await test('Accounts', 'auth-service', 'Register with a 3-character password', '400', async () => {
  const r = await api('/auth/register', null, { method: 'POST', body: { role: 'student', username: `Short_${RUN}`, userId: `S${RUN}`, password: 'abc', confirmPassword: 'abc' } });
  eq(r.status, 400, 'status');
});
await test('Accounts', 'auth-service', 'Log in with a wrong password', '401', async () => {
  eq((await api('/auth/login', null, { method: 'POST', body: { username: `Anna_${RUN}`, password: 'wrong!!' } })).status, 401, 'status');
});
await test('Accounts', 'gateway + all services', 'Call a protected API without logging in', '401', async () => {
  eq((await api('/courses/mine')).status, 401, 'status');
});
await test('Accounts', 'course-service', 'A student calls a teacher-only API', '403', async () => {
  eq((await api('/courses/mine', u.A.token)).status, 403, 'status');
});
await test('Accounts', 'auth-service', 'Change my password (wrong current password, then correct)', '400, then 200 and the new password works', async () => {
  eq((await api('/auth/me/password', u.C.token, { method: 'PUT', body: { currentPassword: 'nope123', newPassword: 'newpass1', confirmPassword: 'newpass1' } })).status, 400, 'wrong current');
  eq((await api('/auth/me/password', u.C.token, { method: 'PUT', body: { currentPassword: 'secret1', newPassword: 'newpass1', confirmPassword: 'newpass1' } })).status, 200, 'change');
  eq((await api('/auth/login', null, { method: 'POST', body: { username: `Cai_${RUN}`, password: 'newpass1' } })).status, 200, 'login with new');
});
await test('Accounts', 'auth-service -> all services', 'Change my name; other services get it through user.updated', 'name changed everywhere', async () => {
  const r = await api('/auth/me', u.B.token, { method: 'PUT', body: { username: `Benny_${RUN}` } });
  eq(r.status, 200, 'status');
  u.B.user = r.data.user;
  return 'checked later in the class roster';
});

console.log('Classes');
await test('Classes', 'course-service', 'Teacher creates a class with 3 seats', '201', async () => {
  const r = await api('/courses', u.T.token, { method: 'POST', body: { code: `T-${RUN}`, name: 'Test Class', credits: 3, seats: 3 } });
  eq(r.status, 201, 'status');
  ids.course = r.data.id;
});
await test('Classes', 'course-service', 'Create a class with an ID that already exists', '409', async () => {
  eq((await api('/courses', u.T.token, { method: 'POST', body: { code: `T-${RUN}`, name: 'Again', credits: 3, seats: 3 } })).status, 409, 'status');
});
await test('Classes', 'course-service', 'Students A and B enroll', '201 for each', async () => {
  for (const k of ['A', 'B']) eq((await api(`/courses/${ids.course}/enroll`, u[k].token, { method: 'POST' })).status, 201, `enroll ${k}`);
});
await test('Classes', 'course-service', 'Enroll twice in the same class', '409', async () => {
  eq((await api(`/courses/${ids.course}/enroll`, u.A.token, { method: 'POST' })).status, 409, 'status');
});
await test('Classes', 'course-service -> notification-service', 'Teacher is notified when a student enrolls', 'enrollment.created notification', async () => {
  await notified('T', 'enrollment.created');
});
await test('Classes', 'course-service', 'Import students from a CSV list (one new, one already in, one unknown)', 'added 1, already 1, not found 1', async () => {
  const r = await api(`/courses/${ids.course}/import`, u.T.token, { method: 'POST', body: { userIds: [`C${RUN}`, `A${RUN}`, `NOBODY${RUN}`] } });
  eq(r.status, 200, 'status');
  eq(r.data.added.length, 1, 'added'); eq(r.data.already.length, 1, 'already'); eq(r.data.notFound.length, 1, 'not found');
});
await test('Classes', 'course-service', 'The class is full (3/3): a fourth student cannot enroll', '400', async () => {
  await register('D', 'student', 'Dao');
  eq((await api(`/courses/${ids.course}/enroll`, u.D.token, { method: 'POST' })).status, 400, 'status');
});
await test('Classes', 'auth-service -> course-service', 'The roster shows the new name of student B', `Benny_${RUN}`, async () => {
  await eventually(async () => (await api(`/courses/${ids.course}/summary`, u.T.token)).data.students.some((s) => s.username === `Benny_${RUN}`), 'new name in roster');
});

console.log('Modules and groups');
await test('Modules', 'course-service', 'Create two weeks/modules', '201', async () => {
  ids.m1 = (await api(`/courses/${ids.course}/modules`, u.T.token, { method: 'POST', body: { title: 'Week 1' } })).data.id;
  ids.m2 = (await api(`/courses/${ids.course}/modules`, u.T.token, { method: 'POST', body: { title: 'Week 2' } })).data.id;
  expect(ids.m1 && ids.m2, 'module ids');
});
await test('Groups', 'assignment-service', 'Make a group with A and B', '201', async () => {
  eq((await api(`/assignments/groups/${ids.course}`, u.T.token, { method: 'POST', body: { name: 'Team 1', studentIds: [u.A.user.id, u.B.user.id] } })).status, 201, 'status');
});
await test('Groups', 'assignment-service', 'Put A into a second group', '400 (one group per student)', async () => {
  eq((await api(`/assignments/groups/${ids.course}`, u.T.token, { method: 'POST', body: { name: 'Team 2', studentIds: [u.A.user.id] } })).status, 400, 'status');
});

console.log('Assignments');
await test('Assignments', 'assignment-service', 'Create an open assignment in Week 1', '201', async () => {
  const r = await api('/assignments', u.T.token, { method: 'POST', body: { courseId: ids.course, title: 'Lab A', startDate: iso(-5), dueDate: iso(60 * 24), maxScore: 10, moduleId: ids.m1 } });
  eq(r.status, 201, 'status'); ids.a1 = r.data.id;
});
await test('Assignments', 'assignment-service -> notification-service', 'Students are notified about the new assignment', 'assignment.created notification', async () => {
  await notified('A', 'assignment.created', 'Lab A');
});
await test('Assignments', 'assignment-service', 'Submit two files, then submit again (version history)', 'version 1 with 2 files, then version 2', async () => {
  const f1 = new FormData(); f1.append('files', file('a.txt', 'a'), 'a.txt'); f1.append('files', file('b.txt', 'b'), 'b.txt');
  eq((await api(`/submissions/${ids.a1}`, u.C.token, { method: 'POST', form: f1 })).data.version, 1, 'first version');
  const f2 = new FormData(); f2.append('files', file('c.txt', 'c'), 'c.txt');
  eq((await api(`/submissions/${ids.a1}`, u.C.token, { method: 'POST', form: f2 })).data.version, 2, 'second version');
  const h = await api(`/submissions/${ids.a1}/history`, u.C.token);
  eq(h.data.length, 2, 'versions'); eq(h.data[1].files.length, 2, 'files in v1');
});
await test('Assignments', 'gateway', 'Download a submitted file', '200 and the same text', async () => {
  const h = await api(`/submissions/${ids.a1}/history`, u.C.token);
  const r = await fetch(BASE + h.data[0].files[0].url);
  eq(r.status, 200, 'status'); eq(await r.text(), 'c', 'content');
});
await test('Assignments', 'assignment-service', 'Score above the maximum', '400', async () => {
  eq((await api(`/submissions/assignment/${ids.a1}/scores`, u.T.token, { method: 'PUT', body: { scores: [{ studentId: u.C.user.id, score: 11 }] } })).status, 400, 'status');
});
await test('Assignments', 'assignment-service -> notification-service', 'Score with feedback; the student is notified and sees both', 'score 8, feedback, submission.scored', async () => {
  eq((await api(`/submissions/assignment/${ids.a1}/scores`, u.T.token, { method: 'PUT', body: { scores: [{ studentId: u.C.user.id, score: 8, feedback: 'Good' }] } })).status, 200, 'status');
  const a = (await api(`/assignments/mine/${ids.course}`, u.C.token)).data.assignments.find((x) => x.id === ids.a1);
  eq(a.score, 8, 'score'); eq(a.feedback, 'Good', 'feedback');
  await notified('C', 'submission.scored');
});
await test('Assignments', 'assignment-service -> notification-service', 'Teacher moves the deadline; students are told', 'assignment.updated notification', async () => {
  eq((await api(`/assignments/${ids.a1}`, u.T.token, { method: 'PUT', body: { dueDate: iso(60 * 48) } })).status, 200, 'status');
  await notified('A', 'assignment.updated', 'Lab A');
});
await test('Assignments', 'assignment-service', 'Lower the max score below a score already given', '400', async () => {
  eq((await api(`/assignments/${ids.a1}`, u.T.token, { method: 'PUT', body: { maxScore: 5 } })).status, 400, 'status');
});
await test('Assignments', 'assignment-service', 'Late work: submit after the deadline when 1 late day is allowed', '201 and marked late', async () => {
  const r = await api('/assignments', u.T.token, { method: 'POST', body: { courseId: ids.course, title: 'Late lab', startDate: iso(-120), dueDate: iso(-5), maxScore: 10, lateDays: 1 } });
  const f = new FormData(); f.append('files', file('l.txt', 'l'), 'l.txt');
  const s = await api(`/submissions/${r.data.id}`, u.A.token, { method: 'POST', form: f });
  eq(s.status, 201, 'status'); eq(s.data.isLate, true, 'late flag');
});
await test('Assignments', 'assignment-service', 'Submit after the deadline when late work is not allowed', '400', async () => {
  const r = await api('/assignments', u.T.token, { method: 'POST', body: { courseId: ids.course, title: 'Closed lab', startDate: iso(-120), dueDate: iso(-5), maxScore: 10 } });
  ids.closed = r.data.id;
  const f = new FormData(); f.append('files', file('x.txt', 'x'), 'x.txt');
  eq((await api(`/submissions/${r.data.id}`, u.A.token, { method: 'POST', form: f })).status, 400, 'status');
});
await test('Assignments', 'assignment-service', 'Group assignment: A submits, B (same group) has it too', 'B sees the file', async () => {
  const r = await api('/assignments', u.T.token, { method: 'POST', body: { courseId: ids.course, title: 'Group work', startDate: iso(-5), dueDate: iso(600), maxScore: 20, isGroup: true } });
  const f = new FormData(); f.append('files', file('g.txt', 'g'), 'g.txt');
  const s = await api(`/submissions/${r.data.id}`, u.A.token, { method: 'POST', form: f });
  eq(s.data.members, 2, 'members');
  const b = (await api(`/assignments/mine/${ids.course}`, u.B.token)).data.assignments.find((x) => x.id === r.data.id);
  eq(b.submitted, true, 'B submitted');
});
await test('Assignments', 'assignment-service', 'Delete an assignment', '200, then it is gone', async () => {
  eq((await api(`/assignments/${ids.closed}`, u.T.token, { method: 'DELETE' })).status, 200, 'status');
  const list = (await api(`/assignments/course/${ids.course}/summary`, u.T.token)).data.assignments;
  expect(!list.some((a) => a.id === ids.closed), 'still listed');
});

console.log('Quizzes');
await test('Quizzes', 'quiz-service', 'Create a quiz with all five question types', '201', async () => {
  const r = await api('/quizzes', u.T.token, { method: 'POST', body: { courseId: ids.course, title: 'Types', moduleId: ids.m2, startDate: iso(-5), dueDate: iso(600), questions: [
    { type: 'single', text: 'Pick B', options: ['A', 'B'], correctIndex: 1, points: 1 },
    { type: 'truefalse', text: 'True?', correctIndex: 0, points: 1 },
    { type: 'multiple', text: 'A and C', options: ['A', 'B', 'C'], correct: [0, 2], points: 2 },
    { type: 'fill', text: 'Docker ____', accepted: ['Compose'], points: 1 },
    { type: 'short', text: 'Explain', points: 3 }] } });
  eq(r.status, 201, 'status'); ids.q1 = r.data.id;
});
await test('Quizzes', 'quiz-service', 'Questions sent to the student do not contain the answers', 'no correct/accepted fields', async () => {
  const r = await api(`/quizzes/${ids.q1}/take`, u.A.token);
  eq(r.status, 200, 'status');
  expect(r.data.questions.every((q) => q.correctIndex === undefined && q.accepted === undefined && q.correctChoices === undefined), 'answers leaked');
});
await test('Quizzes', 'quiz-service', 'Automatic grading (fill-in ignores case and spaces)', 'score 5 of 8, waiting for the teacher', async () => {
  const r = await api(`/quizzes/${ids.q1}/attempt`, u.A.token, { method: 'POST', body: { answers: [1, 0, [2, 0], '  COMPOSE ', 'because'] } });
  eq(r.status, 201, 'status'); eq(r.data.score, 5, 'score'); eq(r.data.maxScore, 8, 'max'); eq(r.data.needsGrading, true, 'needs grading');
});
await test('Quizzes', 'quiz-service', 'Take the same quiz twice', '409', async () => {
  eq((await api(`/quizzes/${ids.q1}/attempt`, u.A.token, { method: 'POST', body: { answers: [] } })).status, 409, 'status');
});
await test('Quizzes', 'quiz-service -> notification-service', 'Teacher gives 1.5 points to the short answer; the student is notified', 'score 6.5, quiz.graded', async () => {
  const r = await api(`/quizzes/${ids.q1}/attempts/${u.A.user.id}/manual`, u.T.token, { method: 'PUT', body: { scores: { 4: 1.5 } } });
  eq(r.data.score, 6.5, 'score');
  eq((await api(`/quizzes/${ids.q1}/review`, u.A.token)).data.score, 6.5, 'review score');
  await notified('A', 'quiz.graded');
});
await test('Quizzes', 'quiz-service', 'Questions cannot be changed after a student answered', '400, but the title can change', async () => {
  eq((await api(`/quizzes/${ids.q1}`, u.T.token, { method: 'PUT', body: { questions: [{ type: 'truefalse', text: 'x', correctIndex: 0 }] } })).status, 400, 'questions');
  eq((await api(`/quizzes/${ids.q1}`, u.T.token, { method: 'PUT', body: { title: 'Types (renamed)' } })).status, 200, 'title');
});
await test('Quizzes', 'quiz-service', 'Question bank: each student gets 2 random questions of 4, always the same for the same student', '2 questions, stable order', async () => {
  const r = await api('/quizzes', u.T.token, { method: 'POST', body: { courseId: ids.course, title: 'Bank', startDate: iso(-5), dueDate: iso(600), shuffle: true, pickCount: 2,
    questions: [1, 2, 3, 4].map((n) => ({ type: 'single', text: `Q${n}`, options: ['x', 'y', 'z'], correctIndex: 0, points: 1 })) } });
  const a1 = await api(`/quizzes/${r.data.id}/take`, u.B.token), a2 = await api(`/quizzes/${r.data.id}/take`, u.B.token);
  eq(a1.data.questions.length, 2, 'questions');
  eq(JSON.stringify(a1.data.questions.map((q) => q.index)), JSON.stringify(a2.data.questions.map((q) => q.index)), 'same order');
  const answers = Object.fromEntries(a1.data.questions.map((q) => [q.index, 0]));
  const s = await api(`/quizzes/${r.data.id}/attempt`, u.B.token, { method: 'POST', body: { answers } });
  eq(s.data.score, 2, 'score'); eq(s.data.maxScore, 2, 'max');
});
await test('Quizzes', 'quiz-service', 'Timed quiz: opening it starts a 1-minute clock', 'deadline about 60 s away', async () => {
  const r = await api('/quizzes', u.T.token, { method: 'POST', body: { courseId: ids.course, title: 'Timed', startDate: iso(-5), dueDate: iso(600), timeLimit: 1,
    questions: [{ type: 'truefalse', text: 'ok?', correctIndex: 0, points: 1 }] } });
  const t = await api(`/quizzes/${r.data.id}/take`, u.C.token);
  const left = (new Date(t.data.deadline) - Date.now()) / 1000;
  expect(left > 50 && left <= 61, `deadline is ${Math.round(left)} s away`);
  return `${Math.round(left)} s`;
});

console.log('Attendance');
await test('Attendance', 'attendance-service', 'Teacher opens a check-in; wrong code, right code, twice', '400, 201, 409', async () => {
  const s = await api('/attendance/sessions', u.T.token, { method: 'POST', body: { courseId: ids.course, minutes: 5, title: 'Lecture' } });
  eq(s.status, 201, 'open');
  const wrong = s.data.code === '000000' ? '111111' : '000000';
  eq((await api('/attendance/check-in', u.A.token, { method: 'POST', body: { courseId: ids.course, code: wrong } })).status, 400, 'wrong code');
  eq((await api('/attendance/check-in', u.A.token, { method: 'POST', body: { courseId: ids.course, code: s.data.code } })).status, 201, 'right code');
  eq((await api('/attendance/check-in', u.A.token, { method: 'POST', body: { courseId: ids.course, code: s.data.code } })).status, 409, 'twice');
  await api(`/attendance/sessions/${s.data.id}/close`, u.T.token, { method: 'POST' });
});

console.log('Forum and messages');
await test('Forum', 'forum-service -> notification-service', 'A asks a question, the teacher replies, A is notified', 'forum.replied notification', async () => {
  const t = await api(`/forum/course/${ids.course}`, u.A.token, { method: 'POST', body: { title: 'How do I start?', body: 'Help please' } });
  eq(t.status, 201, 'thread');
  eq((await api(`/forum/threads/${t.data.id}/replies`, u.T.token, { method: 'POST', body: { body: 'Read Week 1' } })).status, 201, 'reply');
  eq((await api(`/forum/threads/${t.data.id}/pin`, u.A.token, { method: 'PUT', body: { pinned: true } })).status, 403, 'student cannot pin');
  await notified('A', 'forum.replied');
});
await test('Messages', 'message-service', 'Student writes to the teacher; unread count; reading clears it', 'unread 1 then 0', async () => {
  eq((await api(`/messages/with/${u.T.user.id}`, u.A.token, { method: 'POST', body: { body: 'Hello teacher' } })).status, 201, 'send');
  eq((await api('/messages/unread', u.T.token)).data.count, 1, 'unread');
  await api(`/messages/with/${u.A.user.id}`, u.T.token);
  eq((await api('/messages/unread', u.T.token)).data.count, 0, 'after reading');
});
await test('Messages', 'message-service', 'Write to someone who shares no class', '403', async () => {
  eq((await api(`/messages/with/${u.D.user.id}`, u.A.token, { method: 'POST', body: { body: 'hi' } })).status, 403, 'status');
});

console.log('Materials');
await test('Materials', 'course-service -> notification-service', 'Teacher shares a link as course material; a bad address is refused', '400 for a bad address, 201 for a link, students see it', async () => {
  eq((await api(`/courses/${ids.course}/materials/link`, u.T.token, { method: 'POST', body: { title: 'Bad', url: 'javascript:alert(1)' } })).status, 400, 'bad address status');
  const r = await api(`/courses/${ids.course}/materials/link`, u.T.token, { method: 'POST', body: { title: 'Docker tutorial', url: 'https://docs.docker.com/compose/' } });
  eq(r.status, 201, 'status');
  const list = (await api(`/courses/${ids.course}/materials`, u.A.token)).data;
  const m = list.find((x) => x.id === r.data.id);
  expect(m && m.kind === 'link' && m.fileUrl === 'https://docs.docker.com/compose/' && m.fileName === 'docs.docker.com', `material: ${JSON.stringify(m)}`);
  await notified('A', 'material.uploaded', 'Docker tutorial');
  eq((await api(`/courses/${ids.course}/materials/${m.id}`, u.T.token, { method: 'DELETE' })).status, 200, 'delete status');
  return 'link shared, shown as docs.docker.com, deleted';
});

console.log('Search, copy, remove');
await test('Search', '4 services', 'Search finds the assignment, the quiz and the forum thread', 'results from 3 services', async () => {
  const [a, q, f] = await Promise.all([api('/assignments/search?q=Lab%20A', u.A.token), api('/quizzes/search?q=Types', u.A.token), api('/forum/search?q=start', u.A.token)]);
  expect(a.data.length >= 1 && q.data.length >= 1 && f.data.length >= 1, `found ${a.data.length}/${q.data.length}/${f.data.length}`);
});
await test('Copy class', 'course-service -> assignment-service, quiz-service', 'Copy the class; assignments and quizzes arrive through course.copied', 'same number of assignments and quizzes', async () => {
  const r = await api(`/courses/${ids.course}/copy`, u.T.token, { method: 'POST', body: { code: `T-${RUN}-B`, shiftDays: 7 } });
  eq(r.status, 201, 'copy');
  const want = (await api(`/assignments/course/${ids.course}/summary`, u.T.token)).data.assignments.length;
  const wantQ = (await api(`/quizzes/course/${ids.course}`, u.T.token)).data.length;
  await eventually(async () => (await api(`/assignments/course/${r.data.id}/summary`, u.T.token)).data.assignments.length === want, 'assignments copied');
  await eventually(async () => (await api(`/quizzes/course/${r.data.id}`, u.T.token)).data.length === wantQ, 'quizzes copied');
  return `${want} assignments, ${wantQ} quizzes`;
});
await test('Modules', 'course-service -> quiz-service', 'Delete Week 2; its quiz leaves the module (module.deleted)', 'quiz moduleId becomes null', async () => {
  eq((await api(`/courses/${ids.course}/modules/${ids.m2}`, u.T.token, { method: 'DELETE' })).status, 200, 'delete');
  await eventually(async () => (await api(`/quizzes/course/${ids.course}`, u.T.token)).data.find((q) => q.id === ids.q1).moduleId === null, 'module cleared');
});
await test('Classes', 'course-service -> all services', 'Teacher removes student C; C loses access and is notified', '403 for C, notification', async () => {
  eq((await api(`/courses/${ids.course}/students/${u.C.user.id}`, u.T.token, { method: 'DELETE' })).status, 200, 'remove');
  await eventually(async () => (await api(`/assignments/mine/${ids.course}`, u.C.token)).status === 403, 'access removed');
  await notified('C', 'enrollment.dropped', 'removed');
});

console.log('Admin and monitoring');
await test('Admin', 'auth-service', 'Admin disables a student, who then cannot log in', '403, then works again after enabling', async () => {
  const admin = (await api('/auth/login', null, { method: 'POST', body: { username: 'Admin', password: 'admin1234' } })).data.token;
  expect(admin, 'admin login (sample account Admin / admin1234)');
  u.admin = { token: admin };
  eq((await api(`/auth/users/${u.D.user.id}/status`, admin, { method: 'PUT', body: { active: false } })).status, 200, 'disable');
  eq((await api('/auth/login', null, { method: 'POST', body: { username: `Dao_${RUN}`, password: 'secret1' } })).status, 403, 'login');
  await api(`/auth/users/${u.D.user.id}/status`, admin, { method: 'PUT', body: { active: true } });
});
// ---------- NEW in 1.1: academic alerts (G-02), paid enrollment (FR-05), issue reports (MR-03), report templates (MR-01) ----------
await test('Alerts', 'attendance-service -> notification-service', 'Student who missed a closed check-in gets a reminder', 'absence listed + attendance.closed notification', async () => {
  const r = await api('/attendance/mine/absences', u.B.token);
  eq(r.status, 200, 'status');
  const mine = r.data.find((x) => x.courseId === ids.course);
  expect(mine && mine.missed >= 1, `missed check-in for the test class: ${JSON.stringify(r.data)}`);
  await notified('B', 'attendance.closed');
  return `missed ${mine.missed} of ${mine.sessions}, rate ${mine.rate}%`;
});
await test('Alerts', 'course-service', 'GPA below 2.00 is reported for the warning', 'transcript GPA 1.00 after a D', async () => {
  const c = await api('/courses', u.T.token, { method: 'POST', body: { code: `G-${RUN}`, name: 'GPA class', credits: 3, seats: 5 } });
  ids.gpa = c.data.id;
  eq((await api(`/courses/${ids.gpa}/enroll`, u.B.token, { method: 'POST' })).status, 201, 'enroll');
  eq((await api(`/courses/${ids.gpa}/grades/${u.B.user.id}`, u.T.token, { method: 'PUT', body: { grade: 'D' } })).status, 200, 'grade');
  eq((await api(`/courses/${ids.gpa}/end`, u.T.token, { method: 'POST' })).status, 200, 'end class');
  const t = await api('/courses/transcript', u.B.token);
  eq(t.data.gpa, 1, 'GPA');
  return `GPA ${t.data.gpa} (< 2.00 → warning)`;
});
await test('Payments', 'course-service', 'Paid class: Enroll is refused until a payment proof is approved', '402', async () => {
  const c = await api('/courses', u.T.token, { method: 'POST', body: { code: `P-${RUN}`, name: 'Paid class', credits: 3, seats: 5, fee: 500 } });
  eq(c.status, 201, 'create paid class'); ids.paid = c.data.id;
  const r = await api(`/courses/${ids.paid}/enroll`, u.B.token, { method: 'POST' });
  eq(r.status, 402, 'enroll without proof');
  return `${r.status}: ${r.data.message}`;
});
await test('Payments', 'course-service', 'Payment proof must be an image or PDF', '400 for a .txt file', async () => {
  const f = new FormData(); f.append('file', file('x.txt', 'not a slip'), 'x.txt');
  const r = await api(`/courses/${ids.paid}/payment`, u.B.token, { method: 'POST', form: f });
  eq(r.status, 400, 'status');
  return r.data.message;
});
await test('Payments', 'course-service -> notification-service', 'Student sends a proof, admin approves, student is enrolled and notified', '201, pending, 409 twice, 200, enrolled', async () => {
  const f = new FormData(); f.append('file', new Blob(['%PDF-1.4 slip'], { type: 'application/pdf' }), 'slip.pdf');
  eq((await api(`/courses/${ids.paid}/payment`, u.B.token, { method: 'POST', form: f })).status, 201, 'send proof');
  const f2 = new FormData(); f2.append('file', new Blob(['%PDF-1.4 slip'], { type: 'application/pdf' }), 'slip.pdf');
  eq((await api(`/courses/${ids.paid}/payment`, u.B.token, { method: 'POST', form: f2 })).status, 409, 'second proof while pending');
  eq((await api('/courses/payments', u.B.token)).status, 403, 'student cannot list proofs');
  const list = await api('/courses/payments', u.admin.token);
  const p = list.data.find((x) => x.courseId === ids.paid && x.studentId === u.B.user.id);
  expect(p && p.status === 'pending' && p.amount === 500, 'pending proof of 500 THB in the admin list');
  eq((await api(`/courses/payments/${p.id}/reject`, u.admin.token, { method: 'POST', body: {} })).status, 400, 'reject needs a reason');
  eq((await api(`/courses/payments/${p.id}/approve`, u.admin.token, { method: 'POST' })).status, 200, 'approve');
  const mine = (await api('/courses', u.B.token)).data.find((c) => c.id === ids.paid);
  expect(mine.isEnrolled, 'student is enrolled after approval');
  await notified('B', 'payment.approved');
  return 'pending → approved → enrolled, notified';
});
await test('Support', 'audit-service', 'Report issue: any user can send, only the admin can read and resolve', '201, 403, listed, 200', async () => {
  const r = await api('/audit/issues', u.B.token, { method: 'POST', body: { description: `Upload button does nothing ${RUN}`, page: 'course', browser: 'test-runner', lastError: 'POST /api/x → 500' } });
  eq(r.status, 201, 'send');
  eq((await api('/audit/issues', u.B.token)).status, 403, 'student cannot read issues');
  const i = (await api('/audit/issues', u.admin.token)).data.find((x) => x.description.includes(RUN));
  expect(i && i.status === 'open' && i.lastError.includes('500'), 'issue with context in the admin list');
  eq((await api(`/audit/issues/${i.id}/resolve`, u.admin.token, { method: 'PUT' })).status, 200, 'resolve');
  return 'sent → listed with page, browser, last error → resolved';
});
await test('Reports', 'audit-service', 'Admin saves, lists and deletes a report template', '400 without columns, 201, listed, 200', async () => {
  eq((await api('/audit/reports', u.admin.token, { method: 'POST', body: { name: 'x', source: 'users', config: { columns: [] } } })).status, 400, 'no columns');
  eq((await api('/audit/reports', u.T.token, { method: 'POST', body: { name: 'x', source: 'users', config: { columns: ['username'] } } })).status, 403, 'teacher');
  const r = await api('/audit/reports', u.admin.token, { method: 'POST', body: { name: `Disabled students ${RUN}`, source: 'users', config: { columns: ['username', 'userId', 'active'], filter: { col: 'active', text: 'no' } } } });
  eq(r.status, 201, 'save');
  expect((await api('/audit/reports', u.admin.token)).data.some((t) => t.id === r.data.id), 'listed');
  eq((await api(`/audit/reports/${r.data.id}`, u.admin.token, { method: 'DELETE' })).status, 200, 'delete');
  return 'template saved, listed, deleted';
});

await test('Monitoring', 'audit-service', 'System status: all 9 services up, no failed events', '9 up, 0 failed', async () => {
  const r = await api('/audit/system', u.admin.token);
  const down = r.data.services.filter((s) => !s.up).map((s) => s.name);
  const failed = r.data.services.reduce((t, s) => t + (s.failed || 0), 0);
  expect(r.data.services.length === 9 && down.length === 0, `down: ${down.join(', ') || 'none'} of ${r.data.services.length}`);
  eq(failed, 0, 'failed events');
  return `${r.data.services.length} up, ${r.data.rabbitmq.queues.length} queues`;
});
await test('Monitoring', 'audit-service', 'Every event of this run is in the event log', 'events logged', async () => {
  const r = await api('/audit/events?limit=500', u.admin.token);
  const types = new Set(r.data.items.map((e) => e.type));
  for (const t of ['user.registered', 'course.created', 'course.copied', 'enrollment.created', 'assignment.created', 'submission.created', 'quiz.submitted', 'forum.replied', 'message.sent', 'attendance.opened', 'attendance.closed', 'payment.submitted', 'payment.approved']) {
    expect(types.has(t), `${t} missing from the event log`);
  }
  return `${r.data.items.length} recent events, ${types.size} types`;
});

// ---------- report ----------
const pass = results.filter((r) => r.status === 'PASS').length;
const fail = results.length - pass;
const when = new Date();
const areas = [...new Set(results.map((r) => r.area))];
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const md = [
  '# OLMS Automated API Test Report', '',
  `- Date: ${when.toISOString().replace('T', ' ').slice(0, 19)} UTC`,
  `- Target: ${BASE} (API gateway)`, `- Run id: ${RUN}`,
  `- Result: **${pass} passed, ${fail} failed, ${results.length} total** (${Math.round((pass / results.length) * 100)}%)`,
  `- Time: ${(results.reduce((t, r) => t + r.ms, 0) / 1000).toFixed(1)} s`, '',
  '## Summary by area', '', '| Area | Passed | Failed |', '|---|---|---|',
  ...areas.map((a) => `| ${a} | ${results.filter((r) => r.area === a && r.status === 'PASS').length} | ${results.filter((r) => r.area === a && r.status === 'FAIL').length} |`), '',
  '## Test cases', '', '| ID | Area | Service | Test | Expected | Actual | Result | ms |', '|---|---|---|---|---|---|---|---|',
  ...results.map((r) => `| ${r.id} | ${r.area} | ${esc(r.service)} | ${esc(r.name)} | ${esc(r.expected)} | ${esc(r.actual)} | ${r.status === 'PASS' ? '✅ PASS' : '❌ FAIL'} | ${r.ms} |`), ''
].join('\n');
const out = path.join(HERE, 'report');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'test-report.md'), md);
fs.writeFileSync(path.join(out, 'test-report.json'), JSON.stringify({ date: when, base: BASE, run: RUN, pass, fail, total: results.length, results }, null, 2));
console.log(`\n${pass} passed, ${fail} failed, ${results.length} total. Report: tests/report/test-report.md\n`);
process.exit(fail ? 1 : 0);
