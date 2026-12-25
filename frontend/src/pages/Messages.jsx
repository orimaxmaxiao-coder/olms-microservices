import { useEffect, useRef, useState } from 'react';
import { api, formatDate } from '../api.js';
import { PageHead, Flash } from '../components/ui.jsx';

// NEW: private messages (message-service). Left: conversations + people you can write to. Right: one conversation.
export default function Messages({ me, withId, go }) {
  const [threads, setThreads] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState('');
  const [conv, setConv] = useState(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState(null);
  const bottom = useRef(null);

  const loadThreads = () => api('/messages/threads').then(setThreads).catch((e) => setMsg({ type: 'err', text: e.message }));
  const loadConv = (id) => api(`/messages/with/${id}`).then((d) => setConv(d)).catch((e) => setMsg({ type: 'err', text: e.message }));

  useEffect(() => {
    loadThreads();
    api('/messages/contacts').then(setContacts).catch(() => {});
  }, []);
  useEffect(() => {
    if (!withId) { setConv(null); return undefined; }
    loadConv(withId).then(loadThreads);
    const t = setInterval(() => { loadConv(withId); loadThreads(); }, 5000); // new messages every 5 s
    return () => clearInterval(t);
  }, [withId]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'nearest' });
  }, [conv?.messages?.length]);

  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    try {
      await api(`/messages/with/${withId}`, { method: 'POST', body: { body } });
      setText('');
      await loadConv(withId);
      loadThreads();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }
  const open = (id) => { setPicking(false); setMsg(null); go({ page: 'messages', withId: id }); };

  const q = search.trim().toLowerCase();
  const shown = contacts.filter((c) => !q || `${c.username} ${c.userId} ${c.courses.join(' ')}`.toLowerCase().includes(q));

  return (
    <>
      <PageHead role={me.role === 'teacher' ? 'Teacher' : 'Student'} title="Messages" />
      <Flash msg={msg} />
      <div className="msg-layout">
        <aside className="panel msg-side">
          <div className="msg-side-head">
            <strong>{picking ? 'New message to…' : 'Conversations'}</strong>
            <button className="btn sm" type="button" onClick={() => setPicking(!picking)}>{picking ? 'Back' : '+ New'}</button>
          </div>
          {picking ? (
            <>
              <input type="text" aria-label="Search people" placeholder="Search name, ID or class" value={search} onChange={(e) => setSearch(e.target.value)} style={{ margin: '0 12px 8px', width: 'calc(100% - 24px)' }} />
              <ul className="msg-threads">
                {shown.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => open(c.id)}>
                      <span className="t">{c.username} <span className="pill">{c.role}</span></span>
                      <span className="b mono">{c.courses.join(', ')}</span>
                    </button>
                  </li>
                ))}
                {shown.length === 0 && <li className="muted small" style={{ padding: 12 }}>Nobody found. You can write to people who share a class with you.</li>}
              </ul>
            </>
          ) : (
            <ul className="msg-threads">
              {threads.map((t) => (
                <li key={t.with.id}>
                  <button type="button" className={Number(withId) === t.with.id ? 'active' : ''} onClick={() => open(t.with.id)}>
                    <span className="t">
                      {t.with.username} {t.unread > 0 && <span className="badge-inline">{t.unread}</span>}
                    </span>
                    <span className="b">{t.last.mine ? 'You: ' : ''}{t.last.body.slice(0, 60)}</span>
                    <span className="d">{formatDate(t.last.sentAt)}</span>
                  </button>
                </li>
              ))}
              {threads.length === 0 && <li className="muted small" style={{ padding: 12 }}>No conversations yet. Click “+ New”.</li>}
            </ul>
          )}
        </aside>

        <section className="panel msg-main">
          {!conv ? (
            <div className="empty">Choose a conversation, or start a new one.</div>
          ) : (
            <>
              <div className="msg-main-head">
                <strong>{conv.with.username}</strong>
                <span className="muted small">{conv.with.role}{conv.with.courses.length ? ` · ${conv.with.courses.join(', ')}` : ''}</span>
              </div>
              <div className="msg-list">
                {conv.messages.map((m) => (
                  <div key={m.id} className={`bubble ${m.mine ? 'mine' : ''}`}>
                    <span className="text">{m.body}</span>
                    <span className="meta">{formatDate(m.sentAt)}{m.mine && (m.readAt ? ' · seen' : ' · sent')}</span>
                  </div>
                ))}
                {conv.messages.length === 0 && <div className="muted small" style={{ textAlign: 'center' }}>No messages yet. Say hello!</div>}
                <div ref={bottom} />
              </div>
              {conv.canReply ? (
                <form className="msg-input" onSubmit={send}>
                  <textarea aria-label="Message" placeholder="Write a message… (Enter to send, Shift+Enter for a new line)" maxLength={2000} value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e); } }} />
                  <button className="btn primary" type="submit" disabled={!text.trim()}>Send</button>
                </form>
              ) : (
                <div className="muted small" style={{ padding: 12 }}>You no longer share a class with this person, so you cannot reply.</div>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
