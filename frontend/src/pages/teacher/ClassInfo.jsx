import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash, ConfirmEnd, STATUS, courseColor } from '../../components/ui.jsx';
import { Announcements, Materials } from '../../components/CourseBoard.jsx';
import QuizList from '../../components/QuizList.jsx';
import { TeacherAttendance } from '../../components/Attendance.jsx';
import { TeacherGroups } from '../../components/Groups.jsx';
import Modules from '../../components/Modules.jsx';
import Forum from '../../components/Forum.jsx';
import Stats from '../../components/Stats.jsx';
import { ImportStudents, CopyCourse } from '../../components/ClassTools.jsx';
import { Bar, progressOf } from '../../components/Progress.jsx';
import Icon, { Title } from '../../components/Icon.jsx';

const GRADES = ['A', 'B+', 'B', 'C+', 'C', 'D+', 'D', 'F'];
// NEW: the class page is split into tabs so it is short (same idea as the student class page)
const TABS = [
  ['overview', 'Overview', 'layers'],
  ['assignments', 'Assignments', 'clipboard'],
  ['quizzes', 'Quizzes', 'quiz'],
  ['students', 'Students', 'users'],
  ['weeks', 'Weeks', 'calendar'],
  ['attendance', 'Attendance', 'check'],
  ['discussion', 'Discussion', 'forum']
];
const tabKey = (id) => `olms_class_tab_${id}`;
const savedTab = (id) => { try { return sessionStorage.getItem(tabKey(id)) || 'overview'; } catch { return 'overview'; } };
const EMPTY_A = { title: '', start: '', end: '', max: 10, lateDays: 0, instructions: '', isGroup: false, moduleId: '' };

// Class information page: summary, assignments, every student's scores, grades and End course
export default function ClassInfo({ courseId, go, flash }) {
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(flash ? { type: 'ok', text: flash } : null);
  const [removing, setRemoving] = useState(null); // NEW: student about to be removed
  const [showNew, setShowNew] = useState(false);
  const [aForm, setAForm] = useState(EMPTY_A);
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [modules, setModules] = useState([]);
  const [quizzes, setQuizzes] = useState([]);
  const [tab, setTabState] = useState(() => savedTab(courseId));
  const setTab = (t) => {
    setTabState(t);
    try { sessionStorage.setItem(tabKey(courseId), t); } catch { /* private window: just don't remember */ }
  };
  const setA = (k) => (e) => setAForm({ ...aForm, [k]: e.target.value });

  // Microservices: course-service gives the class + students + grades,
  // assignment-service gives the assignments + every student's scores. Merge them here.
  // NEW: modules (course-service), quiz progress (quiz-service) and attendance (attendance-service) for the progress column
  // attempt: a class that was just created or copied reaches the other services through RabbitMQ a moment later,
  // so for a short while they answer "not your class" - try again for a few seconds before showing an error
  const load = (attempt = 0) =>
    Promise.all([
      api(`/courses/${courseId}/summary`), api(`/assignments/course/${courseId}/summary`),
      api(`/courses/${courseId}/modules`).catch(() => []),
      api(`/quizzes/course/${courseId}/progress`).catch(() => ({ total: 0, done: {} })),
      api(`/attendance/course/${courseId}`).catch(() => ({ students: [] })),
      api(`/quizzes/course/${courseId}`).catch(() => [])
    ])
      .then(([c, a, mods, qp, att, qz]) => {
        setModules(mods);
        setQuizzes(qz);
        const started = a.assignments.filter((x) => x.status !== 'upcoming');
        const students = c.students.map((s) => {
          const sc = a.scores[s.studentId] || { cells: {}, total: 0, percent: null };
          const scores = {};
          for (const x of a.assignments) scores[x.id] = sc.cells[x.id] || { score: null, submitted: false };
          const at = att.students.find((x) => x.studentId === s.studentId) || { present: 0, sessions: 0 };
          const progress = progressOf({
            submitted: started.filter((x) => scores[x.id].submitted).length, assignments: started.length,
            quizzesDone: qp.done[s.studentId] || 0, quizzes: qp.total, attended: at.present, sessions: at.sessions
          });
          return { ...s, scores, total: sc.total, percent: sc.percent, progress };
        });
        setData({
          course: c.course,
          assignments: a.assignments,
          students,
          stats: {
            students: c.stats.students,
            graded: c.stats.graded,
            assignments: a.assignments.length,
            totalMax: a.totalMax,
            averagePercent: a.averagePercent
          }
        });
      })
      .catch((e) => {
        if (attempt < 10) return setTimeout(() => load(attempt + 1), 700);
        setMsg({ type: 'err', text: e.message });
      });
  useEffect(() => {
    load();
    // just copied: assignments and quizzes arrive through the course.copied event - look again after a moment
    if (flash) {
      const t1 = setTimeout(() => load(), 2500);
      const t2 = setTimeout(() => load(), 6000);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    }
    return undefined;
  }, [courseId]);

  async function run(fn, okText) {
    setMsg(null);
    try {
      await fn();
      if (okText) setMsg({ type: 'ok', text: okText });
      load();
      return true;
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
      return false;
    }
  }

  async function createAssignment(e) {
    e.preventDefault();
    const title = aForm.title.trim();
    if (!title || !aForm.start || !aForm.end) return setMsg({ type: 'err', text: 'Fill in the title, start time and end time.' });
    if (new Date(aForm.start) >= new Date(aForm.end)) return setMsg({ type: 'err', text: 'End time must be after start time.' });
    const ok = await run(
      () => api('/assignments', {
        method: 'POST',
        body: {
          courseId,
          title,
          startDate: new Date(aForm.start).toISOString(),
          dueDate: new Date(aForm.end).toISOString(),
          maxScore: Number(aForm.max) || 10,
          lateDays: Number(aForm.lateDays) || 0,
          isGroup: aForm.isGroup,
          moduleId: aForm.moduleId ? Number(aForm.moduleId) : null,
          instructions: aForm.instructions.trim()
        }
      }),
      `Assignment "${title}" created. Students see it from ${formatDate(aForm.start)} to ${formatDate(aForm.end)}.`
    );
    if (ok) {
      setAForm(EMPTY_A);
      setShowNew(false);
    }
  }

  async function saveEdit(e) {
    e.preventDefault();
    const ok = await run(
      () => api(`/courses/${courseId}`, { method: 'PUT', body: { name: editing.name.trim(), credits: Number(editing.credits), seats: Number(editing.seats) } }),
      'Class updated.'
    );
    if (ok) setEditing(null);
  }

  const setGrade = (s, grade) =>
    run(() => api(`/courses/${courseId}/grades/${s.studentId}`, { method: 'PUT', body: { grade: grade || null } }), `Grade saved for ${s.username}: ${grade || 'none'}.`);

  const endCourse = async () => {
    const ok = await run(() => api(`/courses/${courseId}/end`, { method: 'POST' }), 'Class ended. Scores and grades are now locked and students can see their grades.');
    if (ok) setConfirming(false);
  };

  if (!data) {
    return (
      <>
        <Crumbs go={go} />
        {msg?.type === 'err' ? <Flash msg={msg} /> : (
          <div className="panel empty">{flash ? 'Copy done — setting up the new class…' : 'Loading the class…'}</div>
        )}
      </>
    );
  }

  const { course, stats, assignments, students } = data;
  const ended = course.status === 'ended';
  const withProgress = students.filter((x) => x.progress !== null);
  const avgProgress = withProgress.length ? Math.round(withProgress.reduce((t, x) => t + x.progress, 0) / withProgress.length) : null;
  // what needs the teacher: handed-in work without a score, quiz answers to grade
  const toScore = assignments.filter((a) => a.submitted > a.scored).map((a) => ({ kind: 'assignment', id: a.id, title: a.title, n: a.submitted - a.scored }));
  const toGrade = quizzes.filter((q) => q.needsGrading > 0).map((q) => ({ kind: 'quiz', id: q.id, title: q.title, n: q.needsGrading }));
  const attention = [...toScore, ...toGrade];
  const count = {
    assignments: toScore.reduce((t, x) => t + x.n, 0),
    quizzes: toGrade.reduce((t, x) => t + x.n, 0)
  };

  return (
    <>
      <Crumbs go={go} course={course} />

      {/* header card */}
      <section className="panel course-hero" style={{ '--course': courseColor(course.code) }}>
        <div className="hero-top">
          <div className="stack" style={{ gap: 6 }}>
            <span className="eyebrow mono">{course.code} · {course.credits} credits</span>
            <h2>{course.name} {ended && <span className="pill">Ended</span>}</h2>
            <div className="row small hero-meta">
              <span><Icon name="users" size={15} /> {stats.students} / {course.seats} students</span>
              <span><Icon name="clipboard" size={15} /> {stats.assignments} assignments · {quizzes.length} quizzes</span>
              <span><Icon name="layers" size={15} /> {modules.length} weeks</span>
            </div>
          </div>
          <div className="row">
            {!ended && (
              <button className="btn" type="button" onClick={() => { setEditing({ name: course.name, credits: course.credits, seats: course.seats }); setConfirming(false); }}>
                Edit class
              </button>
            )}
            <CopyCourse course={course} earliest={assignments.map((a) => a.startDate).sort()[0]} go={go} />
            {!ended && <button className="btn danger" type="button" onClick={() => { setConfirming(true); setEditing(null); }}>End course</button>}
          </div>
        </div>
        {students.length > 0 && (
          <div className="hero-progress">
            <div className="row small" style={{ justifyContent: 'space-between', gap: 8 }}>
              <strong>Class progress</strong>
              <span className="muted">average of {students.length} student{students.length === 1 ? '' : 's'} · work submitted, quizzes taken, check-ins attended</span>
            </div>
            <Bar percent={avgProgress} />
          </div>
        )}
      </section>

      {confirming && <ConfirmEnd course={course} onYes={endCourse} onNo={() => setConfirming(false)} />}
      <Flash msg={msg} />

      {editing && (
        <form className="panel stack" style={{ padding: 20, maxWidth: 560 }} onSubmit={saveEdit} noValidate>
          <h3>Edit class</h3>
          <div className="field">
            <label htmlFor="e-name">Name :</label>
            <input id="e-name" type="text" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="e-credits">Credits :</label>
            <input id="e-credits" type="number" min="1" max="10" value={editing.credits} onChange={(e) => setEditing({ ...editing, credits: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="e-seats">Seats full :</label>
            <input id="e-seats" type="number" min="1" value={editing.seats} onChange={(e) => setEditing({ ...editing, seats: e.target.value })} />
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" type="submit">Save changes</button>
          </div>
        </form>
      )}

      {/* tabs */}
      <div className="course-tabs" role="tablist" aria-label="Class sections">
        {TABS.map(([key, label, icon]) => {
          const n = key === 'assignments' ? count.assignments : key === 'quizzes' ? count.quizzes : key === 'students' ? students.length : 0;
          const warn = key === 'assignments' || key === 'quizzes';
          return (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              <Icon name={icon} size={16} />{label}
              {n > 0 && <span className={warn ? 'tab-count' : 'tab-count quiet'} title={warn ? `${n} to score` : `${n} students`}>{n}</span>}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && (
        <>
      {/* summary */}
          <div className="stats">
        <div className="panel stat tone-accent"><span className="si"><Icon name="users" size={18} /></span><span className="k">Students</span><span className="v">{stats.students}<span className="muted small"> / {course.seats}</span></span></div>
        <div className="panel stat tone-accent"><span className="si"><Icon name="clipboard" size={18} /></span><span className="k">Assignments</span><span className="v">{stats.assignments}</span></div>
        <div className="panel stat tone-ok"><span className="si"><Icon name="percent" size={18} /></span><span className="k">Class average</span><span className="v">{stats.averagePercent === null ? '—' : `${stats.averagePercent}%`}</span></div>
        <div className="panel stat tone-violet"><span className="si"><Icon name="award" size={18} /></span><span className="k">Grades given</span><span className="v">{stats.graded}<span className="muted small"> / {stats.students}</span></span></div>
      </div>


          <div className="two-col">
            <section className="panel board stack">
              <Title icon="clock" tone="warn">Needs your attention</Title>
              {attention.length === 0 ? (
                <p className="muted small" style={{ margin: 0 }}>Nothing to score or grade right now.</p>
              ) : (
                <ul className="todo-list">
                  {attention.map((t) => (
                    <li key={`${t.kind}-${t.id}`}>
                      <span className={`todo-ic ${t.kind}`}><Icon name={t.kind === 'quiz' ? 'quiz' : 'clipboard'} size={16} /></span>
                      <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                        <strong className="ellipsis">{t.kind === 'quiz' ? 'Quiz: ' : ''}{t.title}</strong>
                        <span className="small due-soon">{t.n} {t.kind === 'quiz' ? `answer${t.n === 1 ? '' : 's'} to grade` : `submission${t.n === 1 ? '' : 's'} to score`}</span>
                      </span>
                      <button className="btn primary sm" type="button" onClick={() => go(t.kind === 'quiz' ? { page: 'quiz-results', id: t.id, courseId } : { page: 'assignment', id: t.id, courseId })}>
                        {t.kind === 'quiz' ? 'Grade' : 'Score'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Stats assignments={assignments} students={students} compact />
          </div>

          <div className="two-col">
            <Announcements courseId={course.id} canEdit={!ended} />
            <Materials courseId={course.id} canEdit={!ended} modules={modules} />
          </div>
        </>
      )}

      {/* assignments */}
      {tab === 'assignments' && (
      <section className="stack">
        <div className="section-head">
          <Title icon="clipboard" tone="accent">Assignments</Title>
          {!ended && !showNew && (
            <button className="btn primary sm" type="button" onClick={() => { setShowNew(true); setMsg(null); }}>+ New assignment</button>
          )}
        </div>

        {showNew && (
          <form className="panel stack" style={{ padding: 20, maxWidth: 640 }} onSubmit={createAssignment} noValidate>
            <h3>New assignment</h3>
            <div className="field">
              <label htmlFor="a-title">Title :</label>
              <input id="a-title" type="text" placeholder="App design" value={aForm.title} onChange={setA('title')} />
            </div>
            <div className="field">
              <label htmlFor="a-start">Start time :</label>
              <input id="a-start" type="datetime-local" value={aForm.start} onChange={setA('start')} />
            </div>
            <div className="field">
              <label htmlFor="a-end">End time :</label>
              <input id="a-end" type="datetime-local" value={aForm.end} onChange={setA('end')} />
            </div>
            <div className="field">
              <label htmlFor="a-max">Max score :</label>
              <input id="a-max" type="number" min="1" max="100" value={aForm.max} onChange={setA('max')} />
            </div>
            <div className="field">
              <label htmlFor="a-late">Late work (days) :</label>
              <input id="a-late" type="number" min="0" max="30" value={aForm.lateDays} onChange={setA('lateDays')} />
            </div>
            <div className="field">
              <span style={{ fontWeight: 500, fontSize: 14 }}>Group work :</span>
              <label className="row small" style={{ gap: 8 }}>
                <input type="checkbox" checked={aForm.isGroup} onChange={(e) => setAForm({ ...aForm, isGroup: e.target.checked })} />
                Group assignment — one member uploads for the whole group, you score the group
              </label>
            </div>
            {modules.length > 0 && (
              <div className="field">
                <label htmlFor="a-module">Week / module :</label>
                <select id="a-module" value={aForm.moduleId} onChange={setA('moduleId')}>
                  <option value="">— not in a module —</option>
                  {modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                </select>
              </div>
            )}
            <div className="stack" style={{ gap: 8 }}>
              <label htmlFor="a-ins" style={{ fontWeight: 500, fontSize: 14 }}>Work instructions :</label>
              <textarea id="a-ins" placeholder="Give your UI design by pdf" value={aForm.instructions} onChange={setA('instructions')} />
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              Students only see this assignment, and can only submit, between the start time and the end time.
              With late work above 0, they can still submit for that many days after the end time and the work is marked <span className="pill late">Late</span>.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" type="button" onClick={() => { setShowNew(false); setAForm(EMPTY_A); }}>Cancel</button>
              <button className="btn primary" type="submit">Create assignment</button>
            </div>
          </form>
        )}

        <div className="panel table-box">
          <table>
            <thead>
              <tr>
                <th>Assignment</th>
                <th>Open from – until</th>
                <th>Status</th>
                <th className="c">Submitted</th>
                <th className="c">Late</th>
                <th className="c">Scored</th>
                <th className="c">Max</th>
              </tr>
            </thead>
            <tbody>
              {assignments.map((a) => (
                <tr key={a.id}>
                  <td>
                    <button className="row-link" type="button" onClick={() => go({ page: 'assignment', id: a.id, courseId })}>{a.title}</button>
                    {a.isGroup && <> <span className="pill">Group</span></>}
                    {a.instructions && <div className="muted small">{a.instructions}</div>}
                  </td>
                  <td className="window">
                    {formatDate(a.startDate)} – {formatDate(a.dueDate)}
                    {a.lateDays > 0 && <div>+ {a.lateDays} day(s) late work</div>}
                  </td>
                  <td>{STATUS[a.status]}</td>
                  <td className="c mono">{a.submitted}/{stats.students}</td>
                  <td className="c mono">{a.late || 0}</td>
                  <td className="c mono">{a.scored}/{stats.students}</td>
                  <td className="c mono">{a.maxScore}</td>
                </tr>
              ))}
              {assignments.length === 0 && (
                <tr><td colSpan="7" className="muted">No assignments yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {assignments.length > 0 && <p className="muted small" style={{ margin: 0 }}>Click an assignment to see who submitted and enter scores.</p>}
      </section>
      )}

      {tab === 'quizzes' && <QuizList courseId={course.id} role="teacher" canEdit={!ended} go={go} />}

      {tab === 'weeks' && <Modules courseId={course.id} role="teacher" canEdit={!ended} go={go} onChange={() => load()} />}

      {tab === 'attendance' && <TeacherAttendance courseId={course.id} canEdit={!ended} />}

      {tab === 'discussion' && <Forum courseId={course.id} />}

      {/* students */}
      {tab === 'students' && (
      <>
      {/* charts */}
      <Stats assignments={assignments} students={students} />

      <section className="stack">
        <div className="section-head">
          <Title icon="users" tone="ok">Students and scores</Title>
          <span className="row" style={{ gap: 8 }}>
            {students.length > 0 && (
              <button className="btn sm" type="button" onClick={() => exportCsv(course, assignments, students)}>Export CSV</button>
            )}
          </span>
        </div>
        {!ended && <ImportStudents courseId={course.id} onDone={() => load()} />}
        {removing && (
          <div className="confirm" role="alertdialog" aria-label="Confirm remove student">
            <span>Remove <strong>{removing.username}</strong> from {course.code}? Their submissions stay, but they lose access to the class.</span>
            <span className="row">
              <button className="btn danger sm" type="button" onClick={async () => {
                const ok = await run(() => api(`/courses/${courseId}/students/${removing.studentId}`, { method: 'DELETE' }), `${removing.username} was removed from the class.`);
                if (ok) setRemoving(null);
              }}>Yes, remove</button>
              <button className="btn sm" type="button" onClick={() => setRemoving(null)}>Cancel</button>
            </span>
          </div>
        )}
        <div className="panel table-box">
          <table>
            <thead>
              <tr>
                <th>Student</th>
                {assignments.map((a) => (
                  <th key={a.id} className="c">{a.title}<div className="small" style={{ textTransform: 'none' }}>/ {a.maxScore}</div></th>
                ))}
                <th className="c">Total<div className="small" style={{ textTransform: 'none' }}>/ {stats.totalMax}</div></th>
                <th className="c">%</th>
                <th>Progress</th>
                <th>Grade</th>
                {!ended && <th />}
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.studentId}>
                  <td>
                    <strong>{s.username}</strong>
                    <div className="mono small muted">{s.userId}</div>
                  </td>
                  {assignments.map((a) => {
                    const cell = s.scores[a.id];
                    return (
                      <td key={a.id} className="c mono">
                        {cell.score !== null ? cell.score : <span className="muted small">{cell.submitted ? 'not scored' : '—'}</span>}
                      </td>
                    );
                  })}
                  <td className="c mono"><strong>{s.total}</strong></td>
                  <td className="c mono">{s.percent === null ? '—' : s.percent}</td>
                  <td style={{ minWidth: 120 }}><Bar percent={s.progress} small /></td>
                  <td style={{ width: 120 }}>
                    {ended ? (
                      <span className="grade">{s.grade || '—'}</span>
                    ) : (
                      <select aria-label={`Grade for ${s.username}`} value={s.grade || ''} onChange={(e) => setGrade(s, e.target.value)}>
                        <option value="">—</option>
                        {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                      </select>
                    )}
                  </td>
                  {!ended && (
                    <td><button className="linkish" type="button" onClick={() => setRemoving(s)}>Remove</button></td>
                  )}
                </tr>
              ))}
              {students.length === 0 && (
                <tr><td colSpan={assignments.length + 6} className="muted">No students enrolled yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* groups for group assignments (assignment-service) */}
      <TeacherGroups courseId={course.id} canEdit={!ended} />
      </>
      )}
    </>
  );
}

// NEW: download the score table as a CSV file (opens in Excel)
function exportCsv(course, assignments, students) {
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['Student ID', 'Name', ...assignments.map((a) => `${a.title} (/${a.maxScore})`), 'Total', '%', 'Grade'];
  const lines = students.map((s) => [
    s.userId, s.username, ...assignments.map((a) => s.scores[a.id]?.score ?? ''), s.total, s.percent ?? '', s.grade || ''
  ]);
  const csv = '\ufeff' + [header, ...lines].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${course.code}-scores.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function Crumbs({ go, course }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <button type="button" onClick={() => go({ page: 'classes', tab: course?.status })}>My classes</button>
      {course && <><span>›</span><span>{course.code} {course.name}</span></>}
    </nav>
  );
}
