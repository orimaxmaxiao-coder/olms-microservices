import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash, courseColor } from '../../components/ui.jsx';
import { t, useLang } from '../../i18n.js';
import SystemStatus from './SystemStatus.jsx';
import EventLog from './EventLog.jsx';
import Payments from './Payments.jsx';
import Issues from './Issues.jsx';
import ReportBuilder from './ReportBuilder.jsx';
import Icon from '../../components/Icon.jsx';

// NEW: administrator page — users (auth-service) and all classes (course-service)
const TABS = [
  ['users', 'Users', 'users'], ['classes', 'Classes', 'book'], ['payments', 'Payments', 'file'], ['reports', 'Reports', 'chart'],
  ['issues', 'Issues', 'alert'], ['status', 'System status', 'server'], ['events', 'Event log', 'activity'],
];

export default function AdminHome({ me }) {
  useLang();
  const [tab, setTab] = useState('users');
  const [users, setUsers] = useState([]);
  const [courses, setCourses] = useState([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState(null); // { kind: 'reset' | 'end', item }
  const [msg, setMsg] = useState(null);

  const [pending, setPending] = useState(0);
  const [openIssues, setOpenIssues] = useState(0);
  const [health, setHealth] = useState(null);
  const loadBadges = () => {
    api('/audit/system').then(setHealth).catch(() => setHealth(null));
    api('/courses/payments').then((p) => setPending(p.filter((x) => x.status === 'pending').length)).catch(() => {});
    api('/audit/issues').then((i) => setOpenIssues(i.filter((x) => x.status === 'open').length)).catch(() => {});
  };
  const load = () => {
    loadBadges();
    return Promise.all([api('/auth/users'), api('/courses/all')])
      .then(([u, c]) => { setUsers(u); setCourses(c); })
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  };
  useEffect(() => {
    load();
  }, []);

  async function run(fn, okText) {
    setMsg(null);
    setConfirm(null);
    try {
      const r = await fn();
      setMsg({ type: 'ok', text: okText || r.message });
      load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  const toggle = (u) =>
    run(() => api(`/auth/users/${u.id}/status`, { method: 'PUT', body: { active: !u.active } }),
      `${u.username} is now ${u.active ? 'disabled and cannot log in' : 'enabled'}.`);
  const reset = (u) => run(() => api(`/auth/users/${u.id}/reset-password`, { method: 'POST', body: {} }));
  const endClass = (c) => run(() => api(`/courses/${c.id}/end`, { method: 'POST' }), `${c.code} ${c.name} has ended.`);

  const count = (role) => users.filter((u) => u.role === role).length;
  const q = search.trim().toLowerCase();
  const shownUsers = users.filter((u) => (filter === 'all' || u.role === filter) && (!q || `${u.username} ${u.userId}`.toLowerCase().includes(q)));

  const open = courses.filter((c) => c.status === 'open');
  const seats = open.reduce((n, c) => n + (c.seats || 0), 0);
  const taken = open.reduce((n, c) => n + (c.enrolled || 0), 0);
  const disabled = users.filter((u) => !u.active).length;
  const svcAll = health?.services?.length || 0;
  const svcUp = health?.services?.filter((x) => x.up).length || 0;
  const KPI = [
    ['students', 'Students', 'users', 'accent', count('student'), undefined, t('{n} active', { n: users.filter((u) => u.role === 'student' && u.active).length })],
    ['teachers', 'Teachers', 'user', 'violet', count('teacher'), undefined, t('{n} students per teacher', { n: (count('student') / Math.max(1, count('teacher'))).toFixed(1) })],
    ['classes', 'Open classes', 'book', 'ok', open.length, courses.length, t('{n} ended', { n: courses.length - open.length })],
    ['seats', 'Seats filled', 'group', 'gold', taken, seats, seats ? t('{n}% of open seats', { n: Math.round((taken / seats) * 100) }) : t('No open classes')],
  ];
  const todo = [
    pending > 0 && ['payments', pending, 'payment proofs to review', 'danger', () => setTab('payments')],
    openIssues > 0 && ['issues', openIssues, 'open issues reported by users', 'warn', () => setTab('issues')],
    disabled > 0 && ['disabled', disabled, 'disabled accounts', 'muted', () => { setTab('users'); setFilter('all'); }],
    health && svcUp < svcAll && ['down', svcAll - svcUp, 'services down', 'danger', () => setTab('status')],
  ].filter(Boolean);

  return (
    <>
      <section className="admin-hero">
        <img src="/psu-logo.png" alt="" className="hero-mark" aria-hidden="true" />
        <div className="hero-text">
          <span className="hero-eyebrow">Administrator · Prince of Songkla University</span>
          <h2>System management</h2>
          <p>{t('Welcome back, {name}. Here is what needs your attention today.', { name: me?.username || 'Admin' })}</p>
        </div>
        <button type="button" className={`hero-health ${!health ? '' : svcUp === svcAll && health.rabbitmq?.up ? 'good' : 'bad'}`} onClick={() => setTab('status')}>
          <span className="pulse" aria-hidden="true" />
          <span className="hh-main">{health ? <>{svcUp}<small> / {svcAll}</small></> : '…'}</span>
          <span className="hh-label">{health ? (svcUp === svcAll && health.rabbitmq?.up ? 'All services running' : 'Some services are down') : 'Checking services'}</span>
          <span className="hh-sub">{t('RabbitMQ {s} · {n} events', { s: health?.rabbitmq?.up ? t('up') : '—', n: health?.eventsLogged ?? 0 })}</span>
        </button>
      </section>

      <div className="kpis">
        {KPI.map(([key, label, icon, tone, value, of, note]) => (
          <div key={key} className={`panel kpi tone-${tone}`}>
            <div className="kpi-top"><span className="kpi-icon"><Icon name={icon} size={18} /></span><span className="kpi-label">{label}</span></div>
            <div className="kpi-value">{value}{of !== undefined && <small> / {of}</small>}</div>
            {of !== undefined && <div className="kpi-bar"><span style={{ width: `${of ? Math.min(100, (value / of) * 100) : 0}%` }} /></div>}
            <div className="kpi-note">{note}</div>
          </div>
        ))}
      </div>

      <section className="attention">
        <h3 className="attention-title"><Icon name="bell" size={16} />Needs attention</h3>
        {todo.length === 0 ? (
          <div className="attention-clear"><Icon name="check" size={16} />All clear — no payments, issues or disabled accounts waiting.</div>
        ) : (
          <div className="attention-list">
            {todo.map(([key, n, label, tone, go]) => (
              <button key={key} type="button" className={`att tone-${tone}`} onClick={go}>
                <span className="att-n">{n}</span><span className="att-label">{label}</span><span className="att-go" aria-hidden="true">→</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <nav className="admin-tabs" role="tablist" aria-label="Manage">
        {TABS.map(([key, label, icon]) => {
          const n = { users: users.length, classes: courses.length, payments: pending, issues: openIssues }[key];
          const hot = (key === 'payments' || key === 'issues') && n > 0;
          return (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              <Icon name={icon} size={16} />
              <span>{label}</span>
              {n !== undefined && (n > 0 || key === 'users' || key === 'classes') && <span className={`tab-badge ${hot ? 'hot' : ''}`}>{n}</span>}
            </button>
          );
        })}
      </nav>

      {confirm && (
        <div className="confirm" role="alertdialog" aria-label="Confirm">
          <span>
            {confirm.kind === 'reset'
              ? <>Reset the password of <strong>{confirm.item.username}</strong> to their user ID (<span className="mono">{confirm.item.userId}</span>)?</>
              : <>End <strong>{confirm.item.code} {confirm.item.name}</strong>? Scores and grades will be locked.</>}
          </span>
          <span className="row">
            <button className="btn danger sm" type="button" onClick={() => (confirm.kind === 'reset' ? reset(confirm.item) : endClass(confirm.item))}>Yes</button>
            <button className="btn sm" type="button" onClick={() => setConfirm(null)}>Cancel</button>
          </span>
        </div>
      )}
      <Flash msg={msg} />

      {tab === 'users' && (
        <>
          <div className="toolbar">
            <div className="seg" role="tablist" aria-label="Role filter">
              {['all', 'student', 'teacher', 'admin'].map((r) => (
                <button key={r} type="button" role="tab" aria-selected={filter === r} onClick={() => setFilter(r)}>{r === 'all' ? 'All' : `${r[0].toUpperCase()}${r.slice(1)}s`}</button>
              ))}
            </div>
            <input type="text" aria-label="Search users" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 260 }} />
          </div>
          <div className="panel table-box">
            <table>
              <thead><tr><th>User</th><th>Role</th><th>Registered</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {shownUsers.map((u) => (
                  <tr key={u.id}>
                    <td><div className="who"><span className={`avatar role-${u.role}`} data-no-i18n aria-hidden="true">{u.username.slice(0, 1).toUpperCase()}</span><div><strong data-no-i18n>{u.username}</strong><div className="mono small muted">{u.userId}</div></div></div></td>
                    <td><span className={`pill role role-${u.role}`}>{u.role}</span></td>
                    <td className="window">{formatDate(u.createdAt)}</td>
                    <td>{u.active ? <span className="status-dot ok">Active</span> : <span className="status-dot off">Disabled</span>}</td>
                    <td>
                      {u.role === 'admin' ? (
                        <span className="muted small">—</span>
                      ) : (
                        <span className="row" style={{ gap: 8 }}>
                          <button className={`btn sm ${u.active ? 'danger' : ''}`} type="button" onClick={() => toggle(u)}>{u.active ? 'Disable' : 'Enable'}</button>
                          <button className="btn sm" type="button" onClick={() => setConfirm({ kind: 'reset', item: u })}>Reset password</button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {shownUsers.length === 0 && <tr><td colSpan="5" className="muted">No users match.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'payments' && <Payments onChange={load} />}
      {tab === 'reports' && <ReportBuilder />}
      {tab === 'issues' && <Issues onChange={loadBadges} />}
      {tab === 'status' && <SystemStatus />}
      {tab === 'events' && <EventLog />}

      {tab === 'classes' && (
        <div className="panel table-box">
          <table>
            <thead><tr><th>Class</th><th>Teacher</th><th className="c">Credits</th><th className="c">Students</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {courses.map((c) => (
                <tr key={c.id}>
                  <td><div className="who"><span className="class-chip" style={{ '--course': courseColor(c.code) }} aria-hidden="true"><Icon name="book" size={16} /></span><div><strong data-no-i18n>{c.name}</strong><div className="mono small muted">{c.code}</div></div></div></td>
                  <td>{c.teacher}</td>
                  <td className="c mono">{c.credits}</td>
                  <td className="c"><div className="seat-cell"><span className="mono">{c.enrolled}/{c.seats}</span><span className="seat-bar"><span style={{ width: `${c.seats ? Math.min(100, (c.enrolled / c.seats) * 100) : 0}%`, background: courseColor(c.code) }} /></span>{c.fee > 0 && <span className="fee-tag">{c.fee.toLocaleString()} THB</span>}</div></td>
                  <td>{c.status === 'open' ? <span className="status-dot ok">Open</span> : <span className="status-dot off">Ended</span>}</td>
                  <td>{c.status === 'open' ? <button className="btn danger sm" type="button" onClick={() => setConfirm({ kind: 'end', item: c })}>End class</button> : <span className="muted small">—</span>}</td>
                </tr>
              ))}
              {courses.length === 0 && <tr><td colSpan="6" className="muted">No classes yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
