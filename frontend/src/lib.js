// Pure helpers used by the pages (no React) - covered by the unit tests in tests/unit/

// NEW: read student IDs from a CSV file (a column called "user_id" / "student id", or the first column)
export function parseStudentIds(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const cells = (l) => l.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
  const head = cells(lines[0]).map((h) => h.toLowerCase());
  let col = head.findIndex((h) => /^(user_?id|student_?id|student id|id)$/.test(h));
  const hasHeader = col >= 0 || head.some((h) => /[a-z]/.test(h) && !/\d{5,}/.test(h));
  if (col < 0) col = 0;
  return (hasHeader ? lines.slice(1) : lines).map((l) => cells(l)[col]).filter(Boolean);
}


// NEW: learning progress = assignments submitted + quizzes finished + check-ins attended
// (counting only work that has already started). Data from assignment-, quiz- and attendance-service.
export function progressOf({ submitted = 0, assignments = 0, quizzesDone = 0, quizzes = 0, attended = 0, sessions = 0 }) {
  const total = assignments + quizzes + sessions;
  return total ? Math.round(((submitted + quizzesDone + attended) / total) * 100) : null;
}

