// The salary of a teacher for a month. Pure functions.
// Rule of the school (docs/audit-actions.md, part 5): lessons held x price of a lesson.
// The bonus is added; a fine is taken off only after the CEO said so. An unknown price gives no guess.

const PAY_DAY = '05'; // a month is paid until this day of the next month

const sumOf = (rows) => rows.reduce((total, row) => total + row.amount, 0);

// The price that is valid in a month: the newest one that started in it or before it.
const rateFor = (rates, teacherId, month) => rates
  .filter((r) => r.teacherId === teacherId && r.fromMonth <= month)
  .sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0]?.perLesson ?? null;

// teachers: [{ id, name, active }], lessons: [{ teacherId }], rates: [{ teacherId, fromMonth, perLesson }],
// bonuses: [{ teacherId, amount, reason }], fines: [{ teacherId, amount, status }], salaries: [{ teacherId, amount }].
// All of them (except rates) are of this month only.
const payrollRows = ({ teachers, lessons, rates, bonuses, fines, salaries }, month) => teachers.map((teacher) => {
  const mine = (rows) => rows.filter((row) => row.teacherId === teacher.id);
  const count = mine(lessons).length;
  const rate = rateFor(rates, teacher.id, month);
  const bonus = mine(bonuses).find((b) => b.amount > 0) ?? null;
  const deducted = sumOf(mine(fines).filter((f) => f.status === 'deducted'));
  const waiting = sumOf(mine(fines).filter((f) => f.status === 'issued'));
  const given = sumOf(mine(salaries));

  const earned = rate === null && count > 0 ? null : count * (rate ?? 0);
  const sum = earned === null ? null : earned + (bonus?.amount ?? 0) - deducted;
  const total = sum === null ? null : Math.max(0, sum);

  const issues = [];
  if (total === null) issues.push({ kind: 'no_rate' });
  if (given > 0 && count === 0) issues.push({ kind: 'no_lessons' });
  else if (total !== null && given > total) issues.push({ kind: 'overpaid', amount: given - total });
  if (sum < 0) issues.push({ kind: 'fines_too_big', amount: -sum });
  if (waiting > 0) issues.push({ kind: 'fines_waiting', amount: waiting });

  return {
    teacherId: teacher.id, name: teacher.name, active: teacher.active,
    lessons: count, rate, earned, bonus: bonus?.amount ?? 0, bonusReason: bonus?.reason ?? null, deducted, total, given,
    left: total === null ? null : Math.max(0, total - given),
    issues,
  };
}).filter((row) => row.active || row.lessons || row.given || row.bonus || row.deducted || row.issues.length);

module.exports = { PAY_DAY, rateFor, payrollRows };
