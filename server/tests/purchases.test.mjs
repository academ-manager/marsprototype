// Purchase requests and the budget. Runs on a fake Supabase in memory: no database and no .env needed.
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
// The same steps as the SQL function pay_purchase in migration 031.
const payPurchase = ({ p_id, p_receipt, p_date }) => {
  const row = tables.purchase_requests.find((r) => r.id === p_id);
  if (!row) return { success: false, error: 'REQUEST_NOT_FOUND' };
  if (row.status !== 'approved') return { success: false, error: 'REQUEST_WRONG_STEP' };
  const expense = { id: `e-${p_id}`, category: row.category, amount: p_receipt, expense_date: p_date };
  tables.expenses.push(expense);
  Object.assign(row, { status: 'paid', receipt_amount: p_receipt, expense });
  return { success: true, expense_id: expense.id };
};
const db = () => fakeSupabase(tables, {}, { pay_purchase: payPurchase });
stub('../config/supabase.js', { from: (name) => db().from(name), rpc: (...args) => db().rpc(...args) });
const told = [];
const notify = async (userId, type, data) => { told.push({ userId, type, ...data }); };
const notifyOwners = async (type, data) => {
  for (const owner of tables.users.filter((u) => u.role === 'Owner' && u.status === 'active')) await notify(owner.id, type, data);
};
stub('../utils/notify.js', { notify, notifyOwners });
stub('../databaseService.js', { getSession: async () => ({
  user_id: role, role, expires_at: '2099-01-01', device_id_hash: require('crypto').createHash('sha256').update('d').digest('hex'),
}) });

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/purchases', require('../routes/purchaseRoutes.js'));
const as = async (who, method, path = '', body = {}) => {
  role = who;
  const res = await request(app)[method](`/api/purchases${path}`).set('Cookie', 'sessionId=s; deviceId=d').send(method === 'get' ? undefined : body);
  return { status: res.status, ...res.body };
};
const list = async () => (await as('Financier', 'get')).requests;
const materials = async () => (await as('Owner', 'get', '/budget')).rows.find((r) => r.category === 'materials');

const desk = { category: 'materials', item: 'Desk', amount: 300, reason: 'new room', hasDocument: true };
const create = async (fields = {}) => (await as('Financier', 'post', '', { ...desk, ...fields })).id;
const decide = (id, body = {}, who = 'Owner') => as(who, 'post', `/${id}/decision`, { decision: 'approved', version: 1, ...body });

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00+05:00') }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  told.length = 0;
  tables = {
    users: [{ id: 'ceo', role: 'Owner', status: 'active' }, { id: 'old-ceo', role: 'Owner', status: 'blocked' }],
    expenses: [{ id: 'e1', category: 'materials', amount: 100, expense_date: '2026-12-01' }, { id: 'e2', category: 'materials', amount: 999, expense_date: '2026-11-30' }],
    expense_budgets: [{ month: '2026-12', category: 'materials', amount: 1000 }],
    purchase_requests: [], audit_log: [], finance_settings: [],
  };
});

describe('purchase requests', () => {
  it('goes from the request to the receipt, and the money is counted once', async () => {
    const id = await create();
    expect(told).toEqual([{ userId: 'ceo', type: 'purchase.waiting', item: 'Desk', amount: 300 }]);
    expect(await materials()).toEqual({ category: 'materials', limit: 1000, spent: 100, reserved: 0, left: 900 });

    expect((await decide(id)).status).toBe('approved');
    expect(told.at(-1)).toMatchObject({ userId: 'Financier', type: 'purchase.approved' });
    expect(await materials()).toMatchObject({ spent: 100, reserved: 300, left: 600 });

    expect((await as('Financier', 'post', `/${id}/payment`, { receipt: 300 })).status).toBe(200);
    expect(await materials()).toMatchObject({ spent: 400, reserved: 0, left: 600 });
    expect(await list()).toMatchObject([{ step: 'closed', issues: [] }]);
    expect((await as('Financier', 'post', `/${id}/payment`, { receipt: 300 })).status).toBe(409);
    expect(tables.audit_log.map((l) => l.action)).toEqual(['purchase.create', 'purchase.approved', 'purchase.pay']);
  });

  it('keeps every role to its own step', async () => {
    const id = await create();
    for (const who of ['Financier', 'Admin', 'Auditor']) expect((await decide(id, {}, who)).status).toBe(403);
    for (const who of ['Owner', 'Auditor']) {
      expect((await as(who, 'post', '', desk)).status).toBe(403);
      expect((await as(who, 'patch', `/${id}`, { ...desk, version: 1 })).status).toBe(403);
      expect((await as(who, 'post', `/${id}/payment`, { receipt: 1 })).status).toBe(403);
    }
    for (const who of ['Financier', 'Admin', 'Auditor']) expect((await as(who, 'put', '/budget', { month: '2026-12', category: 'rent', amount: 1 })).status).toBe(403);
    for (const who of ['Teacher', 'Student', 'HR']) expect((await as(who, 'get')).status).toBe(403);
    expect(tables.purchase_requests).toMatchObject([{ status: 'new' }]);
  });

  it('does not let a decision reach a changed or unfinished request', async () => {
    const id = await create({ reason: ' ', hasDocument: false });
    expect(told).toEqual([]);
    expect(await list()).toMatchObject([{ step: 'fill', issues: [{ kind: 'no_reason' }, { kind: 'no_document' }] }]);
    expect((await decide(id)).status).toBe(409);
    expect((await as('Financier', 'patch', `/${id}`, { ...desk, amount: 500, version: 1 })).status).toBe(200);
    expect((await decide(id)).status).toBe(409); // the CEO still sees version 1
    expect((await decide(id, { decision: 'rejected', version: 2 })).status).toBe(400);
    expect((await decide(id, { decision: 'rejected', version: 2, note: 'later' })).status).toBe('rejected');
    expect((await as('Financier', 'patch', `/${id}`, { ...desk, version: 2 })).status).toBe(409);
    expect((await as('Financier', 'post', `/${id}/payment`, { receipt: 500 })).status).toBe(409);
    expect(tables.expenses).toHaveLength(2);
  });

  it('lets the CEO take back an approval until the thing is paid', async () => {
    const id = await create();
    await decide(id);
    const back = (who, body = {}) => decide(id, { decision: 'rejected', note: 'Not needed', ...body }, who);
    expect((await back('Financier')).status).toBe(403);
    expect((await back('Owner', { note: '' })).status).toBe(400);
    expect((await decide(id)).status).toBe(409);
    expect((await back('Owner')).status).toBe('rejected');
    expect(tables.purchase_requests[0]).toMatchObject({ status: 'rejected', decision_note: 'Not needed', auto_approved: false });
    expect((await back('Owner')).status).toBe(409);
    const paid = await create();
    await decide(paid);
    tables.purchase_requests.at(-1).status = 'paid';
    expect((await decide(paid, { decision: 'rejected', note: 'late' })).status).toBe(409);
  });

  it('warns about the budget, a repeated request and a missing limit', async () => {
    await create({ amount: 900 });
    vi.setSystemTime(new Date('2026-12-26T12:01:00+05:00'));
    await create({ item: ' desk ', amount: 901 });
    await create({ category: 'other', item: 'Lamp' });
    const issues = Object.fromEntries((await list()).map((r) => [r.amount, r.issues]));
    expect(issues[900]).toEqual([]);
    expect(issues[901]).toEqual([{ kind: 'over_budget', amount: 1 }, { kind: 'repeated', date: '2026-12-26' }]);
    expect(issues[300]).toEqual([{ kind: 'no_limit' }]);
  });

  it('sends a different receipt or a later changed expense to the auditor', async () => {
    const id = await create();
    await decide(id);
    await as('Admin', 'post', `/${id}/payment`, { receipt: 310 });
    expect(await list()).toMatchObject([{ step: 'audit', issues: [{ kind: 'receipt_differs', amount: 310 }] }]);
    Object.assign(tables.purchase_requests[0], { receipt_amount: 300 });
    expect(await list()).toMatchObject([{ step: 'audit', issues: [{ kind: 'expense_changed', amount: 310 }] }]);
  });

  it('approves a small purchase by the rule only when nothing is wrong with it', async () => {
    for (const who of ['Financier', 'Admin', 'Auditor']) expect((await as(who, 'put', '/free-limit', { amount: 500 })).status).toBe(403);
    expect((await as('Owner', 'put', '/free-limit', { amount: -1 })).status).toBe(400);
    expect((await as('Owner', 'put', '/free-limit', { amount: 300 })).status).toBe(200);
    const step = async (fields) => {
      vi.setSystemTime(Date.now() + 1000);
      const id = await create(fields);
      return (await list()).find((r) => r.id === id);
    };
    expect(await step({})).toMatchObject({ step: 'pay', autoApproved: true });
    expect(told).toEqual([]);
    expect(await step({ item: 'Desk' })).toMatchObject({ step: 'decide' }); // repeated
    expect(await step({ item: 'Chair', amount: 301 })).toMatchObject({ step: 'decide' });
    expect(await step({ item: 'Lamp', category: 'other' })).toMatchObject({ step: 'decide' }); // no budget
    expect(await step({ item: 'Pen', hasDocument: false })).toMatchObject({ step: 'fill' });
    expect(told).toHaveLength(3);
    expect(await step({ item: 'A' })).toMatchObject({ step: 'pay' });
    expect(await step({ item: 'B' })).toMatchObject({ step: 'pay' }); // 100 + 3 * 300 = 1000
    expect(await step({ item: 'C', amount: 1 })).toMatchObject({ step: 'decide', issues: [{ kind: 'over_budget', amount: 1 }] });
  });

  it('refuses wrong input', async () => {
    for (const bad of [{ category: 'x' }, { item: ' ' }, { item: 'a'.repeat(101) }, { item: 5 }, { amount: 0 }, { amount: '5' }, { amount: 1.5 }, { amount: 1e10 }]) {
      expect((await as('Financier', 'post', '', { ...desk, ...bad })).status).toBe(400);
    }
    expect((await as('Owner', 'post', '/1/decision', { decision: 'approved', version: 1 })).status).toBe(400);
    expect((await decide('00000000-0000-4000-8000-000000000009')).status).toBe(404);
    expect((await as('Financier', 'get', '/budget?month=2026-13')).status).toBe(400);
    for (const bad of [{ month: 'x' }, { category: 'x' }, { amount: -1 }, { amount: null }]) {
      expect((await as('Owner', 'put', '/budget', { month: '2026-12', category: 'rent', amount: 5, ...bad })).status).toBe(400);
    }
  });

  it('lets the CEO change a limit and keeps the old one in the journal', async () => {
    await as('Owner', 'put', '/budget', { month: '2026-12', category: 'materials', amount: 50 });
    expect(await materials()).toMatchObject({ limit: 50, left: -50 });
    expect(tables.expense_budgets).toHaveLength(1);
    expect(tables.audit_log.at(-1)).toMatchObject({ action: 'budget.set', old_value: { amount: 1000 }, new_value: { amount: 50 } });
  });
});

describe('branch manager', () => {
  const ask = async (fields = {}) => (await as('BranchManager', 'post', '', { ...desk, ...fields })).id;

  it('asks, sees only their own requests and nothing about the budget', async () => {
    await create({ item: 'Secret desk' });
    const id = await ask({ item: 'Lamp', amount: 5000 }); // over the limit of 1000
    const mine = await as('BranchManager', 'get');
    expect(mine.requests.map((r) => [r.id, r.step, r.issues])).toEqual([[id, 'decide', []]]);
    expect(mine).not.toHaveProperty('freeLimit');
    expect((await list()).find((r) => r.id === id).issues).toEqual([{ kind: 'over_budget', amount: 4100 }]);
    expect((await as('BranchManager', 'get', '/budget')).status).toBe(403);
    expect(told.at(-1)).toMatchObject({ userId: 'ceo', type: 'purchase.waiting', item: 'Lamp' });
  });

  it('cannot change the request of another person, decide or pay', async () => {
    const other = await create();
    expect((await as('BranchManager', 'patch', `/${other}`, { ...desk, amount: 1, version: 1 })).status).toBe(404);
    const id = await ask();
    expect((await decide(id, {}, 'BranchManager')).status).toBe(403);
    await decide(id);
    expect((await as('BranchManager', 'post', `/${id}/payment`, { receipt: 300 })).status).toBe(403);
    expect(told.at(-1)).toMatchObject({ userId: 'BranchManager', type: 'purchase.approved' });
  });

  it('is told when the Financier finds no document, and sends the request again', async () => {
    const id = await ask();
    await as('Financier', 'patch', `/${id}`, { ...desk, hasDocument: false, version: 1 });
    expect(told.at(-1)).toEqual({ userId: 'BranchManager', type: 'purchase.returned', item: 'Desk', amount: 300 });
    expect((await as('BranchManager', 'get')).requests[0]).toMatchObject({ step: 'fill', issues: [{ kind: 'no_document' }] });
    const before = told.length;
    await as('BranchManager', 'patch', `/${id}`, { ...desk, hasDocument: false, version: 2 }); // own edit: no message to oneself
    expect(told.length).toBe(before);
    await as('BranchManager', 'patch', `/${id}`, { ...desk, version: 3 });
    expect(told.at(-1)).toMatchObject({ userId: 'ceo', type: 'purchase.waiting' });
  });
});
