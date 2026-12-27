// The salary of teachers. Runs on a fake Supabase in memory: no database and no .env needed.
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
stub('../config/supabase.js', { from: (name) => fakeSupabase(tables).from(name) });
stub('../databaseService.js', { getSession: async () => ({
  user_id: role, role, expires_at: '2099-01-01', device_id_hash: require('crypto').createHash('sha256').update('d').digest('hex'),
}) });
stub('../utils/notify.js', { notify: async () => {}, notifyAdmins: async () => {}, notifyOwners: async () => {} });

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/payroll', require('../routes/payrollRoutes.js'));
app.use('/api/finance', require('../routes/financeRoutes.js'));
const as = async (who, method, path, body) => {
  role = who;
  const res = await request(app)[method](`/api${path}`).set('Cookie', 'sessionId=s; deviceId=d').send(body);
  return { status: res.status, ...res.body };
};
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const lesson = (n, teacher, date) => ({ id: `l${n}`, teacher_id: teacher, date });
const read = async (month = '2026-11') => as('Owner', 'get', `/payroll?month=${month}`);
const row = async (n, month) => (await read(month)).rows.find((r) => r.teacherId === ID(n));
const rate = (n, month, perLesson, who = 'Owner') => as(who, 'put', '/payroll/rate', { teacherId: ID(n), month, perLesson });
const pay = (n, amount, note) => as('Financier', 'post', '/finance/salaries', { teacherId: ID(n), amount, period: '2026-11', note });

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T12:00:00+05:00') }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  tables = {
    users: [
      { id: ID(1), role: 'Teacher', full_name: 'A', status: 'active' }, { id: ID(2), role: 'Teacher', full_name: 'B', status: 'active' },
      { id: ID(3), role: 'Teacher', full_name: 'C', status: 'blocked' }, { id: ID(4), role: 'Student', full_name: 'S', status: 'active' },
    ],
    lessons: [
      lesson(1, ID(1), '2026-11-01'), lesson(2, ID(1), '2026-11-30'), lesson(3, ID(1), '2026-11-15'),
      lesson(4, ID(1), '2026-10-31'), lesson(5, ID(1), '2026-12-01'), lesson(6, ID(2), '2026-11-10'), lesson(7, null, '2026-11-11'),
    ],
    teacher_rates: [{ teacher_id: ID(1), from_month: '2026-10', per_lesson: 100 }],
    fines: [
      { id: 'f1', user_id: ID(1), amount: 30, status: 'deducted', issued_at: '2026-11-05T12:00:00+05:00' },
      { id: 'f2', user_id: ID(1), amount: 20, status: 'issued', issued_at: '2026-11-06T12:00:00+05:00' },
      { id: 'f3', user_id: ID(1), amount: 999, status: 'cancelled', issued_at: '2026-11-07T12:00:00+05:00' },
      { id: 'f4', user_id: ID(1), amount: 999, status: 'deducted', issued_at: '2026-12-01T00:10:00+05:00' },
    ],
    teacher_bonuses: [], teacher_salaries: [], planned_payments: [], audit_log: [],
  };
});

describe('payroll', () => {
  it('counts lessons x price, the bonus and only the confirmed fines', async () => {
    await as('Owner', 'put', '/payroll/bonus', { teacherId: ID(1), month: '2026-11', amount: 50, reason: 'open lesson' });
    tables.teacher_salaries.push({ id: 's1', teacher_id: ID(1), period: '2026-11', amount: 120 });
    const body = await read();
    expect(body).toMatchObject({ closed: true, unknownLessons: 1 });
    expect(body.rows).toHaveLength(2); // a blocked teacher with nothing in the month is not shown
    expect(body.rows[0]).toMatchObject({ lessons: 3, rate: 100, earned: 300, bonus: 50, deducted: 30, total: 320, given: 120, left: 200, issues: [{ kind: 'fines_waiting', amount: 20 }] });
  });

  it('does not guess a salary without a price', async () => {
    expect(await row(2)).toMatchObject({ lessons: 1, rate: null, total: null, left: null, issues: [{ kind: 'no_rate' }] });
  });

  it('keeps old months when the price changes', async () => {
    expect((await rate(1, '2026-12', 200)).status).toBe(200);
    expect((await row(1, '2026-11')).rate).toBe(100);
    expect(await row(1, '2026-12')).toMatchObject({ rate: 200, lessons: 1, issues: [{ kind: 'fines_too_big', amount: 799 }], total: 0 });
    expect((await read('2026-12')).closed).toBe(false);
  });

  it('asks for a note when more than the salary is paid', async () => {
    expect((await pay(1, 270)).status).toBe(201);
    expect((await pay(1, 1)).status).toBe(400);
    expect((await pay(1, 1, '  ')).status).toBe(400);
    expect((await pay(1, 1, 'December in advance')).status).toBe(201);
    expect((await row(1)).issues[0]).toEqual({ kind: 'overpaid', amount: 1 });
    expect((await pay(2, 500)).status).toBe(201); // no price: nothing to compare with
    tables.lessons = [];
    expect((await row(2)).issues).toEqual([{ kind: 'no_lessons' }]);
  });

  it('puts a finished month into the plan once and corrects it', async () => {
    const send = (month) => as('Financier', 'post', '/payroll/plan', { month });
    expect((await send('2026-12')).status).toBe(409);
    expect(await send('2026-11')).toMatchObject({ saved: 1, unknown: 1 });
    expect(tables.planned_payments).toMatchObject([{ teacher_id: ID(1), amount: 270, due_date: '2026-12-05', period: '2026-11', category: 'teacher_salaries' }]);
    expect(await send('2026-11')).toMatchObject({ saved: 0 });
    await rate(1, '2026-11', 110);
    expect(await send('2026-11')).toMatchObject({ saved: 1 });
    expect(tables.planned_payments).toHaveLength(1);
    expect(tables.planned_payments[0].amount).toBe(300);
    // The price goes down to what is already given: the plan must not ask for the difference.
    const given = tables.teacher_salaries.filter((s) => s.teacher_id === ID(1) && s.period === '2026-11').reduce((n, s) => n + s.amount, 0);
    tables.teacher_salaries.push({ id: 'more', teacher_id: ID(1), period: '2026-11', amount: 300 - given, paid_at: '2026-12-01T12:00:00+05:00' });
    await rate(1, '2026-11', 100);
    expect(await send('2026-11')).toMatchObject({ saved: 1 });
    expect(tables.planned_payments).toMatchObject([{ amount: 270 }]);
  });

  it('lets only the CEO set the price and the bonus', async () => {
    const bonus = { teacherId: ID(1), month: '2026-11', amount: 5, reason: 'x' };
    for (const who of ['Financier', 'Admin', 'Auditor']) {
      expect((await rate(1, '2026-11', 5, who)).status).toBe(403);
      expect((await as(who, 'put', '/payroll/bonus', bonus)).status).toBe(403);
      expect((await as(who, 'get', '/payroll')).status).toBe(200);
    }
    for (const who of ['Owner', 'Auditor']) expect((await as(who, 'post', '/payroll/plan', { month: '2026-11' })).status).toBe(403);
    for (const who of ['Teacher', 'Student', 'HR']) expect((await as(who, 'get', '/payroll')).status).toBe(403);
    for (const bad of [0, -1, 1.5, '5', 1e11]) expect((await rate(1, '2026-11', bad)).status).toBe(400);
    expect((await rate(1, '2026-13', 5)).status).toBe(400);
    expect((await rate(4, '2026-11', 5)).status).toBe(404); // a student
    expect((await as('Owner', 'put', '/payroll/bonus', { ...bonus, reason: ' ' })).status).toBe(400);
  });
});
