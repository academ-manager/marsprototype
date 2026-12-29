const supabase = require('../config/supabase');
const { handleDbError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { logAction } = require('../utils/audit');
const { fetchAll } = require('../utils/fetchAll');
const { addDays } = require('../utils/attendance');
const { tashkentNow } = require('../utils/schedule');
const { LESSON_PRICE } = require('../utils/balance');
const { nextMonth, payState, lessonsIn, paySummary } = require('../utils/payDays');
const { forIds, groupBy, loadMoneyCheck } = require('./moneyCheckController');

const MAX_AMOUNT = 9999999999;

const toAgreement = (a) => ({ fromMonth: a.from_month, amount: Number(a.amount), payDay: a.pay_day, note: a.note, restart: a.restart === true });

// Every student who has lessons: what was agreed, the next day to pay, and what is left. An error is thrown.
const loadPayDays = async () => {
  const today = tashkentNow().date;
  const month = today.slice(0, 7);
  const [students, agreements] = await Promise.all([
    fetchAll(() => supabase.from('users')
      .select('id, full_name, balance, groups:group_students!group_students_student_id_fkey(group:groups(name, status, weekdays))')
      .eq('role', 'Student').eq('status', 'active').order('id')),
    fetchAll(() => supabase.from('student_agreements').select('student_id, from_month, amount, pay_day, note, restart').order('student_id').order('from_month')),
  ]);
  const failed = students.error ?? agreements.error;
  if (failed) throw failed;

  const agreedBy = groupBy(agreements.data, 'student_id');
  const paid = await forIds([...agreedBy.keys()], (part) => supabase.from('payments').select('id, student_id, period, amount').in('student_id', part).order('id'));
  const paidBy = groupBy(paid.map((p) => ({ ...p, amount: Number(p.amount) })), 'student_id');

  const rows = students.data.map((s) => ({ ...s, groups: s.groups.map((g) => g.group).filter((g) => g?.status === 'active') }))
    .filter((s) => s.groups.length)
    .map((s) => {
      const list = (agreedBy.get(s.id) ?? []).map(toAgreement);
      const common = { studentId: s.id, studentName: s.full_name, groups: s.groups.map((g) => g.name), balance: Number(s.balance) };
      if (!list.length) return { ...common, agreement: null, coming: null, state: 'unknown' };
      const agreement = list.findLast((a) => a.fromMonth <= month) ?? list[0];
      const lessons = lessonsIn(month, s.groups.map((g) => g.weekdays ?? []));
      return {
        ...common,
        agreement,
        // A new price that starts later.
        coming: list.find((a) => a.fromMonth > month && a !== agreement) ?? null,
        // The balance pays for lessons one by one. When they cost more than the agreement, a debt grows by itself.
        lessons: lessons * LESSON_PRICE > agreement.amount ? { count: lessons, cost: lessons * LESSON_PRICE } : null,
        ...payState(list, paidBy.get(s.id) ?? [], today),
      };
    });
  return { today, students: rows, summary: paySummary(rows) };
};

// The payments and the balance of these students do not agree this month or the month before: what is left may be wrong,
// so a person checks the records before asking anybody for money.
const WRONG_RECORDS = ['duplicate', 'no_payment', 'amount_differs'];
const loadToCheck = async () => {
  const month = tashkentNow().date.slice(0, 7);
  const checks = await Promise.all([month, addDays(`${month}-01`, -1).slice(0, 7)].map(loadMoneyCheck));
  return new Set(checks.flatMap((c) => c.problems).filter((p) => WRONG_RECORDS.includes(p.kind)).map((p) => p.studentId));
};

const listPayDays = async (req, res) => {
  try {
    const [days, toCheck] = await Promise.all([loadPayDays(), loadToCheck()]);
    return res.json({ ...days, students: days.students.map((s) => ({ ...s, check: toCheck.has(s.studentId) })) });
  } catch (error) { return handleDbError(error, res); }
};

// The price and the day a student agreed to, from this month or from the next one: the months before stay as they were.
const saveAgreement = async (req, res) => {
  const { studentId } = req.params;
  const { fromMonth, amount, payDay } = req.body;
  const restart = req.body.restart === true;
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  const month = tashkentNow().date.slice(0, 7);
  if (!isUuid(studentId)) return res.status(400).json({ message: 'Invalid id' });
  if (![month, nextMonth(month)].includes(fromMonth)) return res.status(400).json({ message: 'Choose this month or the next one' });
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) return res.status(400).json({ message: 'Amount must be a positive whole number' });
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 28) return res.status(400).json({ message: 'The day must be from 1 to 28' });
  if (note.length > 200) return res.status(400).json({ message: 'The note must be up to 200 characters' });

  const { data: student, error: studentError } = await supabase.from('users').select('id, full_name').eq('id', studentId).eq('role', 'Student').maybeSingle();
  if (studentError) return handleDbError(studentError, res);
  if (!student) return res.status(404).json({ message: 'Student not found' });
  const { data: before, error: readError } = await supabase.from('student_agreements').select('amount, pay_day, note, restart')
    .eq('student_id', studentId).eq('from_month', fromMonth).maybeSingle();
  if (readError) return handleDbError(readError, res);

  const { error } = await supabase.from('student_agreements').upsert({
    student_id: studentId, from_month: fromMonth, amount, pay_day: payDay, note: note || null, restart,
    updated_by: req.user.id, updated_at: new Date().toISOString(),
  }, { onConflict: 'student_id,from_month' });
  if (error) return handleDbError(error, res);
  await logAction(req.user.id, 'agreement.save', 'user', studentId, { name: student.full_name, month: fromMonth, amount, payDay }, {
    oldValue: before ? { amount: Number(before.amount), payDay: before.pay_day, note: before.note, restart: before.restart } : null, newValue: { amount, payDay, note: note || null, restart },
  });
  return res.json({ studentId, fromMonth });
};

module.exports = { loadPayDays, listPayDays, saveAgreement };
