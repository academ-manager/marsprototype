// Checks of the money records. Pure functions: they only count and compare, they change nothing.
//
// One payment is written in two places by hand: "payments" (the income of the reports) and a balance top-up
// (the debt of the student). When one of the two is forgotten, the income or the debt is wrong.

// A payment and its top-up may be written this many days apart.
const WINDOW_DAYS = 3;
// A forgotten top-up may be written later. The same amount within this many days closes the mistake.
const LATE_DAYS = 60;

const daysBetween = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const byDate = (a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id));

// payments, topups: [{ id, studentId, amount, date }]. Returns the payments that count and the problems found.
const matchPayments = (payments, topups) => {
  const used = new Set();
  const take = (payment, fits) => {
    const found = topups.find((t) => !used.has(t.id) && t.studentId === payment.studentId
      && daysBetween(t.date, payment.date) <= WINDOW_DAYS && fits(t));
    if (found) used.add(found.id);
    return found;
  };
  const problem = (kind, record, extra = {}) => ({
    kind, id: record.id, studentId: record.studentId, amount: record.amount, date: record.date, ...extra,
  });

  // The same student, day and amount twice: maybe written twice by mistake.
  const seen = new Set();
  const first = [];
  const repeated = [];
  for (const payment of [...payments].sort(byDate)) {
    const key = `${payment.studentId}|${payment.date}|${payment.amount}`;
    (seen.has(key) ? repeated : first).push(payment);
    seen.add(key);
  }

  // Equal amounts are paired first, so a wrong amount never takes the top-up of a correct payment.
  const unpaired = first.filter((p) => !take(p, (t) => t.amount === p.amount));
  const problems = [];
  const counted = [...first];
  for (const payment of repeated) {
    if (take(payment, (t) => t.amount === payment.amount)) counted.push(payment); // the balance confirms both
    else problems.push(problem('duplicate', payment));
  }
  const missing = [];
  for (const payment of unpaired) {
    const topup = take(payment, () => true);
    if (topup) problems.push(problem('amount_differs', payment, { otherAmount: topup.amount }));
    else missing.push(payment);
  }
  // Last, so a late top-up is never taken from the payment it was made for.
  for (const payment of missing) {
    const late = topups.find((t) => !used.has(t.id) && t.studentId === payment.studentId && t.amount === payment.amount
      && t.date > payment.date && daysBetween(t.date, payment.date) <= LATE_DAYS);
    if (late) used.add(late.id);
    else problems.push(problem('not_on_balance', payment));
  }
  for (const topup of topups) if (!used.has(topup.id)) problems.push(problem('no_payment', topup));

  return { counted, problems: problems.sort(byDate) };
};

// Cash payments of each day against the cash a person counted.
// difference is null while nobody has counted: "not counted" is not the same as "everything is right".
const cashDays = (payments, counts) => {
  const expected = new Map();
  for (const p of payments) if (p.method === 'cash') expected.set(p.date, (expected.get(p.date) ?? 0) + p.amount);
  const counted = new Map(counts.map((c) => [c.date, c.counted]));
  return [...new Set([...expected.keys(), ...counted.keys()])].sort().reverse().map((date) => {
    const should = expected.get(date) ?? 0;
    const have = counted.get(date) ?? null;
    return { date, expected: should, counted: have, difference: have === null ? null : have - should };
  });
};

// The day the balance went below zero and stayed there. history: [{ amount, date }] from old to new.
// null when the history does not add up to the balance: then the day is not known, and we do not guess.
const debtSince = (history, balance) => {
  let sum = 0;
  let since = null;
  for (const row of history) {
    sum += row.amount;
    if (sum >= 0) since = null;
    else since ??= row.date;
  }
  return sum === balance ? since : null;
};

// Debts the CEO has to decide about: one more call does not help.
const DECIDE_STEPS = ['refused', 'promise_broken', 'wait_over'];
// Decided by the CEO, but nobody has done it yet.
const TO_DO_STEPS = ['freeze', 'stop'];

// What to do next with a debt, from the last call { result, promiseDate, date } or null.
// decision = what the CEO decided about this debt, { decision, until } or null. It is stronger than any call:
// otherwise one more call would hide it. student = { status, groups }: shows whether the decision was carried out.
const debtStep = (call, today, decision = null, student = {}) => {
  if (decision?.decision === 'wait') return decision.until < today ? 'wait_over' : 'wait';
  if (decision?.decision === 'freeze') return student.status === 'active' ? 'freeze' : 'frozen';
  if (decision?.decision === 'stop') return student.status === 'blocked' || !student.groups?.length ? 'stopped' : 'stop';
  if (!call) return 'call';
  if (call.result === 'no_answer') return 'call_again';
  if (call.result === 'refused') return 'refused';
  if (call.promiseDate < today) return 'promise_broken';
  return call.promiseDate === today ? 'promise_today' : 'waiting';
};

// PAY_DEBTOR_ATTENDING in docs/audit-catalog.md: in debt for more than a month and still coming to lessons.
// lastVisit = the last lesson the student came to. An unknown start of the debt gives no signal.
const MONTH_DAYS = 30;
const VISIT_DAYS = 7;
const attendsInDebt = (since, lastVisit, today) => !!since && !!lastVisit
  && daysBetween(since, today) > MONTH_DAYS && daysBetween(lastVisit, today) <= VISIT_DAYS;

module.exports = { DECIDE_STEPS, TO_DO_STEPS, VISIT_DAYS, attendsInDebt, WINDOW_DAYS, LATE_DAYS, matchPayments, cashDays, debtSince, debtStep };
