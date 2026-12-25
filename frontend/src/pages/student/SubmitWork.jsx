import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash, STATUS, FilePicker } from '../../components/ui.jsx';
import { FileList, History } from '../../components/History.jsx';
import { MyGroup } from '../../components/Groups.jsx';

// Open assignments of one class (only those between their start and end time)
export default function SubmitWork({ courseId, go }) {
  const [data, setData] = useState(null);
  const [files, setFiles] = useState({});
  const [msg, setMsg] = useState(null);

  const load = () => api(`/assignments/open/${courseId}`).then(setData).catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, [courseId]);

  async function submit(a) {
    setMsg(null);
    const chosen = files[a.id] || [];
    if (chosen.length === 0) return setMsg({ type: 'err', text: `Choose at least one file for "${a.title}" first.` });
    if (chosen.length > 10) return setMsg({ type: 'err', text: 'You can upload at most 10 files at once.' });
    const fd = new FormData();
    for (const f of chosen) fd.append('files', f);
    try {
      const r = await api(`/submissions/${a.id}`, { method: 'POST', formData: fd });
      setFiles({ ...files, [a.id]: [] });
      setMsg({ type: 'ok', text: `Submitted ${chosen.length} file(s) for ${a.title} as version ${r.version}${r.isLate ? ' (marked late)' : ''}.` });
      load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  const course = data?.course;
  const list = data?.assignments || [];

  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb">
        <button type="button" onClick={() => go({ page: 'classes' })}>Enroll in classes</button>
        <span>›</span>
        {course ? (
          <button type="button" onClick={() => go({ page: 'course', courseId: course.id })}>{course.code} {course.name}</button>
        ) : (
          <span>…</span>
        )}
        <span>›</span>
        <span>Submit the work</span>
      </nav>
      <div className="page-head">
        <span className="eyebrow">Student</span>
        <h2>Submit the work</h2>
      </div>
      <Flash msg={msg} />
      {list.some((a) => a.isGroup) && <MyGroup group={data?.myGroup} />}

      {list.map((a) => (
        <section key={a.id} className="panel stack" style={{ padding: 20 }}>
          <div className="section-head">
            <h3>{a.title} {STATUS[a.status]} {a.isGroup && <span className="pill">Group</span>}</h3>
            <span className="row" style={{ gap: 6 }}>
              {a.submitted ? <span className="pill ok">Submitted</span> : <span className="pill warn">Not submitted</span>}
              {a.isLate && <span className="pill late">Late</span>}
            </span>
          </div>
          {a.instructions && <p style={{ margin: 0 }}>{a.instructions}</p>}
          {a.isGroup && (
            <div className="muted small">
              {data.myGroup ? `Group assignment: your upload counts for everyone in ${data.myGroup.name}.` : 'Group assignment, but you are not in a group yet — you will submit on your own.'}
            </div>
          )}
          <div className="window">
            Open {formatDate(a.startDate)} – <strong>{formatDate(a.dueDate)}</strong> · Max score {a.maxScore}
            {a.lateDays > 0 && <> · late work accepted until <strong>{formatDate(a.lateUntil)}</strong></>}
          </div>
          {a.submitted && (
            <div className="row small">
              <FileList files={a.files} />
              <span className="muted">v{a.version} · submitted {formatDate(a.submittedAt)}</span>
              <span>Score: <strong className="mono">{a.score === null ? 'not scored yet' : `${a.score}/${a.maxScore}`}</strong></span>
            </div>
          )}
          {a.submitted && <History url={`/submissions/${a.id}/history`} versions={a.version} />}
          {a.feedback && <div className="feedback-box"><strong>Teacher's feedback:</strong> {a.feedback}</div>}
          {a.status === 'late' && <div className="flash err">The deadline has passed. You can still submit, but it will be marked late.</div>}
          <div className="row">
            <FilePicker multiple id={`file-${a.id}`} ariaLabel={`Files for ${a.title}`} files={files[a.id] || []} onChange={(l) => setFiles({ ...files, [a.id]: l })} />
            <button className="btn primary sm" type="button" onClick={() => submit(a)}>
              {a.submitted ? `Submit as version ${a.version + 1}` : 'Upload & Submit'}
            </button>
            <span className="muted small">{(files[a.id] || []).length > 0 ? `${files[a.id].length} file(s) chosen` : 'You can choose several files (max 10).'}</span>
          </div>
        </section>
      ))}

      {data && list.length === 0 && (
        <div className="panel empty">This class has no open assignment right now.</div>
      )}
    </>
  );
}
