import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { PageHead, Flash } from '../../components/ui.jsx';
import Icon from '../../components/Icon.jsx';
import { GPA_WARNING } from '../../components/AcademicAlerts.jsx';
import { t, useLang } from '../../i18n.js';

// NEW: student transcript with credits-weighted GPA (course-service)
export default function Transcript({ go }) {
  useLang();
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    api('/courses/transcript').then(setData).catch((e) => setMsg({ type: 'err', text: e.message }));
  }, []);

  if (!data) return <><PageHead role="Student" title="Transcript" /><Flash msg={msg} /></>;

  return (
    <>
      <PageHead role="Student" title="Transcript" />
      <div className="stats">
        <div className="panel stat tone-accent"><span className="si"><Icon name="award" size={18} /></span><span className="k">GPA</span><span className="v grade">{data.gpa === null ? '—' : data.gpa.toFixed(2)}</span></div>
        <div className="panel stat tone-ok"><span className="si"><Icon name="check" size={18} /></span><span className="k">Credits graded</span><span className="v">{data.gradedCredits}</span></div>
        <div className="panel stat tone-violet"><span className="si"><Icon name="book" size={18} /></span><span className="k">Credits enrolled</span><span className="v">{data.totalCredits}</span></div>
        <div className="panel stat tone-teal"><span className="si"><Icon name="layers" size={18} /></span><span className="k">Classes</span><span className="v">{data.courses.length}</span></div>
      </div>

      {data.gpa !== null && data.gpa < GPA_WARNING && (
        <div className="alert-box danger" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <strong>{t('Academic warning: GPA {gpa} is below 2.00', { gpa: data.gpa.toFixed(2) })}</strong>
            <div className="small">Talk to your advisor. Retaking or improving a low grade raises your GPA.</div>
          </div>
        </div>
      )}
      <div className="panel table-box">
        <table>
          <thead>
            <tr><th>Course ID</th><th>Course name</th><th>Teacher</th><th className="c">Credits</th><th>Status</th><th className="c">Grade</th><th className="c">Points</th></tr>
          </thead>
          <tbody>
            {data.courses.map((c) => (
              <tr key={c.id}>
                <td className="mono">{c.code}</td>
                <td><button className="row-link" type="button" onClick={() => go({ page: 'course', courseId: c.id })}>{c.name}</button></td>
                <td>{c.teacher}</td>
                <td className="c mono">{c.credits}</td>
                <td>{c.status === 'ended' ? <span className="pill">Ended</span> : <span className="pill ok">In progress</span>}</td>
                <td className="c grade">{c.grade || <span className="muted small">—</span>}</td>
                <td className="c mono">{c.gradePoint === null ? '—' : c.gradePoint.toFixed(1)}</td>
              </tr>
            ))}
            {data.courses.length === 0 && <tr><td colSpan="7" className="muted">You have not enrolled in any class yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        GPA = Σ(grade points × credits) ÷ Σ(credits of graded classes). Scale:{' '}
        {Object.entries(data.scale).map(([g, p]) => `${g} ${p}`).join(' · ')}
      </p>
    </>
  );
}
