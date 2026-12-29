// Agreements and payment days. Runs on a fake Supabase in memory: no database and no .env needed.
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
const { payState, lessonsIn } = require('../utils/payDays.js');

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/agreements', require('../routes/agreementRoutes.js'));
const as = async (who, method, path = '', body = {}) => {
  role = who;
  const res = await request(app)[method](`/api/agreements${path}`).set('Cookie', 'sessionId=s; deviceId=d').send(method === 'get' ? undefined : body);
  return { status: res.status, ...res.body };
};
const S1 = '00000000-0000-4000-8000-000000000001';
const S2 = '00000000-0000-4000-8000-000000000002';
const group = { group: { name: 'Frontend', status: 'active', weekdays: [1, 3, 5] } };
const agreed = { fromMonth: '2026-12', amount: 1080000, payDay: 5 };
const save = (fields = {}, who = 'Admin', id = S1) => as(who, 'put', `/${id}`, { ...agreed, ...fields });
const row = async (id = S1) => (await as('Owner', 'get')).students.find((s) => s.studentId === id);

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T12:00:00+05:00') }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  tables = {
    users: [
      { id: S1, role: 'Student', status: 'active', full_name: 'One', balance: 300000, groups: [group] },
      { id: S2, role: 'Student', status: 'active', full_name: 'Two', balance: 0, groups: [group] },
      { id: 'frozen', role: 'Student', status: 'frozen', full_name: 'Frozen', balance: 0, groups: [group] },
      { id: 'left', role: 'Student', status: 'active', full_name: 'Left', balance: 0, groups: [{ group: { ...group.group, status: 'archived' } }] },
    ],
    payments: [{ id: 'p1', student_id: S1, period: '2026-12', amount: 500000, method: 'cash', paid_at: '2026-10-01T12:00:00+05:00' }, { id: 'p0', student_id: S1, period: '2026-11', amount: 999, method: 'cash', paid_at: '2026-10-01T12:00:00+05:00' }],
    student_agreements: [], audit_log: [], balance_transactions: [], cash_counts: [], attendance: [],
  };
});

describe('payment days', () => {
  it('counts what is left like the hand count: 1 080 000 - 500 000', async () => {
    expect((await save()).status).toBe(200);
    expect(await row()).toMatchObject({ state: 'overdue', left: 580000, late: 580000, dueDate: '2026-12-05', days: -24, balance: 300000 });
    const { summary, students } = await as('Auditor', 'get');
    expect(summary).toEqual({ left: 580000, late: 580000, known: 1, unknown: 1 });
    expect(students.map((s) => [s.studentName, s.state])).toEqual([['One', 'overdue'], ['Two', 'unknown']]);
  });

  it('shows when the lessons cost more than the agreement', async () => {
    await save();
    expect((await row()).lessons).toEqual({ count: 13, cost: 1170000 }); // Mon 4, Wed 5, Fri 4
    await save({ amount: 1170000 });
    expect((await row()).lessons).toBeNull();
  });

  it('keeps this month when a new price starts with the next one', async () => {
    await save();
    await save({ fromMonth: '2027-01', amount: 1500000, payDay: 10 }, 'Financier');
    expect(await row()).toMatchObject({ left: 580000, agreement: { amount: 1080000 }, coming: { fromMonth: '2027-01', amount: 1500000, payDay: 10 } });
    expect(tables.audit_log.map((a) => a.action)).toEqual(['agreement.save', 'agreement.save']);
  });

  it('does not ask for the months of a pause when the count starts again', async () => {
    vi.setSystemTime(new Date('2026-09-01T12:00:00+05:00'));
    await save({ fromMonth: '2026-09', amount: 100 });
    vi.setSystemTime(new Date('2026-12-29T12:00:00+05:00'));
    tables.payments = [{ id: 'p1', student_id: S1, period: '2026-09', amount: 100, method: 'cash', paid_at: '2026-09-02T12:00:00+05:00' }, { id: 'p2', student_id: S1, period: '2026-12', amount: 100, method: 'cash', paid_at: '2026-10-02T12:00:00+05:00' }];
    expect(await row()).toMatchObject({ state: 'overdue', left: 200 }); // October and November: frozen, no lessons
    await save({ amount: 100, restart: true });
    expect(await row()).toMatchObject({ state: 'paid', left: 0, agreement: { restart: true } });
  });

  it('asks to check the records before a reminder', async () => {
    await save();
    expect((await row()).check).toBe(false);
    tables.balance_transactions = [{ id: 't1', student_id: S1, kind: 'topup', amount: 580000, created_at: '2026-12-20T12:00:00+05:00' }]; // paid, but not written as a payment
    expect((await row()).check).toBe(true);
  });

  it('lets only the Admin and the Financier write, and only a sane agreement', async () => {
    for (const who of ['Owner', 'Auditor', 'Teacher', 'Student', 'BranchManager']) expect((await save({}, who)).status).toBe(403);
    expect((await as('Teacher', 'get')).status).toBe(403);
    for (const bad of [{ amount: 0 }, { amount: 1.5 }, { payDay: 29 }, { payDay: 0 }, { fromMonth: '2026-11' }, { fromMonth: '2027-02' }, { note: 'x'.repeat(201) }]) {
      expect((await save(bad)).status).toBe(400);
    }
    expect((await save({}, 'Admin', '00000000-0000-4000-8000-000000000009')).status).toBe(404);
    expect(tables.student_agreements).toEqual([]);
  });
});

describe('the state of one student', () => {
  const list = [{ fromMonth: '2026-11', amount: 100, payDay: 5 }];
  const pays = (...amounts) => amounts.map((amount) => ({ period: '2026-11', amount }));

  it('covers the oldest month first and carries money paid ahead', () => {
    expect(payState(list, [], '2026-12-05')).toMatchObject({ state: 'overdue', dueDate: '2026-11-05', left: 100, late: 100, monthLeft: 200 });
    expect(payState(list, pays(150), '2026-12-05')).toMatchObject({ state: 'soon', days: 0, left: 50, late: 0, monthLeft: 50 });
    expect(payState(list, pays(150), '2026-12-06')).toMatchObject({ state: 'overdue', days: -1, left: 50, late: 50 });
    expect(payState(list, pays(200), '2026-12-06')).toMatchObject({ state: 'paid', dueDate: '2027-01-05', left: 0, monthLeft: 0 });
    expect(payState(list, pays(300), '2026-12-06')).toMatchObject({ state: 'paid', dueDate: null });
  });

  it('reminds three days before, also when the day is in the next month', () => {
    const early = [{ fromMonth: '2026-12', amount: 100, payDay: 1 }];
    const paid = [{ period: '2026-12', amount: 100 }];
    expect(payState(early, paid, '2026-12-28').state).toBe('paid');
    expect(payState(early, paid, '2026-12-29')).toMatchObject({ state: 'soon', dueDate: '2027-01-01', days: 3, left: 100, late: 0, monthLeft: 0 });
  });

  it('waits when the agreement starts with the next month', () => {
    expect(payState([{ fromMonth: '2027-01', amount: 100, payDay: 5 }], [], '2026-12-10')).toMatchObject({ state: 'later', dueDate: '2027-01-05', left: 100, monthLeft: 0 });
  });

  it('counts the lessons of all groups', () => {
    expect(lessonsIn('2026-12', [[1, 3, 5], [2]])).toBe(18);
  });
});
