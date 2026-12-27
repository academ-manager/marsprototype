// Receipts of expenses and the message about a category that grew. Runs on a fake Supabase in memory.
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { fakeSupabase } from './fakeSupabase.mjs';

const require = createRequire(import.meta.url);
let tables; let files; let told; let log; let role;
const stub = (file, exports) => {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
const bucket = {
  upload: async (path, body, { contentType }) => { files[path] = contentType; return { error: null }; },
  createSignedUrl: async (path, seconds) => ({ data: { signedUrl: `signed:${path}:${seconds}` }, error: null }),
};
stub('../config/supabase.js', { from: (name) => fakeSupabase(tables).from(name), storage: { from: (name) => { expect(name).toBe('receipts'); return bucket; } } });
stub('../databaseService.js', { getSession: async () => ({
  user_id: role, role, expires_at: '2099-01-01', device_id_hash: require('crypto').createHash('sha256').update('d').digest('hex'),
}) });
stub('../utils/audit.js', { logAction: async (...args) => { log.push(args); } });
stub('../utils/notify.js', { notify: async () => {}, notifyAdmins: async () => {}, notifyOwners: async (type, data, { key }) => { told.push([type, data, key]); } });

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/finance', require('../routes/financeRoutes.js'));
const call = (method, path) => request(app)[method](`/api/finance/expenses${path}`).set('Cookie', 'sessionId=s; deviceId=d');
const send = (body, id = ID, type = 'image/jpeg') => call('post', `/${id}/receipt`).set('Content-Type', type).send(body);

const ID = '11111111-1111-4111-8111-111111111111';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const PNG = Buffer.from('\x89PNG\r\n\x1a\n1234', 'latin1');

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T12:00:00+05:00') }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  role = 'Financier'; files = {}; told = []; log = [];
  tables = { expenses: [{ id: ID, category: 'rent', amount: 100, expense_date: '2026-11-10', receipt_path: null, created_at: '2026-11-10T00:00:00Z' }] };
});

describe('the day of an expense', () => {
  it('cannot be in the future, neither for a new expense nor for a changed one', async () => {
    const body = (date) => ({ category: 'rent', amount: 5, date });
    for (const date of ['2026-12-21', '2027-12-20']) {
      expect((await call('post', '').send(body(date))).status).toBe(400);
      expect((await call('patch', `/${ID}`).send(body(date))).status).toBe(400);
    }
    expect(tables.expenses).toMatchObject([{ amount: 100, expense_date: '2026-11-10' }]);
    expect((await call('post', '').send(body('2026-12-20'))).status).toBe(201);
    expect((await call('patch', `/${ID}`).send({ amount: 7 })).status).toBe(200);
  });
});

describe('receipts', () => {
  it('marks an expense without a receipt until one is attached', async () => {
    expect((await call('get', '')).body.expenses[0].hasReceipt).toBe(false);
    expect((await call('get', `/${ID}/receipt`)).status).toBe(404);
    expect((await send(JPEG)).body.expense.hasReceipt).toBe(true);
    const path = tables.expenses[0].receipt_path;
    expect(files).toEqual({ [path]: 'image/jpeg' });
    expect((await call('get', `/${ID}/receipt`)).body.url).toBe(`signed:${path}:60`);
  });

  it('trusts the bytes of the file, not its name or type', async () => {
    expect((await send(Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    expect((await send(Buffer.alloc(0))).status).toBe(400);
    await send(PNG);
    expect(Object.values(files)).toEqual(['image/png']);
    await send(Buffer.from('%PDF-1.7 ...'), ID, 'application/pdf');
    await send(Buffer.from('RIFF1234WEBPVP8 '), ID, 'image/webp');
    expect(Object.values(files)).toEqual(['image/png', 'application/pdf', 'image/webp']);
  });

  it('keeps the old file and its path in the log when a receipt is replaced', async () => {
    await send(JPEG);
    const old = tables.expenses[0].receipt_path;
    await send(PNG);
    expect(Object.keys(files)).toContain(old);
    expect(log.at(-1)[5]).toEqual({ oldValue: old, newValue: tables.expenses[0].receipt_path });
  });

  it('refuses a file over 4 MB, an unknown expense and other roles', async () => {
    expect((await send(Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)]))).status).toBe(413);
    expect((await send(JPEG, '22222222-2222-4222-8222-222222222222')).status).toBe(404);
    for (role of ['Teacher', 'Student', 'HR']) {
      expect((await send(JPEG)).status).toBe(403);
      expect((await call('get', `/${ID}/receipt`)).status).toBe(403);
    }
    expect(files).toEqual({});
  });
});

describe('an expense that grew', () => {
  const add = (amount, category = 'rent') => call('post', '').send({ category, amount, date: '2026-12-05', comment: '' });
  it('tells the CEO only over 50%, with the same key for the whole month', async () => {
    await add(150);
    await add(900, 'materials'); // nothing to compare with
    expect(told).toEqual([]);
    await add(1);
    await add(49);
    expect(told).toEqual([
      ['expense.spike', { category: 'rent', percent: 51, amount: 151 }, 'expense.spike:2026-12:rent'],
      ['expense.spike', { category: 'rent', percent: 100, amount: 200 }, 'expense.spike:2026-12:rent'],
    ]);
  });
});
