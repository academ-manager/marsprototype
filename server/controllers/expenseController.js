const crypto = require('crypto');
const supabase = require('../config/supabase');
const { handleDbError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { logAction } = require('../utils/audit');
const { isDate } = require('../utils/attendance');
const { tashkentNow } = require('../utils/schedule');
const { tellSpike } = require('../utils/expenseWatch');

const CATEGORIES = ['rent', 'salaries', 'advertising', 'utilities', 'materials', 'taxes', 'other'];
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const COLUMNS = 'id, category, amount, expense_date, comment, receipt_path, created_at, creator:users!expenses_created_by_fkey(full_name)';
const BUCKET = 'receipts';
const SIGNED_URL_SECONDS = 60;

// The type of a receipt is checked by the first bytes of the file, not by what the browser says.
const FILE_TYPES = [
  { ext: 'pdf', mime: 'application/pdf', test: (b) => b.toString('latin1', 0, 5) === '%PDF-' },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', mime: 'image/png', test: (b) => b.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n' },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
];

const toClient = (e) => ({
  id: e.id,
  category: e.category,
  amount: Number(e.amount),
  date: e.expense_date,
  comment: e.comment,
  hasReceipt: !!e.receipt_path, // rule EXPENSE_NO_DOC: the page marks the ones without it
  createdBy: e.creator?.full_name ?? null,
  createdAt: e.created_at,
});

// The first and the last day of a 'YYYY-MM' month.
const monthRange = (month) => {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
};

// Reads the form. Returns { fields } or { problem }.
const readFields = (body, { partial }) => {
  const fields = {};
  if (!partial || body.category !== undefined) {
    if (!CATEGORIES.includes(body.category)) return { problem: 'Invalid expense category' };
    fields.category = body.category;
  }
  if (!partial || body.amount !== undefined) {
    if (!Number.isInteger(body.amount) || body.amount <= 0 || body.amount > 1000000000000) {
      return { problem: 'Amount must be a positive whole number' };
    }
    fields.amount = body.amount;
  }
  if (!partial || body.date !== undefined) {
    if (!isDate(body.date)) return { problem: 'Invalid date' };
    // Money that is not spent yet belongs to the payment plan. A mistyped year would also hide the expense from the profit.
    if (body.date > tashkentNow().date) return { problem: 'This day has not come yet' };
    fields.expense_date = body.date;
  }
  if (body.comment !== undefined) {
    fields.comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 300) || null : null;
  }
  return { fields };
};

// Filters: ?month=2026-11  ?category=rent
const listExpenses = async (req, res) => {
  const { month, category } = req.query;
  if (month !== undefined && !MONTH_PATTERN.test(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  if (category !== undefined && !CATEGORIES.includes(category)) return res.status(400).json({ message: 'Invalid expense category' });

  let query = supabase.from('expenses').select(COLUMNS)
    .order('expense_date', { ascending: false }).order('created_at', { ascending: false }).limit(500);
  if (month) {
    const { from, to } = monthRange(month);
    query = query.gte('expense_date', from).lte('expense_date', to);
  }
  if (category) query = query.eq('category', category);

  const { data, error } = await query;
  if (error) return handleDbError(error, res);
  const expenses = data.map(toClient);
  res.json({ expenses, total: expenses.reduce((sum, e) => sum + e.amount, 0) });
};

const createExpense = async (req, res) => {
  const body = { ...req.body, date: req.body.date ?? tashkentNow().date };
  const { fields, problem } = readFields(body, { partial: false });
  if (problem) return res.status(400).json({ message: problem });

  const { data, error } = await supabase
    .from('expenses').insert({ ...fields, created_by: req.user.id }).select(COLUMNS).single();
  if (error) return handleDbError(error, res);

  await logAction(req.user.id, 'expense.create', 'expense', data.id, { category: fields.category, amount: fields.amount, date: fields.expense_date });
  await tellSpike(data.id, req.user.id);
  res.status(201).json({ expense: toClient(data) });
};

const updateExpense = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  const { fields, problem } = readFields(req.body, { partial: true });
  if (problem) return res.status(400).json({ message: problem });
  if (!Object.keys(fields).length) return res.status(400).json({ message: 'Nothing to update' });

  const { data: before } = await supabase.from('expenses').select('category, amount, expense_date').eq('id', id).maybeSingle();
  if (!before) return res.status(404).json({ message: 'Expense not found' });

  const { data, error } = await supabase.from('expenses').update(fields).eq('id', id).select(COLUMNS).maybeSingle();
  if (error) return handleDbError(error, res);
  if (!data) return res.status(404).json({ message: 'Expense not found' });

  await logAction(req.user.id, 'expense.update', 'expense', id, {
    before: { category: before.category, amount: Number(before.amount), date: before.expense_date },
    after: fields,
  });
  await tellSpike(id, req.user.id);
  res.json({ expense: toClient(data) });
};

const deleteExpense = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });

  const { data, error } = await supabase.from('expenses').delete().eq('id', id).select('category, amount, expense_date').maybeSingle();
  // A paid purchase request or planned payment points to this expense (the code depends on the version of Postgres).
  if (['23001', '23503'].includes(error?.code)) return res.status(409).json({ message: 'This expense belongs to a purchase request or the payment plan' });
  if (error) return handleDbError(error, res);
  if (!data) return res.status(404).json({ message: 'Expense not found' });

  await logAction(req.user.id, 'expense.delete', 'expense', id, { category: data.category, amount: Number(data.amount), date: data.expense_date });
  res.json({ message: 'Expense deleted' });
};

// The browser sends the raw file. A new receipt replaces the old one, but the old file stays in the bucket
// and its path stays in the audit log, so nobody can hide a receipt.
const uploadReceipt = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  const type = Buffer.isBuffer(req.body) && FILE_TYPES.find((t) => t.test(req.body));
  if (!type) return res.status(400).json({ message: 'The receipt must be a photo or a PDF' });

  const { data: before, error: readError } = await supabase.from('expenses').select('receipt_path').eq('id', id).maybeSingle();
  if (readError) return handleDbError(readError, res);
  if (!before) return res.status(404).json({ message: 'Expense not found' });

  const path = `${crypto.randomUUID()}.${type.ext}`;
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, req.body, { contentType: type.mime, upsert: false });
  if (uploadError) return handleDbError(uploadError, res);

  const { data, error } = await supabase.from('expenses').update({ receipt_path: path }).eq('id', id).select(COLUMNS).maybeSingle();
  if (error) return handleDbError(error, res);
  if (!data) return res.status(404).json({ message: 'Expense not found' });

  await logAction(req.user.id, 'expense.receipt', 'expense', id, { path }, { oldValue: before.receipt_path, newValue: path });
  return res.json({ expense: toClient(data) });
};

// A link to the receipt that works for one minute. The bucket itself is private.
const getReceiptLink = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  const { data: expense, error: readError } = await supabase.from('expenses').select('receipt_path').eq('id', id).maybeSingle();
  if (readError) return handleDbError(readError, res);
  if (!expense) return res.status(404).json({ message: 'Expense not found' });
  if (!expense.receipt_path) return res.status(404).json({ message: 'This expense has no receipt' });

  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(expense.receipt_path, SIGNED_URL_SECONDS);
  if (error) return handleDbError(error, res);
  return res.json({ url: data.signedUrl, expiresIn: SIGNED_URL_SECONDS });
};

module.exports = { CATEGORIES, listExpenses, createExpense, updateExpense, deleteExpense, uploadReceipt, getReceiptLink };
