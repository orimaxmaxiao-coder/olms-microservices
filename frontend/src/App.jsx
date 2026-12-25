import { useEffect, useState } from 'react';
import { getSession, clearSession } from './api.js';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import TeacherClasses from './pages/teacher/TeacherClasses.jsx';
import ClassInfo from './pages/teacher/ClassInfo.jsx';
import AssignmentScores from './pages/teacher/AssignmentScores.jsx';
import StudentClasses from './pages/student/StudentClasses.jsx';
import SubmitWork from './pages/student/SubmitWork.jsx';
import CourseHome from './pages/student/CourseHome.jsx';
import Bell from './components/Bell.jsx';
import QuizBuilder from './pages/teacher/QuizBuilder.jsx';
import QuizResults from './pages/teacher/QuizResults.jsx';
import QuizTake from './pages/student/QuizTake.jsx';
import AdminHome from './pages/admin/AdminHome.jsx';
import CalendarPage from './pages/CalendarPage.jsx';
import Transcript from './pages/student/Transcript.jsx';
import Messages from './pages/Messages.jsx';
import Profile from './pages/Profile.jsx';
import Search from './pages/Search.jsx';

// NEW: search box in the top bar
function SearchBox({ onSearch }) {
  const [q, setQ] = useState('');
  return (
    <form className="top-search" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 2) onSearch(q.trim()); }}>
      <Icon name="search" size={15} />
      <input type="search" aria-label="Search classes, assignments, quizzes, materials and the discussion board" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
    </form>
  );
}
import { api } from './api.js';
import Icon from './components/Icon.jsx';
import ThemeToggle from './components/ThemeToggle.jsx';
import ReportIssue from './components/ReportIssue.jsx';
import LanguageSwitch from './components/LanguageSwitch.jsx';

// NEW: "Messages" tab with the number of unread messages (message-service), checked every 15 s
function MessagesTab({ current, onClick, page }) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const load = () => api('/messages/unread').then((d) => setUnread(d.count)).catch(() => {});
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [page]);
  return (
    <button className="tab" type="button" aria-current={current ? 'page' : undefined} onClick={onClick}>
      <Icon name="message" size={16} className="nav-ic ic-message" />Messages{unread > 0 && <span className="badge-inline" aria-label={`${unread} unread`}>{unread}</span>}
    </button>
  );
}

// Navigation is a small "view" object instead of separate menus:
//   teacher: classes -> class (info page) -> assignment (enter scores)
//   student: classes -> course (class page, NEW) -> submit (open assignments of one class)
export default function App() {
  const [session, setSession] = useState(getSession());
  const [authView, setAuthView] = useState('login');
  const [view, setView] = useState({ page: 'classes' });
  const [notice, setNotice] = useState(null);

  // api.js fires this when the server says the saved login is no longer valid
  useEffect(() => {
    const onLogout = (e) => {
      setSession(null);
      setView({ page: 'classes' });
      setAuthView('login');
      setNotice(e.detail);
    };
    window.addEventListener('olms:logout', onLogout);
    return () => window.removeEventListener('olms:logout', onLogout);
  }, []);

  if (!session) {
    return (
      <>
        <ThemeToggle floating />
        <div className="fab-cluster"><LanguageSwitch /></div>
        {authView === 'login' ? (
          <Login onLogin={(s) => { setNotice(null); setSession(s); }} goRegister={() => setAuthView('register')} notice={notice} />
        ) : (
          <Register onRegistered={setSession} goLogin={() => setAuthView('login')} />
        )}
      </>
    );
  }

  const me = session.user;
  function go(next) {
    setView(next);
    window.scrollTo(0, 0);
  }
  function logout() {
    clearSession();
    setSession(null);
    setView({ page: 'classes' });
    setAuthView('login');
  }

  let content;
  if (view.page === 'profile') {
    content = <Profile onUserChange={(u) => setSession({ ...session, user: u })} />;
  } else if (view.page === 'search') {
    content = <Search key={view.q} me={me} q={view.q} go={go} />;
  } else if (me.role === 'admin') {
    content = <AdminHome me={me} />;
  } else if (view.page === 'messages') {
    content = <Messages me={me} withId={view.withId} go={go} />;
  } else if (view.page === 'calendar') {
    content = <CalendarPage me={me} go={go} />;
  } else if (me.role === 'student' && view.page === 'transcript') {
    content = <Transcript go={go} />;
  } else if (me.role === 'teacher') {
    if (view.page === 'quiz-new') content = <QuizBuilder courseId={view.courseId} go={go} />;
    else if (view.page === 'quiz-edit') content = <QuizBuilder key={view.id} courseId={view.courseId} quizId={view.id} go={go} />;
    else if (view.page === 'quiz-results') content = <QuizResults key={view.id} quizId={view.id} courseId={view.courseId} go={go} />;
    else if (view.page === 'class') content = <ClassInfo key={`${view.id}-${view.flash || ''}`} courseId={view.id} go={go} flash={view.flash} />;
    else if (view.page === 'assignment') content = <AssignmentScores key={view.id} assignmentId={view.id} courseId={view.courseId} go={go} />;
    else content = <TeacherClasses me={me} go={go} initialTab={view.tab} />;
  } else {
    if (view.page === 'submit') content = <SubmitWork key={view.courseId} courseId={view.courseId} go={go} />;
    else if (view.page === 'quiz') content = <QuizTake key={`${view.id}-${view.review}`} quizId={view.id} courseId={view.courseId} review={view.review} go={go} />;
    else if (view.page === 'course') content = <CourseHome key={view.courseId} courseId={view.courseId} go={go} />;
    else content = <StudentClasses key={view.flash || 'list'} go={go} initialTab={view.tab} flash={view.flash} />;
  }

  return (
    <>
      <header className="bar">
        <div className="bar-inner">
          <button className="brand tab" type="button" onClick={() => go({ page: 'classes' })} style={{ fontSize: 17 }} title="Prince of Songkla University · Online Learning Management System">
            <img className="brand-logo" src="/psu-logo.png" alt="" aria-hidden="true" />
            <span className="brand-full">Online Learning Management System</span>
            <span className="brand-short" aria-hidden="true">OLMS</span>
            <span className="role">{me.role}</span>
          </button>
          {me.role !== 'admin' && (
            <nav className="tabs" aria-label="Main">
              {[
                ['classes', 'My classes', 'book'],
                ['calendar', 'Calendar', 'calendar'],
                ...(me.role === 'student' ? [['transcript', 'Transcript', 'award']] : [])
              ].map(([page, label, icon]) => {
                const current = page === 'classes' ? !['calendar', 'transcript', 'messages', 'profile', 'search'].includes(view.page) : view.page === page;
                return (
                  <button key={page} className="tab" type="button" aria-current={current ? 'page' : undefined} onClick={() => go({ page })}>
                    <Icon name={icon} size={16} className={`nav-ic ic-${icon}`} />{label}
                  </button>
                );
              })}
              <MessagesTab page={view.page} current={view.page === 'messages'} onClick={() => go({ page: 'messages' })} />
            </nav>
          )}
          <span className="who">
            {me.role !== 'admin' && (
              <Bell onOpenCourse={(id) => go(me.role === 'teacher' ? { page: 'class', id } : { page: 'course', courseId: id })} />
            )}
            {me.role !== 'admin' && <SearchBox onSearch={(q) => go({ page: 'search', q })} />}
            <ThemeToggle />
            <button className="tab me-link" type="button" title={`My profile · ${me.userId}`} aria-current={view.page === 'profile' ? 'page' : undefined} onClick={() => go({ page: 'profile' })}>
              {me.username} <span className="mono me-id">({me.userId})</span>
            </button>
            <button className="btn sm" type="button" onClick={logout}><Icon name="logout" size={15} /><span className="logout-label">Log out</span></button>
          </span>
        </div>
      </header>
      <main className="wrap">{content}</main>
      <div className="fab-cluster"><LanguageSwitch /><ReportIssue me={me} page={view.page} /></div>
    </>
  );
}
