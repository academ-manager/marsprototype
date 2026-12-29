const supabase = require('../config/supabase');
const { fetchAll } = require('./fetchAll');
const { applyDateRange } = require('./financeRange');
const { addDays } = require('./attendance');
const { nextMonthDay } = require('./paymentPlan');
const { notifyOwners } = require('./notify');

// EXPENSE_SPIKE in docs/audit-catalog.md: a category grew by more than 50% against the month before.
const SPIKE_PERCENT = 50;

// rows: [{ category, amount, date }] of both months. A category that had no expenses before has nothing to compare with.
// A month that is not over is compared with the whole month before: if it is already more, waiting changes nothing.
const spikes = (rows, month) => {
  const before = addDays(`${month}-01`, -1).slice(0, 7);
  const sum = (category, m) => rows.filter((r) => r.category === category && r.date.startsWith(m)).reduce((total, r) => total + r.amount, 0);
  return [...new Set(rows.map((r) => r.category))]
    .map((category) => ({ category, before: sum(category, before), now: sum(category, month) }))
    .filter((s) => s.before > 0 && s.now * 100 > s.before * (100 + SPIKE_PERCENT))
    // 50.4% is over the limit too, so it is never shown as a plain 50%.
    .map((s) => ({ ...s, percent: Math.max(SPIKE_PERCENT + 1, Math.round(((s.now - s.before) * 100) / s.before)) }))
    .sort((a, b) => (b.now - b.before) - (a.now - a.before));
};

// The categories that grew too much in this month. An error is thrown.
const loadSpikes = async (month) => {
  const first = `${month}-01`;
  const range = { from: `${addDays(first, -1).slice(0, 7)}-01`, to: addDays(nextMonthDay(first), -1) };
  const { data, error } = await fetchAll(() => applyDateRange(
    supabase.from('expenses').select('id, category, amount, expense_date'), range, 'expense_date',
  ).order('id'));
  if (error) throw error;
  return spikes(data.map((e) => ({ category: e.category, amount: Number(e.amount), date: e.expense_date })), month);
};

// Called after every new, changed or paid expense. Each category is told once a month.
// A failed message does not undo the expense.
const tellSpike = async (expenseId, actorId) => {
  try {
    const { data: expense, error } = await supabase.from('expenses').select('category, expense_date').eq('id', expenseId).maybeSingle();
    if (error) throw error;
    if (!expense) return;
    const { category } = expense;
    const month = expense.expense_date.slice(0, 7);
    const spike = (await loadSpikes(month)).find((s) => s.category === category);
    if (!spike) return;
    await notifyOwners('expense.spike', { category, percent: spike.percent, amount: spike.now }, {
      link: '/owner/money', about: actorId, key: `expense.spike:${month}:${category}`,
    });
  } catch (error) {
    console.error('Expense message error:', error.message);
  }
};

module.exports = { spikes, loadSpikes, tellSpike };
