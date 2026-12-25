import { useState } from 'react';
import { api, saveSession } from '../api.js';
import { Flash } from '../components/ui.jsx';

// sample accounts created by the services' seed data
const DEMO = [
  { role: 'Admin', username: 'Admin', password: 'admin1234' },
  { role: 'Teacher', username: 'Liu', password: '1234567890' },
  { role: 'Student', username: 'Xiao Ma', password: '6730613037' },
  { role: 'Student', username: 'Shine Bo Bo', password: '6730613035' }
];

export default function Login({ onLogin, goRegister, notice }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState(notice ? { type: 'err', text: notice } : null);

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    try {
      const data = await api('/auth/login', { method: 'POST', body: { username: username.trim(), password } });
      saveSession(data);
      onLogin(data);
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }

  return (
    <div className="auth">
      <form className="panel auth-card" onSubmit={submit} noValidate>
        <div className="auth-brand">
          <img src="/psu-logo.png" alt="Prince of Songkla University" />
          <div>
            <div className="uni">Prince of Songkla University</div>
            <h1>Online Learning Management System</h1>
          </div>
        </div>
        <Flash msg={msg} />
        <div className="field">
          <label htmlFor="login-user">Username :</label>
          <input id="login-user" type="text" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="login-pass">Password :</label>
          <input id="login-pass" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="actions">
          <button className="btn primary" type="submit">Log in</button>
          <button className="btn" type="button" onClick={goRegister}>Register</button>
        </div>
      </form>
      <div className="demo">
        <strong>Sample accounts</strong> (sample data)
        <table>
          <tbody>
            {DEMO.map((d) => (
              <tr key={d.username}>
                <td>{d.role}</td>
                <td className="mono">{d.username}</td>
                <td className="mono">{d.password}</td>
                <td>
                  <button className="linkish" type="button" onClick={() => { setUsername(d.username); setPassword(d.password); }}>
                    fill in
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
