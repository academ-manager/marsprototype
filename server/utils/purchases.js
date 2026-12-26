// Purchase requests and the budget. Pure functions: they check and count, the CEO decides, a person pays.

// The same thing asked for again within this many days may be a mistake.
const REPEAT_DAYS = 30;

const total = (rows) => rows.reduce((sum, row) => sum + row.amount, 0);

// One row per category: limit - spent - reserved = left. Reserved = approved, but not paid yet.
// left is null when no limit is set: "no limit" is not the same as "no money".
const budgetRows = (categories, { budgets, expenses, requests }) => categories.map((category) => {
  const limit = budgets.find((b) => b.category === category)?.amount ?? null;
  const spent = total(expenses.filter((e) => e.category === category));
  const reserved = total(requests.filter((r) => r.category === category && r.status === 'approved'));
  return { category, limit, spent, reserved, left: limit === null ? null : limit - spent - reserved };
});

const isComplete = (request) => !!request.reason && request.hasDocument;

const stepOf = (request) => {
  if (request.status === 'new') return isComplete(request) ? 'decide' : 'fill';
  if (request.status === 'approved') return 'pay';
  if (request.status === 'rejected') return 'rejected';
  return request.receipt === request.amount && request.expenseAmount === request.receipt ? 'closed' : 'audit';
};

const sameThing = (a, b) => a.category === b.category && a.item.trim().toLowerCase() === b.item.trim().toLowerCase();

// Adds to every request its step and what the CEO should know. budget: rows of the current month.
const checkRequests = (requests, budget) => {
  const old = [...requests].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return requests.map((request) => {
    const issues = [];
    if (request.status === 'new') {
      if (!request.reason) issues.push({ kind: 'no_reason' });
      if (!request.hasDocument) issues.push({ kind: 'no_document' });
      const left = budget.find((b) => b.category === request.category)?.left ?? null;
      if (left === null) issues.push({ kind: 'no_limit' });
      else if (request.amount > left) issues.push({ kind: 'over_budget', amount: request.amount - left });
      const earlier = old.slice(0, old.indexOf(request)).findLast((r) => r.status !== 'rejected' && sameThing(r, request)
        && Date.parse(request.createdAt) - Date.parse(r.createdAt) <= REPEAT_DAYS * 86400000);
      if (earlier) issues.push({ kind: 'repeated', date: earlier.date });
    }
    if (request.status === 'paid') {
      if (request.receipt !== request.amount) issues.push({ kind: 'receipt_differs', amount: request.receipt });
      if (request.expenseAmount !== request.receipt) issues.push({ kind: 'expense_changed', amount: request.expenseAmount });
    }
    return { ...request, step: stepOf(request), issues };
  });
};

module.exports = { REPEAT_DAYS, budgetRows, isComplete, stepOf, checkRequests };
