const supabase = require('../config/supabase');
const { handleDbError, sendRpcError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { logAction } = require('../utils/audit');
const { notify, notifyOwners } = require('../utils/notify');
const { addDays } = require('../utils/attendance');
const { tashkentNow } = require('../utils/schedule');
const { applyDateRange } = require('../utils/financeRange');
const { fetchAll } = require('../utils/fetchAll');
const { tellSpike } = require('../utils/expenseWatch');
const { budgetRows, isComplete, checkRequests } = require('../utils/purchases');
const { CATEGORIES } = require('./expenseController');

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_AMOUNT = 9999999999; // what the expenses table can hold
const HISTORY_DAYS = 365; // finished requests older than this are not shown

const COLUMNS = `id, category, item, amount, reason, has_document, status, version, created_by, created_at,
  decided_at, decision_note, auto_approved, receipt_amount, paid_at,
  creator:users!purchase_requests_created_by_fkey(full_name),
  expense:expenses!purchase_requests_expense_id_fkey(amount)`;

// The branch manager sees what is missing in their own request, but nothing about the budget or the expenses.
const MANAGER_ISSUES = ['no_reason', 'no_document', 'repeated', 'receipt_differs'];
const isManager = (req) => req.user.role === 'BranchManager';

const isAmount = (value) => Number.isInteger(value) && value > 0 && value <= MAX_AMOUNT;
const numberOrNull = (value) => (value === null || value === undefined ? null : Number(value));

const toClient = (r) => ({
  id: r.id,
  category: r.category,
  item: r.item,
  amount: Number(r.amount),
  reason: r.reason,
  hasDocument: r.has_document,
  status: r.status,
  version: r.version,
  createdById: r.created_by,
  createdBy: r.creator?.full_name ?? null,
  createdAt: r.created_at,
  date: tashkentNow(new Date(r.created_at)).date,
  note: r.decision_note,
  autoApproved: r.auto_approved === true,
  receipt: numberOrNull(r.receipt_amount),
  expenseAmount: numberOrNull(r.expense?.amount),
});

// Limits and expenses of one month, and the money already promised. An error is thrown.
const loadBudget = async (month) => {
  const range = { from: `${month}-01`, to: addDays(`${addDays(`${month}-01`, 31).slice(0, 7)}-01`, -1) };
  const [budgets, expenses, approved] = await Promise.all([
    supabase.from('expense_budgets').select('category, amount').eq('month', month),
    fetchAll(() => applyDateRange(supabase.from('expenses').select('id, category, amount'), range, 'expense_date').order('id')),
    // An approved request will be paid this month, so it takes money from the current budget only.
    month === tashkentNow().date.slice(0, 7)
      ? fetchAll(() => supabase.from('purchase_requests').select('id, category, amount, status').eq('status', 'approved').order('id'))
      : { data: [] },
  ]);
  const failed = [budgets, expenses, approved].find((r) => r.error);
  if (failed) throw failed.error;
  const numbers = (rows) => rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  return budgetRows(CATEGORIES, { budgets: numbers(budgets.data), expenses: numbers(expenses.data), requests: numbers(approved.data) });
};

// Tells every active CEO that a request waits for a decision.
const tellOwners = (request, actorId) => notifyOwners('purchase.waiting', { item: request.item, amount: Number(request.amount) }, {
  link: '/owner/purchases', about: actorId, key: `purchase.waiting:${request.id}:${request.version}`,
});

// Reads the form. Returns { fields } or { problem }. The reason and the document may come later.
const readFields = ({ category, item, amount, reason, hasDocument }) => {
  if (!CATEGORIES.includes(category)) return { problem: 'Invalid expense category' };
  const name = typeof item === 'string' ? item.trim() : '';
  if (!name || name.length > 100) return { problem: 'Write what to buy, up to 100 characters' };
  if (!isAmount(amount)) return { problem: 'Amount must be a positive whole number' };
  return { fields: {
    category, item: name, amount, reason: typeof reason === 'string' ? reason.trim().slice(0, 300) || null : null, has_document: hasDocument === true,
  } };
};

// Up to this sum a purchase needs no decision of the CEO. 0 = every purchase needs one.
const loadFreeLimit = async () => {
  const { data, error } = await supabase.from('finance_settings').select('amount').eq('key', 'purchase_free_limit').maybeSingle();
  if (error) throw error;
  return Number(data?.amount ?? 0);
};

// All requests with their checks. An error is thrown.
const loadRequests = async () => {
  const today = tashkentNow().date;
  const since = `${addDays(today, -HISTORY_DAYS)}T00:00:00+05:00`;
  const read = (statuses) => supabase.from('purchase_requests').select(COLUMNS).in('status', statuses);
  const [open, finished, budget] = await Promise.all([
    fetchAll(() => read(['new', 'approved']).order('id')),
    fetchAll(() => read(['paid', 'rejected']).gte('created_at', since).order('id')),
    loadBudget(today.slice(0, 7)),
  ]);
  if (open.error || finished.error) throw open.error ?? finished.error;
  const requests = [...open.data, ...finished.data].map(toClient).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return checkRequests(requests, budget);
};

const listPurchases = async (req, res) => {
  try {
    const [requests, freeLimit] = await Promise.all([loadRequests(), loadFreeLimit()]);
    if (!isManager(req)) return res.json({ requests, freeLimit });
    const own = requests.filter((r) => r.createdById === req.user.id);
    return res.json({ requests: own.map((r) => ({
      ...r, expenseAmount: null, issues: r.issues.filter((i) => MANAGER_ISSUES.includes(i.kind)),
    })) });
  } catch (error) {
    return handleDbError(error, res);
  }
};

// A complete request goes on: a small one without any warning is approved by the rule, any other waits for the CEO.
// The budget, a repeated request and a missing limit are warnings, so the rule cannot be used to go around them.
const sendOn = async (request, actorId) => {
  try {
    const freeLimit = await loadFreeLimit();
    if (Number(request.amount) <= freeLimit) {
      const checked = (await loadRequests()).find((r) => r.id === request.id);
      if (checked?.step === 'decide' && checked.version === request.version && !checked.issues.length) {
        const { data, error } = await changeNew(request, { status: 'approved', auto_approved: true, decided_at: new Date().toISOString() });
        if (error) throw error;
        if (data) {
          await logAction(actorId, 'purchase.auto_approved', 'purchase', request.id, { item: request.item, amount: Number(request.amount) });
          return;
        }
      }
    }
  } catch (error) {
    console.error('Small purchase check failed, the CEO decides:', error.message);
  }
  await tellOwners(request, actorId);
};

const createPurchase = async (req, res) => {
  const { fields, problem } = readFields(req.body);
  if (problem) return res.status(400).json({ message: problem });
  const { data, error } = await supabase
    .from('purchase_requests').insert({ ...fields, status: 'new', version: 1, created_by: req.user.id }).select('id, item, amount, version').single();
  if (error) return handleDbError(error, res);

  await logAction(req.user.id, 'purchase.create', 'purchase', data.id, { item: fields.item, amount: fields.amount, category: fields.category });
  if (isComplete({ reason: fields.reason, hasDocument: fields.has_document })) await sendOn(data, req.user.id);
  res.status(201).json({ id: data.id });
};

// Reads a request before a change. Answers the request itself when something is wrong, then returns null.
// Only a new request can be changed, unless the caller allows more steps.
const loadForChange = async (req, res, steps = ['new']) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ message: 'Invalid id' }); return null; }
  const { data, error } = await supabase.from('purchase_requests')
    .select('id, category, item, amount, reason, has_document, status, version, created_by').eq('id', req.params.id).maybeSingle();
  if (error) { handleDbError(error, res); return null; }
  // For the branch manager the requests of others do not exist.
  if (!data || (isManager(req) && data.created_by !== req.user.id)) { res.status(404).json({ message: 'Purchase request not found' }); return null; }
  if (!steps.includes(data.status)) { res.status(409).json({ message: 'This request is already decided' }); return null; }
  // Somebody changed it after this page was opened.
  if (data.version !== req.body.version) { res.status(409).json({ message: 'The request has changed. Reload the page.' }); return null; }
  return data;
};

// Writes only if nobody was faster: the status and the version are checked again by the database.
const changeNew = (request, change, status = 'new') => supabase.from('purchase_requests').update(change)
  .eq('id', request.id).eq('status', status).eq('version', request.version).select('id').maybeSingle();

const updatePurchase = async (req, res) => {
  const { fields, problem } = readFields(req.body);
  if (problem) return res.status(400).json({ message: problem });
  const before = await loadForChange(req, res);
  if (!before) return undefined;

  const version = before.version + 1;
  const { data, error } = await changeNew(before, { ...fields, version });
  if (error) return handleDbError(error, res);
  if (!data) return res.status(409).json({ message: 'The request has changed. Reload the page.' });

  await logAction(req.user.id, 'purchase.update', 'purchase', before.id, { item: fields.item, amount: fields.amount }, {
    oldValue: { category: before.category, item: before.item, amount: Number(before.amount), reason: before.reason, has_document: before.has_document },
    newValue: fields,
  });
  if (isComplete({ reason: fields.reason, hasDocument: fields.has_document })) await sendOn({ ...before, ...fields, version }, req.user.id);
  // Somebody checked the request and something is missing: the one who asked is told.
  else if (before.created_by && before.created_by !== req.user.id && isComplete({ reason: before.reason, hasDocument: before.has_document })) {
    await notify(before.created_by, 'purchase.returned', { item: fields.item, amount: fields.amount }, { about: req.user.id });
  }
  return res.json({ id: before.id });
};

// The CEO says yes or no. A "no" needs a reason. An approved request that is not paid yet can still get a "no":
// otherwise a thing nobody buys any more would take money from the budget for ever.
const decidePurchase = async (req, res) => {
  const { decision, note } = req.body;
  if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ message: 'Choose a decision' });
  const reason = typeof note === 'string' ? note.trim().slice(0, 300) || null : null;
  if (decision === 'rejected' && !reason) return res.status(400).json({ message: 'Write why the request is rejected' });
  const request = await loadForChange(req, res, decision === 'rejected' ? ['new', 'approved'] : ['new']);
  if (!request) return undefined;
  if (!isComplete({ reason: request.reason, hasDocument: request.has_document })) {
    return res.status(409).json({ message: 'The request has no reason or document yet' });
  }

  const { data, error } = await changeNew(request, {
    status: decision, auto_approved: false, decision_note: reason, decided_by: req.user.id, decided_at: new Date().toISOString(),
  }, request.status);
  if (error) return handleDbError(error, res);
  if (!data) return res.status(409).json({ message: 'The request has changed. Reload the page.' });

  const about = { item: request.item, amount: Number(request.amount) };
  await logAction(req.user.id, `purchase.${decision}`, 'purchase', request.id, about, { oldValue: { status: request.status }, reasonComment: reason });
  if (request.created_by) await notify(request.created_by, `purchase.${decision}`, about, { about: req.user.id });
  return res.json({ status: decision });
};

// A person has already paid. Writes the receipt; the database makes the expense in the same step.
const payPurchase = async (req, res) => {
  const { id } = req.params;
  const { receipt } = req.body;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid id' });
  if (!isAmount(receipt)) return res.status(400).json({ message: 'Amount must be a positive whole number' });
  const { data, error } = await supabase.rpc('pay_purchase', { p_id: id, p_receipt: receipt, p_date: tashkentNow().date, p_by: req.user.id });
  if (error) return handleDbError(error, res);
  if (!data.success) return sendRpcError(res, data);

  await logAction(req.user.id, 'purchase.pay', 'purchase', id, { amount: receipt, expenseId: data.expense_id });
  await tellSpike(data.expense_id, req.user.id);
  return res.json({ expenseId: data.expense_id });
};

const readMonth = (value) => (value === undefined ? tashkentNow().date.slice(0, 7) : value);
const isMonth = (value) => typeof value === 'string' && MONTH_PATTERN.test(value);

const getBudget = async (req, res) => {
  const month = readMonth(req.query.month);
  if (!isMonth(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  try {
    res.json({ month, rows: await loadBudget(month) });
  } catch (error) {
    handleDbError(error, res);
  }
};

// The CEO sets the limit of one category for one month.
const setBudget = async (req, res) => {
  const { month, category, amount } = req.body;
  if (!isMonth(month)) return res.status(400).json({ message: 'Month must look like 2026-11' });
  if (!CATEGORIES.includes(category)) return res.status(400).json({ message: 'Invalid expense category' });
  if (!Number.isInteger(amount) || amount < 0 || amount > MAX_AMOUNT) {
    return res.status(400).json({ message: 'The limit must be a whole number, zero or more' });
  }
  const { data: before, error: readError } = await supabase
    .from('expense_budgets').select('amount').eq('month', month).eq('category', category).maybeSingle();
  if (readError) return handleDbError(readError, res);
  const { error } = await supabase.from('expense_budgets')
    .upsert({ month, category, amount, updated_by: req.user.id, updated_at: new Date().toISOString() }, { onConflict: 'month,category' });
  if (error) return handleDbError(error, res);

  await logAction(req.user.id, 'budget.set', 'budget', null, { month, category, amount }, {
    oldValue: before ? { amount: Number(before.amount) } : null, newValue: { amount },
  });
  return res.json({ month, category, amount });
};

// The CEO sets the sum up to which a purchase needs no decision.
const setFreeLimit = async (req, res) => {
  const { amount } = req.body;
  if (!Number.isInteger(amount) || amount < 0 || amount > MAX_AMOUNT) {
    return res.status(400).json({ message: 'The limit must be a whole number, zero or more' });
  }
  let before;
  try { before = await loadFreeLimit(); } catch (error) { return handleDbError(error, res); }
  const { error } = await supabase.from('finance_settings')
    .upsert({ key: 'purchase_free_limit', amount, updated_by: req.user.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) return handleDbError(error, res);
  await logAction(req.user.id, 'purchase.free_limit', 'budget', null, { amount }, { oldValue: { amount: before }, newValue: { amount } });
  return res.json({ amount });
};

module.exports = { loadRequests, setFreeLimit, listPurchases, createPurchase, updatePurchase, decidePurchase, payPurchase, getBudget, setBudget };
