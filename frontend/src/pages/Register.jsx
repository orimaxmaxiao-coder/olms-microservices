import { useState } from 'react';
import { api, saveSession } from '../api.js';
import { Flash } from '../components/ui.jsx';

export default function Register({ onRegistered, goLogin }) {
  const [role, setRole] = useState('student');
  const [form, setForm] = useState({ username: '', userId: '', password: '', confirmPassword: '' });
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const example = role === 'student' ? { u: 'Xiao Ma', id: '6730613037' } : { u: 'Liu', id: '1234567890' };

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    if (!form.username.trim() || !form.userId.trim() || !form.password) {
      return setMsg({ type: 'err', text: 'Fill in username, user ID and password.' });
    }
    if (form.password !== form.confirmPassword) {
      return setMsg({ type: 'err', text: 'The two passwords are different. Type them again.' });
    }
    try {
      const data = await api('/auth/register', {
        method: 'POST',
        body: { ...form, username: form.username.trim(), userId: form.userId.trim(), role }
      });
      saveSession(data);
      onRegistered(data);
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  return (
    <div className="auth">
      <form className="panel auth-card" onSubmit={submit} noValidate>
        <div className="stack" style={{ gap: 6 }}>
          <span className="eyebrow">Register</span>
          <div className="auth-brand">
            <img src="/psu-logo.png" alt="Prince of Songkla University" />
            <div>
              <div className="uni">Prince of Songkla University</div>
              <h1>Online Learning Management System</h1>
            </div>
          </div>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <span className="small muted">Role</span>
          <div className="role-toggle" role="radiogroup" aria-label="Role">
            {['student', 'teacher'].map((r) => (
              <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => setRole(r)}>
                {r === 'student' ? 'Student' : 'Teacher'}
              </button>
            ))}
          </div>
        </div>
        <Flash msg={msg} />
        <div className="field">
          <label htmlFor="reg-user">Username :</label>
          <input id="reg-user" type="text" placeholder={example.u} value={form.username} onChange={set('username')} />
        </div>
        <div className="field">
          <label htmlFor="reg-id">User ID :</label>
          <input id="reg-id" type="text" inputMode="numeric" placeholder={example.id} value={form.userId} onChange={set('userId')} />
        </div>
        <div className="field">
          <label htmlFor="reg-pass">Password :</label>
          <input id="reg-pass" type="password" value={form.password} onChange={set('password')} />
        </div>
        <div className="field">
          <label htmlFor="reg-confirm">Confirm password :</label>
          <input id="reg-confirm" type="password" value={form.confirmPassword} onChange={set('confirmPassword')} />
        </div>
        <div className="actions">
          <button className="btn primary" type="submit">Register as {role}</button>
          <button className="btn" type="button" onClick={goLogin}>Back to log in</button>
        </div>
      </form>
    </div>
  );
}
