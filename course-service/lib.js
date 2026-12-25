// Pure course logic (no database) - covered by the unit tests in tests/unit/

// grade points for GPA (4.00 scale)
const GRADE_POINTS = { A: 4, 'B+': 3.5, B: 3, 'C+': 2.5, C: 2, 'D+': 1.5, D: 1, F: 0 };

// GPA weighted by credits; only ended classes with a grade count
function gpaOf(rows) {
  const graded = rows.filter((r) => r.status === 'ended' && r.grade);
  const credits = graded.reduce((s, r) => s + r.credits, 0);
  const points = graded.reduce((s, r) => s + GRADE_POINTS[r.grade] * r.credits, 0);
  return { gpa: credits ? Math.round((points / credits) * 100) / 100 : null, credits };
}

// NEW: only normal web links (http / https)
function cleanUrl(text) {
  try {
    const u = new URL(String(text || '').trim());
    return ['http:', 'https:'].includes(u.protocol) ? u : null;
  } catch { return null; }
}

export { GRADE_POINTS, gpaOf, cleanUrl };
