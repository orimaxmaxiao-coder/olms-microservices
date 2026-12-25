import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { Flash, STATUS } from './ui.jsx';
import { Title } from './Icon.jsx';

// NEW: the class organised by week / module. Modules come from course-service; the items inside
// come from three services (materials: course-service, assignments: assignment-service, quizzes: quiz-service).
export default function Modules({ courseId, role, canEdit, go, onChange }) {
  const teacher = role === 'teacher';
  const [d, setD] = useState(null);
  const [form, setForm] = useState(null);          // { id?, title, description }
  const [confirmDel, setConfirmDel] = useState(null);
  const [msg, setMsg] = useState(null);

  const load = () =>
    Promise.all([
      api(`/courses/${courseId}/modules`),
      api(`/courses/${courseId}/materials`),
      teacher ? api(`/assignments/course/${courseId}/summary`).then((x) => x.assignments) : api(`/assignments/mine/${courseId}`).then((x) => x.assignments),
      api(`/quizzes/course/${courseId}`)
    ])
      .then(([modules, materials, assignments, quizzes]) => setD({ modules, materials, assignments, quizzes }))
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, [courseId]);

  async function run(fn, ok) {
    setMsg(null);
    try {
      const r = await fn();
      if (ok !== false) setMsg({ type: 'ok', text: ok || r.message });
      setForm(null);
      setConfirmDel(null);
      await load();
      onChange?.();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  const saveModule = () => {
    const body = { title: form.title.trim(), description: form.description.trim() };
    if (!body.title) return setMsg({ type: 'err', text: 'Give the module a title.' });
    return run(() => (form.id ? api(`/courses/${courseId}/modules/${form.id}`, { method: 'PUT', body }) : api(`/courses/${courseId}/modules`, { method: 'POST', body })), `“${body.title}” saved.`);
  };
  const move = (m, dir) => run(() => api(`/courses/${courseId}/modules/${m.id}`, { method: 'PUT', body: { move: dir } }), false);
  // move one item to another module — each item lives in its own service
  const moveItem = (kind, id, moduleId) => {
    const body = { moduleId: moduleId ? Number(moduleId) : null };
    const url = kind === 'material' ? `/courses/${courseId}/materials/${id}/module` : kind === 'assignment' ? `/assignments/${id}/module` : `/quizzes/${id}/module`;
    return run(() => api(url, { method: 'PUT', body }), false);
  };

  if (!d) return <Flash msg={msg} />;

  const items = (moduleId) => [
    ...d.materials.filter((x) => (x.moduleId ?? null) === moduleId).map((x) => ({ kind: 'material', x })),
    ...d.assignments.filter((x) => (x.moduleId ?? null) === moduleId).map((x) => ({ kind: 'assignment', x })),
    ...d.quizzes.filter((x) => (x.moduleId ?? null) === moduleId).map((x) => ({ kind: 'quiz', x }))
  ];
  const groups = [...d.modules.map((m) => ({ m, list: items(m.id) })), { m: null, list: items(null) }].filter((g) => g.m || g.list.length);

  const openItem = ({ kind, x }) => {
    if (kind === 'assignment') {
      if (teacher) return go({ page: 'assignment', id: x.id, courseId });
      return x.status === 'open' || x.status === 'late' ? go({ page: 'submit', courseId }) : null;
    }
    if (kind === 'quiz') {
      if (teacher) return go({ page: 'quiz-results', id: x.id, courseId });
      if (x.done) return go({ page: 'quiz', id: x.id, courseId, review: true });
      return x.status === 'open' ? go({ page: 'quiz', id: x.id, courseId }) : null;
    }
    return null;
  };

  const row = (it) => {
    const { kind, x } = it;
    const icon = kind === 'material' ? (x.kind === 'link' ? '🔗' : '📄') : kind === 'assignment' ? '📝' : '❓';
    const done = !teacher && ((kind === 'assignment' && x.submitted) || (kind === 'quiz' && x.done));
    return (
      <li key={`${kind}-${x.id}`} className={`mod-item ${done ? 'done' : ''}`}>
        <span className="mod-icon" aria-hidden="true">{done ? '✅' : icon}</span>
        <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
          {kind === 'material' ? (
            <a href={x.fileUrl} target="_blank" rel="noopener noreferrer" className="row-link">{x.title}{x.kind === 'link' ? ' ↗' : ''}</a>
          ) : (
            <button className="row-link" type="button" onClick={() => openItem(it)}>{kind === 'quiz' ? 'Quiz: ' : ''}{x.title}</button>
          )}
          <span className="window">
            {kind === 'material' && (x.kind === 'link' ? `Link · ${x.fileName}` : <>Material · {x.fileName} · <a href={x.fileUrl} download={x.fileName} className="text-link">Download</a></>)}
            {kind === 'assignment' && <>Due {formatDate(x.dueDate)}{x.isGroup ? ' · group' : ''}{!teacher && x.score !== null ? ` · score ${x.score}/${x.maxScore}` : ''}{teacher ? ` · ${x.submitted} submitted` : ''}</>}
            {kind === 'quiz' && <>Closes {formatDate(x.dueDate)}{!teacher && x.done ? ` · score ${x.score}/${x.maxScore}` : ''}{teacher ? ` · ${x.attempts}/${x.students} finished` : ''}</>}
          </span>
        </span>
        {kind !== 'material' && STATUS[x.status]}
        {teacher && canEdit && (
          <select className="mod-move" aria-label={`Move ${x.title} to module`} value={x.moduleId ?? ''} onChange={(e) => moveItem(kind, x.id, e.target.value)}>
            <option value="">No module</option>
            {d.modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        )}
      </li>
    );
  };

  return (
    <section className="stack">
      <div className="section-head">
        <Title icon="layers" tone="accent">Weeks / modules</Title>
        {teacher && canEdit && !form && <button className="btn primary sm" type="button" onClick={() => setForm({ title: `Week ${d.modules.length + 1}: `, description: '' })}>+ New module</button>}
      </div>
      <Flash msg={msg} />
      {form && (
        <div className="panel stack" style={{ padding: 16, maxWidth: 560 }}>
          <input type="text" aria-label="Module title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea aria-label="Module description" placeholder="What this week is about (optional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} style={{ minHeight: 60 }} />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn sm" type="button" onClick={() => setForm(null)}>Cancel</button>
            <button className="btn primary sm" type="button" onClick={saveModule}>Save module</button>
          </div>
        </div>
      )}
      {groups.map(({ m, list }, gi) => (
        <details key={m ? m.id : 'none'} className="panel module" open>
          <summary>
            <span className="stack" style={{ gap: 2 }}>
              <strong>{m ? m.title : 'Not in a module'}</strong>
              {m?.description && <span className="muted small">{m.description}</span>}
            </span>
            <span className="muted small">{list.length} item(s)</span>
          </summary>
          {teacher && canEdit && m && (
            <div className="row small mod-tools">
              <button className="linkish" type="button" disabled={gi === 0} onClick={() => move(m, 'up')}>↑ Up</button>
              <button className="linkish" type="button" disabled={gi >= d.modules.length - 1} onClick={() => move(m, 'down')}>↓ Down</button>
              <button className="linkish" type="button" onClick={() => setForm({ id: m.id, title: m.title, description: m.description })}>Edit</button>
              {confirmDel === m.id ? (
                <span className="row" style={{ gap: 6 }}>
                  Delete this module? Its items stay in the class.
                  <button className="btn danger sm" type="button" onClick={() => run(() => api(`/courses/${courseId}/modules/${m.id}`, { method: 'DELETE' }))}>Yes, delete</button>
                  <button className="btn sm" type="button" onClick={() => setConfirmDel(null)}>Cancel</button>
                </span>
              ) : (
                <button className="linkish" type="button" onClick={() => setConfirmDel(m.id)}>Delete</button>
              )}
            </div>
          )}
          <ul className="mod-list">
            {list.map(row)}
            {list.length === 0 && <li className="muted small" style={{ padding: '6px 4px' }}>Nothing here yet{teacher ? ' — pick this module when you create an assignment, quiz or material, or move an item here.' : '.'}</li>}
          </ul>
        </details>
      ))}
      {groups.length === 0 && <p className="muted small" style={{ margin: 0 }}>No modules yet.</p>}
    </section>
  );
}
