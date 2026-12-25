import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Flash } from './ui.jsx';
import { Title } from './Icon.jsx';

// NEW: teacher manages the student groups of a class (assignment-service)
export function TeacherGroups({ courseId, canEdit }) {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null); // { id?, name, studentIds:Set }
  const [size, setSize] = useState(3);
  const [msg, setMsg] = useState(null);

  const load = () => api(`/assignments/groups/${courseId}`).then(setData).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, [courseId]);

  async function run(fn, ok) {
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ type: 'ok', text: ok || r.message });
      setEditing(null);
      load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  const save = () => {
    const body = { name: editing.name.trim(), studentIds: [...editing.studentIds] };
    if (!body.name) return setMsg({ type: 'err', text: 'Give the group a name.' });
    return run(
      () => (editing.id ? api(`/assignments/group/${editing.id}`, { method: 'PUT', body }) : api(`/assignments/groups/${courseId}`, { method: 'POST', body })),
      `${body.name} saved.`
    );
  };
  const toggle = (sid) => {
    const next = new Set(editing.studentIds);
    next.has(sid) ? next.delete(sid) : next.add(sid);
    setEditing({ ...editing, studentIds: next });
  };

  if (!data) return <Flash msg={msg} />;
  // students that can be picked: the group's own members + students without a group
  const pickable = editing
    ? [...(data.groups.find((g) => g.id === editing.id)?.members || []), ...data.ungrouped]
    : [];

  return (
    <section className="stack">
      <div className="section-head">
        <Title icon="group" tone="violet">Groups <span className="muted small">(for group assignments)</span></Title>
        {canEdit && !editing && (
          <span className="row" style={{ gap: 8 }}>
            {data.ungrouped.length > 0 && (
              <span className="row small" style={{ gap: 6 }}>
                <button className="btn sm" type="button" onClick={() => run(() => api(`/assignments/groups/${courseId}/auto`, { method: 'POST', body: { size: Number(size) } }))}>
                  Auto-group the rest
                </button>
                in groups of
                <input className="score-input" type="number" min="2" max="10" value={size} onChange={(e) => setSize(e.target.value)} aria-label="Group size" />
              </span>
            )}
            <button className="btn primary sm" type="button" onClick={() => setEditing({ name: `Group ${data.groups.length + 1}`, studentIds: new Set() })}>+ New group</button>
          </span>
        )}
      </div>
      <Flash msg={msg} />

      {editing && (
        <div className="panel stack" style={{ padding: 16, maxWidth: 560 }}>
          <div className="field">
            <label htmlFor="g-name">Group name :</label>
            <input id="g-name" type="text" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          </div>
          <span className="muted small">Members (students already in another group are not listed)</span>
          <div className="stack" style={{ gap: 4 }}>
            {pickable.map((st) => (
              <label key={st.studentId} className={`choice ${editing.studentIds.has(st.studentId) ? 'picked' : ''}`} style={{ padding: '6px 10px' }}>
                <input type="checkbox" checked={editing.studentIds.has(st.studentId)} onChange={() => toggle(st.studentId)} />
                <span>{st.username} <span className="mono small muted">{st.userId}</span></span>
              </label>
            ))}
            {pickable.length === 0 && <span className="muted small">Every student is already in a group.</span>}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn sm" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary sm" type="button" onClick={save}>Save group</button>
          </div>
        </div>
      )}

      <div className="cards">
        {data.groups.map((g) => (
          <div key={g.id} className="panel course" style={{ gap: 8 }}>
            <div className="section-head">
              <strong>{g.name}</strong>
              {canEdit && (
                <span className="row" style={{ gap: 10 }}>
                  <button className="linkish" type="button" onClick={() => setEditing({ id: g.id, name: g.name, studentIds: new Set(g.members.map((m) => m.studentId)) })}>Edit</button>
                  <button className="linkish" type="button" onClick={() => run(() => api(`/assignments/group/${g.id}`, { method: 'DELETE' }), `${g.name} deleted.`)}>Delete</button>
                </span>
              )}
            </div>
            <span className="small">{g.members.map((m) => m.username).join(', ') || <span className="muted">No members</span>}</span>
          </div>
        ))}
      </div>
      {data.groups.length === 0 && <p className="muted small" style={{ margin: 0 }}>No groups yet.</p>}
      {data.ungrouped.length > 0 && data.groups.length > 0 && (
        <p className="muted small" style={{ margin: 0 }}>Not in a group: {data.ungrouped.map((s) => s.username).join(', ')}</p>
      )}
    </section>
  );
}

// student: "my group" line
export function MyGroup({ group }) {
  if (!group) return null;
  return (
    <div className="panel row small" style={{ padding: '10px 14px', gap: 8 }}>
      <span className="pill ok">My group</span>
      <strong>{group.name}</strong>
      <span className="muted">{group.members.map((m) => m.username).join(', ')}</span>
    </div>
  );
}
