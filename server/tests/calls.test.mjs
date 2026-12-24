// The way of a recording: the operator hands it in -> the transcription computer -> the review -> the auditor decides.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import 'dotenv/config';

const hasDatabase = !!(process.env.TEST_SUPABASE_URL && process.env.TEST_SUPABASE_SECRET_KEY);
const SECRET = 'test-worker-secret';

describe.skipIf(!hasDatabase)('recordings of calls', () => {
  let h;
  let ctx;
  const lead = {};
  const me = (key) => h.as(ctx.cookies[key]);
  const worker = (method, url, body) => {
    const r = h.as(null)[method](`/api/call-worker${url}`).set('Authorization', `Bearer ${SECRET}`);
    return body ? r.send(body) : r;
  };
  const wav = () => Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'), crypto.randomBytes(3000)]);
  const newCall = async (hours = 48, operator = 'operator') => {
    const { data, error } = await h.supabase.from('sales_calls')
      .insert({ lead_id: lead.id, operator_id: ctx.users[operator].id, due_at: h.minutesFromNow(hours * 60) }).select('id').single();
    if (error) throw error;
    return data.id;
  };
  const upload = (id, file = wav(), key = 'operator', name = 'call.wav') => me(key).post(`/api/sales/calls/${id}/recording`).field('language', 'uz').attach('recording', file, name);
  const takeJob = async (id) => { // the queue may hold recordings of other tests
    for (;;) {
      const { body } = await worker('post', '/next', {});
      if (!body.job || body.job.id === id) return body.job;
    }
  };
  const seg = (speaker, text, start = 0) => ({ speaker, text, start, end: start + 5 });
  const reviewed = async (segments, extra = {}) => {
    const id = await newCall();
    await upload(id);
    const job = await takeJob(id);
    const res = await worker('post', `/${id}/result`, { attempt: job.attempt, segments, quality: 0.9, ...extra });
    expect(res.status).toBe(200);
    return id;
  };
  const casesOf = async (id, state = 'open') => (await me('auditor').get(`/api/sales/violations?state=${state}`)).body.violations.filter((v) => v.callId === id);
  const saveRules = async (amount) => {
    const { body } = await me('sales').get('/api/sales/rules');
    const rules = { ...body.rules, categories: body.rules.categories.map((c) => (c.id === 'falsePromise' ? { ...c, amount } : c)) };
    return me('sales').put('/api/sales/rules').send({ rules });
  };
  const approve = async () => me('auditor').post('/api/sales/rules/approve').send({ version: (await me('auditor').get('/api/sales/rules')).body.version });

  beforeAll(async () => {
    process.env.CALL_WORKER_SECRET = SECRET;
    h = await import('./helpers.mjs');
    ctx = await h.setup();
    const { data, error } = await h.supabase.from('sales_leads').insert({ full_name: 'ZZ Test Client', phone: '+998900000099', status: 'contact', operator_id: ctx.users.operator.id }).select('id').single();
    if (error) throw error;
    lead.id = data.id;
  });
  afterAll(async () => {
    if (lead.id) await h.supabase.from('sales_leads').delete().eq('id', lead.id);
    await h?.teardown();
  });

  it('only the operator of the call hands in the recording, once, and only audio', async () => {
    const id = await newCall();
    expect((await upload(id, wav(), 'headcall')).status).toBe(403);
    expect((await upload(id, wav(), 'winback')).status).toBe(403);
    expect((await upload(id, Buffer.alloc(3000, 'a'))).status).toBe(400);
    expect((await upload(id, Buffer.alloc(4 * 1024 * 1024 + 1))).status).toBe(413);
    const file = wav();
    const ok = await upload(id, file);
    expect(ok.status).toBe(201);
    expect(ok.body.call.audioStatus).toBe('queued');
    expect((await upload(id)).status).toBe(409);
    expect((await upload(await newCall(), file)).body.message).toBe('This recording was handed in for another call');
  });

  it('the queue needs the secret, gives a recording once and takes the answer only from the one who holds it', async () => {
    expect((await h.as(null).post('/api/call-worker/next')).status).toBe(401);
    const id = await newCall();
    const file = wav();
    await upload(id, file);
    const job = await takeJob(id);
    expect(job).toMatchObject({ language: 'uz', operatorChannel: 'left', ext: 'wav', attempt: 1 });
    expect((await worker('post', '/next', {})).body.job).toBeNull();
    const audio = await worker('get', `/${id}/audio`).buffer(true).parse((r, done) => { const c = []; r.on('data', (x) => c.push(x)); r.on('end', () => done(null, Buffer.concat(c))); });
    expect(audio.body.equals(file)).toBe(true);
    expect((await worker('post', `/${id}/result`, { attempt: 2, segments: [seg('operator', 'salom')] })).status).toBe(409);
    expect((await worker('post', `/${id}/result`, { attempt: 1, error: 'broken' })).body.status).toBe('queued');
    expect((await takeJob(id)).attempt).toBe(2);
    expect((await worker('post', `/${id}/result`, { attempt: 2, segments: [] })).body.status).toBe('failed');
    expect((await upload(id)).status).toBe(201); // a failed recording can be handed in again
  });

  it('a big transcription passes; the operator sees the review, the text and the link, others only what they may', async () => {
    const long = Array.from({ length: 2000 }, (_, i) => seg('client', `oddiy gap ${'soz '.repeat(20)}`, i * 6));
    const id = await reviewed([seg('operator', 'biz kafolat beramiz'), ...long], { check: [seg('operator', 'biz kafalat beramiz'), ...long] });
    const call = (await me('operator').get('/api/sales/calls')).body.calls.find((c) => c.id === id);
    expect(call.audioStatus).toBe('done');
    expect(call.review.forbidden[0]).toMatchObject({ category: 'falsePromise', items: [{ word: 'kafolat' }] });
    expect(call.review.violations).toBeUndefined();
    const record = await me('auditor').get(`/api/sales/calls/${id}/record`);
    expect(record.body.segments).toHaveLength(2001);
    expect(record.body.audioUrl).toContain('token=');
    expect((await me('winback').get(`/api/sales/calls/${id}/record`)).status).toBe(403);
    expect((await me('teacher').get(`/api/sales/calls/${id}/record`)).status).toBe(403);
    expect((await me('winback').get('/api/sales/calls')).body.calls.some((c) => c.id === id)).toBe(false);
  });

  it('no fine without an approved list; the amount comes from the list; one decision per case', async () => {
    expect((await saveRules(70000)).status).toBe(200);
    const id = await reviewed([seg('operator', 'biz kafolat beramiz')]);
    const [open] = await casesOf(id);
    expect(open).toMatchObject({ status: 'pending', word: 'kafolat', speaker: 'operator', amount: 70000 });
    const decide = (key, body) => me(key).post(`/api/sales/violations/${open.id}/decide`).send(body);
    expect((await decide('auditor', { confirm: true })).body.message).toBe('Approve the list of words first');
    for (const key of ['sales', 'headcall', 'operator', 'owner']) expect((await decide(key, { confirm: true })).status, key).toBe(403);
    expect((await me('sales').post('/api/sales/rules/approve').send({ version: 1 })).status).toBe(403);
    expect((await me('auditor').post('/api/sales/rules/approve').send({ version: -5 })).status).toBe(409);
    expect((await approve()).body.approvedAt).toBeTruthy();

    expect((await me('operator').post(`/api/sales/calls/${id}/reply`).send({ agree: false, comment: '' })).status).toBe(400);
    expect((await me('operator').post(`/api/sales/calls/${id}/reply`).send({ agree: false, comment: 'men bunday demadim' })).status).toBe(200);
    expect((await casesOf(id))[0]).toMatchObject({ status: 'disputed', dispute: 'men bunday demadim' });

    const both = await Promise.all([decide('auditor', { confirm: true, comment: 'eshitildi' }), decide('auditor', { confirm: true })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const fines = (await me('operator').get('/api/sales/fines')).body.fines.filter((f) => f.callId === id);
    expect(fines).toHaveLength(1);
    expect(fines[0].amount).toBe(70000);
    expect((await me('operator').post(`/api/sales/calls/${id}/reply`).send({ agree: false, comment: 'yana norozi' })).status).toBe(409);
  });

  it('rejected or without an amount: no fine; a changed list must be approved again', async () => {
    await saveRules(null);
    const id = await reviewed([seg('operator', 'biz kafolat beramiz'), seg('operator', 'natija 100 foiz', 20)]);
    const cases = await casesOf(id);
    expect(cases).toHaveLength(2);
    const decide = (i, confirm) => me('auditor').post(`/api/sales/violations/${cases[i].id}/decide`).send({ confirm });
    expect((await decide(0, true)).status).toBe(409);
    await approve();
    expect((await decide(0, true)).body.status).toBe('confirmed');
    expect((await decide(1, false)).body.status).toBe('rejected');
    expect((await me('operator').get('/api/sales/fines')).body.fines.filter((f) => f.callId === id)).toHaveLength(0);
    expect(await casesOf(id, 'closed')).toHaveLength(2);
  });

  it('a call not handed in on time becomes one case, not a fine; it can still be handed in', async () => {
    const id = await newCall(-1);
    await me('operator').get('/api/sales/calls');
    await me('operator').get('/api/sales/calls');
    const cases = await casesOf(id);
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ category: 'late', status: 'pending', amount: null });
    expect((await upload(id)).status).toBe(201);
    expect((await casesOf(id))[0].handedInAt).toBeTruthy();
  });

  it('only the Head of Sales changes the rules and the settings', async () => {
    const { rules } = (await me('operator').get('/api/sales/rules')).body;
    for (const key of ['operator', 'headcall', 'auditor', 'owner']) expect((await me(key).put('/api/sales/rules').send({ rules })).status, key).toBe(403);
    expect((await me('sales').put('/api/sales/rules').send({ rules: { ...rules, categories: [] } })).status).toBe(400);
    const settings = { retryLimit: 1, handInHours: 48, branches: ['Chilonzor'], operatorChannel: 'left' };
    expect((await me('sales').put('/api/sales/settings').send(settings)).body.settings).toEqual(settings);
    expect((await me('sales').get('/api/sales/report?days=1')).status).toBe(200);
  });
});
