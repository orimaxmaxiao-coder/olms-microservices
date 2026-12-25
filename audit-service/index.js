// audit-service (NEW): the event log + system status for the administrator. Owns audit_db.
// Consumes: "#" = EVERY event on the olms.events exchange (one event, many subscribers)
// Publishes: nothing
// The status page also asks each service's /health endpoint and the RabbitMQ management API
// (read-only monitoring; no business data is read from other services).
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, query, one } from './common/db.js';
import { connectMq, subscribe } from './common/mq.js';
import { healthHandler } from './common/health.js';
import { requireAuth, requireRole, wrap, errorHandler } from './common/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

// services to check: name -> health URL inside the Docker network
const SERVICES = [
  ['auth-service', 'http://auth-service:4001/api/auth/health'],
  ['course-service', 'http://course-service:4002/api/courses/health'],
  ['assignment-service', 'http://assignment-service:4003/api/assignments/health'],
  ['notification-service', 'http://notification-service:4004/api/notifications/health'],
  ['quiz-service', 'http://quiz-service:4005/api/quizzes/health'],
  ['attendance-service', 'http://attendance-service:4007/api/attendance/health'],
  ['message-service', 'http://message-service:4008/api/messages/health'],
  ['forum-service', 'http://forum-service:4009/api/forum/health'],
  ['audit-service', `http://localhost:${process.env.PORT || 4006}/api/audit/health`]
];
const RABBIT_API = process.env.RABBITMQ_API || 'http://rabbitmq:15672/api';
const RABBIT_AUTH = 'Basic ' + Buffer.from(process.env.RABBITMQ_API_USER || 'guest:guest').toString('base64');

async function timedFetch(url, options = {}) {
  const t0 = Date.now();
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(3000) });
  const body = await r.json().catch(() => null);
  return { status: r.status, ms: Date.now() - t0, body };
}

app.get('/api/audit/health', healthHandler('audit-service'));
// NEW (SRS MR-03): any logged-in user can report a problem; the page sends its own context
app.post('/api/audit/issues', requireAuth, wrap(async (req, res) => {
  const description = String(req.body.description || '').trim();
  if (description.length < 5) return res.status(400).json({ message: 'Describe the problem in a few words' });
  const cut = (v, n) => String(v || '').slice(0, n);
  await query('INSERT INTO issues (user_id, username, role, page, browser, description, last_error) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    req.user.id, cut(req.user.username || req.body.username, 50), cut(req.user.role, 10), cut(req.body.page, 200),
    cut(req.body.browser, 300), cut(description, 4000), cut(req.body.lastError, 500) || null
  ]);
  res.status(201).json({ message: 'Thank you. The administrator has received your report.' });
}));

app.use('/api/audit', requireAuth, requireRole('admin'));

// every service's health + RabbitMQ queues
app.get('/api/audit/system', wrap(async (req, res) => {
  const services = await Promise.all(SERVICES.map(async ([name, url]) => {
    try {
      const { status, ms, body } = await timedFetch(url);
      return {
        name, up: status === 200 && Boolean(body?.ok), ms, db: Boolean(body?.db), mqConnected: Boolean(body?.mq?.connected),
        uptimeSec: body?.uptimeSec ?? null, published: body?.mq?.published ?? 0, handled: body?.mq?.handled ?? 0,
        failed: body?.mq?.failed ?? 0, lastEventAt: body?.mq?.lastEventAt ?? null
      };
    } catch (err) {
      return { name, up: false, ms: null, error: err.name === 'TimeoutError' ? 'no answer in 3 s' : 'not reachable' };
    }
  }));
  let rabbit = { up: false, queues: [] };
  try {
    const { status, ms, body } = await timedFetch(`${RABBIT_API}/queues`, { headers: { Authorization: RABBIT_AUTH } });
    if (status === 200 && Array.isArray(body)) {
      rabbit = {
        up: true, ms,
        queues: body.map((q) => ({ name: q.name, messages: q.messages ?? 0, consumers: q.consumers ?? 0, delivered: q.message_stats?.deliver_get ?? 0 }))
          .sort((a, b) => a.name.localeCompare(b.name))
      };
    }
  } catch {
    // RabbitMQ management API not reachable -> shown as down
  }
  const { n } = await one('SELECT COUNT(*) AS n FROM events');
  res.json({ checkedAt: new Date(), services, rabbitmq: rabbit, eventsLogged: Number(n) });
}));

// event log, newest first; ?type=submission filters by routing key prefix
app.get('/api/audit/events', wrap(async (req, res) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  const type = String(req.query.type || '').trim();
  const rows = type
    ? await query('SELECT * FROM events WHERE routing_key LIKE ? ORDER BY id DESC LIMIT ?', [`${type}%`, limit])
    : await query('SELECT * FROM events ORDER BY id DESC LIMIT ?', [limit]);
  const counts = await query('SELECT routing_key, COUNT(*) AS n FROM events GROUP BY routing_key ORDER BY routing_key');
  res.json({
    counts: counts.map((c) => ({ type: c.routing_key, count: Number(c.n) })),
    items: rows.map((e) => ({
      id: e.id, type: e.routing_key, receivedAt: e.received_at,
      payload: typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload
    }))
  });
}));

// NEW (SRS MR-03): admin reads and closes issue reports
const issueOut = (i) => ({
  id: i.id, userId: i.user_id, username: i.username, role: i.role, page: i.page, browser: i.browser,
  description: i.description, lastError: i.last_error || '', status: i.status, createdAt: i.created_at, resolvedAt: i.resolved_at
});
app.get('/api/audit/issues', wrap(async (req, res) => {
  res.json((await query("SELECT * FROM issues ORDER BY status = 'open' DESC, id DESC LIMIT 200")).map(issueOut));
}));
app.put('/api/audit/issues/:id/resolve', wrap(async (req, res) => {
  const r = await query("UPDATE issues SET status = 'resolved', resolved_at = NOW() WHERE id = ? AND status = 'open'", [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ message: 'Open issue not found' });
  res.json({ message: 'Issue marked as resolved' });
}));

// NEW (SRS MR-01): saved report templates (data source + columns + filters), built without a developer
const SOURCES = ['users', 'classes', 'payments', 'issues', 'events'];
const tplOut = (t) => ({ id: t.id, name: t.name, source: t.source, config: typeof t.config === 'string' ? JSON.parse(t.config) : t.config, createdAt: t.created_at });
app.get('/api/audit/reports', wrap(async (req, res) => {
  res.json((await query('SELECT * FROM report_templates ORDER BY name')).map(tplOut));
}));
app.post('/api/audit/reports', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 100);
  const { source, config } = req.body;
  if (!name) return res.status(400).json({ message: 'Give the report a name' });
  if (!SOURCES.includes(source)) return res.status(400).json({ message: 'Choose a data source' });
  if (!config || !Array.isArray(config.columns) || config.columns.length === 0) return res.status(400).json({ message: 'Choose at least one column' });
  const r = await query('INSERT INTO report_templates (name, source, config) VALUES (?, ?, ?)', [name, source, JSON.stringify(config)]);
  res.status(201).json({ id: r.insertId, message: `Report "${name}" saved` });
}));
app.delete('/api/audit/reports/:id', wrap(async (req, res) => {
  await query('DELETE FROM report_templates WHERE id = ?', [req.params.id]);
  res.json({ message: 'Report deleted' });
}));

app.use(errorHandler);

async function handleEvent(key, data) {
  await query('INSERT INTO events (routing_key, payload) VALUES (?, ?)', [key, JSON.stringify(data)]);
}

await initDb(path.join(__dirname, 'schema.sql'));
await connectMq();
await subscribe('audit-service.events', ['#'], handleEvent);
const PORT = process.env.PORT || 4006;
app.listen(PORT, () => console.log(`audit-service on :${PORT}`));
