// The payment plan and the expected profit. Pure functions: an unknown amount or day stays unknown.

const SOON_DAYS = 7;

const daysUntil = (date, today) => Math.round((Date.parse(date) - Date.parse(today)) / 86400000);

// rows: [{ id, amount, dueDate, status, teacherId, period }], salaries: [{ teacherId, period, amount }].
// left = what still has to be paid (null: not known). A salary may be paid in parts.
const planRows = (rows, salaries, today) => rows.map((row) => {
  const given = row.teacherId
    ? salaries.filter((s) => s.teacherId === row.teacherId && s.period === row.period).reduce((sum, s) => sum + s.amount, 0)
    : 0;
  const paid = row.status === 'paid' || (given > 0 && (row.amount === null || given >= row.amount));
  const left = row.amount === null ? null : row.amount - given;
  const days = row.dueDate ? daysUntil(row.dueDate, today) : null;
  let state = 'later';
  if (paid) state = 'paid';
  else if (days === null) state = 'no_date';
  else if (days < 0) state = 'overdue';
  else if (days <= SOON_DAYS) state = 'soon';
  return { ...row, given, left: paid ? 0 : left, days, state };
}).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.title.localeCompare(b.title));

// The profit of the month if everything that is due until its end gets paid.
// Old overdue rows count too: that money still has to go out.
// unknown = rows that may lower the profit, but nobody knows by how much.
const forecast = ({ income, expenses, salaries, approved }, plan, monthEnd) => {
  const waiting = plan.filter((row) => row.state !== 'paid' && (!row.dueDate || row.dueDate <= monthEnd));
  const certain = waiting.filter((row) => row.dueDate && row.left !== null);
  const planned = certain.reduce((sum, row) => sum + row.left, 0);
  const profit = income - expenses - salaries;
  return { income, expenses, salaries, profit, planned, approved, expected: profit - planned - approved, unknown: waiting.length - certain.length };
};

// The same day in the next month; 31 January becomes the last day of February.
const nextMonthDay = (date) => {
  const [year, month, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, last))).toISOString().slice(0, 10);
};

module.exports = { SOON_DAYS, planRows, forecast, nextMonthDay };
