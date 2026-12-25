// auth-service: register / login + NEW admin user management. Owns the users table.
// Publishes: user.registered, user.status_changed (NEW), user.updated (NEW: name changed)
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, query, one, ensureColumn } from './common/db.js';
import { connectMq, publish } from './common/mq.js';
import { healthHandler } from './common/health.js';
import { signToken, requireAuth, requireRole, wrap, errorHandler } from './common/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

const publicUser = (u) => ({ id: u.id, username: u.username, userId: u.user_id, role: u.role });

app.get('/api/auth/health', healthHandler('auth-service'));

app.post('/api/auth/register', wrap(async (req, res) => {
  const { role, username, userId, password, confirmPassword } = req.body;
  if (!role || !username || !userId || !password) return res.status(400).json({ message: 'Please fill in every field' });
  if (!['student', 'teacher'].includes(role)) return res.status(400).json({ message: 'Role must be student or teacher' });
  if (password !== confirmPassword) return res.status(400).json({ message: 'Passwords do not match' });
  if (password.length < 6) return res.status(400).json({ message: 'Password must be at least 6 characters' });
  if (await one('SELECT id FROM users WHERE username = ? OR user_id = ?', [username, userId])) {
    return res.status(409).json({ message: 'Username or user ID already registered' });
  }
  const hash = await bcrypt.hash(password, 10);
  const r = await query('INSERT INTO users (username, user_id, password_hash, role) VALUES (?, ?, ?, ?)', [username, userId, hash, role]);
  const user = { id: r.insertId, username, user_id: userId, role };

  // other services keep their own copy of users (names for rosters / score lists)
  publish('user.registered', publicUser(user));

  res.status(201).json({ token: signToken(user), user: publicUser(user) });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const { username, password } = req.body;
  const user = await one('SELECT * FROM users WHERE username = ?', [username]);
  if (!user || !(await bcrypt.compare(password || '', user.password_hash))) {
    return res.status(401).json({ message: 'Wrong username or password' });
  }
  if (!user.active) return res.status(403).json({ message: 'This account has been disabled. Please contact the administrator.' });
  res.json({ token: signToken(user), user: publicUser(user) });
}));

// ---------- NEW: my profile ----------
app.get('/api/auth/me', requireAuth, wrap(async (req, res) => {
  const u = await one('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!u) return res.status(404).json({ message: 'User not found' });
  res.json({ ...publicUser(u), createdAt: u.created_at });
}));

// change my display / login name -> other services update their copy (user.updated)
app.put('/api/auth/me', requireAuth, wrap(async (req, res) => {
  const username = String(req.body.username || '').trim();
  if (username.length < 2 || username.length > 50) return res.status(400).json({ message: 'Name must be 2 to 50 characters' });
  if (await one('SELECT id FROM users WHERE username = ? AND id <> ?', [username, req.user.id])) return res.status(409).json({ message: 'That name is already taken' });
  await query('UPDATE users SET username = ? WHERE id = ?', [username, req.user.id]);
  const u = await one('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (u.role !== 'admin') publish('user.updated', publicUser(u));
  res.json({ message: 'Name updated', user: publicUser(u) });
}));

app.put('/api/auth/me/password', requireAuth, wrap(async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  const u = await one('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!u || !(await bcrypt.compare(String(currentPassword || ''), u.password_hash))) return res.status(400).json({ message: 'Your current password is not correct' });
  if (String(newPassword || '').length < 6) return res.status(400).json({ message: 'New password must be at least 6 characters' });
  if (newPassword !== confirmPassword) return res.status(400).json({ message: 'The two new passwords do not match' });
  if (newPassword === currentPassword) return res.status(400).json({ message: 'New password must be different from the current one' });
  await query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(newPassword, 10), u.id]);
  res.json({ message: 'Password changed' });
}));

// ---------- NEW: admin ----------
const adminOnly = [requireAuth, requireRole('admin')];

app.get('/api/auth/users', adminOnly, wrap(async (req, res) => {
  const rows = await query('SELECT * FROM users ORDER BY role, user_id');
  res.json(rows.map((u) => ({ ...publicUser(u), active: Boolean(u.active), createdAt: u.created_at })));
}));

async function loadManagedUser(req, res) {
  const u = await one('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!u) { res.status(404).json({ message: 'User not found' }); return null; }
  if (u.role === 'admin') { res.status(400).json({ message: 'Admin accounts cannot be changed here' }); return null; }
  return u;
}

// disable / enable an account (a disabled account cannot log in)
app.put('/api/auth/users/:id/status', adminOnly, wrap(async (req, res) => {
  const u = await loadManagedUser(req, res);
  if (!u) return;
  const active = Boolean(req.body.active);
  await query('UPDATE users SET active = ? WHERE id = ?', [active ? 1 : 0, u.id]);
  publish('user.status_changed', { ...publicUser(u), active });
  res.json({ message: active ? 'Account enabled' : 'Account disabled', active });
}));

// reset password: to the given one, or to the user's own ID when left empty
app.post('/api/auth/users/:id/reset-password', adminOnly, wrap(async (req, res) => {
  const u = await loadManagedUser(req, res);
  if (!u) return;
  const password = String(req.body.password || '') || u.user_id;
  if (password.length < 6) return res.status(400).json({ message: 'Password must be at least 6 characters' });
  await query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(password, 10), u.id]);
  res.json({ message: req.body.password ? 'Password reset' : `Password reset to the user ID (${u.user_id})` });
}));

app.use(errorHandler);

// sample accounts (same fixed ids are used by the other services' seed data)
async function seedIfEmpty() {
  if ((await one('SELECT COUNT(*) AS n FROM users')).n > 0) return;
  const rows = [
    [1, 'Liu', '1234567890', 'teacher'],
    [2, 'Xiao Ma', '6730613037', 'student'],
    [3, 'Shine Bo Bo', '6730613035', 'student']
  ];
  for (const [id, username, userId, role] of rows) {
    await query('INSERT INTO users (id, username, user_id, password_hash, role) VALUES (?, ?, ?, ?, ?)', [id, username, userId, await bcrypt.hash(userId, 10), role]);
  }
  console.log('[seed] sample users created');
}

// NEW: databases made by the older version get the new column / role, and one admin account
async function upgradeAndSeedAdmin() {
  await ensureColumn('users', 'active', 'TINYINT(1) NOT NULL DEFAULT 1');
  const col = await one("SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'");
  if (col && !String(col.t).includes('admin')) {
    await query("ALTER TABLE users MODIFY role ENUM('student','teacher','admin') NOT NULL");
    console.log('[db] role column now allows admin');
  }
  if (!(await one("SELECT id FROM users WHERE role = 'admin'"))) {
    await query("INSERT INTO users (username, user_id, password_hash, role) VALUES ('Admin', 'admin01', ?, 'admin')", [await bcrypt.hash('admin1234', 10)]);
    console.log('[seed] admin account created (Admin / admin1234)');
  }
}

await initDb(path.join(__dirname, 'schema.sql'));
await connectMq();
await seedIfEmpty();
await upgradeAndSeedAdmin();
const PORT = process.env.PORT || 4001;
app.listen(PORT, () => console.log(`auth-service on :${PORT}`));
