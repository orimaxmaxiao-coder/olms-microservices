import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { Flash, FileTag, FilePicker, Linkify } from './ui.jsx';
import Icon, { Title } from './Icon.jsx';

// NEW: announcements + course materials of one class (course-service).
// Teacher (canEdit) can post / upload / delete; students only read.

export function Announcements({ courseId, canEdit }) {
  const [list, setList] = useState([]);
  const [form, setForm] = useState(null); // null = form closed
  const [msg, setMsg] = useState(null);

  const load = () => api(`/courses/${courseId}/announcements`).then(setList).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, [courseId]);

  async function post(e) {
    e.preventDefault();
    const title = form.title.trim();
    const body = form.body.trim();
    if (!title || !body) return setMsg({ type: 'err', text: 'Fill in the title and the message.' });
    try {
      await api(`/courses/${courseId}/announcements`, { method: 'POST', body: { title, body } });
      setForm(null);
      setMsg({ type: 'ok', text: `Announcement "${title}" posted. Students get a notification.` });
      load();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  async function remove(a) {
    try {
      await api(`/courses/${courseId}/announcements/${a.id}`, { method: 'DELETE' });
      setMsg({ type: 'ok', text: `Deleted "${a.title}".` });
      load();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  return (
    <section className="panel stack board">
      <div className="section-head">
        <Title icon="megaphone" tone="danger">Announcements</Title>
        {canEdit && !form && (
          <button className="btn primary sm" type="button" onClick={() => { setForm({ title: '', body: '' }); setMsg(null); }}>
            + New announcement
          </button>
        )}
      </div>
      <Flash msg={msg} />
      {form && (
        <form className="stack" style={{ gap: 10 }} onSubmit={post} noValidate>
          <input type="text" aria-label="Announcement title" placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea aria-label="Announcement message" placeholder="Message to all students in this class" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn sm" type="button" onClick={() => setForm(null)}>Cancel</button>
            <button className="btn primary sm" type="submit">Post</button>
          </div>
        </form>
      )}
      <ul className="feed">
        {list.map((a) => (
          <li key={a.id}>
            <div className="section-head">
              <strong>{a.title}</strong>
              <span className="row" style={{ gap: 8 }}>
                <span className="window">{formatDate(a.createdAt)}</span>
                {canEdit && <button className="linkish" type="button" onClick={() => remove(a)}>Delete</button>}
              </span>
            </div>
            <p><Linkify text={a.body} /></p>
          </li>
        ))}
      </ul>
      {list.length === 0 && <p className="muted small" style={{ margin: 0 }}>No announcements yet.</p>}
    </section>
  );
}

export function Materials({ courseId, canEdit, modules = [] }) {
  const [list, setList] = useState([]);
  const [title, setTitle] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [file, setFile] = useState(null);
  const [mode, setMode] = useState('file'); // NEW: 'file' or 'link'
  const [link, setLink] = useState('');
  const [inputKey, setInputKey] = useState(0); // change = clear the file input
  const [msg, setMsg] = useState(null);

  const load = () => api(`/courses/${courseId}/materials`).then(setList).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, [courseId]);

  async function uploadFile(e) {
    e.preventDefault();
    if (!file) return setMsg({ type: 'err', text: 'Choose a file first.' });
    const fd = new FormData();
    fd.append('title', title.trim());
    if (moduleId) fd.append('moduleId', moduleId);
    fd.append('file', file);
    try {
      await api(`/courses/${courseId}/materials`, { method: 'POST', formData: fd });
      setMsg({ type: 'ok', text: `Uploaded "${title.trim() || file.name}". Students get a notification.` });
      setTitle('');
      setFile(null);
      setInputKey(inputKey + 1);
      load();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  async function addLink(e) {
    e.preventDefault();
    if (!/^https?:\/\/\S+$/i.test(link.trim())) return setMsg({ type: 'err', text: 'Paste a full web address that starts with http:// or https://' });
    try {
      await api(`/courses/${courseId}/materials/link`, { method: 'POST', body: { title: title.trim(), url: link.trim(), moduleId: moduleId || null } });
      setMsg({ type: 'ok', text: `Added the link "${title.trim() || link.trim()}". Students get a notification.` });
      setTitle('');
      setLink('');
      load();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  async function remove(m) {
    try {
      await api(`/courses/${courseId}/materials/${m.id}`, { method: 'DELETE' });
      setMsg({ type: 'ok', text: `Deleted "${m.title}".` });
      load();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  return (
    <section className="panel stack board">
      <Title icon="file" tone="teal">Course materials</Title>
      <Flash msg={msg} />
      {canEdit && (
        <div className="seg" role="tablist" aria-label="Add a file or a link" style={{ alignSelf: 'flex-start' }}>
          <button type="button" role="tab" aria-selected={mode === 'file'} onClick={() => setMode('file')}>Upload a file</button>
          <button type="button" role="tab" aria-selected={mode === 'link'} onClick={() => setMode('link')}>Add a link</button>
        </div>
      )}
      {canEdit && mode === 'link' && (
        <form className="row" onSubmit={addLink} noValidate>
          <input type="text" aria-label="Link title" placeholder="Title (e.g. Docker tutorial video)" value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: '1 1 180px', width: 'auto' }} />
          <input type="url" aria-label="Web address" placeholder="https://…" value={link} onChange={(e) => setLink(e.target.value)} style={{ flex: '2 1 240px', width: 'auto' }} />
          {modules.length > 0 && (
            <select aria-label="Week / module" value={moduleId} onChange={(e) => setModuleId(e.target.value)} style={{ width: 'auto' }}>
              <option value="">No module</option>
              {modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </select>
          )}
          <button className="btn primary sm" type="submit">Add link</button>
        </form>
      )}
      {canEdit && mode === 'file' && (
        <form className="row" onSubmit={uploadFile} noValidate>
          <input type="text" aria-label="Material title" placeholder="Title (e.g. Week 3 slides)" value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: '1 1 200px', width: 'auto' }} />
          {modules.length > 0 && (
            <select aria-label="Week / module" value={moduleId} onChange={(e) => setModuleId(e.target.value)} style={{ width: 'auto' }}>
              <option value="">No module</option>
              {modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </select>
          )}
          <FilePicker key={inputKey} id="material-file" ariaLabel="Material file" files={file ? [file] : []} onChange={(l) => setFile(l[0] || null)} />
          <button className="btn primary sm" type="submit">Upload</button>
        </form>
      )}
      <ul className="feed">
        {list.map((m) => (
          <li key={m.id} className="section-head">
            <span className="stack" style={{ gap: 2 }}>
              <strong>{m.title}</strong>
              {m.kind === 'link' ? (
                <a className="file" href={m.fileUrl} target="_blank" rel="noopener noreferrer"><Icon name="link" size={15} />{m.fileName} ↗</a>
              ) : (
                <FileTag name={m.fileName} url={m.fileUrl} />
              )}
            </span>
            <span className="row" style={{ gap: 8 }}>
              <span className="window">{formatDate(m.uploadedAt)}</span>
              {m.kind === 'link' ? (
                <a className="btn sm" href={m.fileUrl} target="_blank" rel="noopener noreferrer">Open</a>
              ) : (
                <a className="btn sm" href={m.fileUrl} download={m.fileName}><Icon name="download" size={15} />Download</a>
              )}
              {canEdit && <button className="linkish" type="button" onClick={() => remove(m)}>Delete</button>}
            </span>
          </li>
        ))}
      </ul>
      {list.length === 0 && <p className="muted small" style={{ margin: 0 }}>No materials yet.</p>}
    </section>
  );
}
