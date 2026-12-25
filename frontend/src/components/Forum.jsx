import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { Flash, Linkify } from './ui.jsx';
import { Title } from './Icon.jsx';

// NEW: discussion board of a class (forum-service). List of threads; click one to read and reply.
export default function Forum({ courseId, openThreadId }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(openThreadId || null); // thread id
  const [thread, setThread] = useState(null);
  const [form, setForm] = useState(null);                  // new thread { title, body }
  const [reply, setReply] = useState('');
  const [msg, setMsg] = useState(null);

  const load = () => api(`/forum/course/${courseId}`).then(setData).catch((e) => setMsg({ type: 'err', text: e.message }));
  const loadThread = (id) => api(`/forum/threads/${id}`).then(setThread).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => { load(); }, [courseId]);
  useEffect(() => { if (open) loadThread(open); else setThread(null); }, [open]);

  async function run(fn, after) {
    setMsg(null);
    try {
      const r = await fn();
      await after?.(r);
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  const post = () => {
    if (!form.title.trim() || !form.body.trim()) return setMsg({ type: 'err', text: 'Write a title and a question.' });
    return run(() => api(`/forum/course/${courseId}`, { method: 'POST', body: { title: form.title.trim(), body: form.body.trim() } }),
      async (r) => { setForm(null); await load(); setOpen(r.id); });
  };
  const sendReply = () => {
    if (!reply.trim()) return undefined;
    return run(() => api(`/forum/threads/${open}/replies`, { method: 'POST', body: { body: reply.trim() } }),
      async () => { setReply(''); await loadThread(open); load(); });
  };

  if (!data) return <Flash msg={msg} />;

  return (
    <section className="stack">
      <div className="section-head">
        <Title icon="forum" tone="violet">Discussion board</Title>
        {!data.locked && !form && !open && <button className="btn primary sm" type="button" onClick={() => setForm({ title: '', body: '' })}>+ Ask a question</button>}
        {open && <button className="btn sm" type="button" onClick={() => setOpen(null)}>← All threads</button>}
      </div>
      <Flash msg={msg} />

      {form && (
        <div className="panel stack" style={{ padding: 16 }}>
          <input type="text" aria-label="Thread title" placeholder="Title — what is your question about?" maxLength={150} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea aria-label="Question" placeholder="Explain what you tried and paste any error message" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn sm" type="button" onClick={() => setForm(null)}>Cancel</button>
            <button className="btn primary sm" type="button" onClick={post}>Post</button>
          </div>
        </div>
      )}

      {!open && (
        <div className="panel">
          <ul className="threads">
            {data.threads.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => setOpen(t.id)}>
                  <span className="t">{t.pinned && <span className="pill warn">📌 Pinned</span>} {t.title}</span>
                  <span className="b">{t.preview}</span>
                  <span className="d">{t.author}{t.authorRole === 'teacher' ? ' (teacher)' : ''} · {t.replies} repl{t.replies === 1 ? 'y' : 'ies'} · active {formatDate(t.lastActivity)}</span>
                </button>
              </li>
            ))}
            {data.threads.length === 0 && <li className="muted small" style={{ padding: 14 }}>No questions yet. Be the first to ask!</li>}
          </ul>
        </div>
      )}

      {open && thread && (
        <div className="panel stack thread" style={{ padding: 18 }}>
          <div className="section-head">
            <h3>{thread.thread.pinned && '📌 '}{thread.thread.title}</h3>
            <span className="row" style={{ gap: 10 }}>
              {thread.isTeacher && (
                <button className="linkish" type="button" onClick={() => run(() => api(`/forum/threads/${open}/pin`, { method: 'PUT', body: { pinned: !thread.thread.pinned } }), async () => { await loadThread(open); load(); })}>
                  {thread.thread.pinned ? 'Unpin' : 'Pin to top'}
                </button>
              )}
              {thread.thread.canDelete && (
                <button className="linkish" type="button" onClick={() => run(() => api(`/forum/threads/${open}`, { method: 'DELETE' }), async () => { setOpen(null); load(); })}>Delete thread</button>
              )}
            </span>
          </div>
          <div className="post first">
            <span className="who-line"><strong>{thread.thread.author}</strong>{thread.thread.authorRole === 'teacher' && <span className="pill ok">Teacher</span>} <span className="window">{formatDate(thread.thread.createdAt)}</span></span>
            <p><Linkify text={thread.thread.body} /></p>
          </div>
          {thread.posts.map((p) => (
            <div key={p.id} className={`post ${p.authorRole === 'teacher' ? 'teacher' : ''}`}>
              <span className="who-line">
                <strong>{p.author}</strong>{p.authorRole === 'teacher' && <span className="pill ok">Teacher</span>} <span className="window">{formatDate(p.createdAt)}</span>
                {p.canDelete && <button className="linkish" type="button" onClick={() => run(() => api(`/forum/posts/${p.id}`, { method: 'DELETE' }), async () => { await loadThread(open); load(); })}>Delete</button>}
              </span>
              <p><Linkify text={p.body} /></p>
            </div>
          ))}
          {!thread.course.locked ? (
            <div className="stack" style={{ gap: 8 }}>
              <textarea aria-label="Your reply" placeholder="Write a reply" value={reply} onChange={(e) => setReply(e.target.value)} />
              <button className="btn primary sm" type="button" style={{ alignSelf: 'flex-end' }} disabled={!reply.trim()} onClick={sendReply}>Reply</button>
            </div>
          ) : <span className="muted small">This class has ended; the board is read-only.</span>}
        </div>
      )}
    </section>
  );
}
