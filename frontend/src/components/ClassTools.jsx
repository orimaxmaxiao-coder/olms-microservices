import { useState } from 'react';
import { api } from '../api.js';
import { Flash } from './ui.jsx';

export { parseStudentIds } from '../lib.js';
import { parseStudentIds } from '../lib.js';

export function ImportStudents({ courseId, onDone }) {
  const [msg, setMsg] = useState(null);
  const [key, setKey] = useState(0);

  async function pick(e) {
    const file = e.target.files[0];
    if (!file) return;
    setMsg(null);
    try {
      const ids = parseStudentIds(await file.text());
      if (ids.length === 0) throw new Error('No student IDs found. Put one ID per line, or a column called user_id.');
      const r = await api(`/courses/${courseId}/import`, { method: 'POST', body: { userIds: ids } });
      const parts = [
        `Added ${r.added.length}`,
        r.already.length && `${r.already.length} already in the class`,
        r.notFound.length && `not found: ${r.notFound.join(', ')}`,
        r.notStudent.length && `not students: ${r.notStudent.join(', ')}`,
        r.full.length && `class full, not added: ${r.full.join(', ')}`
      ].filter(Boolean);
      setMsg({ type: r.notFound.length || r.full.length || r.notStudent.length ? 'err' : 'ok', text: `${parts.join(' · ')}.` });
      onDone();
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
    setKey(key + 1);
  }

  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="btn sm" style={{ alignSelf: 'flex-start', cursor: 'pointer' }}>
        Import students (CSV)
        <input key={key} type="file" accept=".csv,.txt" onChange={pick} style={{ display: 'none' }} />
      </label>
      <span className="muted small">One student ID per line, or a column named user_id. Students must already have an account.</span>
      <Flash msg={msg} />
    </div>
  );
}

// NEW: copy this class (modules, materials, assignments and quizzes - no students, no submissions)
export function CopyCourse({ course, earliest, go }) {
  const tomorrow = new Date(); tomorrow.setHours(8, 0, 0, 0); tomorrow.setDate(tomorrow.getDate() + 1);
  const suggested = earliest ? Math.max(0, Math.ceil((tomorrow - new Date(earliest)) / 864e5)) : 0;
  const [f, setF] = useState(null);
  const [msg, setMsg] = useState(null);

  async function copy() {
    if (!f.code.trim()) return setMsg({ type: 'err', text: 'Give the new class an ID.' });
    try {
      const r = await api(`/courses/${course.id}/copy`, { method: 'POST', body: { code: f.code.trim(), name: f.name.trim(), shiftDays: Number(f.shift) || 0 } });
      go({ page: 'class', id: r.id, flash: `✓ Copy successful: ${course.code} was copied to ${f.code.trim()}. Weeks and materials are here; assignments and quizzes arrive in a few seconds (copied by their own services).` });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  if (!f) return <button className="btn" type="button" onClick={() => setF({ code: `${course.code}-copy`, name: course.name, shift: String(suggested) })}>Copy class</button>;
  return (
    <div className="panel stack copy-box" style={{ padding: 16 }}>
      <h3>Copy this class</h3>
      <span className="muted small">Copies modules, materials, assignments and quizzes. Students, submissions and scores are not copied.</span>
      <Flash msg={msg} />
      <div className="field"><label htmlFor="cp-code">New class ID :</label><input id="cp-code" type="text" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></div>
      <div className="field"><label htmlFor="cp-name">Name :</label><input id="cp-name" type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      <div className="field">
        <label htmlFor="cp-shift">Move dates by :</label>
        <span className="row small" style={{ gap: 8 }}>
          <input id="cp-shift" className="score-input" type="number" value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value })} /> days
          <span className="muted">(suggested: first item starts tomorrow)</span>
        </span>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn sm" type="button" onClick={() => setF(null)}>Cancel</button>
        <button className="btn primary sm" type="button" onClick={copy}>Copy class</button>
      </div>
    </div>
  );
}
