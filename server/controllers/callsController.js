// The call agent of the sales department.
//   An operator uploads the recording of every answered call. The recording waits in a queue; the transcription
//   computer (routes/callWorkerRoutes.js, docs/call-agent.md) returns the text with the speakers, and the call agent
//   (services/callReview.js) reviews it at once. Forbidden words and calls not handed in on time become cases.
//   Only the auditor decides about a case. A fine needs three things: the auditor approved this version of the list,
//   the auditor confirmed the case, and the amount is set.
const crypto = require('crypto');
const supabase = require('../config/supabase');
const { handleDbError } = require('../utils/apiErrors');
const { isUuid } = require('../utils/validate');
const { logAction } = require('../utils/audit');
const { notify } = require('../utils/notify');
const { tellRole } = require('../utils/tellRole');
const { reviewCall } = require('../services/callReview');
const { DEFAULT_RULES, cleanRules } = require('../services/callRules');

const BUCKET = 'sales-calls';
const SIGNED_URL_SECONDS = 600; // long enough to listen to one call
const LEASE_MINUTES = 30; // a computer that went silent gives the recording back
const MAX_ATTEMPTS = 3;
const OPEN = ['pending', 'disputed'];
const OWN_ONLY = ['CallOperator', 'Winback'];

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

// Recordings: the type is checked by the first bytes of the file, not by its name.
const ascii = (buffer, from, to) => buffer.subarray(from, to).toString('latin1');
const detectAudio = (b) => {
  if (!b || b.length < 1000) return null;
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') return { ext: 'wav', mime: 'audio/wav' };
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return { ext: 'mp3', mime: 'audio/mpeg' };
  if (ascii(b, 0, 4) === 'OggS') return { ext: 'ogg', mime: 'audio/ogg' };
  if (ascii(b, 4, 8) === 'ftyp') return { ext: 'm4a', mime: 'audio/mp4' };
  if (ascii(b, 0, 5) === '#!AMR') return { ext: 'amr', mime: 'audio/amr' };
  if (b.readUInt32BE(0) === 0x1a45dfa3) return { ext: 'webm', mime: 'audio/webm' };
  return null;
};

// --- The rules of a call -----------------------------------------------------------------

// The last version. Before anybody saved one: the draft from data/callRules.json, version 0, not approved.
const currentRules = async () => {
  const { data, error } = await supabase.from('sales_call_rules')
    .select('version, rules, created_at, approved_at, approver:users!sales_call_rules_approved_by_fkey(full_name)')
    .order('version', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return { version: 0, rules: DEFAULT_RULES, approvedAt: null, approvedBy: null };
  return { version: data.version, rules: data.rules, approvedAt: data.approved_at, approvedBy: data.approver?.full_name ?? null };
};

// GET /api/sales/rules
const readRules = async (req, res) => {
  try {
    res.json(await currentRules());
  } catch (error) {
    handleDbError(error, res);
  }
};

// PUT /api/sales/rules  { rules }  The Head of Sales changes the list: a new version, to be approved again.
const saveRules = async (req, res) => {
  const rules = cleanRules(req.body.rules);
  if (!rules) return res.status(400).json({ message: 'Check the words, the phrases and the amounts' });
  const { data, error } = await supabase.from('sales_call_rules').insert({ rules, created_by: req.user.id }).select('version').single();
  if (error) return handleDbError(error, res);
  await logAction(req.user.id, 'sales.rules_change', 'sales_call_rules', null, { version: data.version });
  await tellRole('Auditor', 'sales.rulesToApprove', { version: data.version }, '/owner/call-rules');
  res.json(await currentRules());
};

// POST /api/sales/rules/approve  { version }  The auditor approves exactly the version on the screen.
const approveRules = async (req, res) => {
  try {
    const now = await currentRules();
    if (req.body.version !== now.version) return res.status(409).json({ message: 'The list was changed. Read it again' });
    const approval = { approved_by: req.user.id, approved_at: new Date().toISOString() };
    const { error } = now.version === 0
      ? await supabase.from('sales_call_rules').insert({ rules: now.rules, ...approval })
      : await supabase.from('sales_call_rules').update(approval).eq('version', now.version);
    if (error) return handleDbError(error, res);
    const saved = await currentRules();
    await logAction(req.user.id, 'sales.rules_approve', 'sales_call_rules', null, { version: saved.version });
    await tellRole('HeadOfSales', 'sales.rulesApproved', { version: saved.version }, '/sales/rules');
    res.json(saved);
  } catch (error) {
    handleDbError(error, res);
  }
};

// --- Calls -------------------------------------------------------------------------------

const CALL_COLUMNS = 'id, lead_id, operator_id, called_at, due_at, handed_in_at, audio_status, audio_error, review, operator_reply, late_reported, lead:sales_leads(full_name), operator:users!sales_calls_operator_id_fkey(full_name)';
const toCall = (c) => ({
  id: c.id, leadId: c.lead_id, leadName: c.lead?.full_name ?? null,
  operator: { id: c.operator_id, name: c.operator?.full_name ?? null },
  calledAt: c.called_at, dueAt: c.due_at, handedInAt: c.handed_in_at, audioStatus: c.audio_status, audioError: c.audio_error,
  review: c.review, reply: c.operator_reply, lateReported: c.late_reported,
});

// A call not handed in on time becomes a case for the auditor. Safe to call often: one case per call.
const reportLateCalls = async () => {
  const { data: late, error } = await supabase.from('sales_calls')
    .select('id, operator_id').is('handed_in_at', null).eq('late_reported', false).lt('due_at', new Date().toISOString()).limit(200);
  if (error) throw error;
  let reported = 0;
  for (const call of late ?? []) {
    const { error: caseError } = await supabase.from('sales_violations')
      .upsert({ call_id: call.id, operator_id: call.operator_id, category: 'late', speaker: 'operator', status: 'pending' }, { onConflict: 'call_id,category,word,at_second', ignoreDuplicates: true });
    if (caseError) { console.error('Late call error:', caseError.message); continue; }
    await supabase.from('sales_calls').update({ late_reported: true }).eq('id', call.id);
    await notify(call.operator_id, 'sales.lateCall', {}, { link: '/sales/calls', dedupeKey: `sales-late-${call.id}` });
    reported += 1;
  }
  if (reported) await tellRole('Auditor', 'sales.newCases', { count: reported }, '/owner/calls');
  return { reported };
};

// GET /api/sales/calls  An operator and Winback see their own calls; the managers see all.
const listCalls = async (req, res) => {
  await reportLateCalls().catch((e) => console.error('Late calls:', e.message));
  let query = supabase.from('sales_calls').select(CALL_COLUMNS).order('called_at', { ascending: false }).limit(300);
  if (OWN_ONLY.includes(req.user.role)) query = query.eq('operator_id', req.user.id);
  const { data, error } = await query;
  if (error) return handleDbError(error, res);
  res.json({ calls: data.map(toCall) });
};

// POST /api/sales/calls/:id/recording  (form: recording, language)  The operator hands in the recording.
const uploadRecording = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid call' });
  const type = detectAudio(req.file?.buffer);
  if (!type) return res.status(400).json({ message: 'The recording must be mp3, wav, m4a, ogg, amr or webm' });
  const language = req.body.language === 'ru' ? 'ru' : 'uz';

  const { data: call } = await supabase.from('sales_calls').select('operator_id, audio_status, audio_path, handed_in_at').eq('id', id).maybeSingle();
  if (!call) return res.status(404).json({ message: 'Call not found' });
  if (call.operator_id !== req.user.id) return res.status(403).json({ message: 'This is not your call' });
  if (!['none', 'failed'].includes(call.audio_status)) return res.status(409).json({ message: 'This call was already handed in' });

  const hash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  const { data: same } = await supabase.from('sales_calls').select('id').eq('audio_hash', hash).neq('id', id).limit(1).maybeSingle();
  if (same) return res.status(409).json({ message: 'This recording was handed in for another call' });

  const path = `${id}/${crypto.randomUUID()}.${type.ext}`;
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, req.file.buffer, { contentType: type.mime, upsert: false });
  if (uploadError) return handleDbError(uploadError, res);

  // The status is part of the condition: a double click hands the call in once.
  const { data, error } = await supabase.from('sales_calls').update({
    audio_path: path, audio_hash: hash, audio_status: 'queued', audio_error: null, audio_attempts: 0, language, handed_in_at: call.handed_in_at ?? new Date().toISOString(),
  }).eq('id', id).in('audio_status', ['none', 'failed']).select(CALL_COLUMNS).maybeSingle();
  if (error || !data) {
    await supabase.storage.from(BUCKET).remove([path]);
    return error ? handleDbError(error, res) : res.status(409).json({ message: 'This call was already handed in' });
  }
  if (call.audio_path) await supabase.storage.from(BUCKET).remove([call.audio_path]);
  await logAction(req.user.id, 'sales.recording', 'sales_call', id);
  res.status(201).json({ call: toCall(data) });
};

// GET /api/sales/calls/:id/record  The text by speakers and a link to listen to (it works for ten minutes).
const readRecord = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid call' });
  const { data: call, error } = await supabase.from('sales_calls').select('operator_id, audio_path, segments').eq('id', id).maybeSingle();
  if (error) return handleDbError(error, res);
  if (!call) return res.status(404).json({ message: 'Call not found' });
  if (OWN_ONLY.includes(req.user.role) && call.operator_id !== req.user.id) return res.status(403).json({ message: 'This is not your call' });
  let audioUrl = null;
  if (call.audio_path) {
    const { data, error: linkError } = await supabase.storage.from(BUCKET).createSignedUrl(call.audio_path, SIGNED_URL_SECONDS);
    if (linkError) return handleDbError(linkError, res);
    audioUrl = data.signedUrl;
    await logAction(req.user.id, 'sales.listen', 'sales_call', id);
  }
  res.json({ segments: call.segments ?? [], audioUrl });
};

// POST /api/sales/calls/:id/reply  { agree, comment }  The operator answers the call agent.
// Not agreed: the open cases of this call go to the auditor with the operator's words.
const replyToReview = async (req, res) => {
  const { id } = req.params;
  const agree = req.body.agree === true;
  const comment = text(req.body.comment, 500);
  if (!isUuid(id)) return res.status(400).json({ message: 'Invalid call' });
  if (!agree && comment.length < 3) return res.status(400).json({ message: 'Write the reason (3 to 500 characters)' });
  const { data: call } = await supabase.from('sales_calls').select('operator_id, review, late_reported, operator:users!sales_calls_operator_id_fkey(full_name)').eq('id', id).maybeSingle();
  if (!call) return res.status(404).json({ message: 'Call not found' });
  if (call.operator_id !== req.user.id) return res.status(403).json({ message: 'This is not your call' });
  if (!call.review && !call.late_reported) return res.status(409).json({ message: 'There is no review yet' });

  if (!agree) {
    const { data: disputed, error } = await supabase.from('sales_violations')
      .update({ status: 'disputed', dispute: comment }).eq('call_id', id).in('status', OPEN).select('id');
    if (error) return handleDbError(error, res);
    if (!disputed.length) return res.status(409).json({ message: 'There are no open cases in this call' });
    const data = { name: call.operator?.full_name ?? '' };
    await Promise.all([tellRole('Auditor', 'sales.dispute', data, '/owner/calls'), tellRole('HeadOfCall', 'sales.dispute', data, '/sales/calls')]);
  }
  const { error } = await supabase.from('sales_calls').update({ operator_reply: agree ? 'agree' : 'dispute', operator_replied_at: new Date().toISOString() }).eq('id', id);
  if (error) return handleDbError(error, res);
  res.json({ message: 'Done' });
};

// POST /api/sales/review  { transcript }  Try the call agent on any text (no saving).
const tryReview = async (req, res) => {
  const transcript = text(req.body.transcript, 20000);
  if (transcript.length < 20) return res.status(400).json({ message: 'Paste the text of the call (at least 20 characters)' });
  try {
    const { violations: _, ...review } = reviewCall(transcript, { rules: (await currentRules()).rules });
    res.json({ review });
  } catch (error) {
    handleDbError(error, res);
  }
};

// --- The transcription computer (routes/callWorkerRoutes.js) -------------------------------

// POST /api/call-worker/next  Gives the oldest recording of the queue, to one computer only.
const nextRecording = async (req, res) => {
  const lost = new Date(Date.now() - LEASE_MINUTES * 60 * 1000).toISOString();
  const { data: waiting, error } = await supabase.from('sales_calls').select('id, audio_status, audio_attempts, audio_taken_at, audio_path, language')
    .or(`audio_status.eq.queued,and(audio_status.eq.working,audio_taken_at.lt.${lost})`).order('handed_in_at').limit(5);
  if (error) return handleDbError(error, res);
  for (const call of waiting) {
    if (call.audio_attempts >= MAX_ATTEMPTS) {
      await supabase.from('sales_calls').update({ audio_status: 'failed', audio_error: 'transcription' }).eq('id', call.id).eq('audio_attempts', call.audio_attempts);
      continue;
    }
    // The number of attempts is part of the condition: two computers never take the same recording.
    const { data: taken } = await supabase.from('sales_calls')
      .update({ audio_status: 'working', audio_attempts: call.audio_attempts + 1, audio_taken_at: new Date().toISOString() })
      .eq('id', call.id).eq('audio_attempts', call.audio_attempts).in('audio_status', ['queued', 'working']).select('id').maybeSingle();
    if (!taken) continue;
    const { data: settings } = await supabase.from('sales_settings').select('operator_channel').eq('id', 1).maybeSingle();
    return res.json({ job: { id: call.id, attempt: call.audio_attempts + 1, language: call.language, operatorChannel: settings?.operator_channel ?? 'left', ext: call.audio_path.split('.').pop() } });
  }
  res.json({ job: null });
};

// GET /api/call-worker/:id/audio  The file itself.
const recordingFile = async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ message: 'Invalid call' });
  const { data: call } = await supabase.from('sales_calls').select('audio_path').eq('id', req.params.id).eq('audio_status', 'working').maybeSingle();
  if (!call) return res.status(404).json({ message: 'Call not found' });
  const { data, error } = await supabase.storage.from(BUCKET).download(call.audio_path);
  if (error) return handleDbError(error, res);
  res.type('application/octet-stream').send(Buffer.from(await data.arrayBuffer()));
};

const cleanSegments = (list) => (Array.isArray(list) ? list.slice(0, 5000) : [])
  .map((s) => ({ start: Number(s?.start), end: Number(s?.end), speaker: ['operator', 'client'].includes(s?.speaker) ? s.speaker : 'unknown', text: text(s?.text, 2000) }))
  .filter((s) => s.text && Number.isFinite(s.start) && Number.isFinite(s.end));

// POST /api/call-worker/:id/result  { attempt, segments, check, quality } or { attempt, error }
const saveTranscription = async (req, res) => {
  const { id } = req.params;
  const { attempt } = req.body;
  if (!isUuid(id) || !Number.isInteger(attempt)) return res.status(400).json({ message: 'Invalid call' });
  // Only the computer that holds the recording now may answer.
  const held = (query) => query.eq('id', id).eq('audio_status', 'working').eq('audio_attempts', attempt);
  const { data: call } = await held(supabase.from('sales_calls').select('operator_id, handed_in_at, operator:users!sales_calls_operator_id_fkey(full_name)')).maybeSingle();
  if (!call) return res.status(409).json({ message: 'This recording is not in work' });

  const segments = cleanSegments(req.body.segments);
  if (req.body.error || !segments.length) {
    const silent = !req.body.error; // nothing was said: trying again does not help
    const failed = silent || attempt >= MAX_ATTEMPTS;
    if (req.body.error) console.error('Transcription error:', text(req.body.error, 300));
    const { error } = await held(supabase.from('sales_calls').update({ audio_status: failed ? 'failed' : 'queued', audio_error: silent ? 'silent' : 'transcription' }));
    if (error) return handleDbError(error, res);
    if (failed) await notify(call.operator_id, 'sales.recordingFailed', {}, { link: '/sales/calls' });
    return res.json({ status: failed ? 'failed' : 'queued' });
  }

  try {
    const quality = Number(req.body.quality);
    const { rules } = await currentRules();
    const { data: previous } = await supabase.from('sales_calls').select('review').eq('operator_id', call.operator_id).neq('id', id)
      .not('review', 'is', null).lt('handed_in_at', call.handed_in_at).order('handed_in_at', { ascending: false }).limit(1).maybeSingle();
    const { violations, ...review } = reviewCall(
      { segments, check: Array.isArray(req.body.check) ? cleanSegments(req.body.check) : null, quality: Number.isFinite(quality) ? quality : undefined },
      { rules, operatorName: call.operator?.full_name ?? '', previous: previous?.review },
    );
    // The cases first: if this fails, the recording stays in work and comes back to the queue.
    if (violations.length) {
      const rows = violations.map((v) => ({
        call_id: id, operator_id: call.operator_id, category: v.category, word: v.word, quote: v.quote, at_second: v.at, speaker: v.speaker,
        confirmed_twice: v.confirmedTwice, status: v.action === 'fine' ? 'pending' : 'advice',
      }));
      const unique = [...new Map(rows.map((r) => [`${r.category}|${r.word}|${r.at_second}`, r])).values()];
      const { error } = await supabase.from('sales_violations').upsert(unique, { onConflict: 'call_id,category,word,at_second', ignoreDuplicates: true });
      if (error) throw error;
    }
    const { data: saved, error } = await held(supabase.from('sales_calls').update({
      audio_status: 'done', audio_error: null, segments, transcript: segments.map((s) => s.text).join(' ').slice(0, 20000), review,
    })).select('id').maybeSingle();
    if (error) throw error;
    if (!saved) return res.status(409).json({ message: 'This recording is not in work' });

    await notify(call.operator_id, 'sales.reviewed', { score: review.average }, { link: '/sales/calls', dedupeKey: `sales-review-${id}` });
    const cases = violations.filter((v) => v.action === 'fine').length;
    if (cases) await tellRole('Auditor', 'sales.newCases', { count: cases }, '/owner/calls');
    if (review.mistakes.some((m) => ['rude', 'falsePromise'].includes(m.code))) await tellRole('HeadOfCall', 'sales.badCall', { name: call.operator?.full_name ?? '' }, '/sales/calls');
    res.json({ status: 'done', average: review.average, cases });
  } catch (error) {
    handleDbError(error, res);
  }
};

// --- Cases: the auditor decides -------------------------------------------------------------

// GET /api/sales/violations?state=open|closed
const listViolations = async (req, res) => {
  const open = req.query.state !== 'closed';
  await reportLateCalls().catch((e) => console.error('Late calls:', e.message));
  const { data, error } = await supabase.from('sales_violations')
    .select('id, call_id, category, word, quote, at_second, speaker, confirmed_twice, status, dispute, comment, decided_at, created_at, operator:users!sales_violations_operator_id_fkey(full_name), decider:users!sales_violations_decided_by_fkey(full_name), call:sales_calls(called_at, handed_in_at, audio_path)')
    .in('status', open ? OPEN : ['fined', 'confirmed', 'rejected']).order(open ? 'created_at' : 'decided_at', { ascending: open }).limit(300);
  if (error) return handleDbError(error, res);
  try {
    const { rules, version, approvedAt } = await currentRules();
    const amountOf = (category) => (category === 'late' ? rules.late.amount : rules.categories.find((c) => c.id === category)?.amount) ?? null;
    res.json({
      rules: { version, approved: !!approvedAt },
      violations: data.map((v) => ({
        id: v.id, callId: v.call_id, operatorName: v.operator?.full_name ?? null, category: v.category, word: v.word, quote: v.quote, at: Number(v.at_second),
        speaker: v.speaker, confirmedTwice: v.confirmed_twice, status: v.status, dispute: v.dispute, comment: v.comment, decidedAt: v.decided_at, decidedBy: v.decider?.full_name ?? null,
        calledAt: v.call?.called_at, handedInAt: v.call?.handed_in_at, hasRecording: !!v.call?.audio_path, amount: amountOf(v.category),
      })),
    });
  } catch (e) {
    handleDbError(e, res);
  }
};

// POST /api/sales/violations/:id/decide  { confirm, comment }  The auditor only.
const decideViolation = async (req, res) => {
  const { id } = req.params;
  const comment = text(req.body.comment, 500) || null;
  if (!isUuid(id) || typeof req.body.confirm !== 'boolean') return res.status(400).json({ message: 'Invalid case' });
  try {
    const { rules, approvedAt } = await currentRules();
    if (!approvedAt) return res.status(409).json({ message: 'Approve the list of words first' });
    const { data: before } = await supabase.from('sales_violations').select('call_id, operator_id, category, word, status').eq('id', id).maybeSingle();
    if (!before) return res.status(404).json({ message: 'Case not found' });
    if (!OPEN.includes(before.status)) return res.status(409).json({ message: 'This case is already decided' });

    const amount = (before.category === 'late' ? rules.late.amount : rules.categories.find((c) => c.id === before.category)?.amount) ?? null;
    let status = 'rejected';
    if (req.body.confirm) status = amount ? 'fined' : 'confirmed';
    const { data: decided, error } = await supabase.from('sales_violations')
      .update({ status, comment, decided_by: req.user.id, decided_at: new Date().toISOString() }).eq('id', id).in('status', OPEN).select('id').maybeSingle();
    if (error) return handleDbError(error, res);
    if (!decided) return res.status(409).json({ message: 'This case is already decided' });
    if (status === 'fined') {
      const { error: fineError } = await supabase.from('sales_fines').insert({ violation_id: id, call_id: before.call_id, user_id: before.operator_id, amount });
      if (fineError) { // no fine was written, so the case stays open
        await supabase.from('sales_violations').update({ status: before.status, comment: null, decided_by: null, decided_at: null }).eq('id', id);
        return handleDbError(fineError, res);
      }
      await tellRole('Owner', 'sales.finedOwner', { amount }, '/owner/sales');
    }
    await logAction(req.user.id, 'sales.case_decide', 'sales_violation', id, { status, amount: status === 'fined' ? amount : null, comment });
    await notify(before.operator_id, `sales.case_${status}`, status === 'fined' ? { amount } : {}, { link: '/sales/calls' });
    res.json({ status });
  } catch (error) {
    handleDbError(error, res);
  }
};

module.exports = {
  readRules, saveRules, approveRules, reportLateCalls, listCalls, uploadRecording, readRecord, replyToReview, tryReview,
  nextRecording, recordingFile, saveTranscription, listViolations, decideViolation,
};
