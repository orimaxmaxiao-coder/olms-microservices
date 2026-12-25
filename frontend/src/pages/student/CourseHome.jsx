import { useEffect, useState } from 'react';
import { api, formatDate } from '../../api.js';
import { Flash, STATUS, courseColor } from '../../components/ui.jsx';
import { FileList, History } from '../../components/History.jsx';
import { Announcements, Materials } from '../../components/CourseBoard.jsx';
import QuizList from '../../components/QuizList.jsx';
import { StudentAttendance } from '../../components/Attendance.jsx';
import Modules from '../../components/Modules.jsx';
import Forum from '../../components/Forum.jsx';
import { StudentProgress } from '../../components/Progress.jsx';
import Icon, { Title } from '../../components/Icon.jsx';

// Student class page: a header card (class, teacher, my group, my progress) and tabs, so the page is short.
// Data comes from several services: course-service (class, announcements, materials, drop),
// assignment-service (my assignments, scores, feedback), quiz-service, attendance-service and forum-service.
const TABS = [
  ['overview', 'Overview', 'layers'],
  ['assignments', 'Assignments', 'clipboard'],
  ['quizzes', 'Quizzes', 'quiz'],
  ['weeks', 'Weeks', 'calendar'],
  ['discussion', 'Discussion', 'forum']
];
const tabKey = (id) => `olms_course_tab_${id}`;
const savedTab = (id) => { try { return sessionStorage.getItem(tabKey(id)) || 'overview'; } catch { return 'overview'; } };

// "in 3 days", "in 5 hours", "2 days ago"
function fromNow(date) {
  const ms = new Date(date) - Date.now();
  const h = Math.round(Math.abs(ms) / 36e5);
  const text = h < 1 ? 'less than an hour' : h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`;
  return ms >= 0 ? `in ${text}` : `${text} ago`;
}

// what the student still has to do for one assignment
function myState(a) {
  if (a.submitted) return 'done';
  if (a.status === 'closed') return 'missed';
  if (a.status === 'upcoming') return 'upcoming';
  return 'todo';
}
const MY_STATE = {
  done: <span className="pill ok">✓ Submitted</span>,
  todo: <span className="pill todo">To do</span>,
  missed: <span className="pill late">! Missed</span>,
  upcoming: <span className="pill">Not open yet</span>
};

export default function CourseHome({ courseId, go }) {
  const [course, setCourse] = useState(null);
  const [work, setWork] = useState(null);
  const [quizzes, setQuizzes] = useState([]);
  const [msg, setMsg] = useState(null);
  const [confirmDrop, setConfirmDrop] = useState(false);
  const [tab, setTabState] = useState(() => savedTab(courseId));

  const setTab = (t) => {
    setTabState(t);
    try { sessionStorage.setItem(tabKey(courseId), t); } catch { /* private window: just don't remember */ }
  };

  useEffect(() => {
    api('/courses')
      .then((list) => {
        const c = list.find((x) => x.id === Number(courseId));
        if (!c || !c.isEnrolled) throw new Error('You are not enrolled in this class.');
        setCourse(c);
        api(`/quizzes/course/${courseId}`).then(setQuizzes).catch(() => setQuizzes([]));
        return api(`/assignments/mine/${courseId}`).then(setWork);
      })
      .catch((e) => setMsg({ type: 'err', text: e.message }));
  }, [courseId]);

  async function drop() {
    try {
      await api(`/courses/${courseId}/enroll`, { method: 'DELETE' });
      go({ page: 'classes', flash: `You dropped ${course.code} ${course.name}.` });
    } catch (e) {
      setConfirmDrop(false);
      setMsg({ type: 'err', text: e.message });
    }
  }

  const crumbs = (
    <nav className="crumbs" aria-label="Breadcrumb">
      <button type="button" onClick={() => go({ page: 'classes', tab: course?.status })}>Enroll in classes</button>
      {course && <><span>›</span><span>{course.code} {course.name}</span></>}
    </nav>
  );
  if (!course) return <>{crumbs}<Flash msg={msg} /></>;

  const ended = course.status === 'ended';
  const list = work?.assignments || [];
  const canSubmit = list.some((a) => a.status === 'open' || a.status === 'late');
  const group = work?.myGroup;

  // to do: open assignments not handed in + open quizzes not taken, soonest first
  const todo = [
    ...list.filter((a) => myState(a) === 'todo').map((a) => ({ kind: 'assignment', id: a.id, title: a.title, due: a.status === 'late' ? a.lateUntil : a.dueDate, late: a.status === 'late' })),
    ...quizzes.filter((q) => !q.done && q.status === 'open').map((q) => ({ kind: 'quiz', id: q.id, title: q.title, due: q.dueDate, timeLimit: q.timeLimit }))
  ].sort((x, y) => new Date(x.due) - new Date(y.due));
  const todoCount = { assignments: todo.filter((t) => t.kind === 'assignment').length, quizzes: todo.filter((t) => t.kind === 'quiz').length };

  return (
    <>
      {crumbs}

      {/* header card */}
      <section className="panel course-hero" style={{ '--course': courseColor(course.code) }}>
        <div className="hero-top">
          <div className="stack" style={{ gap: 6 }}>
            <span className="eyebrow mono">{course.code} · {course.credits} credits</span>
            <h2>{course.name} {ended && <span className="pill">Ended</span>}</h2>
            <div className="row small hero-meta">
              <span><Icon name="user" size={15} /> Teacher {course.teacher}</span>
              {group && (
                <span title={group.members.map((m) => m.username).join(', ')}>
                  <Icon name="group" size={15} /> {group.name} · {group.members.map((m) => m.username).join(', ')}
                </span>
              )}
            </div>
          </div>
          <div className="row">
            {canSubmit && !ended && (
              <button className="btn primary" type="button" onClick={() => go({ page: 'submit', courseId: course.id })}>Submit work</button>
            )}
            {!ended && !course.hasGrade && (
              <button className="btn danger sm" type="button" onClick={() => setConfirmDrop(true)}>Drop class</button>
            )}
          </div>
        </div>
        <StudentProgress courseId={course.id} bare />
      </section>

      {confirmDrop && (
        <div className="confirm" role="alertdialog" aria-label="Confirm drop class">
          <span>Drop <strong>{course.code} {course.name}</strong>? You will leave the class and lose access to its assignments.</span>
          <span className="row">
            <button className="btn danger sm" type="button" onClick={drop}>Yes, drop class</button>
            <button className="btn sm" type="button" onClick={() => setConfirmDrop(false)}>Cancel</button>
          </span>
        </div>
      )}
      <Flash msg={msg} />

      {/* tabs */}
      <div className="course-tabs" role="tablist" aria-label="Class sections">
        {TABS.map(([key, label, icon]) => {
          const n = key === 'assignments' ? todoCount.assignments : key === 'quizzes' ? todoCount.quizzes : 0;
          return (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              <Icon name={icon} size={16} />{label}
              {n > 0 && <span className="tab-count" title={`${n} to do`}>{n}</span>}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && (
        <>
          <div className="stats">
            <div className="panel stat tone-accent"><span className="si"><Icon name="clipboard" size={18} /></span><span className="k">Assignments</span><span className="v">{list.length}</span></div>
            <div className="panel stat tone-ok"><span className="si"><Icon name="check" size={18} /></span><span className="k">Submitted</span><span className="v">{list.filter((a) => a.submitted).length}<span className="muted small"> / {list.length}</span></span></div>
            <div className="panel stat tone-warn"><span className="si"><Icon name="star" size={18} /></span><span className="k">My total</span><span className="v">{work ? work.total : '—'}<span className="muted small"> / {work?.totalMax ?? 0}</span></span></div>
            <div className="panel stat tone-violet"><span className="si"><Icon name="award" size={18} /></span><span className="k">Final grade</span><span className="v grade">{course.grade || '—'}</span>{!ended && <span className="muted small">shown when the class ends</span>}</div>
          </div>

          <div className="two-col">
            <section className="panel board stack">
              <Title icon="clock" tone="warn">Up next</Title>
              {todo.length === 0 ? (
                <p className="muted small" style={{ margin: 0 }}>Nothing to do right now. Well done.</p>
              ) : (
                <ul className="todo-list">
                  {todo.map((t) => (
                    <li key={`${t.kind}-${t.id}`} className={t.kind}>
                      <span className={`todo-ic ${t.kind}`}><Icon name={t.kind === 'quiz' ? 'quiz' : 'clipboard'} size={16} /></span>
                      <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                        <strong className="ellipsis">{t.kind === 'quiz' ? 'Quiz: ' : ''}{t.title}</strong>
                        <span className={`small ${new Date(t.due) - Date.now() < 2 * 864e5 ? 'due-soon' : 'muted'}`}>
                          {t.late ? 'Late period ends' : 'Due'} {fromNow(t.due)} · {formatDate(t.due)}{t.timeLimit ? ` · ${t.timeLimit} min` : ''}
                        </span>
                      </span>
                      {t.kind === 'quiz' ? (
                        <button className="btn primary sm" type="button" onClick={() => go({ page: 'quiz', id: t.id, courseId: course.id })}>Take quiz</button>
                      ) : (
                        <button className="btn primary sm" type="button" onClick={() => go({ page: 'submit', courseId: course.id })}>Submit</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <StudentAttendance courseId={course.id} />
          </div>

          <div className="two-col">
            <Announcements courseId={course.id} canEdit={false} />
            <Materials courseId={course.id} canEdit={false} />
          </div>
        </>
      )}

      {tab === 'assignments' && (
        <section className="stack">
          <Title icon="clipboard" tone="accent">My assignments</Title>
          <div className="panel table-box">
            <table>
              <thead>
                <tr>
                  <th>Assignment</th>
                  <th>Deadline</th>
                  <th>Me</th>
                  <th>My file</th>
                  <th className="c">Score</th>
                  <th>Feedback</th>
                </tr>
              </thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id} className={`row-${myState(a)}`}>
                    <td>
                      <strong>{a.title}</strong>{a.isGroup && <> <span className="pill">Group</span></>}
                      {a.instructions && <div className="muted small">{a.instructions}</div>}
                    </td>
                    <td className="window">
                      {formatDate(a.dueDate)}
                      {a.lateDays > 0 && <div>late until {formatDate(a.lateUntil)}</div>}
                      <div style={{ marginTop: 4 }}>{STATUS[a.status]}</div>
                    </td>
                    <td>{MY_STATE[myState(a)]}</td>
                    <td>
                      {a.submitted ? (
                        <span className="stack" style={{ gap: 2 }}>
                          <FileList files={a.files} />
                          <span className="row" style={{ gap: 6 }}>
                            <span className="muted small">v{a.version}</span>
                            {a.isLate && <span className="pill late">Late</span>}
                          </span>
                          <History url={`/submissions/${a.id}/history`} versions={a.version} />
                        </span>
                      ) : (
                        <span className="muted small">Not submitted</span>
                      )}
                    </td>
                    <td className="c mono">{a.score === null ? <span className="muted small">—</span> : <strong className="score-big">{a.score}<span className="muted">/{a.maxScore}</span></strong>}</td>
                    <td className="feedback">{a.feedback ? <div className="feedback-quote">{a.feedback}</div> : <span className="muted small">—</span>}</td>
                  </tr>
                ))}
                {work && list.length === 0 && (
                  <tr><td colSpan="6" className="muted">No assignments have started yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'quizzes' && <QuizList courseId={course.id} role="student" go={go} />}
      {tab === 'weeks' && <Modules courseId={course.id} role="student" go={go} />}
      {tab === 'discussion' && <Forum courseId={course.id} />}
    </>
  );
}
