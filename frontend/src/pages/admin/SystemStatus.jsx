import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash } from '../../components/ui.jsx';
import Icon, { Title } from '../../components/Icon.jsx';

// NEW: health of every microservice + RabbitMQ queues (audit-service collects it). Refreshes every 5 s.
const uptime = (s) => (s === null || s === undefined ? '—' : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`);

export default function SystemStatus() {
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);

  const load = () => api('/audit/system').then((d) => { setData(d); setMsg(null); }).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  if (!data) return <Flash msg={msg || { type: 'ok', text: 'Checking services…' }} />;
  const up = data.services.filter((s) => s.up).length;

  return (
    <>
      <Flash msg={msg} />
      <div className="stats">
        <div className={`panel stat tone-ok ${up === data.services.length ? '' : 'hot-danger'}`}><span className="si"><Icon name="server" size={18} /></span><span className="k">Services up</span><span className="v" style={{ color: up === data.services.length ? 'var(--ok)' : 'var(--danger)' }}>{up}<span className="muted small"> / {data.services.length}</span></span></div>
        <div className="panel stat tone-warn"><span className="si"><Icon name="queue" size={18} /></span><span className="k">RabbitMQ</span><span className="v" style={{ color: data.rabbitmq.up ? 'var(--ok)' : 'var(--danger)' }}>{data.rabbitmq.up ? 'Up' : 'Down'}</span></div>
        <div className="panel stat tone-accent"><span className="si"><Icon name="activity" size={18} /></span><span className="k">Events logged</span><span className="v">{data.eventsLogged}</span></div>
        <div className="panel stat tone-teal"><span className="si"><Icon name="clock" size={18} /></span><span className="k">Checked at</span><span className="v" style={{ fontSize: 16 }}>{formatDate(data.checkedAt)}</span></div>
      </div>

      <section className="stack">
        <Title icon="server" tone="accent">Microservices</Title>
        <div className="panel table-box">
          <table>
            <thead>
              <tr><th>Service</th><th>Status</th><th className="c">Response</th><th className="c">Database</th><th className="c">RabbitMQ</th><th className="c">Uptime</th><th className="c">Published</th><th className="c">Handled</th><th className="c">Failed</th></tr>
            </thead>
            <tbody>
              {data.services.map((s) => (
                <tr key={s.name}>
                  <td className="mono"><span className={`dot ${s.up ? 'up' : 'down'}`} /> {s.name}</td>
                  <td>{s.up ? <span className="pill ok">Up</span> : <span className="pill late">Down{s.error ? ` · ${s.error}` : ''}</span>}</td>
                  <td className="c mono">{s.ms === null ? '—' : `${s.ms} ms`}</td>
                  <td className="c">{s.up || s.db ? (s.db ? '✓' : '✗') : '—'}</td>
                  <td className="c">{s.up || s.mqConnected ? (s.mqConnected ? '✓' : '✗') : '—'}</td>
                  <td className="c mono">{uptime(s.uptimeSec)}</td>
                  <td className="c mono">{s.published ?? '—'}</td>
                  <td className="c mono">{s.handled ?? '—'}</td>
                  <td className="c mono">{s.failed ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small" style={{ margin: 0 }}>Published = events this service sent to RabbitMQ · Handled = events it received and processed (since it started).</p>
      </section>

      <section className="stack">
        <Title icon="queue" tone="warn">RabbitMQ queues <span className="muted small">(exchange olms.events, one queue per subscribing service)</span></Title>
        <div className="panel table-box">
          <table>
            <thead><tr><th>Queue</th><th className="c">Waiting messages</th><th className="c">Consumers</th><th className="c">Delivered</th></tr></thead>
            <tbody>
              {data.rabbitmq.queues.map((q) => (
                <tr key={q.name}>
                  <td className="mono">{q.name}</td>
                  <td className="c mono">{q.messages}</td>
                  <td className="c mono">{q.consumers}</td>
                  <td className="c mono">{q.delivered}</td>
                </tr>
              ))}
              {data.rabbitmq.queues.length === 0 && <tr><td colSpan="4" className="muted">{data.rabbitmq.up ? 'No queues yet.' : 'RabbitMQ management API is not reachable.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
