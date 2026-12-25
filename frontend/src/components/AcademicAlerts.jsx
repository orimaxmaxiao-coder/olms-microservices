import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import { t, useLang } from '../i18n.js';

// NEW (SRS G-02): early warning for the student — GPA below 2.00 and missed check-ins.
// Data: course-service (transcript / GPA) and attendance-service (missed check-ins in open classes).
export const GPA_WARNING = 2.0;

export default function AcademicAlerts({ go }) {
  useLang();
  const [gpa, setGpa] = useState(null);
  const [missed, setMissed] = useState([]);

  useEffect(() => {
    api('/courses/transcript').then((t) => setGpa(t.gpa)).catch(() => {});
    api('/attendance/mine/absences').then(setMissed).catch(() => {});
  }, []);

  const lowGpa = gpa !== null && gpa < GPA_WARNING;
  if (!lowGpa && missed.length === 0) return null;
  return (
    <div className="stack alerts" role="region" aria-label="Academic alerts">
      {lowGpa && (
        <div className="alert-box danger" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <strong>{t('Academic warning: your GPA is {gpa}', { gpa: gpa.toFixed(2) })}</strong>
            <div className="small">A GPA below 2.00 puts you at academic risk. Talk to your advisor and plan which classes to improve.</div>
          </div>
          {go && <button className="btn sm" type="button" onClick={() => go({ page: 'transcript' })}>Open transcript</button>}
        </div>
      )}
      {missed.map((m) => (
        <div key={m.courseId} className="alert-box warn" role="status">
          <Icon name="clock" size={20} />
          <div>
            <strong>{t('Attendance reminder: {course}', { course: `${m.code} ${m.name}` })}</strong>
            <div className="small">
              {t('You missed {missed} of {total} check-ins (last: {last}). Your attendance rate is {rate}%.', { missed: m.missed, total: m.sessions, last: m.lastMissed?.title || '—', rate: m.rate })}
            </div>
          </div>
          {go && <button className="btn sm" type="button" onClick={() => go({ page: 'course', courseId: m.courseId })}>Open class</button>}
        </div>
      ))}
    </div>
  );
}
