import { useState } from 'react';
import { api, toLocalInput } from '../api.js';
import { Flash } from './ui.jsx';

// NEW: teacher edits or deletes an assignment (assignment-service). Not a <form>: it sits inside the score form.
export default function AssignmentEditor({ assignment, courseId, onSaved, onClose, go }) {
  const [f, setF] = useState({
    title: assignment.title, instructions: assignment.instructions || '',
    start: toLocalInput(assignment.startDate), end: toLocalInput(assignment.dueDate),
    max: assignment.maxScore, lateDays: assignment.lateDays || 0, isGroup: Boolean(assignment.isGroup)
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save() {
    if (!f.title.trim() || !f.start || !f.end) return setMsg({ type: 'err', text: 'Fill in the title, start time and end time.' });
    if (new Date(f.start) >= new Date(f.end)) return setMsg({ type: 'err', text: 'End time must be after start time.' });
    try {
      await api(`/assignments/${assignment.id}`, {
        method: 'PUT',
        body: {
          title: f.title.trim(), instructions: f.instructions.trim(),
          startDate: new Date(f.start).toISOString(), dueDate: new Date(f.end).toISOString(),
          maxScore: Number(f.max), lateDays: Number(f.lateDays) || 0, isGroup: f.isGroup
        }
      });
      onSaved('Assignment updated. Students are told if the deadline changed.');
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }
  async function remove() {
    try {
      const r = await api(`/assignments/${assignment.id}`, { method: 'DELETE' });
      go({ page: 'class', id: courseId, flash: r.message });
    } catch (e) {
      setConfirmDelete(false);
      setMsg({ type: 'err', text: e.message });
    }
  }

  return (
    <div className="panel stack" style={{ padding: 20, maxWidth: 640 }}>
      <h3>Edit assignment</h3>
      <Flash msg={msg} />
      <div className="field"><label htmlFor="ea-title">Title :</label><input id="ea-title" type="text" value={f.title} onChange={set('title')} /></div>
      <div className="field"><label htmlFor="ea-start">Start time :</label><input id="ea-start" type="datetime-local" value={f.start} onChange={set('start')} /></div>
      <div className="field"><label htmlFor="ea-end">End time :</label><input id="ea-end" type="datetime-local" value={f.end} onChange={set('end')} /></div>
      <div className="field"><label htmlFor="ea-max">Max score :</label><input id="ea-max" type="number" min="1" max="100" value={f.max} onChange={set('max')} /></div>
      <div className="field"><label htmlFor="ea-late">Late work (days) :</label><input id="ea-late" type="number" min="0" max="30" value={f.lateDays} onChange={set('lateDays')} /></div>
      <div className="field">
        <span style={{ fontWeight: 500, fontSize: 14 }}>Group work :</span>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.isGroup} onChange={set('isGroup')} /> Group assignment</label>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <label htmlFor="ea-ins" style={{ fontWeight: 500, fontSize: 14 }}>Work instructions :</label>
        <textarea id="ea-ins" value={f.instructions} onChange={set('instructions')} />
      </div>
      {confirmDelete ? (
        <div className="confirm" role="alertdialog" aria-label="Confirm delete assignment">
          <span>Delete <strong>{assignment.title}</strong> and every submitted file and score? This cannot be undone.</span>
          <span className="row">
            <button className="btn danger sm" type="button" onClick={remove}>Yes, delete</button>
            <button className="btn sm" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </span>
        </div>
      ) : (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button className="btn danger sm" type="button" onClick={() => setConfirmDelete(true)}>Delete assignment</button>
          <span className="row">
            <button className="btn" type="button" onClick={onClose}>Cancel</button>
            <button className="btn primary" type="button" onClick={save}>Save changes</button>
          </span>
        </div>
      )}
    </div>
  );
}
