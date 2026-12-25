// NEW: performance / load test for SRS PR-01 (page load <= 3 s at the 95th percentile),
// PR-02 (search <= 1 s on average) and PR-07 (300 simultaneous users with stable response times).
// No packages needed (Node 18+). Read-only: virtual users only log in and read pages, so no data is changed.
//
//   USERS     number of simultaneous virtual users  (default 300)
//   DURATION  seconds of steady load after ramp-up  (default 60)
//   RAMP      seconds to start all users            (default 15)
//   BASE_URL  gateway address                       (default http://localhost:8080)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const USERS = +(process.env.USERS || 300);
const DURATION = +(process.env.DURATION || 60) * 1000;
const RAMP = +(process.env.RAMP || 15) * 1000;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ACCOUNTS = [['Xiao Ma', '6730613037'], ['Shine Bo Bo', '6730613035']]; // sample students
const SEARCH_WORDS = ['lab', 'quiz', 'week', 'project', 'database'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const samples = {};          // name -> [ms]
const errors = {};           // name -> count
const record = (name, ms, ok) => {
  (samples[name] ||= []).push(ms);
  if (!ok) errors[name] = (errors[name] || 0) + 1;
};

async function timed(name, url, opts = {}) {
  const t0 = performance.now();
  let ok = false;
  try {
    const r = await fetch(BASE + url, { ...opts, signal: AbortSignal.timeout(30000) });
    await r.arrayBuffer();
    ok = r.ok;
  } catch { ok = false; }
  const ms = performance.now() - t0;
  record(name, ms, ok);
  return { ms, ok };
}

// the files the browser downloads for the first page (index.html + its JS and CSS)
async function assetList() {
  const html = await (await fetch(BASE + '/')).text();
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
}

async function login(user, pass) {
  const t0 = performance.now();
  try {
    const r = await fetch(BASE + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: user, password: pass }), signal: AbortSignal.timeout(60000)
    });
    const j = await r.json();
    record('login (POST /api/auth/login)', performance.now() - t0, r.ok);
    return r.ok ? j.token : null;
  } catch {
    record('login (POST /api/auth/login)', performance.now() - t0, false);
    return null;
  }
}

async function virtualUser(i, assets, until) {
  await sleep((RAMP * i) / USERS);
  const [u, p] = ACCOUNTS[i % ACCOUNTS.length];
  const token = await login(u, p);
  if (!token) return;
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  let n = 0;
  while (Date.now() < until) {
    // PR-01: one full page load = HTML, then JS/CSS and the page's API calls in parallel (like a browser)
    const t0 = performance.now();
    const html = await timed('page: index.html', '/');
    const parts = await Promise.all([
      ...assets.map((a) => timed('page: JS / CSS bundle', a)),
      timed('api: GET /api/courses', '/api/courses', auth),
      timed('api: GET /api/assignments/open-counts', '/api/assignments/open-counts', auth),
      timed('api: GET /api/notifications', '/api/notifications', auth),
      timed('api: GET /api/messages/unread', '/api/messages/unread', auth)
    ]);
    record('PAGE LOAD (student home, all requests)', performance.now() - t0, html.ok && parts.every((x) => x.ok));

    // PR-02: every second round the user searches (four services at the same time, like the search page)
    if (n % 2 === 1) {
      const q = SEARCH_WORDS[(i + n) % SEARCH_WORDS.length];
      const s0 = performance.now();
      const rs = await Promise.all(['/api/courses/search', '/api/assignments/search', '/api/quizzes/search', '/api/forum/search']
        .map((u2) => timed('api: search (each service)', `${u2}?q=${q}`, auth)));
      record('SEARCH (4 services, all answers)', performance.now() - s0, rs.every((x) => x.ok));
    }
    // every third round the calendar page
    if (n % 3 === 2) {
      await Promise.all([timed('api: GET /api/assignments/calendar', '/api/assignments/calendar', auth),
        timed('api: GET /api/quizzes/calendar', '/api/quizzes/calendar', auth)]);
    }
    n++;
    await sleep(1000 + Math.random() * 2000); // think time 1-3 s
  }
}

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const f = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);

const assets = await assetList();
const started = new Date();
const until = Date.now() + RAMP + DURATION;
console.log(`Load test: ${USERS} users, ramp ${RAMP / 1000} s, steady ${DURATION / 1000} s, ${assets.length} assets, target ${BASE}`);
const tick = setInterval(() => {
  const total = Object.values(samples).reduce((a, s) => a + s.length, 0);
  console.log(`  … ${total} requests so far`);
}, 10000);
await Promise.all(Array.from({ length: USERS }, (_, i) => virtualUser(i, assets, until)));
clearInterval(tick);
const seconds = (Date.now() - started.getTime()) / 1000;

const rows = Object.entries(samples).map(([name, s]) => ({
  name, count: s.length, errors: errors[name] || 0, avg: avg(s), p50: pct(s, 50), p95: pct(s, 95), p99: pct(s, 99), max: Math.max(...s)
}));
const get = (n) => rows.find((r) => r.name === n) || { count: 0, errors: 0, avg: 0, p95: 0 };
const page = get('PAGE LOAD (student home, all requests)');
const search = get('SEARCH (4 services, all answers)');
const logins = get('login (POST /api/auth/login)');
const allReq = rows.filter((r) => !r.name.startsWith('PAGE') && !r.name.startsWith('SEARCH'));
const reqCount = allReq.reduce((a, r) => a + r.count, 0);
const reqErr = allReq.reduce((a, r) => a + r.errors, 0);
const errRate = reqCount ? (reqErr / reqCount) * 100 : 100;

const checks = [
  ['PR-07', `${USERS} simultaneous users logged in and active`, `${logins.count - logins.errors} of ${USERS} sessions started`, logins.count - logins.errors === USERS],
  ['PR-07', 'Stable: error rate below 1 % of all requests', `${reqErr} errors in ${reqCount} requests (${errRate.toFixed(2)} %)`, errRate < 1],
  ['PR-01', 'Page load at the 95th percentile <= 3 s', `p95 ${f(page.p95)} (avg ${f(page.avg)}, ${page.count} page loads)`, page.count > 0 && page.p95 <= 3000],
  ['PR-02', 'Search average <= 1 s', `avg ${f(search.avg)} (p95 ${f(search.p95)}, ${search.count} searches)`, search.count > 0 && search.avg <= 1000]
];

const md = [
  '# OLMS Performance / Load Test Report', '',
  `- Date: ${started.toISOString().replace('T', ' ').slice(0, 19)} UTC`,
  `- Target: ${BASE} (API gateway)`,
  `- Load: ${USERS} virtual users, started over ${RAMP / 1000} s, then ${DURATION / 1000} s of steady load (total ${seconds.toFixed(0)} s)`,
  '- Each user: log in once, then repeat: load the student home page (HTML + JS/CSS + 4 API calls in parallel), every 2nd round search, every 3rd round open the calendar, think 1–3 s',
  `- Throughput: ${(reqCount / seconds).toFixed(1)} requests per second`,
  '- Note: the load generator runs on the same computer as the 20 OLMS containers, so results are a lower bound for a dedicated server', '',
  '## Result against the SRS', '',
  '| SRS | Criterion | Measured | Result |', '|---|---|---|---|',
  ...checks.map(([id, c, m, ok]) => `| ${id} | ${c} | ${m} | ${ok ? 'PASS' : 'FAIL'} |`), '',
  '## Response times by request', '',
  '| Request | Count | Errors | Avg | p50 | p95 | p99 | Max |', '|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.name} | ${r.count} | ${r.errors} | ${f(r.avg)} | ${f(r.p50)} | ${f(r.p95)} | ${f(r.p99)} | ${f(r.max)} |`), ''
].join('\n');

fs.mkdirSync(path.join(HERE, '..', 'report'), { recursive: true });
fs.writeFileSync(path.join(HERE, '..', 'report', 'perf-report.md'), md);
fs.writeFileSync(path.join(HERE, '..', 'report', 'perf-report.json'), JSON.stringify({
  date: started.toISOString(), users: USERS, rampSeconds: RAMP / 1000, durationSeconds: DURATION / 1000, seconds, reqCount, reqErr,
  rps: reqCount / seconds, checks: checks.map(([id, c, m, ok]) => ({ id, criterion: c, measured: m, pass: ok })), rows
}, null, 2));
console.log(md);
process.exit(checks.every((c) => c[3]) ? 0 : 1);
