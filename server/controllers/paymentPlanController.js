const supabase = require('../config/supabase');
const { handleDbError, sendRpcError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { logAction } = require('../utils/audit');
const { addDays, isRealDate } = require('../utils/attendance');
const { tashkentNow } = require('../utils/schedule');
const { applyRange, applyDateRange } = require('../utils/financeRange');
const { fetchAll } = require('../utils/fetchAll');
const { planRows, forecast, nextMonthDay } = require('../utils/paymentPlan');
const { tellSpike } = require('../utils/expenseWatch');
const { CATEGORIES } = require('./expenseController');

const TEACHER = 'teacher_salaries';
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_AMOUNT = 9999999999; // what the expenses table can hold
const SHOW_PAID_DAYS = 60;
const HISTORY_MONTHS = 6;

const COLUMNS = 'id, title, category, amount, due_date, teacher_id, period, status, paid_at';

const isMonth = (value) => typeof value === 'string' && MONTH_PATTERN.test(value);
const isAmount = (value) => Number.isInteger(value) && value > 0 && value <= MAX_AMOUNT;
const monthEnd = (month) => addDays(nextMonthDay(`${month}-01`), -1);
const sum = (rows) => rows.reduce((total, row) => total + Number(row.amount), 0);

const toRow = (r) => ({
  id: r.id,
  title: r.title,
  category: r.category,
  amount: r.amount === null ? null : Number(r.amount),
  dueDate: r.due_date,
  teacherId: r.teacher_id,
  period: r.period,
  status: r.status,
});

// The plan, the expected profit of this month and the profit of the last months. An error is thrown.
const loadPlan = async () => {
  const today = tashkentNow().date;
  const month = today.slice(0, 7);
  const end = monthEnd(month);
  const months = [month];
  while (months.length < HISTORY_MONTHS) months.unshift(addDays(`${months[0]}-01`, -1).slice(0, 7));
  const range = { from: `${months[0]}-01`, to: end };
  const paidSince = addDays(today, -SHOW_PAID_DAYS);

  const results = await Promise.all([
    fetchAll(() => supabase.from('planned_payments').select(COLUMNS).eq('status', 'open').order('id')),
    fetchAll(() => supabase.from('planned_payments').select(COLUMNS).eq('status', 'paid').gte('paid_at', `${paidSince}T00:00:00+05:00`).order('id')),
    fetchAll(() => applyRange(supabase.from('payments').select('id, amount, paid_at'), range).order('id')),
    fetchAll(() => applyDateRange(supabase.from('expenses').select('id, amount, expense_date'), range, 'expense_date').order('id')),
    fetchAll(() => applyRange(supabase.from('teacher_salaries').select('id, amount, paid_at'), range).order('id')),
    fetchAll(() => supabase.from('purchase_requests').select('id, amount').eq('status', 'approved').order('id')),
  ]);
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
  const [open, paid, payments, expenses, salaries, approved] = results.map((r) => r.data);

  // Salaries already given for the planned months, whenever they were paid.
  const periods = [...new Set(open.map((r) => r.period).filter(Boolean))];
  let given = [];
  if (periods.length) {
    const { data, error } = await fetchAll(() => supabase.from('teacher_salaries').select('id, teacher_id, period, amount').in('period', periods).order('id'));
    if (error) throw error;
    given = data.map((s) => ({ teacherId: s.teacher_id, period: s.period, amount: Number(s.amount) }));
  }

  const plan = planRows([...open, ...paid].map(toRow), given, today)
    .filter((row) => row.state !== 'paid' || !row.dueDate || row.dueDate >= paidSince);

  const monthOf = (timestamp) => tashkentNow(new Date(timestamp)).date.slice(0, 7);
  const history = months.map((m) => {
    const income = sum(payments.filter((p) => monthOf(p.paid_at) === m));
    const spent = sum(expenses.filter((e) => e.expense_date.startsWith(m)));
    const wages = sum(salaries.filter((s) => monthOf(s.paid_at) === m));
    return { month: m, income, expenses: spent, salaries: wages, profit: income - spent - wages };
  });

  // Income of the month before until the same day: a month that is not over cannot be compared with a whole one.
  const dayOf = (timestamp) => tashkentNow(new Date(timestamp)).date;
  const sameDay = `${months.at(-2)}-${today.slice(8)}`;
  const incomeBefore = sum(payments.filter((p) => monthOf(p.paid_at) === months.at(-2) && dayOf(p.paid_at) <= sameDay));

  return {
    today, month, plan, history, incomeBefore,
    forecast: forecast({ ...history.at(-1), approved: sum(approved) }, plan, end),
  };
};

const getPlan = async (req, res) => {
  try { return res.json(await loadPlan()); } catch (error) { return handleDbError(error, res); }
};

// Reads the form. Returns { fields } or { problem }. The amount and the day may stay unknown (null).
const readFields = async ({ title, category, amount = null, dueDate = null, teacherId, period }) => {
  if (category !== TEACHER && !CATEGORIES.includes(category)) return { problem: 'Invalid expense category' };
  if (amount !== null && !isAmount(amount)) return { problem: 'Amount must be a positive whole number' };
  if (dueDate !== null && !isRealDate(dueDate)) return { problem: 'Invalid date' };
  const common = { category, amount, due_date: dueDate };

  if (category !== TEACHER) {
    const name = typeof title === 'string' ? title.trim() : '';
    if (!name || name.length > 100) return { problem: 'Write what is paid, up to 100 characters' };
    return { fields: { ...common, title: name, teacher_id: null, period: null } };
  }
  if (!isUuid(teacherId)) return { problem: 'Choose a teacher' };
  if (!isMonth(period)) return { problem: 'Period must look like 2026-11' };
  const { data, error } = await supabase.from('users').select('id, full_name').eq('id', teacherId).eq('role', 'Teacher').maybeSingle();
  if (error) return { error };
  if (!data) return { problem: 'Teacher not found' };
  return { fields: { ...common, title: data.full_name.slice(0, 100), teacher_id: teacherId, period } };
};

// 23505: this teacher already has a row for this month.
const answerWriteError = (error, res) => (error.code === '23505'
  ? res.status(409).json({ message: 'This salary is already in the plan' })
  : handleDbError(error, res));

const createPlanned = async (req, res) => {
  const { fields, problem, error: readError } = await readFields(req.body);
  if (readError) return handleDbError(readError, res);
  if (problem) return res.status(400).json({ message: problem });
  const { data, error } = await supabase.from('planned_payments').insert({ ...fields, status: 'open', created_by: req.user.id }).select('id').single();
  if (error) return answerWriteError(error, res);
  await logAction(req.user.id, 'plan.create', 'planned_payment', data.id, { title: fields.title, amount: fields.amount, dueDate: fields.due_date });
  return res.status(201).json({ id: data.id });
};

const updatePlanned = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  const { fields, problem, error: readError } = await readFields(req.body);
  if (readError) return handleDbError(readError, res);
  if (problem) return res.status(400).json({ message: problem });
  const { data: before, error: beforeError } = await supabase.from('planned_payments').select(COLUMNS).eq('id', id).maybeSingle();
  if (beforeError) return handleDbError(beforeError, res);
  const { data, error } = await supabase.from('planned_payments').update(fields).eq('id', id).eq('status', 'open').select('id').maybeSingle();
  if (error) return answerWriteError(error, res);
  if (!data) return res.status(409).json({ message: 'Only an unpaid row can be changed' });
  await logAction(req.user.id, 'plan.update', 'planned_payment', id, { title: fields.title, amount: fields.amount, dueDate: fields.due_date }, {
    oldValue: before ? { title: before.title, category: before.category, amount: before.amount, due_date: before.due_date } : null, newValue: fields,
  });
  return res.json({ id });
};

const deletePlanned = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  const { data, error } = await supabase.from('planned_payments').delete().eq('id', id).eq('status', 'open').select('id, title, amount, due_date').maybeSingle();
  if (error) return handleDbError(error, res);
  if (!data) return res.status(409).json({ message: 'Only an unpaid row can be changed' });
  await logAction(req.user.id, 'plan.delete', 'planned_payment', id, { title: data.title, amount: data.amount, dueDate: data.due_date });
  return res.json({ id });
};

// A person has already paid. The database makes the expense in the same step.
const payPlanned = async (req, res) => {
  const { id } = req.params;
  const { amount } = req.body;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  if (!isAmount(amount)) return res.status(400).json({ message: 'Amount must be a positive whole number' });
  const { data, error } = await supabase.rpc('pay_planned', { p_id: id, p_amount: amount, p_date: tashkentNow().date, p_by: req.user.id });
  if (error) return handleDbError(error, res);
  if (!data.success) return sendRpcError(res, data);
  await logAction(req.user.id, 'plan.pay', 'planned_payment', id, { amount, expenseId: data.expense_id });
  await tellSpike(data.expense_id, req.user.id);
  return res.json({ expenseId: data.expense_id });
};

// Copies the rows of this month to the next one. Pressing it again adds nothing twice.
const copyToNextMonth = async (req, res) => {
  const month = tashkentNow().date.slice(0, 7);
  const next = nextMonthDay(`${month}-01`).slice(0, 7);
  const read = (m) => fetchAll(() => applyDateRange(supabase.from('planned_payments').select(COLUMNS), { from: `${m}-01`, to: monthEnd(m) }, 'due_date').order('id'));
  const [current, existing] = await Promise.all([read(month), read(next)]);
  if (current.error || existing.error) return handleDbError(current.error ?? existing.error, res);

  const key = (r) => `${r.category}|${r.teacher_id ?? r.title.toLowerCase()}`;
  const there = new Set(existing.data.map(key));
  let added = 0;
  for (const row of current.data.filter((r) => !there.has(key(r)))) {
    const { error } = await supabase.from('planned_payments').insert({
      title: row.title, category: row.category, amount: row.amount, due_date: nextMonthDay(row.due_date),
      teacher_id: row.teacher_id, period: row.period && nextMonthDay(`${row.period}-01`).slice(0, 7), status: 'open', created_by: req.user.id,
    });
    if (error && error.code !== '23505') return handleDbError(error, res);
    if (!error) added += 1;
    there.add(key(row));
  }
  await logAction(req.user.id, 'plan.copy', 'planned_payment', null, { month: next, count: added });
  return res.json({ month: next, added });
};

module.exports = { loadPlan, getPlan, createPlanned, updatePlanned, deletePlanned, payPlanned, copyToNextMonth };
