// The payment plan and the expected profit. Runs on a fake Supabase in memory: no database and no .env needed.
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { fakeSupabase } from './fakeSupabase.mjs';

const require = createRequire(import.meta.url);
let tables;
let role;
const stub = (file, exports) => {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
// The same steps as the SQL function pay_planned in migration 032.
const payPlanned = ({ p_id, p_amount, p_date }) => {
  const row = tables.planned_payments.find((r) => r.id === p_id);
  if (!row) return { success: false, error: 'PLAN_NOT_FOUND' };
  if (row.category === 'teacher_salaries') return { success: false, error: 'PLAN_IS_SALARY' };
  if (row.status !== 'open') return { success: false, error: 'PLAN_ALREADY_PAID' };
  tables.expenses.push({ id: `e-${p_id}`, category: row.category, amount: p_amount, expense_date: p_date });
  Object.assign(row, { status: 'paid', paid_at: new Date().toISOString() });
  return { success: true, expense_id: `e-${p_id}` };
};
const db = () => fakeSupabase(tables, {}, { pay_planned: payPlanned });
stub('../config/supabase.js', { from: (name) => db().from(name), rpc: (...args) => db().rpc(...args) });
stub('../databaseService.js', { getSession: async () => ({
  user_id: role, role, expires_at: '2099-01-01', device_id_hash: require('crypto').createHash('sha256').update('d').digest('hex'),
}) });
const { nextMonthDay } = require('../utils/paymentPlan.js');

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/payment-plan', require('../routes/paymentPlanRoutes.js'));
const as = async (who, method, path = '', body = {}) => {
  role = who;
  const res = await request(app)[method](`/api/payment-plan${path}`).set('Cookie', 'sessionId=s; deviceId=d').send(method === 'get' ? undefined : body);
  return { status: res.status, ...res.body };
};
const T1 = '00000000-0000-4000-8000-000000000001';
const rent = { title: 'Rent', category: 'rent', amount: 300, dueDate: '2026-12-20' };
const add = async (fields) => (await as('Financier', 'post', '', { ...rent, ...fields })).id;
const plan = async () => as('Owner', 'get');
const row = async (id) => (await plan()).plan.find((r) => r.id === id);

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00+05:00') }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  tables = {
    users: [{ id: T1, role: 'Teacher', full_name: 'Test Teacher' }],
    payments: [{ id: 'p1', amount: 5000, paid_at: '2026-12-01T00:30:00+05:00' }, { id: 'p2', amount: 70, paid_at: '2026-11-30T23:30:00+05:00' }],
    expenses: [{ id: 'e1', amount: 1000, expense_date: '2026-12-02' }],
    teacher_salaries: [{ id: 's1', teacher_id: T1, period: '2026-12', amount: 400, paid_at: '2026-12-15T12:00:00+05:00' }],
    purchase_requests: [{ id: 'r1', amount: 50, status: 'approved' }, { id: 'r2', amount: 999, status: 'new' }],
    planned_payments: [], audit_log: [],
  };
});

describe('payment plan', () => {
  it('counts the expected profit and names what is not known', async () => {
    await add({ dueDate: '2026-11-05' }); // late since the last month: still has to be paid
    await add({ title: 'Power', category: 'utilities', amount: 200, dueDate: '2026-12-31' });
    await add({ title: 'Next rent', dueDate: '2027-01-05' });
    await add({ title: 'Tax', category: 'other', amount: null, dueDate: null });
    await add({ category: 'teacher_salaries', amount: 1000, dueDate: '2026-12-30', teacherId: T1, period: '2026-12' });
    const body = await plan();
    expect(body.forecast).toEqual({ income: 5000, expenses: 1000, salaries: 400, profit: 3600, planned: 300 + 200 + 600, approved: 50, expected: 2450, unknown: 1 });
    expect(body.plan.map((r) => [r.title, r.state])).toEqual([
      ['Rent', 'overdue'], ['Test Teacher', 'soon'], ['Power', 'soon'], ['Next rent', 'later'], ['Tax', 'no_date'],
    ]);
    expect(body.history).toHaveLength(6);
    expect(body.history.slice(-2)).toMatchObject([{ month: '2026-11', income: 70, profit: 70 }, { month: '2026-12', profit: 3600 }]);
  });

  it('does not count the same money twice after a payment', async () => {
    const id = await add({});
    const before = (await plan()).forecast;
    expect((await as('Financier', 'post', `/${id}/payment`, { amount: 300 })).status).toBe(200);
    const after = (await plan()).forecast;
    expect([after.expected, after.planned, after.expenses]).toEqual([before.expected, 0, 1300]);
    expect(await row(id)).toMatchObject({ state: 'paid', left: 0 });
    for (const [method, path, body] of [['post', '/payment', { amount: 1 }], ['patch', '', rent], ['delete', '']]) {
      expect((await as('Financier', method, `/${id}${path}`, body)).status).toBe(409);
    }
  });

  it('reads a teacher salary from the Salaries page', async () => {
    const id = await add({ category: 'teacher_salaries', amount: 1000, teacherId: T1, period: '2026-12' });
    expect(await row(id)).toMatchObject({ title: 'Test Teacher', given: 400, left: 600, state: 'overdue' });
    expect((await as('Financier', 'post', `/${id}/payment`, { amount: 600 })).status).toBe(409);
    tables.teacher_salaries.push({ id: 's2', teacher_id: T1, period: '2026-12', amount: 600, paid_at: '2026-12-26T12:00:00+05:00' });
    expect(await row(id)).toMatchObject({ left: 0, state: 'paid' });
  });

  it('copies the month once', async () => {
    await add({ dueDate: '2026-12-31' });
    await add({ category: 'teacher_salaries', amount: null, teacherId: T1, period: '2026-12' });
    await add({ title: 'Tax', dueDate: null });
    expect(await as('Admin', 'post', '/copy')).toMatchObject({ month: '2027-01', added: 2 });
    expect(await as('Admin', 'post', '/copy')).toMatchObject({ added: 0 });
    const copies = tables.planned_payments.slice(3).sort((a, b) => a.due_date.localeCompare(b.due_date));
    expect(copies).toMatchObject([{ due_date: '2027-01-20', period: '2027-01' }, { due_date: '2027-01-31', status: 'open' }]);
    expect([nextMonthDay('2026-01-31'), nextMonthDay('2028-01-30')]).toEqual(['2026-02-28', '2028-02-29']);
  });

  it('lets the CEO and the auditor only read', async () => {
    const id = await add({});
    for (const who of ['Owner', 'Auditor']) {
      expect((await as(who, 'get')).status).toBe(200);
      for (const [method, path] of [['post', ''], ['post', '/copy'], ['patch', `/${id}`], ['delete', `/${id}`], ['post', `/${id}/payment`]]) {
        expect((await as(who, method, path, { ...rent, amount: 1 })).status).toBe(403);
      }
    }
    for (const who of ['Teacher', 'Student', 'HR', 'AcademicManager']) expect((await as(who, 'get')).status).toBe(403);
  });

  it('refuses wrong input', async () => {
    for (const bad of [{ title: ' ' }, { category: 'x' }, { amount: 0 }, { amount: '5' }, { amount: 1e10 }, { dueDate: '2026-02-31' }, { dueDate: '' },
      { category: 'teacher_salaries' }, { category: 'teacher_salaries', teacherId: T1, period: 'x' }, { category: 'teacher_salaries', teacherId: T1.replace(/1$/, '2'), period: '2026-12' }]) {
      expect((await as('Financier', 'post', '', { ...rent, ...bad })).status).toBe(400);
    }
    expect(tables.planned_payments).toEqual([]);
  });
});
