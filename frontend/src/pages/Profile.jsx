import { useEffect, useState } from 'react';
import { api, formatDate, saveSession, getSession } from '../api.js';
import { PageHead, Flash } from '../components/ui.jsx';
import { Title } from '../components/Icon.jsx';

// NEW: my profile (auth-service) - change my name and my password
export default function Profile({ onUserChange }) {
  const [me, setMe] = useState(null);
  const [name, setName] = useState('');
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [msg, setMsg] = useState(null);
  const [pwMsg, setPwMsg] = useState(null);

  useEffect(() => {
    api('/auth/me').then((u) => { setMe(u); setName(u.username); }).catch((e) => setMsg({ type: 'err', text: e.message }));
  }, []);

  async function saveName(e) {
    e.preventDefault();
    try {
      const r = await api('/auth/me', { method: 'PUT', body: { username: name.trim() } });
      const s = getSession();
      saveSession({ token: s.token, user: r.user });
      onUserChange(r.user);
      setMe({ ...me, ...r.user });
      setMsg({ type: 'ok', text: 'Name updated. Other services receive the new name through the user.updated event.' });
    } catch (err) {
      setMsg({ type: 'err', text: err.message });
    }
  }
  async function savePassword(e) {
    e.preventDefault();
    if (pw.newPassword !== pw.confirmPassword) return setPwMsg({ type: 'err', text: 'The two new passwords do not match.' });
    try {
      await api('/auth/me/password', { method: 'PUT', body: pw });
      setPw({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPwMsg({ type: 'ok', text: 'Password changed. Use the new password next time you log in.' });
    } catch (err) {
      setPwMsg({ type: 'err', text: err.message });
    }
  }

  if (!me) return <><PageHead role="Account" title="My profile" /><Flash msg={msg} /></>;
  const setP = (k) => (e) => setPw({ ...pw, [k]: e.target.value });

  return (
    <>
      <PageHead role="Account" title="My profile" />
      <div className="two-col">
        <form className="panel stack" style={{ padding: 20 }} onSubmit={saveName} noValidate>
          <Title icon="user" tone="accent">Account</Title>
          <Flash msg={msg} />
          <div className="field"><span>User ID :</span><span className="mono">{me.userId}</span></div>
          <div className="field"><span>Role :</span><span><span className="pill">{me.role}</span></span></div>
          <div className="field"><span>Member since :</span><span className="window">{formatDate(me.createdAt)}</span></div>
          <div className="field">
            <label htmlFor="pf-name">Name :</label>
            <input id="pf-name" type="text" maxLength={50} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <p className="muted small" style={{ margin: 0 }}>Your name is also your login name.</p>
          <button className="btn primary" type="submit" style={{ alignSelf: 'flex-end' }} disabled={!name.trim() || name.trim() === me.username}>Save name</button>
        </form>
        <form className="panel stack" style={{ padding: 20 }} onSubmit={savePassword} noValidate>
          <Title icon="key" tone="warn">Change password</Title>
          <Flash msg={pwMsg} />
          <div className="field"><label htmlFor="pf-cur">Current :</label><input id="pf-cur" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={setP('currentPassword')} /></div>
          <div className="field"><label htmlFor="pf-new">New :</label><input id="pf-new" type="password" autoComplete="new-password" value={pw.newPassword} onChange={setP('newPassword')} /></div>
          <div className="field"><label htmlFor="pf-new2">New again :</label><input id="pf-new2" type="password" autoComplete="new-password" value={pw.confirmPassword} onChange={setP('confirmPassword')} /></div>
          <p className="muted small" style={{ margin: 0 }}>At least 6 characters.</p>
          <button className="btn primary" type="submit" style={{ alignSelf: 'flex-end' }} disabled={!pw.currentPassword || !pw.newPassword}>Change password</button>
        </form>
      </div>
    </>
  );
}
