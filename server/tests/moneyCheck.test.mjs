// Debt calls and the cash check. Runs on a fake Supabase in memory: no database and no .env needed.
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach, vi, afterAll, beforeAll } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { fakeSupabase } from './fakeSupabase.mjs';

const require = createRequire(import.meta.url);
let tables;
let role = 'Financier';
const stub = (file, exports) => {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
stub('../config/supabase.js', {
  from: (name) => fakeSupabase(tables, { cash_counts: 'count_date' }).from(name),
  // Stands in for cancel_payment in 035_cancel_payment.sql.
  rpc: async (name, args) => {
    if (name === 'change_balance') { // 012_balance.sql: one lesson is charged once
      if (tables.balance_transactions.some((b) => b.attendance_id === args.p_attendance_id)) return { data: null, error: null };
      tables.balance_transactions.push({ id: 'new', student_id: args.p_student_id, amount: args.p_amount, kind: args.p_kind, attendance_id: args.p_attendance_id, created_at: new Date().toISOString() });
      return { data: 0, error: null };
    }
    const { p_id: id, p_reason: reason } = args;
    const [row] = tables.payments.splice(tables.payments.findIndex((p) => p.id === id), 1);
    tables.cancelled_payments = [{ ...row, reason }];
    return { data: { success: true }, error: null };
  },
});
stub('../databaseService.js', { getSession: async () => ({
  user_id: 'me', role, expires_at: '2099-01-01', device_id_hash: require('crypto').createHash('sha256').update('d').digest('hex'),
}) });
const told = [];
stub('../utils/notify.js', { notify: async () => {}, notifyOwners: async (type, data) => { told.push({ type, ...data }); } });
const { matchPayments, cashDays, debtSince, debtStep } = require('../utils/moneyCheck.js');

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/finance', require('../routes/financeRoutes.js'));
const call = (method, path, body) => {
  const req = request(app)[method](`/api/finance${path}`).set('Cookie', 'sessionId=s; deviceId=d');
  return body ? req.send(body) : req;
};

const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const at = (date, time = '12:00') => `${date}T${time}:00+05:00`;
const student = (n, balance, extra = {}) => ({ id: ID(n), role: 'Student', full_name: `Test ${n}`, status: 'active', balance, groups: [{ group: { name: 'G1', status: 'active' } }], ...extra });

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(at('2026-12-26')) }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  role = 'Financier';
  told.length = 0;
  tables = {
    users: [student(1, -180000), student(2, -90000), student(3, 50000), { ...student(4, -5), role: 'Teacher' }],
    balance_transactions: [
      { id: 'b1', student_id: ID(1), amount: 90000, kind: 'topup', created_at: at('2026-12-01') },
      { id: 'b2', student_id: ID(1), amount: -270000, kind: 'lesson', created_at: at('2026-12-10') },
      { id: 'b3', student_id: ID(2), amount: -80000, kind: 'lesson', created_at: at('2026-12-12') },
      { id: 'b4', student_id: ID(3), amount: 50000, kind: 'topup', created_at: at('2026-12-15') },
    ],
    payments: [
      { id: 'p0', student_id: ID(1), amount: 10000, method: 'cash', paid_at: at('2026-11-20') }, // before balances existed
      { id: 'p1', student_id: ID(1), amount: 90000, method: 'cash', paid_at: at('2026-12-01') },
      { id: 'p2', student_id: ID(1), amount: 100000, method: 'cash', paid_at: at('2026-12-20', '00:30') },
      { id: 'p3', student_id: ID(3), amount: 45000, method: 'card', paid_at: at('2026-12-15') },
    ],
    debt_calls: [], cash_counts: [], audit_log: [],
  };
});

describe('money check: calculations', () => {
  const p = (id, amount, date, extra) => ({ id, studentId: 's', amount, date, ...extra });

  it('pairs equal amounts first and reports what is left', () => {
    const { problems } = matchPayments([p('a', 5, '2026-12-01'), p('b', 7, '2026-12-01')], [p('x', 7, '2026-12-01'), p('y', 6, '2026-12-02')]);
    expect(problems).toMatchObject([{ kind: 'amount_differs', id: 'a', otherAmount: 6 }]);
    expect(matchPayments([p('a', 5, '2026-12-05')], [p('x', 5, '2026-12-01')]).problems.map((x) => x.kind)).toEqual(['no_payment', 'not_on_balance']);
  });

  it('closes a forgotten payment when the same amount is topped up later', () => {
    const kinds = (payments, topups) => matchPayments(payments, topups).problems.map((x) => [x.kind, x.id]);
    expect(kinds([p('a', 5, '2026-11-10')], [p('x', 5, '2026-11-25')])).toEqual([]);
    expect(kinds([p('a', 5, '2026-11-10')], [p('x', 6, '2026-11-25')])).toEqual([['not_on_balance', 'a'], ['no_payment', 'x']]);
    expect(kinds([p('a', 5, '2026-11-10')], [p('x', 5, '2027-01-10')])).toEqual([['not_on_balance', 'a'], ['no_payment', 'x']]);
    // The top-up of the next payment stays with that payment.
    expect(kinds([p('a', 5, '2026-11-10'), p('b', 5, '2026-12-10')], [p('x', 5, '2026-12-10')])).toEqual([['not_on_balance', 'a']]);
  });

  it('calls a repeated payment a duplicate only when the balance does not confirm it', () => {
    const twice = [p('a', 5, '2026-12-01'), p('b', 5, '2026-12-01')];
    const one = matchPayments(twice, [p('x', 5, '2026-12-01')]);
    expect(one.problems).toMatchObject([{ kind: 'duplicate', id: 'b' }]);
    expect(one.counted).toHaveLength(1);
    const both = matchPayments(twice, [p('x', 5, '2026-12-01'), p('y', 5, '2026-12-02')]);
    expect(both.problems).toEqual([]);
    expect(both.counted).toHaveLength(2);
  });

  it('does not mix "not counted" with "matches"', () => {
    const cash = [p('a', 5, '2026-12-01', { method: 'cash' }), p('b', 5, '2026-12-02', { method: 'cash' }), p('c', 9, '2026-12-02', { method: 'card' })];
    expect(cashDays(cash, [{ date: '2026-12-02', counted: 3 }])).toEqual([
      { date: '2026-12-02', expected: 5, counted: 3, difference: -2 },
      { date: '2026-12-01', expected: 5, counted: null, difference: null },
    ]);
  });

  it('knows since when there is a debt, and does not guess', () => {
    const rows = [{ amount: -5, date: '1' }, { amount: 5, date: '2' }, { amount: -3, date: '3' }, { amount: -3, date: '4' }];
    expect(debtSince(rows, -6)).toBe('3');
    expect(debtSince(rows, -7)).toBe(null);
  });

  it('chooses the next step', () => {
    const step = (promiseDate) => debtStep({ result: 'promised', promiseDate }, '2026-12-26');
    expect([step('2026-12-25'), step('2026-12-26'), step('2026-12-27'), debtStep(null, '2026-12-26')]).toEqual(['promise_broken', 'promise_today', 'waiting', 'call']);
  });
});

describe('money check: API', () => {
  it('is closed for other roles', async () => {
    for (role of ['Teacher', 'Student', 'HR', 'AcademicManager']) {
      expect((await call('get', '/debts')).status).toBe(403);
      expect((await call('post', '/cash-counts', { date: '2026-12-26', counted: 1 })).status).toBe(403);
    }
    expect(tables.cash_counts).toEqual([]);
  });

  it('lists debts, the day they began and payments missing on the balance', async () => {
    const { body } = await call('get', '/debts');
    expect(body.total).toBe(270000);
    expect(body.debts).toMatchObject([
      { studentId: ID(1), debt: 180000, since: '2026-12-10', notOnBalance: 110000, step: 'call', groups: ['G1'] },
      { studentId: ID(2), debt: 90000, since: null, notOnBalance: 0 },
    ]);
  });

  it('marks a student who is in debt for more than a month and still comes to lessons', async () => {
    const attended = async () => (await call('get', '/debts')).body.debts.map((d) => d.attended);
    const visit = (id, n, lesson_date, status = 'present') => ({ id, student_id: ID(n), lesson_date, status });
    tables.balance_transactions[1].created_at = at('2026-11-25'); // 31 days
    tables.balance_transactions[0].created_at = at('2026-11-01');
    tables.attendance = [visit('v1', 1, '2026-12-19'), visit('v2', 1, '2026-12-22', 'late'), visit('v3', 1, '2026-12-25', 'absent'), visit('v4', 2, '2026-12-25')];
    expect(await attended()).toEqual(['2026-12-22', null]); // the second debt has no known start
    tables.balance_transactions[1].created_at = at('2026-11-26'); // exactly 30 days
    expect(await attended()).toEqual([null, null]);
    tables.balance_transactions[1].created_at = at('2026-11-25');
    tables.attendance = [visit('v1', 1, '2026-12-18')]; // 8 days ago
    expect(await attended()).toEqual([null, null]);
  });

  it('records a call and forgets calls about an older debt', async () => {
    tables.debt_calls.push({ id: 'old', student_id: ID(1), result: 'refused', promise_date: null, created_at: at('2026-11-01') });
    expect((await call('get', '/debts')).body.debts[0].step).toBe('call');
    expect((await call('post', `/debts/${ID(1)}/calls`, { result: 'promised', promiseDate: '2026-12-28' })).status).toBe(201);
    expect((await call('get', '/debts')).body.debts[0]).toMatchObject({ step: 'waiting', lastCall: { promiseDate: '2026-12-28' } });
    expect(tables.audit_log).toMatchObject([{ actor_id: 'me', action: 'debt.call', entity_id: ID(1) }]);
  });

  it('refuses a wrong call', async () => {
    const post = async (n, body) => (await call('post', `/debts/${n}/calls`, body)).status;
    expect(await post('1', { result: 'refused' })).toBe(400);
    for (const body of [{}, { result: 'x' }, { result: 'promised' }, { result: 'promised', promiseDate: '2026-12-25' }, { result: 'promised', promiseDate: '2027-02-31' }, { result: 'promised', promiseDate: '2027-12-28' }, { result: 'promised', promiseDate: ['2026-12-28'] }]) {
      expect(await post(ID(1), body)).toBe(400);
    }
    expect(await post(ID(3), { result: 'refused' })).toBe(409);
    expect(await post(ID(4), { result: 'refused' })).toBe(404);
    expect(tables.debt_calls).toEqual([]);
  });

  it('checks a month in Tashkent time and leaves out the time before balances', async () => {
    const { body } = await call('get', '/money-check?month=2026-12');
    expect(body.problems).toMatchObject([
      { kind: 'amount_differs', id: 'p3', amount: 45000, otherAmount: 50000, studentName: 'Test 3' },
      { kind: 'not_on_balance', id: 'p2', date: '2026-12-20' },
    ]);
    expect(body.days.map((d) => [d.date, d.expected])).toEqual([['2026-12-20', 100000], ['2026-12-01', 90000]]);
    expect((await call('get', '/money-check?month=2026-11')).body.problems).toEqual([]);
    for (const month of ['2026-13', 'x', '']) expect((await call('get', `/money-check?month=${month}`)).status).toBe(400);
  });

  it('lets a day be counted once; only the Admin corrects it, with both numbers in the journal', async () => {
    const count = async (counted, date = '2026-12-20') => (await call('post', '/cash-counts', { date, counted })).status;
    expect(await count(0)).toBe(201);
    expect(await count(100000)).toBe(409);
    role = 'Admin';
    expect(await count(100000)).toBe(200);
    expect(tables.cash_counts).toMatchObject([{ counted: 100000 }]);
    expect(tables.audit_log.at(-1)).toMatchObject({ action: 'cash.correct', old_value: { counted: 0 }, new_value: { counted: 100000 } });
    for (const bad of [-1, 1.5, '5', null, 1e13]) expect(await count(bad, '2026-12-21')).toBe(400);
    for (const date of ['2026-12-27', '2026-02-31', undefined]) expect(await count(1, date ?? null)).toBe(400);
  });
});

describe('a lesson that was not charged', () => {
  const visit = (n, lesson_date, status = 'present') => ({ id: ID(n), student_id: ID(3), lesson_date, status });
  const missed = async (month = '2026-12') => (await call('get', `/money-check?month=${month}`)).body.problems.filter((p) => p.kind === 'lesson_not_charged').map((p) => p.id);
  beforeEach(() => {
    tables.balance_transactions.push({ id: 'c1', student_id: ID(3), amount: -90000, kind: 'lesson', attendance_id: ID(6), created_at: at('2026-12-16') });
    // 5: missed, 6: charged, 7: absent, 8: before the first charge (10 December), 9: missed, late
    tables.attendance = [visit(5, '2026-12-15'), visit(6, '2026-12-16'), visit(7, '2026-12-17', 'absent'), visit(8, '2026-12-09'), visit(9, '2026-12-10', 'late')];
  });

  it('shows only lessons the student came to, after the charges began', async () => {
    expect(await missed()).toEqual([ID(5), ID(9)]);
    expect(await missed('2026-11')).toEqual([]);
    tables.balance_transactions = tables.balance_transactions.filter((b) => b.kind !== 'lesson');
    expect(await missed()).toEqual([]);
  });

  it('finds a charge written after the end of the month', async () => {
    vi.setSystemTime(new Date(at('2027-01-05')));
    tables.balance_transactions.push({ id: 'c2', student_id: ID(3), amount: -90000, kind: 'lesson', attendance_id: ID(5), created_at: at('2027-01-02') });
    expect(await missed()).toEqual([ID(9)]);
    vi.setSystemTime(new Date(at('2026-12-26')));
  });

  it('lets only the Admin take the price, once, and only for a missed lesson', async () => {
    const charge = async (id) => (await call('post', `/lessons/${id}/charge`)).status;
    expect(await charge(ID(5))).toBe(403);
    role = 'Admin';
    expect(await charge('x')).toBe(400);
    expect(await charge(ID(1))).toBe(404);
    for (const n of [6, 7, 8]) expect(await charge(ID(n))).toBe(409);
    expect(await charge(ID(5))).toBe(200);
    expect(tables.balance_transactions.at(-1)).toMatchObject({ student_id: ID(3), amount: -90000, attendance_id: ID(5) });
    expect(await charge(ID(5))).toBe(409);
    expect(await missed()).toEqual([ID(9)]);
  });
});

describe('cancel a payment', () => {
  it('cancels only the second copy, with a reason, and tells the CEO', async () => {
    const pay = (n) => ({ id: ID(n), student_id: ID(1), amount: 90000, method: 'cash', period: '2026-12', paid_at: at('2026-12-01', '13:00') });
    tables.payments = [pay(7), pay(8)];
    const cancel = async (id, reason = 'Written twice') => (await call('post', `/payments/${id}/cancel`, { reason })).status;
    expect(await cancel('x')).toBe(400);
    for (const reason of ['', '  ', 5, 'x'.repeat(201)]) expect(await cancel(ID(8), reason)).toBe(400);
    expect(await cancel(ID(9))).toBe(404);
    expect(await cancel(ID(7))).toBe(409); // the real payment
    role = 'Teacher';
    expect(await cancel(ID(8))).toBe(403);
    role = 'Financier';
    expect(tables.payments).toHaveLength(2);

    expect(await cancel(ID(8))).toBe(200);
    expect(tables.payments.map((p) => p.id)).toEqual([ID(7)]);
    expect(tables.cancelled_payments).toMatchObject([{ id: ID(8), reason: 'Written twice' }]);
    expect(tables.audit_log).toMatchObject([{ action: 'payment.cancel', entity_id: ID(8), reason_comment: 'Written twice' }]);
    expect(told).toEqual([{ type: 'payment.cancelled', date: '2026-12-01', amount: 90000 }]);
    expect(await cancel(ID(7))).toBe(409); // now there is only one
  });
});

describe('cash message', () => {
  it('tells the CEO at once when the cash differs, and only then', async () => {
    const count = (date, counted) => call('post', '/cash-counts', { date, counted });
    expect((await count('2026-12-01', 90000)).status).toBe(201);
    expect(told).toEqual([]);
    await count('2026-12-20', 60000);
    await count('2026-12-21', 5);
    expect(told).toEqual([{ type: 'cash.short', date: '2026-12-20', amount: 40000 }, { type: 'cash.extra', date: '2026-12-21', amount: 5 }]);
    await count('2026-12-20', 100000); // the Financier cannot correct a day
    expect(told).toHaveLength(2);
  });
});

describe('low balances', () => {
  it('lists active students who cannot pay for the next lesson', async () => {
    const row = (n, balance, extra) => student(n, balance, extra);
    tables.users = [row(1, 89999), row(2, 90000), row(3, -1), row(4, 0), row(5, 0, { status: 'frozen' }), row(6, 0, { groups: [] }), row(7, 50)];
    tables.balance_transactions = [];
    tables.payments = [{ id: 'p', student_id: ID(7), amount: 500, method: 'cash', paid_at: at('2026-12-25') }];
    const { status, body } = await call('get', '/low-balances');
    expect(status).toBe(200);
    expect(body.lessonPrice).toBe(90000);
    // Student 7 has paid, but the balance does not know it yet: the page warns instead of reminding.
    expect(body.students.map((s) => [s.studentId, s.balance, s.notOnBalance])).toEqual([[ID(4), 0, 0], [ID(7), 50, 500], [ID(1), 89999, 0]]);
    role = 'Teacher';
    expect((await call('get', '/low-balances')).status).toBe(403);
  });
});
