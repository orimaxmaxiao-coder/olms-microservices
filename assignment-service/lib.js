// Pure assignment logic (no database) - covered by the unit tests in tests/unit/

// upcoming -> open -> late (only if late_days > 0) -> closed
const lateUntil = (a) => new Date(new Date(a.due_date).getTime() + (a.late_days || 0) * 864e5);
function windowStatus(a, now = new Date()) {
  if (now < new Date(a.start_date)) return 'upcoming';
  if (now <= new Date(a.due_date)) return 'open';
  if (a.late_days > 0 && now <= lateUntil(a)) return 'late';
  return 'closed';
}

export { lateUntil, windowStatus };
