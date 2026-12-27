const supabase = require('../config/supabase');
const { handleDbError } = require('../utils/apiErrors');
const { fetchAll } = require('../utils/fetchAll');
const { hiddenFor } = require('../utils/bots');
const { tashkentNow } = require('../utils/schedule');
const { attention, topDebts } = require('../utils/moneySummary');
const { loadSpikes } = require('../utils/expenseWatch');
const { loadPayroll } = require('../utils/payrollData');
const { loadPlan } = require('./paymentPlanController');
const { loadDebts, loadMoneyCheck } = require('./moneyCheckController');
const { loadRequests } = require('./purchaseController');

// Fines that wait for the CEO. Test and demo accounts are left out, as on the Fines page.
const loadFines = async (viewer) => {
  const [{ data, error }, hidden] = await Promise.all([
    fetchAll(() => supabase.from('fines').select('id, user_id, amount').eq('status', 'issued').order('id')),
    hiddenFor(viewer),
  ]);
  if (error) throw error;
  return data.filter((f) => !hidden.includes(f.user_id)).map((f) => ({ amount: Number(f.amount) }));
};

// Everything the CEO needs about the money of this month in one answer.
// The numbers come from the same functions as the other pages, so two pages cannot disagree.
const getMoneySummary = async (req, res) => {
  const { date: today } = tashkentNow();
  const month = today.slice(0, 7);
  try {
    const [plan, debts, cash, requests, payroll, fines, spikes] = await Promise.all([
      loadPlan(), loadDebts(), loadMoneyCheck(month), loadRequests(), loadPayroll(month), loadFines(req.user), loadSpikes(month),
    ]);
    return res.json({
      today,
      month,
      attention: attention({ plan: plan.plan, forecast: plan.forecast, debts: debts.debts, cash, requests, fines, payroll: payroll.rows, spikes }, today),
      forecast: plan.forecast,
      incomeBefore: plan.incomeBefore,
      history: plan.history,
      debts: { total: debts.total, count: debts.debts.length, top: topDebts(debts.debts) },
      spikes,
      cashDays: cash.days.filter((d) => d.difference),
    });
  } catch (error) {
    return handleDbError(error, res);
  }
};

module.exports = { getMoneySummary };
