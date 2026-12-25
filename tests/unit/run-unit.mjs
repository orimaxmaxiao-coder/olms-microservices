// OLMS unit tests: the pure logic of each service, tested on its own (no database, no RabbitMQ, no network).
// Run:  node tests/unit/run-unit.mjs        (or double-click run-tests.bat, which runs these first)
// Writes tests/report/unit-report.md and tests/report/unit-report.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as quiz from '../../quiz-service/lib.js';
import * as asg from '../../assignment-service/lib.js';
import * as att from '../../attendance-service/lib.js';
import * as course from '../../course-service/lib.js';
import * as fe from '../../frontend/src/lib.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const results = [];
let n = 0;
class Fail extends Error {}
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Fail(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
};
const ok = (cond, what) => { if (!cond) throw new Fail(what); };

function test(module, name, input, expected, fn) {
  const id = `UT-${String(++n).padStart(3, '0')}`;
  try {
    const actual = fn();
    results.push({ id, module, name, input, expected, actual: actual || 'as expected', status: 'PASS' });
    console.log(`  \x1b[32mPASS\x1b[0m ${id} ${name}`);
  } catch (e) {
    results.push({ id, module, name, input, expected, actual: e.message, status: 'FAIL' });
    console.log(`  \x1b[31mFAIL\x1b[0m ${id} ${name}\n       ${e.message}`);
  }
}

const H = 36e5, NOW = new Date('2026-11-26T09:00:00Z');
const at = (hours) => new Date(NOW.getTime() + hours * H);

// the five question types of sample Quiz 2
const Q2 = [
  { type: 'truefalse', options: ['True', 'False'], correct_index: 0, answer: null, points: 1 },
  { type: 'multiple', options: ['RabbitMQ', 'MySQL', 'Kafka', 'React'], correct_index: -1, answer: [0, 2], points: 2 },
  { type: 'fill', options: [], correct_index: -1, answer: ['Compose', 'docker compose'], points: 1 },
  { type: 'short', options: [], correct_index: -1, answer: null, points: 3 },
  { type: 'single', options: ['MySQL', 'RabbitMQ', 'nginx', 'React'], correct_index: 1, answer: null, points: 1 }
];

console.log('\nOLMS unit tests\n');
console.log('quiz-service: grading');
test('quiz-service', 'Single choice: right and wrong answer', 'question: 4 choices, correct = B (1); answers 1 and 2', 'answer 1 → correct; answer 2 → wrong', () => {
  eq(quiz.isCorrect(Q2[4], 1), true, 'answer 1'); eq(quiz.isCorrect(Q2[4], 2), false, 'answer 2');
});
test('quiz-service', 'True / false question', 'correct = True (0); answers 0 and 1', '0 → correct; 1 → wrong', () => {
  eq(quiz.isCorrect(Q2[0], 0), true, 'True'); eq(quiz.isCorrect(Q2[0], 1), false, 'False');
});
test('quiz-service', 'Multiple choice is all-or-nothing', 'correct = [A, C]; answers [A, C], [A], [A, B, C]', 'only [A, C] is correct', () => {
  eq(quiz.isCorrect(Q2[1], [0, 2]), true, '[A,C]'); eq(quiz.isCorrect(Q2[1], [0]), false, '[A]'); eq(quiz.isCorrect(Q2[1], [0, 1, 2]), false, '[A,B,C]');
});
test('quiz-service', 'Fill-in ignores capital letters and extra spaces', 'accepted: "Compose", "docker compose"; answers "  compose ", "Docker   Compose", "kubernetes"', 'first two correct, third wrong', () => {
  eq(quiz.isCorrect(Q2[2], '  compose '), true, '"  compose "'); eq(quiz.isCorrect(Q2[2], 'Docker   Compose'), true, '"Docker   Compose"');
  eq(quiz.isCorrect(Q2[2], 'kubernetes'), false, '"kubernetes"');
});
test('quiz-service', 'Short answer is left for the teacher', 'short-answer question; any answer', 'null (not graded automatically)', () => {
  eq(quiz.isCorrect(Q2[3], 'Because services stay independent'), null, 'short');
});
test('quiz-service', 'No answer is wrong, not an error', 'single choice; answer null', 'wrong (false)', () => {
  eq(quiz.isCorrect(Q2[4], null), false, 'null');
});
test('quiz-service', 'Clean the student answer before grading', 'single: 9 (only 4 choices); multiple: [2, 0, 2, 9]; fill: "   "', 'single → null; multiple → [0, 2]; fill → null', () => {
  eq(quiz.cleanAnswer(Q2[4], 9), null, 'single 9'); eq(quiz.cleanAnswer(Q2[1], [2, 0, 2, 9]), [0, 2], 'multiple'); eq(quiz.cleanAnswer(Q2[2], '   '), null, 'fill blank');
});
test('quiz-service', 'Total score of a quiz with all five types', 'Quiz 2; answers [True, [A], "compose", "text", RabbitMQ]', 'auto 3 / 8, short answer waits for the teacher', () => {
  const t = quiz.totals(Q2, [0, [0], 'compose', 'Because…', 1]);
  eq(t, { auto: 3, score: 3, pending: true, max: 8 }, 'totals'); return 'auto 3, score 3/8, pending';
});
test('quiz-service', 'Teacher gives half points to the short answer', 'same answers; teacher gives 1.5 to question 4', 'score 4.5 / 8, nothing pending', () => {
  eq(quiz.totals(Q2, [0, [0], 'compose', 'Because…', 1], { 3: 1.5 }), { auto: 3, score: 4.5, pending: false, max: 8 }, 'totals'); return 'score 4.5/8';
});
test('quiz-service', 'Unanswered short answer needs no grading', 'short answer left empty (null)', 'pending = false, 0 points for it', () => {
  eq(quiz.totals(Q2, [0, [0, 2], 'compose', null, 1]).pending, false, 'pending');
});
test('quiz-service', 'Random pick: only the picked questions count', 'student got questions 1 and 5 (picked [0, 4]); both right', 'max 2, score 2', () => {
  const t = quiz.totals(Q2, [0, null, null, null, 1], undefined, [0, 4]); eq([t.score, t.max], [2, 2], 'score/max');
});

console.log('quiz-service: question order, timer, quiz form');
test('quiz-service', 'Shuffled order is the same every time for the same student', 'quiz 7, 5 questions, shuffle on; student 12 twice', 'identical plans; order is a mix of all 5 questions', () => {
  const qs = Q2.map((q) => ({ ...q }));
  const a = quiz.planFor({ id: 7, shuffle: 1 }, qs, 12), b = quiz.planFor({ id: 7, shuffle: 1 }, qs, 12);
  eq(a, b, 'same plan'); eq([...a.order].sort(), [0, 1, 2, 3, 4], 'all questions');
});
test('quiz-service', 'Different students get different orders', 'quiz 7, shuffle on; students 1 … 20', 'more than one different order among 20 students', () => {
  const orders = new Set(Array.from({ length: 20 }, (_, s) => quiz.planFor({ id: 7, shuffle: 1 }, Q2, s + 1).order.join(',')));
  ok(orders.size > 1, `only ${orders.size} order`); return `${orders.size} different orders`;
});
test('quiz-service', 'Random pick takes N different questions from the bank', 'bank of 5, pick_count 2; 30 students', 'each student gets 2 different questions from the bank', () => {
  for (let s = 1; s <= 30; s++) {
    const { order } = quiz.planFor({ id: 3, pick_count: 2 }, Q2, s);
    ok(order.length === 2 && new Set(order).size === 2 && order.every((i) => i >= 0 && i < 5), `student ${s}: ${order}`);
  }
});
test('quiz-service', 'Without shuffle the order is unchanged', 'quiz with shuffle off, 5 questions', 'order [0, 1, 2, 3, 4]; choices not moved', () => {
  const p = quiz.planFor({ id: 1, shuffle: 0 }, Q2, 5); eq(p.order, [0, 1, 2, 3, 4], 'order'); eq(p.optionOrder[4], [0, 1, 2, 3], 'choices');
});
test('quiz-service', 'Timer: time limit, but never after the quiz closes', '10-minute limit, started 09:00; quiz closes at 11:00 or at 09:05', 'deadline 09:10; and 09:05 when the quiz closes earlier', () => {
  eq(quiz.deadlineOf({ time_limit: 10, due_date: at(2) }, NOW).toISOString(), '2026-11-26T09:10:00.000Z', 'normal');
  eq(quiz.deadlineOf({ time_limit: 10, due_date: at(5 / 60) }, NOW).toISOString(), '2026-11-26T09:05:00.000Z', 'closes first');
});
test('quiz-service', 'Quiz open window', 'start 10:00 / end 12:00; checked at 09:00, 11:00, 13:00', 'upcoming, open, closed', () => {
  const q = { start_date: at(1), due_date: at(3) };
  eq([quiz.windowStatus(q, at(0)), quiz.windowStatus(q, at(2)), quiz.windowStatus(q, at(4))], ['upcoming', 'open', 'closed'], 'status');
});
test('quiz-service', 'Quiz builder rejects incomplete questions', 'no text; single choice without a correct answer; multiple with none ticked; fill with no accepted answer', 'an error message for each', () => {
  ok(quiz.checkQuestion({ type: 'single', text: '' }, 0)[0], 'no text');
  ok(quiz.checkQuestion({ type: 'single', text: 'Q', options: ['a', 'b'] }, 0)[0], 'no correct');
  ok(quiz.checkQuestion({ type: 'multiple', text: 'Q', options: ['a', 'b'], correct: [] }, 0)[0], 'none ticked');
  ok(quiz.checkQuestion({ type: 'fill', text: 'Q', accepted: [' '] }, 0)[0], 'no accepted');
});
test('quiz-service', 'Quiz builder accepts valid questions and limits points', 'true/false (True); single with 500 points; single with 0 points', 'True/False choices added; points become 100 and 1', () => {
  const [e1, tf] = quiz.checkQuestion({ type: 'truefalse', text: 'Q', correctIndex: 0 }, 0);
  eq([e1, tf.options], [null, ['True', 'False']], 'true/false');
  eq(quiz.checkQuestion({ type: 'single', text: 'Q', options: ['a', 'b'], correctIndex: 1, points: 500 }, 0)[1].points, 100, 'max points');
  eq(quiz.checkQuestion({ type: 'single', text: 'Q', options: ['a', 'b'], correctIndex: 1, points: 0 }, 0)[1].points, 1, 'min points');
});
test('quiz-service', 'Quiz settings: time limit and random pick', 'timeLimit "15", pick 6 of 5 questions, pick 2 of 5', '15 minutes; error for 6 of 5; 2 accepted', () => {
  eq(quiz.quizOptions({ timeLimit: '15' }, 5).timeLimit, 15, 'time');
  ok(quiz.quizOptions({ pickCount: 6 }, 5).error, 'pick 6 of 5');
  eq(quiz.quizOptions({ pickCount: 2 }, 5).pickCount, 2, 'pick 2');
});

console.log('assignment-service');
test('assignment-service', 'Assignment window with 2 late days', 'start 10:00, due 12:00 + 2 late days; checked 09:00, 11:00, next day, 3 days later', 'upcoming, open, late, closed', () => {
  const a = { start_date: at(1), due_date: at(3), late_days: 2 };
  eq([asg.windowStatus(a, at(0)), asg.windowStatus(a, at(2)), asg.windowStatus(a, at(27)), asg.windowStatus(a, at(75))], ['upcoming', 'open', 'late', 'closed'], 'status');
});
test('assignment-service', 'No late days: closed right after the deadline', 'due 12:00, late_days 0; checked 12:01', 'closed', () => {
  eq(asg.windowStatus({ start_date: at(-5), due_date: at(3), late_days: 0 }, at(3.02)), 'closed', 'status');
});
test('assignment-service', 'Late period ends N days after the deadline', 'due 2026-11-26 12:00, late_days 2', '2026-11-28 12:00', () => {
  eq(asg.lateUntil({ due_date: at(3), late_days: 2 }).toISOString(), '2026-11-28T12:00:00.000Z', 'late until');
});

console.log('attendance-service');
test('attendance-service', 'Check-in code is always 6 digits', '1,000 new codes', 'every code matches 000000–999999', () => {
  for (let i = 0; i < 1000; i++) { const c = att.newCode(); ok(/^\d{6}$/.test(c), `bad code ${c}`); }
});
test('attendance-service', 'Check-in is open only between its times', 'opens 09:00, closes 09:10; checked 08:59, 09:05, 09:11', 'false, true, false', () => {
  const s = { opens_at: at(0), closes_at: at(10 / 60) };
  eq([att.isOpen(s, at(-1 / 60)), att.isOpen(s, at(5 / 60)), att.isOpen(s, at(11 / 60))], [false, true, false], 'open');
});
test('attendance-service', 'Attendance rate', '2 of 3 sessions; 0 of 0 sessions', '66.7 %; no rate (null)', () => {
  eq([att.pct(2, 3), att.pct(0, 0)], [66.7, null], 'rate');
});
test('attendance-service', 'Too many wrong codes locks only that student', 'student 901 enters 5 wrong codes; student 902 none', '901 locked, 902 not locked', () => {
  for (let i = 0; i < 5; i++) att.addWrong(901);
  eq([att.tooManyWrong(901), att.tooManyWrong(902)], [true, false], 'locked');
});

console.log('course-service');
test('course-service', 'GPA is weighted by credits', 'ended classes: A (3 credits), B+ (3), C (1); one open class with grade A', 'GPA 3.5 from 7 credits; open class not counted', () => {
  const rows = [{ status: 'ended', grade: 'A', credits: 3 }, { status: 'ended', grade: 'B+', credits: 3 }, { status: 'ended', grade: 'C', credits: 1 }, { status: 'open', grade: 'A', credits: 3 }];
  eq(course.gpaOf(rows), { gpa: 3.5, credits: 7 }, 'gpa'); return 'GPA 3.5, 7 credits';
});
test('course-service', 'No finished class means no GPA yet', 'only open classes', 'GPA null, 0 credits', () => {
  eq(course.gpaOf([{ status: 'open', grade: null, credits: 3 }]), { gpa: null, credits: 0 }, 'gpa');
});
test('course-service', 'Link materials accept only web addresses', '"https://docs.docker.com/compose/", "javascript:alert(1)", "ftp://x.org/a", "not a link"', 'first accepted (host docs.docker.com); the others refused', () => {
  eq(course.cleanUrl('https://docs.docker.com/compose/')?.hostname, 'docs.docker.com', 'https');
  eq([course.cleanUrl('javascript:alert(1)'), course.cleanUrl('ftp://x.org/a'), course.cleanUrl('not a link')], [null, null, null], 'refused');
});

console.log('frontend');
test('frontend', 'CSV import: column named user_id', '"name,user_id\\nXiao Ma,6730613037\\nBo Bo,6730613035"', '["6730613037", "6730613035"]', () => {
  eq(fe.parseStudentIds('name,user_id\nXiao Ma,6730613037\nBo Bo,6730613035'), ['6730613037', '6730613035'], 'ids');
});
test('frontend', 'CSV import: plain list without a header', '"6730613037\\r\\n6730613035\\r\\n"', '["6730613037", "6730613035"]', () => {
  eq(fe.parseStudentIds('6730613037\r\n6730613035\r\n'), ['6730613037', '6730613035'], 'ids');
});
test('frontend', 'CSV import: Excel file with BOM, semicolons and quotes', '"\\uFEFFStudent ID;Name\\n\\"6730613037\\";Xiao Ma"', '["6730613037"]', () => {
  eq(fe.parseStudentIds('﻿Student ID;Name\n"6730613037";Xiao Ma'), ['6730613037'], 'ids');
});
test('frontend', 'Learning progress percentage', 'submitted 2/3, quizzes 1/2, attended 2/2; and nothing started', '71 %; no progress (null)', () => {
  eq(fe.progressOf({ submitted: 2, assignments: 3, quizzesDone: 1, quizzes: 2, attended: 2, sessions: 2 }), 71, 'progress');
  eq(fe.progressOf({}), null, 'empty');
});

// ---------- report ----------
const pass = results.filter((r) => r.status === 'PASS').length, fail = results.length - pass;
const reportDir = path.join(HERE, '..', 'report');
fs.mkdirSync(reportDir, { recursive: true });
fs.writeFileSync(path.join(reportDir, 'unit-report.json'), JSON.stringify({ date: new Date().toISOString(), pass, fail, total: results.length, results }, null, 2));
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
fs.writeFileSync(path.join(reportDir, 'unit-report.md'), `# OLMS Unit Test Report\n\n- Date: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC\n- Result: **${pass} passed, ${fail} failed, ${results.length} total**\n\n| ID | Module | Test | Input | Expected | Actual | Result |\n|---|---|---|---|---|---|---|\n` +
  results.map((r) => `| ${r.id} | ${r.module} | ${cell(r.name)} | ${cell(r.input)} | ${cell(r.expected)} | ${cell(r.actual)} | ${r.status === 'PASS' ? '✅ PASS' : '❌ FAIL'} |`).join('\n') + '\n');
console.log(`\n${pass} passed, ${fail} failed, ${results.length} total. Report: tests/report/unit-report.md`);
process.exit(fail ? 1 : 0);
