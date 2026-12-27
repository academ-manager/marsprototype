const supabase = require('../config/supabase');
const { handleDbError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { logAction } = require('../utils/audit');
const { tashkentNow } = require('../utils/schedule');
const { nextMonthDay } = require('../utils/paymentPlan');
const { PAY_DAY } = require('../utils/payroll');
const { loadPayroll } = require('../utils/payrollData');

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_AMOUNT = 9999999999;

const isMonth = (value) => typeof value === 'string' && MONTH_PATTERN.test(value);
const thisMonth = () => tashkentNow().date.slice(0, 7);

// Finds the teacher of a form. Returns null after it has answered with an error.
const readTeacher = async (id, res) => {
  if (!isUuid(id)) { res.status(400).json({ message: 'Choose a teacher' }); return null; }
  const { data, error } = await supabase.from('users').select('id, full_name').eq('id', id).eq('role', 'Teacher').maybeSingle();
  if (error) { handleDbError(error, res); return null; }
  if (!data) { res.status(404).json({ message: 'Teacher not found' }); return null; }
  return data;
};

// ?month=2026-11 (default: this month). closed = the month is over, so the numbers do not grow any more.
const getPayroll = async (req, res) => {
  const month = req.query.month ?? thisMonth();
  if (!isMonth(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  try {
    return res.json({ month, closed: month < thisMonth(), ...(await loadPayroll(month)) });
  } catch (error) {
    return handleDbError(error, res);
  }
};

// The CEO sets the price of a lesson. It is valid from the given month on.
const setRate = async (req, res) => {
  const { teacherId, month, perLesson } = req.body;
  if (!isMonth(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  if (!Number.isInteger(perLesson) || perLesson <= 0 || perLesson > MAX_AMOUNT) return res.status(400).json({ message: 'Amount must be a positive whole number' });
  const teacher = await readTeacher(teacherId, res);
  if (!teacher) return undefined;

  const { data: before, error: readError } = await supabase.from('teacher_rates').select('per_lesson').eq('teacher_id', teacherId).eq('from_month', month).maybeSingle();
  if (readError) return handleDbError(readError, res);
  const { error } = await supabase.from('teacher_rates').upsert(
    { teacher_id: teacherId, from_month: month, per_lesson: perLesson, updated_by: req.user.id, updated_at: new Date().toISOString() },
    { onConflict: 'teacher_id,from_month' },
  );
  if (error) return handleDbError(error, res);
  await logAction(req.user.id, 'payroll.rate', 'user', teacherId, { name: teacher.full_name, month, amount: perLesson }, {
    oldValue: { perLesson: before ? Number(before.per_lesson) : null }, newValue: { perLesson },
  });
  return res.json({ teacherId, month, perLesson });
};

// The CEO gives a bonus for a month. 0 takes it back.
const setBonus = async (req, res) => {
  const { teacherId, month, amount } = req.body;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!isMonth(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  if (!Number.isInteger(amount) || amount < 0 || amount > MAX_AMOUNT) return res.status(400).json({ message: 'The limit must be a whole number, zero or more' });
  if (!reason || reason.length > 200) return res.status(400).json({ message: 'Write the reason, up to 200 characters' });
  const teacher = await readTeacher(teacherId, res);
  if (!teacher) return undefined;

  const { data: before, error: readError } = await supabase.from('teacher_bonuses').select('amount').eq('teacher_id', teacherId).eq('period', month).maybeSingle();
  if (readError) return handleDbError(readError, res);
  const { error } = await supabase.from('teacher_bonuses').upsert(
    { teacher_id: teacherId, period: month, amount, reason, updated_by: req.user.id, updated_at: new Date().toISOString() },
    { onConflict: 'teacher_id,period' },
  );
  if (error) return handleDbError(error, res);
  await logAction(req.user.id, 'payroll.bonus', 'user', teacherId, { name: teacher.full_name, month, amount }, {
    oldValue: { amount: before ? Number(before.amount) : 0 }, newValue: { amount }, reasonComment: reason,
  });
  return res.json({ teacherId, month, amount });
};

// Puts the salaries of a finished month into the payment plan. Pressing it again corrects the amounts, it adds nothing twice.
// A teacher without a price is left out and counted: the plan must not hold a guess.
const sendToPlan = async (req, res) => {
  const { month } = req.body;
  if (!isMonth(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  if (month >= thisMonth()) return res.status(409).json({ message: 'The month is not over yet' });

  let rows;
  try { ({ rows } = await loadPayroll(month)); } catch (error) { return handleDbError(error, res); }
  const { data: planned, error: planError } = await supabase.from('planned_payments')
    .select('id, teacher_id, amount, due_date').eq('period', month).eq('status', 'open');
  if (planError) return handleDbError(planError, res);

  const dueDate = `${nextMonthDay(`${month}-01`).slice(0, 7)}-${PAY_DAY}`;
  let saved = 0;
  for (const row of rows) {
    const old = planned.find((p) => p.teacher_id === row.teacherId);
    // Nothing left to pay: no new row, but a row that is already there must not keep an old, bigger amount.
    if (!(row.left > 0 || (old && row.total > 0))) continue;
    if (old && Number(old.amount) === row.total && old.due_date) continue;
    const { error } = old
      ? await supabase.from('planned_payments').update({ amount: row.total, due_date: old.due_date ?? dueDate }).eq('id', old.id).eq('status', 'open')
      : await supabase.from('planned_payments').insert({
        title: row.name.slice(0, 100), category: 'teacher_salaries', amount: row.total, due_date: dueDate,
        teacher_id: row.teacherId, period: month, status: 'open', created_by: req.user.id,
      });
    if (error && error.code !== '23505') return handleDbError(error, res);
    if (!error) saved += 1;
  }
  const unknown = rows.filter((r) => r.total === null).length;
  await logAction(req.user.id, 'payroll.plan', 'planned_payment', null, { month, count: saved });
  return res.json({ saved, unknown });
};

module.exports = { getPayroll, setRate, setBonus, sendToPlan };
