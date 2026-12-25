// Fault-isolation check: run with PHASE=down while forum-service is stopped, then PHASE=up after it is started again.
// Shows that (1) the other services keep working when one service is down, and
// (2) events published while it was down wait in its RabbitMQ queue and are processed when it comes back.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const PHASE = process.env.PHASE || 'down';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(HERE, 'report', 'resilience-state.json');
const OUT = path.join(HERE, 'report', 'resilience-report.md');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
let failed = 0;

async function api(p, token, { method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  try {
    const r = await fetch(BASE + '/api' + p, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    let data = null;
    try { data = await r.json(); } catch { /* no JSON */ }
    return { status: r.status, data };
  } catch (e) {
    return { status: 0, data: null, error: e.message };
  }
}
async function check(name, fn) {
  try {
    const got = await fn();
    lines.push(`| PASS | ${name} | ${got} |`);
    console.log(`  \x1b[32mPASS\x1b[0m ${name} — ${got}`);
  } catch (e) {
    failed++;
    lines.push(`| FAIL | ${name} | ${e.message} |`);
    console.log(`  \x1b[31mFAIL\x1b[0m ${name}\n       ${e.message}`);
  }
}
const must = (c, m) => { if (!c) throw new Error(m); };
const login = async (username, password) => (await api('/auth/login', null, { method: 'POST', body: { username, password } })).data?.token;

if (PHASE === 'down') {
  console.log('\nforum-service is STOPPED. The rest of the system should keep working.\n');
  const RUN = Date.now().toString(36).slice(-5);
  const reg = async (role, name) => (await api('/auth/register', null, { method: 'POST', body: { role, username: `${name}_${RUN}`, userId: `R${role[0].toUpperCase()}${RUN}`, password: 'secret1', confirmPassword: 'secret1' } })).data;
  const T = await reg('teacher', 'Rteacher');
  const S = await reg('student', 'Rstudent');
  const state = { RUN, T, S };

  await check('forum-service does not answer (it is stopped)', async () => {
    const r = await api('/forum/health');
    must(r.status !== 200, `expected an error, got ${r.status}`);
    return `gateway answers ${r.status || 'no response'}`;
  });
  await check('auth-service still works: register and log in', async () => {
    must(T?.token && S?.token, 'register failed');
    return 'new teacher and student registered';
  });
  await check('course-service still works: create a class, student enrolls', async () => {
    const c = await api('/courses', T.token, { method: 'POST', body: { code: `R-${RUN}`, name: 'Resilience Class', credits: 3, seats: 10 } });
    must(c.status === 201, `create class: ${c.status}`);
    state.courseId = c.data.id;
    const e = await api(`/courses/${state.courseId}/enroll`, S.token, { method: 'POST' });
    must(e.status === 201, `enroll: ${e.status}`);
    return `class ${c.data.id} created, student enrolled (enrollment.created published)`;
  });
  await check('assignment-service still works and got the enrollment event', async () => {
    let a;
    for (let i = 0; i < 20; i++) { // course.created reaches assignment-service a moment later
      a = await api('/assignments', T.token, { method: 'POST', body: { courseId: state.courseId, title: 'Still works', startDate: new Date(Date.now() - 60000).toISOString(), dueDate: new Date(Date.now() + 86400000).toISOString(), maxScore: 10 } });
      if (a.status === 201) break;
      await sleep(400);
    }
    must(a.status === 201, `create assignment: ${a.status} ${JSON.stringify(a.data)}`);
    return 'assignment created';
  });
  await check('notification-service still works: teacher was told about the new student', async () => {
    for (let i = 0; i < 20; i++) {
      const n = await api('/notifications', T.token);
      if (n.data?.items?.length) return `${n.data.items.length} notification(s)`;
      await sleep(400);
    }
    throw new Error('no notification');
  });
  await check('Search still answers from the other services', async () => {
    const r = await api('/courses/search?q=Resilience', S.token);
    must(r.status === 200 && r.data.some((x) => x.type === 'course'), `course search: ${r.status}`);
    const f = await api('/forum/search?q=Resilience', S.token);
    must(f.status !== 200, 'forum search should fail');
    return 'course results found; forum part fails, page shows the rest';
  });
  const admin = await login('Admin', 'admin1234');
  state.admin = admin;
  await check('System status (audit-service) shows forum-service as down', async () => {
    const r = await api('/audit/system', admin);
    const down = r.data.services.filter((s) => !s.up).map((s) => s.name);
    must(down.length === 1 && down[0] === 'forum-service', `down: ${down.join(', ') || 'none'}`);
    return `${r.data.services.length - 1} up, down: forum-service`;
  });
  await check('RabbitMQ keeps the events for forum-service in its queue', async () => {
    await sleep(1500);
    const r = await api('/audit/system', admin);
    const q = r.data.rabbitmq.queues.find((x) => x.name === 'forum-service.events');
    must(q, 'queue forum-service.events not found');
    must(q.consumers === 0 && q.messages > 0, `forum-service.events: ${q.messages} waiting, ${q.consumers} consumers`);
    state.waiting = q.messages;
    return `forum-service.events: ${q.messages} message(s) waiting, 0 consumers`;
  });
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(state));
  fs.writeFileSync(OUT, `# Fault isolation test (forum-service stopped)\n\nRun ${new Date().toISOString()}\n\n## Phase 1: forum-service stopped\n\n| Result | Check | Actual |\n|---|---|---|\n${lines.join('\n')}\n`);
} else {
  console.log('\nforum-service is STARTED again. It should catch up from its RabbitMQ queue.\n');
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  await check('forum-service is back', async () => {
    for (let i = 0; i < 40; i++) {
      const r = await api('/forum/health');
      if (r.status === 200 && r.data?.mq?.connected) return 'healthy, RabbitMQ connected';
      await sleep(1000);
    }
    throw new Error('not healthy after 40s');
  });
  await check('It processed the waiting events: the student enrolled while it was down can post', async () => {
    for (let i = 0; i < 20; i++) {
      const r = await api(`/forum/course/${state.courseId}`, state.S.token, { method: 'POST', body: { title: 'Posted after restart', body: 'The enrollment arrived through the queue.' } });
      if (r.status === 201) return 'thread created (forum-service knows the class and the enrollment)';
      await sleep(500);
    }
    throw new Error('student still cannot post');
  });
  await check('The queue is empty again', async () => {
    // RabbitMQ's management statistics are refreshed every few seconds, so ask a few times
    let q;
    for (let i = 0; i < 20; i++) {
      const r = await api('/audit/system', state.admin);
      q = r.data.rabbitmq.queues.find((x) => x.name === 'forum-service.events');
      if (q && q.consumers >= 1 && q.messages === 0) break;
      await sleep(1000);
    }
    must(q.consumers >= 1 && q.messages === 0, `forum-service.events: ${q.messages} waiting, ${q.consumers} consumers`);
    return `0 waiting (had ${state.waiting}), ${q.consumers} consumer`;
  });
  await check('System status: all 9 services up again', async () => {
    const r = await api('/audit/system', state.admin);
    const down = r.data.services.filter((s) => !s.up).map((s) => s.name);
    must(down.length === 0, `down: ${down.join(', ')}`);
    return `${r.data.services.length} up`;
  });
  fs.appendFileSync(OUT, `\n## Phase 2: forum-service started again\n\n| Result | Check | Actual |\n|---|---|---|\n${lines.join('\n')}\n`);
}
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
