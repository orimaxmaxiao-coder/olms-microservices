// GET /api/<service>/health — used by Docker / the admin "System status" page
import { query } from './db.js';
import { mqStats } from './mq.js';

const startedAt = new Date();

export function healthHandler(service) {
  return async (req, res) => {
    let db = false;
    try {
      await query('SELECT 1');
      db = true;
    } catch {
      db = false;
    }
    res.status(db && mqStats.connected ? 200 : 503).json({
      ok: db && mqStats.connected,
      service,
      startedAt,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      db,
      mq: mqStats
    });
  };
}
