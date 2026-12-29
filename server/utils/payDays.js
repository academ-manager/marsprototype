// When a student pays and how much is left. Pure functions. A day that has passed is a reminder, not a debt:
// the debt is counted from the balance, and the two are never added together.
const { addDays, weekdayOf } = require('./attendance');

const SOON_DAYS = 3;

const nextMonth = (month) => addDays(`${month}-28`, 4).slice(0, 7);
const dayIn = (month, payDay) => `${month}-${String(payDay).padStart(2, '0')}`;

// agreements: [{ fromMonth, amount, payDay, restart }], the oldest first; at least one.
// restart = the count starts again with this month: the student had a break, the months before are not asked for.
// payments: [{ period, amount }] of this student. The money covers the oldest month first, so paying ahead works too.
// left = what to ask for now: everything that is late, or else the next payment.
// monthLeft = what may still come for the months until the end of this one.
const payState = (all, payments, today) => {
  const month = today.slice(0, 7);
  const agreements = all.slice(Math.max(0, all.findLastIndex((a) => a.restart && a.fromMonth <= month)));
  const first = agreements[0].fromMonth;
  const agreedIn = (m) => agreements.findLast((a) => a.fromMonth <= m);
  const rowOf = (m) => ({ month: m, due: dayIn(m, agreedIn(m).payDay), amount: agreedIn(m).amount });

  const rows = [rowOf(first)];
  let next = rowOf(nextMonth(first));
  while (next.month <= month || next.due <= addDays(today, SOON_DAYS)) {
    rows.push(next);
    next = rowOf(nextMonth(next.month));
  }

  let rest = payments.filter((p) => p.period >= first).reduce((sum, p) => sum + p.amount, 0);
  const open = [];
  for (const row of [...rows, next]) {
    const covered = Math.min(rest, row.amount);
    rest -= covered;
    if (covered < row.amount) open.push({ ...row, left: row.amount - covered });
  }
  const total = (list) => list.reduce((sum, row) => sum + row.left, 0);
  const late = total(open.filter((row) => row.due < today));
  const monthLeft = total(open.filter((row) => row.month <= month));

  const current = open[0];
  // Everything until now is paid: only the next month is open (or it is paid ahead too).
  if (!current || current.month === next.month) return { state: 'paid', dueDate: current?.due ?? null, days: null, left: 0, late: 0, monthLeft: 0 };
  const days = Math.round((Date.parse(current.due) - Date.parse(today)) / 86400000);
  const state = days < 0 ? 'overdue' : days <= SOON_DAYS ? 'soon' : 'later';
  return { state, dueDate: current.due, days, left: late || current.left, late, monthLeft };
};

// How many lessons the groups of a student have in a month. weekdays: one list per group, 1 = Monday.
const lessonsIn = (month, weekdays) => {
  let count = 0;
  for (let day = `${month}-01`; day.startsWith(month); day = addDays(day, 1)) {
    count += weekdays.filter((days) => days.includes(weekdayOf(day))).length;
  }
  return count;
};

// The line of the CEO. unknown = students without an agreement: nobody can say how much they will pay.
const paySummary = (students) => {
  const known = students.filter((s) => s.agreement);
  const total = (key) => known.reduce((sum, s) => sum + s[key], 0);
  return { left: total('monthLeft'), late: total('late'), known: known.length, unknown: students.length - known.length };
};

module.exports = { SOON_DAYS, nextMonth, payState, lessonsIn, paySummary };
