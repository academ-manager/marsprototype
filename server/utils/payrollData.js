const supabase = require('../config/supabase');
const { fetchAll } = require('./fetchAll');
const { applyRange, applyDateRange } = require('./financeRange');
const { addDays } = require('./attendance');
const { nextMonthDay } = require('./paymentPlan');
const { payrollRows } = require('./payroll');

// Reads one month ('YYYY-MM') and counts it. An error is thrown.
// unknownLessons = lessons whose teacher is not known any more: nobody is paid for them, so the page says it.
const loadPayroll = async (month) => {
  const range = { from: `${month}-01`, to: addDays(nextMonthDay(`${month}-01`), -1) };
  const results = await Promise.all([
    fetchAll(() => supabase.from('users').select('id, full_name, status').eq('role', 'Teacher').order('id')),
    fetchAll(() => applyDateRange(supabase.from('lessons').select('id, teacher_id'), range, 'date').order('id')),
    fetchAll(() => supabase.from('teacher_rates').select('teacher_id, from_month, per_lesson').lte('from_month', month).order('teacher_id').order('from_month')),
    fetchAll(() => supabase.from('teacher_bonuses').select('teacher_id, amount, reason').eq('period', month).order('teacher_id')),
    fetchAll(() => applyRange(supabase.from('fines').select('id, user_id, amount, status'), range, 'issued_at').order('id')),
    fetchAll(() => supabase.from('teacher_salaries').select('id, teacher_id, amount').eq('period', month).order('id')),
  ]);
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
  const [users, lessons, rates, bonuses, fines, salaries] = results.map((r) => r.data);

  const teachers = users.map((u) => ({ id: u.id, name: u.full_name, active: u.status === 'active' }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const known = new Set(teachers.map((t) => t.id));
  const rows = payrollRows({
    teachers,
    lessons: lessons.map((l) => ({ teacherId: l.teacher_id })),
    rates: rates.map((r) => ({ teacherId: r.teacher_id, fromMonth: r.from_month, perLesson: Number(r.per_lesson) })),
    bonuses: bonuses.map((b) => ({ teacherId: b.teacher_id, amount: Number(b.amount), reason: b.reason })),
    fines: fines.map((f) => ({ teacherId: f.user_id, amount: Number(f.amount), status: f.status })),
    salaries: salaries.map((s) => ({ teacherId: s.teacher_id, amount: Number(s.amount) })),
  }, month);
  return { rows, unknownLessons: lessons.filter((l) => !known.has(l.teacher_id)).length };
};

module.exports = { loadPayroll };
