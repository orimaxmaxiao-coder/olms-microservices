// Pure attendance logic (no database) - covered by the unit tests in tests/unit/
import crypto from 'crypto';

const isOpen = (s, now = new Date()) => now >= new Date(s.opens_at) && now <= new Date(s.closes_at);
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

// stop students guessing codes: max 5 wrong codes per student per minute
const wrongTries = new Map(); // studentId -> [timestamps]
function tooManyWrong(studentId) {
  const now = Date.now();
  const list = (wrongTries.get(studentId) || []).filter((t) => now - t < 60000);
  wrongTries.set(studentId, list);
  return list.length >= 5;
}
const addWrong = (studentId) => wrongTries.set(studentId, [...(wrongTries.get(studentId) || []), Date.now()]);


export { isOpen, newCode, pct, tooManyWrong, addWrong };
