// The money screen of the CEO: what needs attention, the worst first. Pure functions.

const DECIDE_STEPS = ['refused', 'promise_broken']; // debts where one more call does not help
const TOP_DEBTS = 5;

const sumOf = (rows, field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);

// level: 'bad' = money is lost or late, 'decide' = the CEO has to say something, 'check' = somebody has to look.
// link is a page of the CEO, or null when the details are on this screen.
const attention = ({ plan, forecast, debts, cash, requests, fines, payroll, spikes }, today) => {
  const items = [];
  const add = (level, kind, rows, amount, link = null) => { if (rows.length) items.push({ level, kind, count: rows.length, amount, link }); };
  const state = (name) => plan.filter((row) => row.state === name);
  const step = (name) => requests.filter((r) => r.step === name);

  if (forecast.expected < 0) items.push({ level: 'bad', kind: 'loss', count: 1, amount: -forecast.expected, link: '/owner/payment-plan' });
  const short = cash.days.filter((d) => d.difference < 0);
  add('bad', 'cash_short', short, -sumOf(short, 'difference'));
  add('bad', 'plan_overdue', state('overdue'), sumOf(state('overdue'), 'left'), '/owner/payment-plan');
  add('bad', 'receipt', step('audit'), null, '/owner/purchases');

  add('decide', 'purchases', step('decide'), sumOf(step('decide'), 'amount'), '/owner/purchases');
  add('decide', 'fines', fines, sumOf(fines, 'amount'), '/owner/fines');
  add('decide', 'no_rate', payroll.filter((row) => row.total === null), null, '/owner/payroll');
  const stuck = debts.filter((d) => DECIDE_STEPS.includes(d.step));
  add('decide', 'debts', stuck, sumOf(stuck, 'debt'));

  // The table of these categories is on this screen.
  add('check', 'spike', spikes, spikes.reduce((total, s) => total + s.now - s.before, 0));
  const extra = cash.days.filter((d) => d.difference > 0);
  add('check', 'cash_extra', extra, sumOf(extra, 'difference'));
  // Today is not over yet, so nobody is late with it.
  add('check', 'cash_not_counted', cash.days.filter((d) => d.counted === null && d.date < today), null);
  add('check', 'records', cash.problems, null);
  add('check', 'plan_soon', state('soon'), sumOf(state('soon'), 'left'), '/owner/payment-plan');
  add('check', 'plan_unknown', plan.filter((row) => row.state !== 'paid' && (row.left === null || !row.dueDate)), null, '/owner/payment-plan');
  return items;
};

const topDebts = (debts) => [...debts].sort((a, b) => b.debt - a.debt).slice(0, TOP_DEBTS)
  .map(({ studentId, studentName, debt, since, step, lastCall }) => ({ studentId, studentName, debt, since, step, promiseDate: lastCall?.promiseDate ?? null }));

module.exports = { attention, topDebts };
