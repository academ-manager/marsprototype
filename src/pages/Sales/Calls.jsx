import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Card, CallRecord, CallReview } from './salesUi';
import { useSalesRole } from './salesLogic';

const when = (value, language) => formatDate(value, language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const MAX_MB = 4; // as on the server

// The operator hands in the recording; the text and the review come when the transcription is ready.
const HandIn = ({ call, onDone }) => {
  const { t, i18n } = useTranslation();
  const [file, setFile] = useState(null);
  const [language, setLanguage] = useState(i18n.language === 'ru' ? 'ru' : 'uz');
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (file.size > MAX_MB * 1024 * 1024) return toast.error(t('sales.calls.tooBig', { mb: MAX_MB }));
    const body = new FormData();
    body.append('language', language);
    body.append('recording', file);
    setSaving(true);
    try {
      await api(`/api/sales/calls/${call.id}/recording`, { method: 'POST', body });
      toast.success(t('sales.calls.handedIn'));
      onDone();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
      <div className="w-full">
        <label htmlFor={`rec-${call.id}`} className="field-label">{t('sales.calls.recording', { mb: MAX_MB })}</label>
        <input id={`rec-${call.id}`} type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.amr,.webm" className="field" onChange={(e) => setFile(e.target.files[0] ?? null)} required />
      </div>
      <div>
        <label htmlFor={`lang-${call.id}`} className="field-label">{t('sales.calls.language')}</label>
        <select id={`lang-${call.id}`} className="field pr-8" value={language} onChange={(e) => setLanguage(e.target.value)}>
          <option value="uz">{t('sales.lang.uz')}</option>
          <option value="ru">{t('sales.lang.ru')}</option>
        </select>
      </div>
      <button className="btn-primary" disabled={saving || !file}>{t('sales.calls.handIn')}</button>
    </form>
  );
};

// The answer of the operator: clear, or not agreed with the reason (then the auditor reads it).
const Reply = ({ call, onDone }) => {
  const { t } = useTranslation();
  const [disputing, setDisputing] = useState(false);
  const [comment, setComment] = useState('');
  const canDispute = call.lateReported || call.review?.forbidden?.some((f) => f.action === 'fine');
  const send = async (agree) => {
    try {
      await api(`/api/sales/calls/${call.id}/reply`, { method: 'POST', body: { agree, comment } });
      toast.success(t(agree ? 'settings.saved' : 'sales.reply.sent'));
      onDone();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };
  if (call.reply) return <p className="text-xs text-ink-soft">{t(`sales.reply.${call.reply}`)}</p>;
  return (
    <div className="space-y-2">
      {canDispute && <p className="text-sm text-ink-soft">{t('sales.reply.atAuditor')}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-quiet" onClick={() => send(true)}>{t('sales.reply.ok')}</button>
        {canDispute && <button type="button" className="btn-quiet" aria-expanded={disputing} onClick={() => setDisputing(!disputing)}>{t('sales.reply.no')}</button>}
      </div>
      {disputing && (
        <div className="flex flex-wrap gap-2">
          <input className="field flex-1" maxLength="500" aria-label={t('sales.reply.reason')} placeholder={t('sales.reply.reason')} value={comment} onChange={(e) => setComment(e.target.value)} />
          <button type="button" className="btn-primary" disabled={comment.trim().length < 3} onClick={() => send(false)}>{t('sales.reply.send')}</button>
        </div>
      )}
    </div>
  );
};

const CallState = ({ call }) => {
  const { t, i18n } = useTranslation();
  const state = (() => {
    if (call.audioStatus === 'done') return ['text-ink-soft', t('sales.calls.reviewed', { score: call.review?.average ?? '—' })];
    if (call.audioStatus === 'failed') return ['text-brick', t('sales.calls.failed')];
    if (call.audioStatus !== 'none') return ['text-ochre', t(`sales.calls.${call.audioStatus}`)];
    if (new Date(call.dueAt) < new Date()) return ['text-brick', t('sales.calls.late')];
    return ['text-ochre', t('sales.calls.dueBy', { time: when(call.dueAt, i18n.language) })];
  })();
  return <span className={`text-xs font-semibold ${state[0]}`}>{state[1]}</span>;
};

const needsRecording = (call) => ['none', 'failed'].includes(call.audioStatus);

const CallCard = ({ call, mine, onChanged }) => {
  const { t, i18n } = useTranslation();
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-semibold text-ink">{call.leadName ?? '—'}</div>
          <div className="text-xs text-ink-faint">{call.operator.name} · {when(call.calledAt, i18n.language)}</div>
        </div>
        <CallState call={call} />
      </div>
      <div className="space-y-4">
        {call.audioStatus === 'failed' && <p className="text-sm text-brick">{t(call.audioError === 'silent' ? 'sales.calls.silent' : 'sales.calls.notRead')}</p>}
        {call.review && <CallReview review={call.review} />}
        {needsRecording(call) && mine && <HandIn call={call} onDone={onChanged} />}
        {call.audioStatus !== 'none' && <CallRecord callId={call.id} />}
        {mine && (call.review || call.lateReported) && <Reply call={call} onDone={onChanged} />}
      </div>
    </Card>
  );
};

// Try the call agent on any text, without saving.
const TryAgent = () => {
  const { t } = useTranslation();
  const [transcript, setTranscript] = useState('');
  const [review, setReview] = useState(null);
  const check = async () => {
    try {
      setReview((await api('/api/sales/review', { method: 'POST', body: { transcript } })).review);
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };
  return (
    <Card title={t('sales.calls.tryTitle')}>
      <textarea className="field h-24 text-sm" aria-label={t('sales.calls.transcript')} placeholder={t('sales.calls.transcriptPlaceholder')} value={transcript} onChange={(e) => setTranscript(e.target.value)} />
      <button className="btn-quiet mt-2" disabled={transcript.trim().length < 20} onClick={check}>{t('sales.calls.check')}</button>
      {review && <div className="mt-4"><CallReview review={review} /></div>}
    </Card>
  );
};

const REFRESH_MS = 10000;

// The recording of every answered call goes to the call agent. Not handed in on time -> the auditor decides.
const Calls = () => {
  const { t } = useTranslation();
  const role = useSalesRole();
  const { data, loading, reload } = useFetch('/api/sales/calls');
  const list = data?.calls ?? [];
  const mine = role === 'CallOperator' || role === 'Winback';
  const open = list.filter(needsRecording);
  const done = list.filter((c) => !needsRecording(c));
  const working = list.some((c) => ['queued', 'working'].includes(c.audioStatus));

  // While a recording is in the queue the page looks for the answer by itself.
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [working, reload]);

  return (
    <>
      <PageHeader title={t('sales.calls.title')}>{t('sales.calls.hint')}</PageHeader>
      {loading && !list.length && <SkeletonText height="6rem" />}
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {open.length > 0 && <h2 className="text-sm font-semibold uppercase tracking-wider text-brick">{t('sales.calls.waiting', { n: open.length })}</h2>}
          {open.map((c) => <CallCard key={c.id} call={c} mine={mine} onChanged={reload} />)}
          {done.map((c) => <CallCard key={c.id} call={c} mine={mine} onChanged={reload} />)}
          {!loading && list.length === 0 && <p className="py-12 text-center text-sm text-ink-soft">{t('sales.calls.empty')}</p>}
        </div>
        <TryAgent />
      </div>
    </>
  );
};

export default Calls;
