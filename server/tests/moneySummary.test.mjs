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
let hits;
stub('../utils/rateLimit.js', { limiter: (name, max, message) => (req, res, next) => ((hits += 1) > max ? res.status(429).json({ message }) : next()) });
stub('../utils/bots.js', { hiddenFor: async () => ['bot'] });

const { owedSalaries } = require('../utils/moneySummary.js');
const app = express();
app.use(cookieParser(), express.json());
for (const [path, file] of [['money-summary', 'moneySummaryRoutes'], ['payment-plan', 'paymentPlanRoutes'], ['finance', 'financeRoutes'], ['agent', 'agentRoutes']]) {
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
    expect(body.debts).toMatchObject({ total: 400, count: 2, top: [{ studentId: 's1', step: 'promise_broken', stepDate: '2026-12-10' }, { studentId: 's2' }], decide: [{ studentId: 's1' }] });
    expect(body.spikes).toEqual([{ category: 'rent', before: 200, now: 301, percent: 51 }]);
    expect(body.cashDays.map((d) => d.difference)).toEqual([5, -40]);
    // The same numbers as on the other pages.
    expect((await as('Owner', 'payment-plan')).forecast).toEqual(body.forecast);
    expect((await as('Financier', 'finance/debts')).total).toBe(body.debts.total);
  });

  it('gives the Financier the numbers of the CEO, but not the fines', async () => {
    tables.fines = [{ id: 'f1', user_id: 't1', amount: 20, status: 'issued', issued_at: at('2026-10-04') }];
    tables.planned_payments = [plan('tax', null, null)];
    const owner = await read();
    const financier = await as('Financier', 'money-summary');
    expect(owner.attention.map((a) => a.kind)).toEqual(['fines', 'plan_unknown']);
    expect(financier).toEqual({ ...owner, attention: owner.attention.slice(1) });
  });

  describe('decision about a debt', () => {
    const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
    const decide = (body, id = ID(1), who = 'Owner') => {
      role = who;
      return request(app).post(`/api/money-summary/debts/${id}/decision`).set('Cookie', 'sessionId=s; deviceId=d').send(body);
    };
    const debt = async () => (await as('Financier', 'finance/debts')).debts.find((d) => d.studentId === ID(1));
    const kinds = async () => (await read()).attention.map((a) => a.kind).filter((k) => k.startsWith('debts'));
    const group = { group: { name: 'G', status: 'active' } };
    beforeEach(() => {
      vi.setSystemTime(new Date(at('2026-12-20')));
      tables.debt_decisions = [];
      tables.users = [{ ...student(ID(1), -300), groups: [group] }, student(ID(2), -100)];
      tables.balance_transactions = [{ id: 'b', student_id: ID(1), amount: -300, kind: 'lesson', created_at: at('2026-12-01') }];
      tables.debt_calls = [{ id: 'c1', student_id: ID(1), result: 'refused', promise_date: null, created_at: at('2026-12-05') }];
    });
    afterAll(() => { vi.setSystemTime(new Date(at('2026-12-20'))); });

    it('is made only by the CEO, only for a debt that needs it, and only for a near day', async () => {
      for (const who of ['Financier', 'Admin', 'Auditor']) expect((await decide({ decision: 'freeze' }, ID(1), who)).status).toBe(403);
      for (const body of [{}, { decision: 'x' }, { decision: 'wait' }, { decision: 'wait', until: '2026-12-19' }, { decision: 'wait', until: '2027-12-25' }]) expect((await decide(body)).status).toBe(400);
      expect((await decide({ decision: 'freeze' }, ID(2))).status).toBe(409); // nobody has called yet
      expect(tables.debt_decisions).toEqual([]);
    });

    it('waits until the day, and no call can hide it', async () => {
      expect(await kinds()).toEqual(['debts']);
      expect((await decide({ decision: 'wait', until: '2026-12-25', note: ' ok ' })).status).toBe(201);
      tables.debt_calls.push({ id: 'c2', student_id: ID(1), result: 'refused', promise_date: null, created_at: at('2026-12-21') });
      expect(await debt()).toMatchObject({ step: 'wait', stepDate: '2026-12-25', decision: { note: 'ok' } });
      expect(await kinds()).toEqual([]);
      // The CEO still sees it and may change it before the day comes.
      expect((await read()).debts.decide).toMatchObject([{ studentId: ID(1), step: 'wait' }]);
      vi.setSystemTime(new Date(at('2026-12-22')));
      expect((await decide({ decision: 'wait', until: '2026-12-24' })).status).toBe(201);
      vi.setSystemTime(new Date(at('2026-12-26')));
      expect(await debt()).toMatchObject({ step: 'wait_over', stepDate: '2026-12-24' });
      expect(await kinds()).toEqual(['debts']);
    });

    it('stays on the list until a person carries it out, and can be changed', async () => {
      await decide({ decision: 'stop' });
      expect([(await debt()).step, await kinds()]).toEqual(['stop', ['debts_undone']]);
      tables.users[0].groups = [];
      expect([(await debt()).step, await kinds()]).toEqual(['stopped', []]);
      tables.users[0].groups = [group];
      vi.setSystemTime(new Date(at('2026-12-21')));
      await decide({ decision: 'freeze' });
      expect((await debt()).step).toBe('freeze');
      tables.users[0].status = 'frozen';
      expect((await debt()).step).toBe('frozen');
    });

    it('says nothing about a newer debt', async () => {
      await decide({ decision: 'freeze' });
      tables.balance_transactions.push(
        { id: 'b2', student_id: ID(1), amount: 300, kind: 'topup', created_at: at('2026-12-22') },
        { id: 'b3', student_id: ID(1), amount: -300, kind: 'lesson', created_at: at('2026-12-23') },
      );
      vi.setSystemTime(new Date(at('2026-12-24')));
      expect(await debt()).toMatchObject({ step: 'call', decision: null });
    });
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

  describe('agent access', () => {
    const KEY = 'test-key-'.repeat(5);
    const ask = (key, { method = 'get', path = 'money-report', query = '' } = {}) => {
      const req = request(app)[method](`/api/agent/${path}${query}`);
      return key ? req.set('Authorization', `Bearer ${key}`) : req;
    };
    beforeEach(() => { hits = 0; process.env.FINANCE_AGENT_KEY = KEY; });
    afterAll(() => { delete process.env.FINANCE_AGENT_KEY; });

    it('is closed without a key on the server, or with a short one', async () => {
      for (const key of [undefined, '', 'short']) {
        if (key === undefined) delete process.env.FINANCE_AGENT_KEY; else process.env.FINANCE_AGENT_KEY = key;
        expect((await ask(key)).status).toBe(503);
      }
    });

    it('refuses a wrong or missing key, and a person signed in to the site', async () => {
      for (const key of [undefined, 'x', `${KEY}x`, KEY.slice(1)]) expect((await ask(key)).status).toBe(401);
      role = 'Owner';
      expect((await ask().set('Cookie', 'sessionId=s; deviceId=d')).status).toBe(401);
    });

    it('gives the report of the Financier, without names and without the fines of the CEO', async () => {
      tables.users = [{ ...student('s1', -300), full_name: 'Secret Name' }];
      tables.fines = [{ id: 'f1', user_id: 't1', amount: 20, status: 'issued', issued_at: at('2026-10-04') }];
      const res = await ask(KEY, { query: '?period=week' });
      const { status, ...financier } = await as('Financier', 'money-summary/report?period=week');
      expect([res.status, status]).toEqual([200, 200]);
      expect(res.body).toEqual(financier);
      expect(res.body.now.debts).toEqual({ total: 300, count: 1 });
      expect(res.text).not.toMatch(/Secret|s1|fines/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect((await ask(KEY, { query: '?date=2026-12-21' })).status).toBe(400);
    });

    it('opens nothing else: no writing, no other page', async () => {
      for (const method of ['post', 'put', 'patch', 'delete']) expect((await ask(KEY, { method })).status).toBe(404);
      expect((await ask(KEY, { path: 'debts' })).status).toBe(404);
      for (const path of ['money-summary', 'money-summary/report', 'finance/debts']) {
        expect((await request(app).get(`/api/${path}`).set('Authorization', `Bearer ${KEY}`)).status).toBe(401);
      }
    });

    it('stops guessing after 60 tries', async () => {
      hits = 60;
      expect((await ask('x')).status).toBe(429);
    });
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

  it('is only for the CEO, the auditor and the Financier', async () => {
    expect((await as('Auditor', 'money-summary')).status).toBe(200);
    for (const who of ['Admin', 'Teacher', 'Student', 'HR']) expect((await as(who, 'money-summary')).status).toBe(403);
  });
});
