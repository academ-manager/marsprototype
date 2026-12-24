// The sales department: Head of Sales -> Head of Call -> call operators, and Winback.
//   Marketing gives leads to the Head of Sales (he only sees how many came), the Head of Call shares them
//   out to the operators, an operator calls and moves the lead through the statuses (with the required
//   fields), a sold lead gets a branch and a visit time and the Admin is told: that is where Sales ends.
//   Every answered call is handed in to the call agent (services/callReview.js). A call not handed in on
//   time gets a fine of the amount the Head of Sales set. Leads not reached or not sold go to Winback.
const bcrypt = require('bcryptjs');
const supabase = require('../config/supabase');
const db = require('../databaseService');
const { handleDbError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { logAction } = require('../utils/audit');
const { notify, notifyAdmins } = require('../utils/notify');
const { reviewCall } = require('../services/callReview');

const LEAD_COLUMNS = 'id, full_name, phone, source, course, note, status, operator_id, attempts, branch, visit_at, lost_reason, left_reason, left_at, sent_to_auditor_at, created_at, updated_at, operator:users!sales_leads_operator_id_fkey(full_name)';
const TEAM_ROLES = ['HeadOfCall', 'CallOperator', 'Winback'];
const MANAGERS = ['HeadOfSales', 'HeadOfCall'];
const STATUSES = ['new', 'assigned', 'not_reached', 'contact', 'sold', 'not_sold', 'winback'];
const MAX_FINE = 100000000;

const toLead = (l) => ({
  id: l.id,
  fullName: l.full_name,
  phone: l.phone,
  source: l.source,
  course: l.course,
  note: l.note,
  status: l.status,
  operator: l.operator_id ? { id: l.operator_id, name: l.operator?.full_name ?? null } : null,
  attempts: l.attempts,
  branch: l.branch,
  visitAt: l.visit_at,
  lostReason: l.lost_reason,
  leftReason: l.left_reason,
  leftAt: l.left_at,
  sentToAuditorAt: l.sent_to_auditor_at,
  createdAt: l.created_at,
  updatedAt: l.updated_at,
});

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const cleanPhone = (value) => String(value ?? '').replace(/[\s()-]/g, '');

const getSettings = async () => {
  const { data, error } = await supabase.from('sales_settings').select('*').eq('id', 1).maybeSingle();
  if (error) throw error;
  return data ?? { fine_amount: 0, retry_limit: 1, hand_in_hours: 48, branches: [] };
};

const toSettings = (s) => ({ fineAmount: s.fine_amount, retryLimit: s.retry_limit, handInHours: s.hand_in_hours, branches: s.branches ?? [] });

const addEvent = (leadId, actorId, fromStatus, toStatus, details = {}) =>
  supabase.from('sales_lead_events').insert({ lead_id: leadId, actor_id: actorId, from_status: fromStatus, to_status: toStatus, details });

const activeUsers = async (role) => {
  const { data, error } = await supabase.from('users').select('id, full_name').eq('role', role).eq('status', 'active');
  if (error) throw error;
  return data ?? [];
};

const tellRole = async (role, type, data, link) => {
  const people = await activeUsers(role);
  await Promise.all(people.map((p) => notify(p.id, type, data, { link })));
};

// --- Fines: a call not handed in on time ------------------------------------------------

// Safe to call often: a call is fined once (sales_fines.call_id is unique, sales_calls.fined is set).
// While the fine amount is 0 nobody is fined.
const fineLateCalls = async () => {
  const settings = await getSettings();
  if (!settings.fine_amount) return { fined: 0 };
  const { data: late, error } = await supabase.from('sales_calls')
    .select('id, operator_id, lead_id, due_at').is('handed_in_at', null).eq('fined', false).lt('due_at', new Date().toISOString()).limit(200);
  if (error) throw error;
  let fined = 0;
  for (const call of late ?? []) {
    const { error: fineError } = await supabase.from('sales_fines')
      .upsert({ call_id: call.id, user_id: call.operator_id, amount: settings.fine_amount }, { onConflict: 'call_id', ignoreDuplicates: true });
    if (fineError) { console.error('Sales fine error:', fineError.message); continue; }
    await supabase.from('sales_calls').update({ fined: true }).eq('id', call.id);
    await notify(call.operator_id, 'sales.fined', { amount: settings.fine_amount }, { link: '/sales/calls', dedupeKey: `sales-fine-${call.id}` });
    await tellRole('Owner', 'sales.finedOwner', { amount: settings.fine_amount }, '/owner/sales');
    fined += 1;
  }
  return { fined };
};

// --- Leads ------------------------------------------------------------------------------

// GET /api/sales/leads?status=&mine=1  An operator sees only their own leads, Winback only the winback ones.
const listLeads = async (req, res) => {
  const { status } = req.query;
  if (status && !STATUSES.includes(status)) return res.status(400).json({ message: 'Invalid filter' });
  let query = supabase.from('sales_leads').select(LEAD_COLUMNS).order('updated_at', { ascending: false }).limit(500);
  if (req.user.role === 'CallOperator') query = query.eq('operator_id', req.user.id);
  // Winback: the leads waiting in Winback and the ones it called back itself.
  if (req.user.role === 'Winback') query = query.or(`status.eq.winback,operator_id.eq.${req.user.id}`);
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) return handleDbError(error, res);
  res.json({ leads: data.map(toLead) });
};

// POST /api/sales/leads  { leads: [{ fullName, phone, source, course, note }] }  (Marketing -> Head of Sales)
// One lead or many at once. A phone that already has an open lead is skipped (no doubles).
const addLeads = async (req, res) => {
  const list = Array.isArray(req.body.leads) ? req.body.leads : [req.body];
  if (list.length === 0 || list.length > 500) return res.status(400).json({ message: 'Give from 1 to 500 leads' });

  const rows = [];
  for (const item of list) {
    const fullName = text(item.fullName, 120);
    const phone = cleanPhone(item.phone);
    if (fullName.length < 2) return res.status(400).json({ message: 'Every lead needs a name' });
    if (!/^\+?[0-9]{9,15}$/.test(phone)) return res.status(400).json({ message: 'Invalid phone number' });
    rows.push({
      full_name: fullName, phone, source: text(item.source, 60) || 'marketing',
      course: text(item.course, 120) || null, note: text(item.note, 1000) || null, created_by: req.user.id,
    });
  }

  const phones = [...new Set(rows.map((r) => r.phone))];
  const { data: open, error: openError } = await supabase.from('sales_leads')
    .select('phone').in('phone', phones).in('status', ['new', 'assigned', 'not_reached', 'contact']);
  if (openError) return handleDbError(openError, res);
  const taken = new Set((open ?? []).map((l) => l.phone));
  const seen = new Set();
  const fresh = rows.filter((r) => !taken.has(r.phone) && !seen.has(r.phone) && seen.add(r.phone));

  if (fresh.length === 0) return res.status(200).json({ added: 0, skipped: rows.length });
  const { data, error } = await supabase.from('sales_leads').insert(fresh).select('id');
  if (error) return handleDbError(error, res);
  await Promise.all(data.map((l) => addEvent(l.id, req.user.id, null, 'new', { source: 'marketing' })));
  await logAction(req.user.id, 'sales.leads_add', 'sales_lead', null, { count: data.length });
  // The Head of Call shares them out.
  await tellRole('HeadOfCall', 'sales.newLeads', { count: data.length }, '/sales/leads');
  res.status(201).json({ added: data.length, skipped: rows.length - data.length });
};

// POST /api/sales/leads/distribute  { operatorIds? }  The Head of Call shares out every new lead:
// the operator with the fewest open leads gets the next one.
const distribute = async (req, res) => {
  const operators = await activeUsers('CallOperator').catch(() => null);
  if (!operators) return res.status(500).json({ message: 'Database error' });
  const chosen = Array.isArray(req.body.operatorIds) && req.body.operatorIds.length
    ? operators.filter((o) => req.body.operatorIds.includes(o.id)) : operators;
  if (chosen.length === 0) return res.status(400).json({ message: 'There are no call operators yet' });

  const { data: fresh, error } = await supabase.from('sales_leads').select('id').eq('status', 'new').order('created_at').limit(500);
  if (error) return handleDbError(error, res);
  if (fresh.length === 0) return res.json({ assigned: 0, perOperator: {} });

  const { data: open } = await supabase.from('sales_leads').select('operator_id')
    .in('operator_id', chosen.map((o) => o.id)).in('status', ['assigned', 'not_reached', 'contact']);
  const load = Object.fromEntries(chosen.map((o) => [o.id, 0]));
  for (const l of open ?? []) load[l.operator_id] += 1;

  const perOperator = {};
  for (const lead of fresh) {
    const [operatorId] = Object.entries(load).sort((a, b) => a[1] - b[1])[0];
    load[operatorId] += 1;
    (perOperator[operatorId] ??= []).push(lead.id);
  }
  for (const [operatorId, ids] of Object.entries(perOperator)) {
    const { error: updateError } = await supabase.from('sales_leads')
      .update({ status: 'assigned', operator_id: operatorId, updated_at: new Date().toISOString() }).in('id', ids).eq('status', 'new');
    if (updateError) return handleDbError(updateError, res);
    await Promise.all(ids.map((id) => addEvent(id, req.user.id, 'new', 'assigned', { operatorId })));
    await notify(operatorId, 'sales.leadsAssigned', { count: ids.length }, { link: '/sales/leads' });
  }
  await logAction(req.user.id, 'sales.distribute', 'sales_lead', null, { count: fresh.length });
  res.json({ assigned: fresh.length, perOperator: Object.fromEntries(Object.entries(perOperator).map(([k, v]) => [k, v.length])) });
};

// POST /api/sales/leads/:id/assign  { operatorId }  The Head of Call gives one lead to one operator.
const assignLead = async (req, res) => {
  const { id } = req.params;
  const { operatorId } = req.body;
  if (!isUuid(id) || !isUuid(operatorId)) return res.status(400).json({ message: 'Choose an operator' });
  const { data: operator } = await supabase.from('users').select('id').eq('id', operatorId).eq('role', 'CallOperator').eq('status', 'active').maybeSingle();
  if (!operator) return res.status(404).json({ message: 'Operator not found' });
  const { data: lead } = await supabase.from('sales_leads').select('status').eq('id', id).maybeSingle();
  if (!lead) return res.status(404).json({ message: 'Lead not found' });
  if (!['new', 'assigned', 'not_reached'].includes(lead.status)) return res.status(409).json({ message: 'This lead cannot be moved now' });

  const { error } = await supabase.from('sales_leads')
    .update({ status: 'assigned', operator_id: operatorId, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return handleDbError(error, res);
  await addEvent(id, req.user.id, lead.status, 'assigned', { operatorId });
  await notify(operatorId, 'sales.leadsAssigned', { count: 1 }, { link: '/sales/leads' });
  res.json({ message: 'Done' });
};

// Which status may follow which, and who may do it.
const NEXT = {
  assigned: ['not_reached', 'contact'],
  not_reached: ['not_reached', 'contact', 'winback'],
  contact: ['sold', 'not_sold'],
  not_sold: ['winback'],
  winback: ['contact'],
};

// POST /api/sales/leads/:id/status  { status, branch, visitAt, lostReason, leftReason, leftAt }
// The required fields: sold -> branch + visit time; not_sold -> reason; winback (by Winback) -> why and when the client left.
const setStatus = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid lead' });
  if (!STATUSES.includes(status)) return res.status(400).json({ message: 'Invalid status' });

  const { data: lead, error: leadError } = await supabase.from('sales_leads').select('*').eq('id', id).maybeSingle();
  if (leadError) return handleDbError(leadError, res);
  if (!lead) return res.status(404).json({ message: 'Lead not found' });

  const role = req.user.role;
  if (role === 'CallOperator' && lead.operator_id !== req.user.id) return res.status(403).json({ message: 'This is not your lead' });
  if (role === 'Winback' && lead.status !== 'winback' && lead.operator_id !== req.user.id) return res.status(403).json({ message: 'This is not your lead' });
  if (!(NEXT[lead.status] ?? []).includes(status)) return res.status(409).json({ message: 'This status cannot come next' });

  const settings = await getSettings();
  const now = new Date().toISOString();
  const updates = { status, updated_at: now };
  const details = {};

  if (status === 'not_reached') {
    updates.attempts = lead.attempts + 1;
    // The first call + the repeat calls; after them the lead goes to Winback by itself.
    if (updates.attempts > settings.retry_limit) { updates.status = 'winback'; details.auto = 'retries'; }
  }
  if (status === 'contact') updates.attempts = lead.attempts + 1;
  // Winback called the client back: from now on the lead is Winback's own.
  if (lead.status === 'winback' && status === 'contact') updates.operator_id = req.user.id;
  if (status === 'sold') {
    const branch = text(req.body.branch, 120);
    const visitAt = new Date(req.body.visitAt);
    if (!branch) return res.status(400).json({ message: 'Choose a branch' });
    if (settings.branches.length && !settings.branches.includes(branch)) return res.status(400).json({ message: 'Choose a branch' });
    if (Number.isNaN(visitAt.getTime()) || visitAt.getTime() < Date.now() - 60 * 60 * 1000) return res.status(400).json({ message: 'Choose the visit time' });
    updates.branch = branch;
    updates.visit_at = visitAt.toISOString();
  }
  if (status === 'not_sold') {
    const reason = text(req.body.lostReason, 500);
    if (reason.length < 3) return res.status(400).json({ message: 'Write why the client said no' });
    updates.lost_reason = reason;
  }
  if (status === 'winback' && req.body.leftReason !== undefined) updates.left_reason = text(req.body.leftReason, 1000) || null;

  const { data: saved, error } = await supabase.from('sales_leads').update(updates).eq('id', id).eq('status', lead.status).select(LEAD_COLUMNS).maybeSingle();
  if (error) return handleDbError(error, res);
  if (!saved) return res.status(409).json({ message: 'The lead was changed by someone else. Open it again.' });
  await addEvent(id, req.user.id, lead.status, saved.status, details);

  // An answered call must be handed in to the call agent.
  if (status === 'contact') {
    const due = new Date(Date.now() + settings.hand_in_hours * 60 * 60 * 1000).toISOString();
    await supabase.from('sales_calls').insert({ lead_id: id, operator_id: req.user.id, due_at: due });
  }
  // Sold: the end of Sales. The Admin gets the client: who, which branch, what time.
  if (saved.status === 'sold') {
    const time = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(saved.visit_at));
    await notifyAdmins('sales.visit', { name: saved.full_name, branch: saved.branch, time }, { link: '/admin' });
  }
  if (saved.status === 'winback') await tellRole('Winback', 'sales.toWinback', { count: 1 }, '/sales/winback');

  await logAction(req.user.id, 'sales.status', 'sales_lead', id, { from: lead.status, to: saved.status });
  res.json({ lead: toLead(saved) });
};

// POST /api/sales/leads/:id/winback  { leftReason, leftAt }  Winback writes why and when the client left,
// and the dates go to the auditor, who checks them (cameras, the teacher, the admin).
const sendToAuditor = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid lead' });
  const leftReason = text(req.body.leftReason, 1000);
  const leftAt = req.body.leftAt ? new Date(req.body.leftAt) : null;
  if (leftReason.length < 3) return res.status(400).json({ message: 'Write why the client left' });
  if (!leftAt || Number.isNaN(leftAt.getTime())) return res.status(400).json({ message: 'Write when the client left' });

  const { data: lead } = await supabase.from('sales_leads').select('status, full_name').eq('id', id).maybeSingle();
  if (!lead) return res.status(404).json({ message: 'Lead not found' });
  if (lead.status !== 'winback') return res.status(409).json({ message: 'This lead cannot be moved now' });

  const { error } = await supabase.from('sales_leads').update({
    left_reason: leftReason, left_at: leftAt.toISOString().slice(0, 10), sent_to_auditor_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', id);
  if (error) return handleDbError(error, res);
  await addEvent(id, req.user.id, 'winback', 'winback', { sentToAuditor: true });
  await tellRole('Auditor', 'sales.auditorCheck', { date: leftAt.toISOString().slice(0, 10) }, '/owner/violations');
  await logAction(req.user.id, 'sales.to_auditor', 'sales_lead', id);
  res.json({ message: 'Done' });
};

// GET /api/sales/leads/:id/events  The story of one lead.
const leadEvents = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid lead' });
  if (req.user.role === 'CallOperator') {
    const { data: lead } = await supabase.from('sales_leads').select('operator_id').eq('id', id).maybeSingle();
    if (!lead || lead.operator_id !== req.user.id) return res.status(403).json({ message: 'This is not your lead' });
  }
  const { data, error } = await supabase.from('sales_lead_events')
    .select('id, from_status, to_status, details, created_at, actor:users!sales_lead_events_actor_id_fkey(full_name)')
    .eq('lead_id', id).order('created_at');
  if (error) return handleDbError(error, res);
  res.json({ events: data.map((e) => ({ id: e.id, from: e.from_status, to: e.to_status, details: e.details, at: e.created_at, by: e.actor?.full_name ?? null })) });
};

// --- Calls: handed in to the call agent ---------------------------------------------------

const CALL_COLUMNS = 'id, lead_id, operator_id, called_at, due_at, handed_in_at, review, fined, lead:sales_leads(full_name), operator:users!sales_calls_operator_id_fkey(full_name)';
const toCall = (c) => ({
  id: c.id, leadId: c.lead_id, leadName: c.lead?.full_name ?? null,
  operator: { id: c.operator_id, name: c.operator?.full_name ?? null },
  calledAt: c.called_at, dueAt: c.due_at, handedInAt: c.handed_in_at, review: c.review, fined: c.fined,
});

// GET /api/sales/calls  An operator sees their own calls; the managers see all.
const listCalls = async (req, res) => {
  await fineLateCalls().catch((e) => console.error('Sales fines:', e.message));
  let query = supabase.from('sales_calls').select(CALL_COLUMNS).order('called_at', { ascending: false }).limit(300);
  if (req.user.role === 'CallOperator') query = query.eq('operator_id', req.user.id);
  const { data, error } = await query;
  if (error) return handleDbError(error, res);
  res.json({ calls: data.map(toCall) });
};

// POST /api/sales/calls/:id/hand-in  { transcript }  The operator hands in a call; the call agent reviews it at once.
const handInCall = async (req, res) => {
  const { id } = req.params;
  const transcript = text(req.body.transcript, 20000);
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid call' });
  if (transcript.length < 20) return res.status(400).json({ message: 'Paste the text of the call (at least 20 characters)' });

  const { data: call } = await supabase.from('sales_calls').select('operator_id, handed_in_at').eq('id', id).maybeSingle();
  if (!call) return res.status(404).json({ message: 'Call not found' });
  if (call.operator_id !== req.user.id) return res.status(403).json({ message: 'This is not your call' });
  if (call.handed_in_at) return res.status(409).json({ message: 'This call was already handed in' });

  const review = reviewCall(transcript);
  const { data, error } = await supabase.from('sales_calls')
    .update({ transcript, handed_in_at: new Date().toISOString(), review }).eq('id', id).select(CALL_COLUMNS).single();
  if (error) return handleDbError(error, res);
  if (review.mistakes.some((m) => m.code === 'rude' || m.code === 'falsePromise')) {
    await tellRole('HeadOfCall', 'sales.badCall', { name: data.operator?.full_name ?? '' }, '/sales/calls');
  }
  res.json({ call: toCall(data) });
};

// POST /api/sales/review  { transcript }  Try the call agent on any text (no saving).
const tryReview = (req, res) => {
  const transcript = text(req.body.transcript, 20000);
  if (transcript.length < 20) return res.status(400).json({ message: 'Paste the text of the call (at least 20 characters)' });
  res.json({ review: reviewCall(transcript) });
};

// --- Fines ---------------------------------------------------------------------------------

const listFines = async (req, res) => {
  let query = supabase.from('sales_fines')
    .select('id, call_id, user_id, amount, status, comment, issued_at, closed_at, user:users!sales_fines_user_id_fkey(full_name)')
    .order('issued_at', { ascending: false }).limit(300);
  if (req.user.role === 'CallOperator') query = query.eq('user_id', req.user.id);
  const { data, error } = await query;
  if (error) return handleDbError(error, res);
  res.json({ fines: data.map((f) => ({ id: f.id, callId: f.call_id, person: { id: f.user_id, name: f.user?.full_name ?? null }, amount: f.amount, status: f.status, comment: f.comment, issuedAt: f.issued_at, closedAt: f.closed_at })) });
};

// POST /api/sales/fines/:id/cancel  { comment }  The Head of Sales or the CEO cancels a fine, with a reason.
const cancelFine = async (req, res) => {
  const { id } = req.params;
  const comment = text(req.body.comment, 500);
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid fine' });
  if (comment.length < 3) return res.status(400).json({ message: 'Write the reason (3 to 500 characters)' });
  const { data, error } = await supabase.from('sales_fines')
    .update({ status: 'cancelled', comment, closed_at: new Date().toISOString(), closed_by: req.user.id })
    .eq('id', id).eq('status', 'issued').select('id').maybeSingle();
  if (error) return handleDbError(error, res);
  if (!data) return res.status(404).json({ message: 'Fine not found' });
  await logAction(req.user.id, 'sales.fine_cancel', 'sales_fine', id, { comment });
  res.json({ message: 'Done' });
};

// --- Settings -------------------------------------------------------------------------------

const readSettings = async (req, res) => {
  try {
    res.json({ settings: toSettings(await getSettings()) });
  } catch (error) {
    handleDbError(error, res);
  }
};

// PUT /api/sales/settings  { fineAmount, retryLimit, handInHours, branches }  Head of Sales only.
const updateSettings = async (req, res) => {
  const { fineAmount, retryLimit, handInHours } = req.body;
  const branches = Array.isArray(req.body.branches) ? [...new Set(req.body.branches.map((b) => text(b, 120)).filter(Boolean))].slice(0, 50) : [];
  if (!Number.isInteger(fineAmount) || fineAmount < 0 || fineAmount > MAX_FINE) return res.status(400).json({ message: 'Invalid fine amount' });
  if (![1, 2].includes(retryLimit)) return res.status(400).json({ message: 'Repeat calls: 1 or 2' });
  if (!Number.isInteger(handInHours) || handInHours < 1 || handInHours > 168) return res.status(400).json({ message: 'Hours to hand in a call: 1 to 168' });

  const before = await getSettings().catch(() => null);
  const { data, error } = await supabase.from('sales_settings').upsert({
    id: 1, fine_amount: fineAmount, retry_limit: retryLimit, hand_in_hours: handInHours, branches, updated_by: req.user.id, updated_at: new Date().toISOString(),
  }).select('*').single();
  if (error) return handleDbError(error, res);
  await logAction(req.user.id, 'sales.settings', 'sales_settings', null, null, { oldValue: before && toSettings(before), newValue: toSettings(data) });
  res.json({ settings: toSettings(data) });
};

// --- Team: the Head of Sales makes the accounts of the Head of Call, the operators and Winback ---

const ACCOUNT_COLUMNS = 'id, username, full_name, email, role, status, created_at';
const toAccount = (u) => ({ id: u.id, username: u.username, fullName: u.full_name, email: u.email, role: u.role, status: u.status, createdAt: u.created_at });

const listTeam = async (req, res) => {
  const roles = req.user.role === 'HeadOfSales' ? TEAM_ROLES : ['CallOperator'];
  const { data, error } = await supabase.from('users').select(ACCOUNT_COLUMNS).in('role', roles).order('created_at', { ascending: false });
  if (error) return handleDbError(error, res);
  res.json({ accounts: data.map(toAccount) });
};

const createTeamAccount = async (req, res) => {
  const { username, email, fullName, password, role } = req.body;
  if (!TEAM_ROLES.includes(role)) return res.status(400).json({ message: 'Invalid role' });
  if (!/^[a-zA-Z0-9._-]{3,30}$/.test(username || '')) return res.status(400).json({ message: 'Username: 3-30 chars (letters, digits . _ -)' });
  if (!/^\S+@\S+\.\S+$/.test((email || '').trim())) return res.status(400).json({ message: 'Invalid email' });
  if (!fullName || !fullName.trim()) return res.status(400).json({ message: 'Full name is required' });
  if (!password || password.length < 12) return res.status(400).json({ message: 'Password must be at least 12 characters' });

  const { data, error } = await supabase.from('users').insert({
    username, email: email.trim().toLowerCase(), full_name: fullName.trim(), role, status: 'active',
    password_hash: await bcrypt.hash(password, 12), email_verified: false,
  }).select(ACCOUNT_COLUMNS).single();
  if (error) {
    if (error.code === '23505') return res.status(409).json({ message: 'Username already exists' });
    return handleDbError(error, res);
  }
  await logAction(req.user.id, 'user.create', 'user', data.id, { role });
  res.status(201).json({ account: toAccount(data) });
};

const updateTeamAccount = async (req, res) => {
  const { id } = req.params;
  const { status, password } = req.body;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid user' });
  if (status !== undefined && !['active', 'blocked'].includes(status)) return res.status(400).json({ message: 'Invalid status' });
  if (password !== undefined && (typeof password !== 'string' || password.length < 12)) return res.status(400).json({ message: 'Password must be at least 12 characters' });
  if (status === undefined && password === undefined) return res.status(400).json({ message: 'Nothing to update' });

  const { data: before } = await supabase.from('users').select('status').eq('id', id).in('role', TEAM_ROLES).maybeSingle();
  if (!before) return res.status(404).json({ message: 'User not found' });
  const updates = {};
  if (status !== undefined) updates.status = status;
  if (password !== undefined) updates.password_hash = await bcrypt.hash(password, 12);
  const { data, error } = await supabase.from('users').update(updates).eq('id', id).select(ACCOUNT_COLUMNS).single();
  if (error) return handleDbError(error, res);
  if (status !== undefined && status !== before.status) await logAction(req.user.id, 'user.status_change', 'user', id, { from: before.status, to: status });
  if (password !== undefined) await logAction(req.user.id, 'user.password_change', 'user', id);
  if (status === 'blocked' || password !== undefined) {
    await supabase.from('sessions').delete().eq('user_id', id);
    db.clearSessionCache();
  }
  res.json({ account: toAccount(data) });
};

// --- Overview and the report to the CEO ------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

// The numbers of a period: the funnel, the operators, the reasons of the refusals, the call reviews, the fines.
// The Head of Call sends this as the brief to the Head of Sales; the Head of Sales sends it to the CEO.
const buildReport = async (days) => {
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const [leadsRes, callsRes, finesRes] = await Promise.all([
    supabase.from('sales_leads').select('id, status, operator_id, lost_reason, created_at, operator:users!sales_leads_operator_id_fkey(full_name)').gte('created_at', since).limit(5000),
    supabase.from('sales_calls').select('operator_id, handed_in_at, due_at, review').gte('called_at', since).limit(5000),
    supabase.from('sales_fines').select('amount, status').gte('issued_at', since).limit(5000),
  ]);
  for (const r of [leadsRes, callsRes, finesRes]) if (r.error) throw r.error;
  const leads = leadsRes.data;
  const calls = callsRes.data;

  const funnel = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const l of leads) funnel[l.status] += 1;
  const total = leads.length;
  const reached = funnel.contact + funnel.sold + funnel.not_sold;
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

  const operators = {};
  for (const l of leads) {
    if (!l.operator_id) continue;
    const o = (operators[l.operator_id] ??= { id: l.operator_id, name: l.operator?.full_name ?? null, leads: 0, sold: 0, notSold: 0, notReached: 0, calls: 0, handedIn: 0, late: 0, scoreSum: 0, scored: 0 });
    o.leads += 1;
    if (l.status === 'sold') o.sold += 1;
    if (l.status === 'not_sold') o.notSold += 1;
    if (l.status === 'not_reached') o.notReached += 1;
  }
  for (const c of calls) {
    const o = operators[c.operator_id];
    if (!o) continue;
    o.calls += 1;
    if (c.handed_in_at) o.handedIn += 1;
    else if (new Date(c.due_at) < new Date()) o.late += 1;
    if (c.review?.average) { o.scoreSum += c.review.average; o.scored += 1; }
  }

  const reasons = {};
  for (const l of leads) if (l.lost_reason) reasons[l.lost_reason] = (reasons[l.lost_reason] ?? 0) + 1;
  const mistakes = {};
  for (const c of calls) for (const m of c.review?.mistakes ?? []) mistakes[m.code] = (mistakes[m.code] ?? 0) + 1;
  const fines = finesRes.data.filter((f) => f.status === 'issued');

  return {
    days,
    total,
    funnel,
    conversion: { reached: pct(reached, total), sold: pct(funnel.sold, total), soldOfReached: pct(funnel.sold, reached) },
    operators: Object.values(operators).map(({ scoreSum, scored, ...o }) => ({ ...o, score: scored ? Math.round((scoreSum / scored) * 10) / 10 : null }))
      .sort((a, b) => b.sold - a.sold),
    lostReasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([reason, count]) => ({ reason, count })),
    mistakes: Object.entries(mistakes).sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, count })),
    calls: { total: calls.length, handedIn: calls.filter((c) => c.handed_in_at).length },
    fines: { count: fines.length, sum: fines.reduce((s, f) => s + f.amount, 0) },
  };
};

// GET /api/sales/report?days=1|7|30
const report = async (req, res) => {
  const days = Number(req.query.days ?? 1);
  if (![1, 7, 30].includes(days)) return res.status(400).json({ message: 'Invalid period' });
  try {
    await fineLateCalls().catch((e) => console.error('Sales fines:', e.message));
    res.json({ report: await buildReport(days) });
  } catch (error) {
    handleDbError(error, res);
  }
};

// POST /api/sales/report/send  { days }  The Head of Call sends the brief to the Head of Sales,
// the Head of Sales sends the report to the CEO (a notification with the main numbers).
const sendReport = async (req, res) => {
  const days = Number(req.body.days ?? 1);
  if (![1, 7, 30].includes(days)) return res.status(400).json({ message: 'Invalid period' });
  try {
    const r = await buildReport(days);
    const data = { days, total: r.total, sold: r.funnel.sold, notSold: r.funnel.not_sold, notReached: r.funnel.not_reached, winback: r.funnel.winback, conversion: r.conversion.sold };
    const to = req.user.role === 'HeadOfCall' ? 'HeadOfSales' : 'Owner';
    await tellRole(to, to === 'Owner' ? 'sales.reportCeo' : 'sales.briefHos', data, to === 'Owner' ? '/owner/sales' : '/sales/report');
    await logAction(req.user.id, 'sales.report_send', 'sales_report', null, { days, to });
    res.json({ message: 'Done', sentTo: to });
  } catch (error) {
    handleDbError(error, res);
  }
};

module.exports = {
  MANAGERS, fineLateCalls,
  listLeads, addLeads, distribute, assignLead, setStatus, sendToAuditor, leadEvents,
  listCalls, handInCall, tryReview, listFines, cancelFine,
  readSettings, updateSettings, listTeam, createTeamAccount, updateTeamAccount, report, sendReport,
};
