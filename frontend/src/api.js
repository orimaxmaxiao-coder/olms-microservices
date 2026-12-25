// Small helper around fetch: adds the login token and turns errors into messages
const TOKEN_KEY = 'olms_token';
const USER_KEY = 'olms_user';

export function getSession() {
  try {
    const user = JSON.parse(localStorage.getItem(USER_KEY));
    const token = localStorage.getItem(TOKEN_KEY);
    return token && user ? { token, user } : null;
  } catch {
    return null;
  }
}

export function saveSession({ token, user }) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

// NEW (SRS MR-03): the last error message, sent with an issue report
let lastErr = '';
export const lastError = () => lastErr;

export async function api(path, { method = 'GET', body, formData } = {}) {
  const headers = {};
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: formData || (body ? JSON.stringify(body) : undefined) });
  } catch {
    throw new Error('Cannot reach the server. Make sure the backend is running.');
  }
  const data = await res.json().catch(() => null);
  // the saved login is no longer valid (expired, or made by an older version): log out everywhere
  if (res.status === 401 && token && !path.startsWith('/auth/login')) {
    clearSession();
    window.dispatchEvent(new CustomEvent('olms:logout', { detail: data?.message || 'Please log in again.' }));
  }
  if (!res.ok) {
    // no JSON body = the request never reached Express (backend stopped or wrong port)
    const message = !data ? 'Cannot reach the server. Make sure all services are running (docker compose ps).' : data.message || `Request failed (${res.status})`;
    if (!path.startsWith('/audit/issues')) lastErr = `${method} /api${path} → ${res.status}: ${message}`.slice(0, 480);
    throw new Error(message);
  }
  return data;
}

const pad = (n) => String(n).padStart(2, '0');

export function formatDate(d) {
  if (!d) return '—';
  const x = new Date(d);
  return `${x.getFullYear()}/${pad(x.getMonth() + 1)}/${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}`;
}

// value for <input type="datetime-local">
export function toLocalInput(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
}
