const supabase = require('../config/supabase');
const { handleDbError, sendRpcError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { notifyOwners } = require('../utils/notify');
const { LESSON_PRICE, chargeLesson } = require('../utils/balance');
const { logAction } = require('../utils/audit');
const { isRealDate, addDays } = require('../utils/attendance');
const { tashkentNow } = require('../utils/schedule');
const { applyRange, applyDateRange } = require('../utils/financeRange');
const { fetchAll } = require('../utils/fetchAll');
const { DECIDE_STEPS, VISIT_DAYS, attendsInDebt, WINDOW_DAYS, LATE_DAYS, matchPayments, cashDays, debtSince, debtStep } = require('../utils/moneyCheck');

const RESULTS = ['no_answer', 'promised', 'refused'];
const DECISIONS = ['wait', 'freeze', 'stop'];
const MAX_WAIT_DAYS = 90; // our own choice, for a promise and for a decision: a mistyped year must not hide a debt
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const IDS_PER_QUERY = 100; // a longer list of ids does not fit into the address of a request
const RECENT_DAYS = 60; // how far back a payment missing on the balance is looked for

const dayOf = (timestamp) => tashkentNow(new Date(timestamp)).date;

const toPayment = (p) => ({ id: p.id, studentId: p.student_id, amount: Number(p.amount), date: dayOf(p.paid_at), method: p.method });
const toTopup = (t) => ({ id: t.id, studentId: t.student_id, amount: Number(t.amount), date: dayOf(t.created_at) });

// Runs one query for every part of a long list of ids. An error is thrown.
const forIds = async (ids, makeQuery) => {
  const rows = [];
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
    const part = ids.slice(i, i + IDS_PER_QUERY);
    const { data, error } = await fetchAll(() => makeQuery(part));
    if (error) throw error;
    rows.push(...data);
  }
  return rows;
};

const groupBy = (rows, key) => rows.reduce((map, row) => map.set(row[key], [...(map.get(row[key]) ?? []), row]), new Map());

// Paid in the last days, but not written on the balance: { studentId: amount }.
const missingOnBalance = (payments, topups) => {
  const { problems } = matchPayments(payments.map(toPayment), topups.map(toTopup));
  return problems.filter((p) => p.kind === 'not_on_balance')
    .reduce((map, p) => map.set(p.studentId, (map.get(p.studentId) ?? 0) + p.amount), new Map());
};
const recentPayments = (ids, today) => forIds(ids, (part) => applyRange(supabase.from('payments').select('id, student_id, amount, method, paid_at')
  .in('student_id', part), { from: addDays(today, -RECENT_DAYS) }).order('id'));
const activeGroups = (student) => student.groups.filter((g) => g.group?.status === 'active').map((g) => g.group.name);

// Students whose balance is below zero: how much, since when, and what to do next. An error is thrown.
const loadDebts = async () => {
  const today = tashkentNow().date;
  const { data: students, error } = await fetchAll(() => supabase
    .from('users')
    .select('id, full_name, status, balance, groups:group_students!group_students_student_id_fkey(group:groups(name, status))')
    .eq('role', 'Student').lt('balance', 0).order('id'));
  if (error) throw error;

  const ids = students.map((s) => s.id);
  const [history, calls, decisions, payments, visits] = await Promise.all([
    forIds(ids, (part) => supabase.from('balance_transactions').select('id, student_id, amount, kind, created_at')
      .in('student_id', part).order('created_at').order('id')),
    forIds(ids, (part) => supabase.from('debt_calls').select('id, student_id, result, promise_date, created_at')
      .in('student_id', part).order('created_at').order('id')),
    forIds(ids, (part) => supabase.from('debt_decisions').select('id, student_id, decision, until_date, note, created_at')
      .in('student_id', part).order('created_at').order('id')),
    recentPayments(ids, today),
    forIds(ids, (part) => supabase.from('attendance').select('id, student_id, lesson_date')
      .in('student_id', part).in('status', ['present', 'late']).gte('lesson_date', addDays(today, -VISIT_DAYS)).order('lesson_date').order('id')),
  ]);

  const historyOf = groupBy(history, 'student_id');
  const visitsOf = groupBy(visits, 'student_id');
  const callsOf = groupBy(calls, 'student_id');
  const decisionsOf = groupBy(decisions, 'student_id');
  const missing = missingOnBalance(payments, history.filter((h) => h.kind === 'topup'));

  const debts = students.map((s) => {
    const balance = Number(s.balance);
    const since = debtSince((historyOf.get(s.id) ?? []).map((h) => ({ amount: Number(h.amount), date: dayOf(h.created_at) })), balance);
    const row = callsOf.get(s.id)?.at(-1);
    const last = row ? { result: row.result, promiseDate: row.promise_date, date: dayOf(row.created_at) } : null;
    const lastVisit = visitsOf.get(s.id)?.at(-1).lesson_date ?? null;
    // A call about an older debt, already paid, says nothing about this one.
    const call = last && (!since || last.date >= since) ? last : null;
    const said = decisionsOf.get(s.id)?.at(-1);
    const decision = said && (!since || dayOf(said.created_at) >= since)
      ? { decision: said.decision, until: said.until_date, note: said.note, date: dayOf(said.created_at) } : null;
    const groups = activeGroups(s);
    return {
      studentId: s.id,
      studentName: s.full_name,
      status: s.status,
      groups,
      debt: -balance,
      since,
      // Paid, but not on the balance: check it before calling.
      notOnBalance: missing.get(s.id) ?? 0,
      // More than a month in debt and still in class: the day of the last lesson, else null.
      attended: attendsInDebt(since, lastVisit, today) ? lastVisit : null,
      lastCall: call,
      decision,
      step: debtStep(call, today, decision, { status: s.status, groups }),
      // The day the step speaks about: the end of the CEO's term, or the promised day.
      stepDate: decision ? decision.until : call?.promiseDate ?? null,
    };
  }).sort((a, b) => b.debt - a.debt);

  return { today, debts, total: debts.reduce((sum, d) => sum + d.debt, 0) };
};

const listDebts = async (req, res) => {
  try { return res.json(await loadDebts()); } catch (error) { return handleDbError(error, res); }
};

// Students who can pay for no more than the lesson before the debt: remind them before the balance goes below zero.
// The page gives a ready text, the site sends it to nobody.
const listLowBalances = async (req, res) => {
  try {
    const { data, error } = await fetchAll(() => supabase
      .from('users')
      .select('id, full_name, balance, groups:group_students!group_students_student_id_fkey(group:groups(name, status))')
      .eq('role', 'Student').eq('status', 'active').gte('balance', 0).lt('balance', LESSON_PRICE).order('id'));
    if (error) throw error;
    const students = data.filter((s) => activeGroups(s).length); // nobody else has a next lesson
    const ids = students.map((s) => s.id);
    const [payments, topups] = await Promise.all([
      recentPayments(ids, tashkentNow().date),
      forIds(ids, (part) => supabase.from('balance_transactions').select('id, student_id, amount, created_at').eq('kind', 'topup').in('student_id', part).order('id')),
    ]);
    const missing = missingOnBalance(payments, topups);
    return res.json({
      lessonPrice: LESSON_PRICE,
      students: students.map((s) => ({
        studentId: s.id, studentName: s.full_name, groups: activeGroups(s), balance: Number(s.balance), notOnBalance: missing.get(s.id) ?? 0,
      })).sort((a, b) => a.balance - b.balance),
    });
  } catch (error) { return handleDbError(error, res); }
};

// The CEO decides about a debt when calls do not help. Nothing else is changed: a person carries it out.
const decideDebt = async (req, res) => {
  const { studentId } = req.params;
  const { decision, until, note } = req.body;
  if (!isUuid(studentId)) return res.status(400).json({ message: 'Invalid id' });
  if (!DECISIONS.includes(decision)) return res.status(400).json({ message: 'Choose a decision' });
  if (decision === 'wait') {
    const { date: today } = tashkentNow();
    if (!isRealDate(until)) return res.status(400).json({ message: 'Invalid date' });
    if (until < today || until > addDays(today, MAX_WAIT_DAYS)) return res.status(400).json({ message: 'Choose a day within the next 90 days' });
  }
  try {
    const debt = (await loadDebts()).debts.find((d) => d.studentId === studentId);
    // A decision already made can always be changed: it may be a mistake, or the family may have called.
    if (!debt || !(debt.decision || DECIDE_STEPS.includes(debt.step))) return res.status(409).json({ message: 'This debt does not need a decision now' });
    const row = { decision, until_date: decision === 'wait' ? until : null, note: (typeof note === 'string' && note.trim().slice(0, 300)) || null };
    const { data, error } = await supabase.from('debt_decisions').insert({ student_id: studentId, ...row, created_by: req.user.id }).select('id').single();
    if (error) throw error;
    await logAction(req.user.id, 'debt.decide', 'user', studentId, { decision, until: row.until_date, debt: debt.debt });
    return res.status(201).json({ id: data.id });
  } catch (error) { return handleDbError(error, res); }
};

// Writes down the result of a call. Earlier calls stay in the table.
const createDebtCall = async (req, res) => {
  const { studentId } = req.params;
  const { result, promiseDate } = req.body;
  if (!isUuid(studentId)) return res.status(400).json({ message: 'Invalid id' });
  if (!RESULTS.includes(result)) return res.status(400).json({ message: 'Choose the result of the call' });
  if (result === 'promised') {
    if (!isRealDate(promiseDate)) return res.status(400).json({ message: 'Invalid date' });
    const { date: today } = tashkentNow();
    if (promiseDate < today) return res.status(400).json({ message: 'The promised day has already passed' });
    if (promiseDate > addDays(today, MAX_WAIT_DAYS)) return res.status(400).json({ message: 'Choose a day within the next 90 days' });
  }

  const { data: student, error: readError } = await supabase
    .from('users').select('id, balance').eq('id', studentId).eq('role', 'Student').maybeSingle();
  if (readError) return handleDbError(readError, res);
  if (!student) return res.status(404).json({ message: 'Student not found' });
  if (Number(student.balance) >= 0) return res.status(409).json({ message: 'This student has no debt' });

  const promise = result === 'promised' ? promiseDate : null;
  const { data, error } = await supabase
    .from('debt_calls').insert({ student_id: studentId, result, promise_date: promise, created_by: req.user.id }).select('id').single();
  if (error) return handleDbError(error, res);

  await logAction(req.user.id, 'debt.call', 'user', studentId, { result, promiseDate: promise });
  res.status(201).json({ id: data.id });
};

// Payments and top-ups between two days, paired with each other. An error is thrown.
// Records near the edges may have their pair before or after, so more days are read.
const loadPairs = async (from, to) => {
  const wide = { from: addDays(from, -LATE_DAYS - WINDOW_DAYS), to: addDays(to, LATE_DAYS + WINDOW_DAYS) };
  const [payments, topups] = await Promise.all([
    fetchAll(() => applyRange(supabase.from('payments').select('id, student_id, amount, method, paid_at'), wide).order('id')),
    fetchAll(() => applyRange(supabase.from('balance_transactions').select('id, student_id, amount, created_at').eq('kind', 'topup'), wide, 'created_at').order('id')),
  ]);
  if (payments.error || topups.error) throw payments.error ?? topups.error;
  return matchPayments(payments.data.map(toPayment), topups.data.map(toTopup));
};

// The cash of a day differs from the payments: the CEO learns it at once (CASH_MISMATCH in docs/audit-catalog.md).
// A failed message does not undo the count.
const tellMismatch = async (date, counted, actorId) => {
  try {
    const { counted: payments } = await loadPairs(date, date);
    const [day] = cashDays(payments.filter((p) => p.date === date), [{ date, counted }]);
    if (!day.difference) return;
    await notifyOwners(day.difference < 0 ? 'cash.short' : 'cash.extra', { date, amount: Math.abs(day.difference) }, {
      link: '/owner/money', about: actorId, key: `cash:${date}:${counted}`,
    });
  } catch (error) {
    console.error('Cash message error:', error.message);
  }
};

// LESSON_NO_CHARGE in docs/audit-catalog.md: the student was at the lesson, but its price was not taken.
// It happens when the database stops answering between the mark and the charge; sending the marks again does not repair it.
// Before the first charge of the school there were no balances: those lessons are not mistakes. An error is thrown.
const loadUncharged = async (from, to) => {
  const { data: first, error } = await supabase
    .from('balance_transactions').select('created_at').eq('kind', 'lesson').order('created_at').limit(1).maybeSingle();
  if (error) throw error;
  if (!first) return [];
  const start = dayOf(first.created_at);
  const range = { from: start > from ? start : from, to };
  if (range.from > to) return [];

  const [visits, charges] = await Promise.all([
    fetchAll(() => applyDateRange(supabase.from('attendance').select('id, student_id, lesson_date').in('status', ['present', 'late']), range, 'lesson_date').order('id')),
    fetchAll(() => applyRange(supabase.from('balance_transactions').select('id, attendance_id').eq('kind', 'lesson'), range, 'created_at').order('id')),
  ]);
  if (visits.error || charges.error) throw visits.error ?? charges.error;
  const charged = new Set(charges.data.map((c) => c.attendance_id));
  const left = visits.data.filter((v) => !charged.has(v.id));
  // A mark may be written, and charged, after the end of the month: the rest is asked by its id.
  const late = await forIds(left.map((v) => v.id), (part) => supabase.from('balance_transactions').select('id, attendance_id').eq('kind', 'lesson').in('attendance_id', part).order('id'));
  for (const c of late) charged.add(c.attendance_id);
  return left.filter((v) => !charged.has(v.id))
    .map((v) => ({ kind: 'lesson_not_charged', id: v.id, studentId: v.student_id, amount: LESSON_PRICE, date: v.lesson_date }));
};

// One month: payments against top-ups, and cash payments against the counted cash. An error is thrown.
const loadMoneyCheck = async (month) => {
  const today = tashkentNow().date;
  const from = `${month}-01`;
  const to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  const [{ counted, problems }, uncharged] = await Promise.all([loadPairs(from, to), loadUncharged(from, to)]);

  const [counts, firstTopup] = await Promise.all([
    applyDateRange(supabase.from('cash_counts').select('count_date, counted'), { from, to }, 'count_date'),
    supabase.from('balance_transactions').select('created_at').eq('kind', 'topup').order('created_at').limit(1).maybeSingle(),
  ]);
  const failed = [counts, firstTopup].find((r) => r.error);
  if (failed) throw failed.error;

  const inMonth = (record) => record.date >= from && record.date <= to;
  // Before the first top-up of the school there were no balances: those payments are not mistakes.
  const balanceStart = firstTopup.data ? dayOf(firstTopup.data.created_at) : null;
  const shown = [...problems.filter((p) => inMonth(p) && (p.kind === 'duplicate' || (balanceStart && p.date >= balanceStart))), ...uncharged];

  const rows = await forIds([...new Set(shown.map((p) => p.studentId))], (part) => supabase.from('users').select('id, full_name').in('id', part).order('id'));
  const names = new Map(rows.map((u) => [u.id, u.full_name]));

  return {
    month,
    today,
    problems: shown.map((p) => ({ ...p, studentName: names.get(p.studentId) ?? null })),
    days: cashDays(counted.filter(inMonth), counts.data.map((c) => ({ date: c.count_date, counted: Number(c.counted) }))),
  };
};

// ?month=2026-11
const getMoneyCheck = async (req, res) => {
  const month = req.query.month ?? tashkentNow().date.slice(0, 7);
  if (typeof month !== 'string' || !MONTH_PATTERN.test(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  try { return res.json(await loadMoneyCheck(month)); } catch (error) { return handleDbError(error, res); }
};

// Writes down the counted cash of a day, once. Only the Admin may correct it later, and the journal keeps both numbers.
const saveCashCount = async (req, res) => {
  const { date, counted } = req.body;
  if (!isRealDate(date)) return res.status(400).json({ message: 'Invalid date' });
  if (date > tashkentNow().date) return res.status(400).json({ message: 'This day has not come yet' });
  if (!Number.isSafeInteger(counted) || counted < 0 || counted > 1000000000000) {
    return res.status(400).json({ message: 'Counted cash must be a whole number, zero or more' });
  }

  const { error } = await supabase.from('cash_counts').insert({ count_date: date, counted, created_by: req.user.id });
  if (!error) {
    await logAction(req.user.id, 'cash.count', 'cash_count', null, { date, amount: counted });
    await tellMismatch(date, counted, req.user.id);
    return res.status(201).json({ date, counted });
  }
  if (error.code !== '23505') return handleDbError(error, res);
  if (req.user.role !== 'Admin') return res.status(409).json({ message: 'This day is already counted. Only the Admin can correct it.' });

  const { data: before, error: readError } = await supabase.from('cash_counts').select('counted').eq('count_date', date).maybeSingle();
  if (readError) return handleDbError(readError, res);
  const { error: updateError } = await supabase.from('cash_counts').update({ counted }).eq('count_date', date);
  if (updateError) return handleDbError(updateError, res);
  await logAction(req.user.id, 'cash.correct', 'cash_count', null, { date, amount: counted }, {
    oldValue: { counted: Number(before.counted) }, newValue: { counted },
  });
  await tellMismatch(date, counted, req.user.id);
  res.json({ date, counted });
};

// Takes back a payment that was written twice. Only a payment this check itself calls a duplicate can be cancelled:
// the cash of the day does not count it, so cancelling cannot hide money missing from the cash box.
const cancelPayment = async (req, res) => {
  const { id } = req.params;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  if (!reason || reason.length > 200) return res.status(400).json({ message: 'Write the reason, up to 200 characters' });

  const { data: payment, error: readError } = await supabase
    .from('payments').select('id, student_id, amount, period, method, paid_at').eq('id', id).maybeSingle();
  if (readError) return handleDbError(readError, res);
  if (!payment) return res.status(404).json({ message: 'Payment not found' });
  const { studentId, amount, date, method } = toPayment(payment);
  try {
    const { problems } = await loadPairs(date, date);
    if (!problems.some((p) => p.kind === 'duplicate' && p.id === id)) {
      return res.status(409).json({ message: 'Only a payment written twice can be cancelled' });
    }
  } catch (error) {
    return handleDbError(error, res);
  }

  const { data, error } = await supabase.rpc('cancel_payment', { p_id: id, p_reason: reason, p_by: req.user.id });
  if (error) return handleDbError(error, res);
  if (!data.success) return sendRpcError(res, data);
  await logAction(req.user.id, 'payment.cancel', 'payment', id, { studentId, amount, date, method, period: payment.period }, { reasonComment: reason });
  await notifyOwners('payment.cancelled', { date, amount }, { link: '/owner/money', about: req.user.id, key: `payment.cancelled:${id}` });
  return res.json({ id });
};

// Takes the price of a lesson that was missed. Only what the check itself shows can be charged, and the database
// takes one lesson only once, so pressing twice is safe. The route lets only the Admin in: balances are theirs.
const chargeMissedLesson = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  const { data: visit, error } = await supabase
    .from('attendance').select('id, student_id, lesson_date, group:groups(name)').eq('id', id).maybeSingle();
  if (error) return handleDbError(error, res);
  if (!visit) return res.status(404).json({ message: 'Lesson not found' });
  const { student_id: studentId, lesson_date: date } = visit;
  try {
    const missed = (await loadUncharged(date, date)).some((p) => p.id === id);
    const balance = missed ? await chargeLesson(studentId, id, `${visit.group?.name ?? ''} ${date}`.trim(), req.user.id) : null;
    if (balance === null) return res.status(409).json({ message: 'This lesson does not need a charge' });
  } catch (chargeError) {
    return handleDbError(chargeError, res);
  }
  await logAction(req.user.id, 'balance.charge_missed', 'user', studentId, { date, amount: LESSON_PRICE, attendanceId: id });
  return res.json({ id });
};

module.exports = { forIds, groupBy, chargeMissedLesson, cancelPayment, loadDebts, loadMoneyCheck, listDebts, listLowBalances, decideDebt, createDebtCall, getMoneyCheck, saveCashCount };
