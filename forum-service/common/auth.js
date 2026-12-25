// JWT check shared by all services (same JWT_SECRET in every container)
import jwt from 'jsonwebtoken';

const secret = () => process.env.JWT_SECRET || 'dev_secret';

export const signToken = (user) => jwt.sign({ id: user.id, role: user.role }, secret(), { expiresIn: '7d' });

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Please log in' });
  try {
    req.user = jwt.verify(token, secret());
    next();
  } catch {
    res.status(401).json({ message: 'Session expired, please log in again' });
  }
}

// requireRole('teacher') or requireRole(['teacher', 'admin'])
export function requireRole(role) {
  const roles = [].concat(role);
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) return res.status(403).json({ message: `Only ${roles.map((r) => `${r}s`).join(' or ')} can do this` });
    next();
  };
}

// small helper so route handlers can just throw
export const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

export function errorHandler(err, req, res, next) {
  console.error(err);
  res.status(err.status || 500).json({ message: err.message || 'Server error' });
}
