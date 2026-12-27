const { addDays, weekdayOf } = require('./attendance');

// The daily and weekly money report for the CEO. Pure functions: the numbers only, the text is built in the browser.

const PERIODS = ['day', 'week'];

// The days of the report and the days it is compared with, always 7 days earlier: the lessons repeat every week,
// so a Monday is compared with a Monday. A week that is not over is compared with the same days of the week before.
const reportRanges = (period, date, today) => {
  if (period === 'day') return { from: date, to: date, before: { from: addDays(date, -7), to: addDays(date, -7) }, finished: date < today };
  const from = addDays(date, 1 - weekdayOf(date)); // Monday
  const sunday = addDays(from, 6);
  const to = sunday > today ? today : sunday;
  return { from, to, before: { from: addDays(from, -7), to: addDays(to, -7) }, finished: sunday < today };
};

const sum = (rows) => rows.reduce((total, row) => total + row.amount, 0);

// payments, expenses, salaries: [{ amount, date }], expenses also have a category.
const totals = ({ payments, expenses, salaries }, { from, to }) => {
  const inside = (rows) => rows.filter((row) => row.date >= from && row.date <= to);
  const spent = inside(expenses);
  const income = sum(inside(payments));
  const paid = sum(inside(salaries));
  return {
    income,
    expenses: sum(spent),
    byCategory: [...new Set(spent.map((e) => e.category))]
      .map((category) => ({ category, amount: sum(spent.filter((e) => e.category === category)) }))
      .sort((a, b) => b.amount - a.amount),
    salaries: paid,
    result: income - sum(spent) - paid,
  };
};

module.exports = { PERIODS, reportRanges, totals };
