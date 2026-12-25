import { useEffect, useState } from 'react';
import { api, getSession } from '../../api.js';
import { PageHead, Flash, courseColor, FilePicker } from '../../components/ui.jsx';
import { t, useLang } from '../../i18n.js';
import AcademicAlerts from '../../components/AcademicAlerts.jsx';
import { Title } from '../../components/Icon.jsx';

// Student main page.
// Active tab: my enrolled classes ("Submit work" only when the class has an open assignment) + classes I can enroll in.
// Ended tab: my finished classes with the final grade.
export default function StudentClasses({ go, initialTab, flash }) {
  useLang();
  const [courses, setCourses] = useState([]);
  const [tab, setTab] = useState(initialTab || 'open');
  const [msg, setMsg] = useState(flash ? { type: 'ok', text: flash } : null);
  const [proof, setProof] = useState({}); // NEW (SRS FR-05): courseId -> chosen payment proof file

  // classes from course-service + open-assignment counts from assignment-service
  const load = () =>
    Promise.all([api('/courses'), api('/assignments/open-counts')])
      .then(([list, open]) => setCourses(list.map((c) => ({ ...c, openAssignments: c.isEnrolled && c.status === 'open' ? open[c.id] || 0 : 0 }))))
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  useEffect(() => {
    load();
  }, []);

  async function enroll(c) {
    setMsg(null);
    try {
      await api(`/courses/${c.id}/enroll`, { method: 'POST' });
      setMsg({ type: 'ok', text: `Enrolled in ${c.code} ${c.name}.` });
      load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  // NEW (SRS FR-05): paid class — send the payment proof; an administrator approves it
  async function sendProof(c) {
    setMsg(null);
    const file = proof[c.id];
    if (!file) return setMsg({ type: 'err', text: 'Choose your payment proof (image or PDF) first.' });
    const fd = new FormData();
    fd.append('file', file);
    try {
      const r = await api(`/courses/${c.id}/payment`, { method: 'POST', formData: fd });
      setMsg({ type: 'ok', text: r.message });
      setProof({ ...proof, [c.id]: null });
      load();
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    }
  }

  const paidFooter = (c) => {
    if (c.payment === 'pending') return <span className="pill warn">Payment proof sent · waiting for approval</span>;
    return (
      <div className="stack" style={{ gap: 8 }}>
        {c.payment === 'rejected' && <span className="pill late">Rejected{c.paymentNote ? `: ${c.paymentNote}` : ''}</span>}
        <FilePicker id={`proof-${c.id}`} files={proof[c.id] ? [proof[c.id]] : []} accept=".png,.jpg,.jpeg,.pdf" label="Choose payment proof" ariaLabel="Payment proof"
          onChange={(f) => setProof({ ...proof, [c.id]: f[0] || null })} />
        <button className="btn primary" type="button" disabled={!proof[c.id]} onClick={() => sendProof(c)}>Send proof &amp; enroll</button>
      </div>
    );
  };

  const mine = courses.filter((c) => c.isEnrolled && c.status === 'open');
  const available = courses.filter((c) => !c.isEnrolled && c.status === 'open');
  const ended = courses.filter((c) => c.isEnrolled && c.status === 'ended');

  const card = (c, footer) => (
    <article key={c.id} className="panel course" style={{ '--course': courseColor(c.code) }}>
      <div className="top">
        <span className="mono">{c.code}</span>
        <span>{c.credits} credits</span>
      </div>
      <div className="name">{c.name}</div>
      <div>Teacher : {c.teacher}</div>
      <div>Seats : <span className="mono">{c.enrolled}/{c.seats}</span></div>
      {c.fee > 0 && <div>Fee : <strong className="mono">{c.fee.toLocaleString()} THB</strong></div>}
      {footer}
    </article>
  );

  return (
    <>
      <PageHead role="Student" title="Enroll in classes"
        sub={t('Welcome back, {name}. Here are your classes and what is open to join.', { name: getSession()?.user?.username || '' })}
        side={{ main: mine.length, label: t('My classes'), sub: t('{n} open to enroll', { n: available.length }), good: true }} />
      <div className="seg" role="tablist" aria-label="Class status" style={{ alignSelf: 'flex-start' }}>
        <button type="button" role="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}>
          Active classes<span className="count">{mine.length + available.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'ended'} onClick={() => setTab('ended')}>
          Ended classes<span className="count">{ended.length}</span>
        </button>
      </div>
      <Flash msg={msg} />
      <AcademicAlerts go={go} />

      {tab === 'open' && (
        <>
          <section className="stack">
            <Title icon="book" tone="accent">My classes</Title>
            <div className="cards">
              {mine.map((c) =>
                card(
                  c,
                  <div className="actions-row">
                    <span className="pill ok">Enrolled ✓</span>
                    <button className="btn sm" type="button" onClick={() => go({ page: 'course', courseId: c.id })}>Open class</button>
                    {c.openAssignments > 0 && (
                      <button className="btn primary sm" type="button" onClick={() => go({ page: 'submit', courseId: c.id })}>
                        Submit work ({c.openAssignments})
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
            {mine.length === 0 && <div className="panel empty">You have not enrolled in any class yet.</div>}
          </section>

          <section className="stack">
            <Title icon="plus" tone="ok">Available to enroll</Title>
            <div className="cards">
              {available.map((c) =>
                card(
                  c,
                  c.enrolled >= c.seats ? (
                    <button className="btn" type="button" disabled>Full</button>
                  ) : c.fee > 0 ? (
                    paidFooter(c)
                  ) : (
                    <button className="btn primary" type="button" onClick={() => enroll(c)}>Enroll</button>
                  )
                )
              )}
            </div>
            {available.length === 0 && <div className="panel empty">No other classes are open right now.</div>}
          </section>
        </>
      )}

      {tab === 'ended' && (
        <>
          <div className="panel table-box">
            <table>
              <thead>
                <tr>
                  <th>Course ID</th>
                  <th>Course name</th>
                  <th>Teacher</th>
                  <th>Credits</th>
                  <th>Grade</th>
                </tr>
              </thead>
              <tbody>
                {ended.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.code}</td>
                    <td>
                      <button className="row-link" type="button" onClick={() => go({ page: 'course', courseId: c.id })}>{c.name}</button>
                    </td>
                    <td>{c.teacher}</td>
                    <td className="mono">{c.credits}</td>
                    <td className="grade">{c.grade || <span className="muted small">—</span>}</td>
                  </tr>
                ))}
                {ended.length === 0 && (
                  <tr><td colSpan="5" className="muted">No ended classes yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
