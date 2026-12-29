const supabase = require('../config/supabase');
const { handleDbError } = require('../utils/apiErrors');
const { fetchAll } = require('../utils/fetchAll');
const { hiddenFor } = require('../utils/bots');
const { tashkentNow } = require('../utils/schedule');
const { isRealDate } = require('../utils/attendance');
const { applyRange, applyDateRange } = require('../utils/financeRange');
const { PERIODS, reportRanges, totals } = require('../utils/moneyReport');
const { attention, topDebts, debtsToDecide, owedSalaries } = require('../utils/moneySummary');
const { loadSpikes } = require('../utils/expenseWatch');
const { loadPayroll } = require('../utils/payrollData');
const { loadPlan } = require('./paymentPlanController');
const { loadDebts, loadMoneyCheck } = require('./moneyCheckController');
const { loadRequests } = require('./purchaseController');
const { loadPayDays } = require('./agreementController');

// Fines that wait for the CEO. Test and demo accounts are left out, as on the Fines page.
const loadFines = async (viewer) => {
  const [{ data, error }, hidden] = await Promise.all([
    fetchAll(() => supabase.from('fines').select('id, user_id, amount').eq('status', 'issued').order('id')),
    hiddenFor(viewer),
  ]);
  if (error) throw error;
  return data.filter((f) => !hidden.includes(f.user_id)).map((f) => ({ amount: Number(f.amount) }));
};

// Fines are the business of the CEO: the Financier sees only the ones that change a salary.
const visibleTo = (viewer, items) => items.filter((item) => item.kind !== 'fines' || viewer.role !== 'Financier');

// The state of the money now. The numbers come from the same functions as the other pages, so two pages cannot disagree.
const loadState = async (viewer, today) => {
  const month = today.slice(0, 7);
  const [plan, debts, cash, requests, payroll, fines, spikes] = await Promise.all([
    loadPlan(), loadDebts(), loadMoneyCheck(month), loadRequests(), loadPayroll(month), loadFines(viewer), loadSpikes(month),
  ]);
  return {
    plan, debts, cash, spikes,
    owed: owedSalaries(payroll.rows, plan.plan, month),
    attention: attention({ plan: plan.plan, forecast: plan.forecast, debts: debts.debts, cash, requests, fines, payroll: payroll.rows, spikes }, today),
  };
};

// The money of this month in one answer: the first page of the Financier, the money screen of the CEO.
const getMoneySummary = async (req, res) => {
  const { date: today } = tashkentNow();
  try {
    const [{ plan, debts, cash, spikes, owed, attention: items }, payDays] = await Promise.all([loadState(req.user, today), loadPayDays()]);
    return res.json({
      today,
      month: today.slice(0, 7),
      attention: visibleTo(req.user, items),
      forecast: plan.forecast,
      owed,
      // Money that may still come this month. It is not in the forecast: nobody has paid it yet.
      toCome: payDays.summary,
      incomeBefore: plan.incomeBefore,
      history: plan.history,
      debts: { total: debts.total, count: debts.debts.length, top: topDebts(debts.debts), decide: debtsToDecide(debts.debts) },
      spikes,
      cashDays: cash.days.filter((d) => d.difference),
    });
  } catch (error) {
    return handleDbError(error, res);
  }
};

// The payments, expenses and salaries of some days, with the day in Tashkent.
const loadMoney = async (range) => {
  const results = await Promise.all([
    fetchAll(() => applyRange(supabase.from('payments').select('id, amount, paid_at'), range).order('id')),
    fetchAll(() => applyDateRange(supabase.from('expenses').select('id, category, amount, expense_date'), range, 'expense_date').order('id')),
    fetchAll(() => applyRange(supabase.from('teacher_salaries').select('id, amount, paid_at'), range).order('id')),
  ]);
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
  const [payments, expenses, salaries] = results.map((r) => r.data);
  const byTime = (row) => ({ amount: Number(row.amount), date: tashkentNow(new Date(row.paid_at)).date });
  return {
    payments: payments.map(byTime),
    expenses: expenses.map((e) => ({ category: e.category, amount: Number(e.amount), date: e.expense_date })),
    salaries: salaries.map(byTime),
  };
};

// The numbers of the daily or weekly report: ?period=day|week&date=2026-12-28 (any day of the week, default today).
// "now" is always the state of today, also when the report is about an older day: we do not keep old states.
const getMoneyReport = async (req, res) => {
  const { date: today } = tashkentNow();
  const { period = 'day', date = today } = req.query;
  if (!PERIODS.includes(period)) return res.status(400).json({ message: 'Invalid request' });
  if (!isRealDate(date) || date > today) return res.status(400).json({ message: 'Invalid date' });

  const { from, to, before, finished } = reportRanges(period, date, today);
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  try {
    const [money, state, ...checks] = await Promise.all([
      loadMoney({ from: before.from, to }), loadState(req.user, today), ...months.map(loadMoneyCheck),
    ]);
    return res.json({
      period, from, to, before, finished, today,
      totals: totals(money, { from, to }),
      totalsBefore: totals(money, before),
      cashDays: checks.flatMap((c) => c.days).filter((d) => d.date >= from && d.date <= to).sort((a, b) => a.date.localeCompare(b.date)),
      now: {
        attention: visibleTo(req.user, state.attention)
          .map(({ level, kind, count, amount }) => ({ level, kind, count, amount })),
        debts: { total: state.debts.total, count: state.debts.debts.length },
        expected: state.plan.forecast.expected,
        unknown: state.plan.forecast.unknown,
        owed: state.owed,
      },
    });
  } catch (error) {
    return handleDbError(error, res);
  }
};

module.exports = { getMoneySummary, getMoneyReport };
