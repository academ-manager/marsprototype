// The money screen of the CEO. Runs on a fake Supabase in memory: no database and no .env needed.
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { fakeSupabase } from './fakeSupabase.mjs';

const require = createRequire(import.meta.url);
let tables;
const stub = (file, exports) => {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
let role;
stub('../config/supabase.js', { from: (name) => fakeSupabase(tables).from(name) });
stub('../databaseService.js', { getSession: async () => ({
  user_id: role, role, expires_at: '2099-01-01', device_id_hash: require('crypto').createHash('sha256').update('d').digest('hex'),
}) });
stub('../utils/notify.js', { notify: async () => {}, notifyAdmins: async () => {}, notifyOwners: async () => {} });
stub('../utils/bots.js', { hiddenFor: async () => ['bot'] });

const { owedSalaries } = require('../utils/moneySummary.js');
const app = express();
app.use(cookieParser(), express.json());
for (const [path, file] of [['money-summary', 'moneySummaryRoutes'], ['payment-plan', 'paymentPlanRoutes'], ['finance', 'financeRoutes']]) {
  app.use(`/api/${path}`, require(`../routes/${file}.js`));
}
const as = async (who, path) => {
  role = who;
  const res = await request(app).get(`/api/${path}`).set('Cookie', 'sessionId=s; deviceId=d');
  return { status: res.status, ...res.body };
};
const read = () => as('Owner', 'money-summary');
const at = (date) => `${date}T12:00:00+05:00`;
const student = (id, balance) => ({ id, role: 'Student', full_name: id, status: 'active', balance, groups: [] });
const plan = (id, amount, due_date) => ({ id, title: id, category: 'rent', amount, due_date, teacher_id: null, period: null, status: 'open' });

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(at('2026-12-20')) }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  tables = {
    users: [], payments: [], balance_transactions: [], debt_calls: [], cash_counts: [], expenses: [], teacher_salaries: [], lessons: [],
    teacher_rates: [], teacher_bonuses: [], fines: [], planned_payments: [], purchase_requests: [], expense_budgets: [],
  };
});

describe('money summary', () => {
  it('has nothing to say about an empty school', async () => {
    expect(await read()).toMatchObject({ status: 200, attention: [], debts: { total: 0, count: 0, top: [] }, cashDays: [], forecast: { expected: 0 } });
  });

  it('lists what needs attention with its amount', async () => {
    tables.users = [student('s1', -300), student('s2', -100), { id: 't1', role: 'Teacher', full_name: 'T', status: 'active' }];
    tables.debt_calls = [{ id: 'c1', student_id: 's1', result: 'promised', promise_date: '2026-12-10', created_at: at('2026-12-05') }];
    tables.payments = [['p1', 500, '2026-12-01'], ['p2', 50, '2026-12-02'], ['p3', 70, '2026-12-03'], ['p4', 9, '2026-12-20']]
      .map(([id, amount, date]) => ({ id, student_id: 's3', amount, method: 'cash', paid_at: at(date) }));
    tables.balance_transactions = tables.payments.map((p) => ({ id: `b${p.id}`, student_id: 's3', amount: p.amount, kind: 'topup', created_at: p.paid_at }));
    tables.cash_counts = [{ count_date: '2026-12-01', counted: 460 }, { count_date: '2026-12-02', counted: 55 }]; // the 3rd was never counted
    // Rent grew from 200 to 301 (+51%), advertising by exactly 50%, materials are new: only rent is told.
    tables.expenses = [['rent', 200, '2026-11-30'], ['rent', 301, '2026-12-01'], ['advertising', 100, '2026-11-02'], ['advertising', 150, '2026-12-02'], ['materials', 999, '2026-12-02'], ['rent', 1, '2026-10-31']]
      .map(([category, amount, expense_date], i) => ({ id: `e${i}`, category, amount, expense_date }));
    tables.lessons = [{ id: 'l1', teacher_id: 't1', date: '2026-12-04' }];
    tables.fines = [{ id: 'f1', user_id: 't1', amount: 20, status: 'issued', issued_at: at('2026-10-04') }, { id: 'f2', user_id: 'bot', amount: 999, status: 'issued', issued_at: at('2026-10-04') }];
    tables.planned_payments = [plan('late', 900, '2026-11-30'), plan('soon', 30, '2026-12-22'), plan('tax', null, null)];
    tables.purchase_requests = [{ id: 'r1', category: 'other', item: 'Desk', amount: 80, reason: 'x', has_document: true, status: 'new', version: 1, created_at: at('2026-12-19') }];
    const body = await read();
    expect(body.attention.map((a) => [a.level, a.kind, a.count, a.amount])).toEqual([
      ['bad', 'loss', 1, 1751], ['bad', 'cash_short', 1, 40], ['bad', 'plan_overdue', 1, 900],
      ['decide', 'purchases', 1, 80], ['decide', 'fines', 1, 20], ['decide', 'no_rate', 1, null], ['decide', 'debts', 1, 300],
      ['check', 'spike', 1, 101], ['check', 'cash_extra', 1, 5], ['check', 'cash_not_counted', 1, null], ['check', 'plan_soon', 1, 30], ['check', 'plan_unknown', 1, null],
    ]);
    expect(body.debts).toMatchObject({ total: 400, count: 2, top: [{ studentId: 's1', step: 'promise_broken', promiseDate: '2026-12-10' }, { studentId: 's2' }] });
    expect(body.spikes).toEqual([{ category: 'rent', before: 200, now: 301, percent: 51 }]);
    expect(body.cashDays.map((d) => d.difference)).toEqual([5, -40]);
    // The same numbers as on the other pages.
    expect((await as('Owner', 'payment-plan')).forecast).toEqual(body.forecast);
    expect((await as('Financier', 'finance/debts')).total).toBe(body.debts.total);
  });

  it('shows the salaries nobody has paid yet, without counting a planned one twice', () => {
    const row = (teacherId, total, left) => ({ teacherId, total, left });
    const payroll = [row('a', 100, 60), row('b', 50, 50), row('c', null, null), row('d', 40, 0)];
    const planned = (dueDate, period = '2026-12') => [{ teacherId: 'b', period, dueDate, left: 50 }];
    expect(owedSalaries(payroll, [], '2026-12')).toEqual({ amount: 110, unknown: 1 });
    expect(owedSalaries(payroll, planned('2026-12-31'), '2026-12')).toEqual({ amount: 60, unknown: 1 }); // already in the expected profit
    expect(owedSalaries(payroll, planned('2027-01-05'), '2026-12').amount).toBe(110);
    expect(owedSalaries(payroll, planned('2026-12-05', '2026-11'), '2026-12').amount).toBe(110);
  });

  it('compares the income with the same days of the last month', async () => {
    tables.payments = [['a', 100, '2026-11-20'], ['b', 1000, '2026-11-21'], ['c', 7, '2026-10-05'], ['d', 150, '2026-12-01']]
      .map(([id, amount, date]) => ({ id, student_id: 's', amount, method: 'card', paid_at: at(date) }));
    expect(await read()).toMatchObject({ incomeBefore: 100, forecast: { income: 150 } });
  });

  describe('report', () => {
    const report = (query, who = 'Owner') => as(who, `money-summary/report${query}`);
    beforeEach(() => {
      const paid = (id, amount, time) => ({ id, student_id: 's', amount, method: 'card', paid_at: time });
      tables.payments = [
        paid('a', 100, '2026-12-13T23:59:00+05:00'), // Sunday, the week before
        paid('b', 20, '2026-12-14T00:01:00+05:00'), // Monday, still the 13th in UTC
        paid('c', 3, at('2026-12-20')), paid('d', 7000, at('2026-12-06')),
      ];
      tables.expenses = [['rent', 5, '2026-12-14'], ['other', 9, '2026-12-20'], ['rent', 1, '2026-12-15'], ['rent', 40, '2026-12-07']]
        .map(([category, amount, expense_date], i) => ({ id: `e${i}`, category, amount, expense_date }));
      tables.teacher_salaries = [{ id: 'z', teacher_id: 't', period: '2026-11', amount: 2, paid_at: at('2026-12-16') }];
    });

    it('counts a week from Monday to Sunday in Tashkent and compares it with the week before', async () => {
      const body = await report('?period=week&date=2026-12-16');
      expect(body).toMatchObject({ from: '2026-12-14', to: '2026-12-20', before: { from: '2026-12-07', to: '2026-12-13' }, finished: false });
      expect(body.totals).toEqual({ income: 23, expenses: 15, byCategory: [{ category: 'other', amount: 9 }, { category: 'rent', amount: 6 }], salaries: 2, result: 6 });
      expect(body.totalsBefore).toMatchObject({ income: 100, expenses: 40, salaries: 0, result: 60 });
      expect((await report('?period=week&date=2026-12-13')).finished).toBe(true);
    });

    it('compares an unfinished week only with the same days', async () => {
      vi.setSystemTime(new Date(at('2026-12-16')));
      const body = await report('?period=week');
      vi.setSystemTime(new Date(at('2026-12-20')));
      expect(body).toMatchObject({ from: '2026-12-14', to: '2026-12-16', before: { from: '2026-12-07', to: '2026-12-09' } });
    });

    it('reports one day, today by default', async () => {
      expect(await report('')).toMatchObject({ period: 'day', from: '2026-12-20', to: '2026-12-20', finished: false, totals: { income: 3, expenses: 9, result: -6 }, totalsBefore: { income: 100 } });
      expect(await report('?date=2026-12-14')).toMatchObject({ finished: true, totals: { income: 20 } });
    });

    it('takes the cash days of both months when a week crosses them', async () => {
      tables.cash_counts = [{ count_date: '2026-11-30', counted: 5 }, { count_date: '2026-12-01', counted: 6 }, { count_date: '2026-12-08', counted: 7 }];
      expect((await report('?period=week&date=2026-12-02')).cashDays.map((d) => d.date)).toEqual(['2026-11-30', '2026-12-01']);
    });

    it('has the same state as the money screen, and hides the open fines from the Financier', async () => {
      tables.fines = [{ id: 'f1', user_id: 't1', amount: 20, status: 'issued', issued_at: at('2026-10-04') }];
      const kinds = (body) => body.now.attention.map((a) => a.kind);
      const owner = await report('');
      const screen = await read();
      expect(kinds(owner)).toEqual(screen.attention.map((a) => a.kind));
      expect(owner.now.expected).toBe(screen.forecast.expected);
      expect(kinds(owner)).toContain('fines');
      expect(kinds(await report('', 'Financier'))).not.toContain('fines');
    });

    it('refuses a wrong period, a wrong or future day and other roles', async () => {
      for (const query of ['?period=year', '?date=2026-02-30', '?date=2026-12-21', '?date=x']) expect((await report(query)).status).toBe(400);
      for (const who of ['Admin', 'Teacher', 'Student', 'HR']) expect((await report('', who)).status).toBe(403);
    });
  });

  it('is only for the CEO and the auditor', async () => {
    expect((await as('Auditor', 'money-summary')).status).toBe(200);
    for (const who of ['Admin', 'Financier', 'Teacher', 'Student', 'HR']) expect((await as(who, 'money-summary')).status).toBe(403);
  });
});
