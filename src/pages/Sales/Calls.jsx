import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Card, CallReview } from './salesUi';
import { useSalesRole } from './salesLogic';

const when = (value, language) => formatDate(value, language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// The operator hands in the text of the call; the call agent reviews it at once.
const HandIn = ({ call, onDone }) => {
  const { t } = useTranslation();
  const [transcript, setTranscript] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api(`/api/sales/calls/${call.id}/hand-in`, { method: 'POST', body: { transcript } });
      toast.success(t('sales.calls.handedIn'));
      onDone();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <textarea className="field h-32 text-sm" aria-label={t('sales.calls.transcript')} placeholder={t('sales.calls.transcriptPlaceholder')} value={transcript} onChange={(e) => setTranscript(e.target.value)} minLength="20" required />
      <button className="btn-primary" disabled={saving || transcript.trim().length < 20}>{t('sales.calls.handIn')}</button>
    </form>
  );
};

const CallCard = ({ call, mine, onChanged }) => {
  const { t, i18n } = useTranslation();
  const late = !call.handedInAt && new Date(call.dueAt) < new Date();
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-semibold text-ink">{call.leadName ?? '—'}</div>
          <div className="text-xs text-ink-faint">{call.operator.name} · {when(call.calledAt, i18n.language)}</div>
        </div>
        {call.handedInAt
          ? <span className="text-xs font-semibold text-moss">{t('sales.calls.reviewed', { score: call.review?.average ?? '—' })}</span>
          : <span className={`text-xs font-semibold ${late ? 'text-brick' : 'text-ochre'}`}>
              {late ? t(call.fined ? 'sales.calls.fined' : 'sales.calls.late') : t('sales.calls.dueBy', { time: when(call.dueAt, i18n.language) })}
            </span>}
      </div>
      {call.review && <CallReview review={call.review} />}
      {!call.handedInAt && mine && <HandIn call={call} onDone={onChanged} />}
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

// Every answered call is handed in to the call agent. Not handed in on time -> a fine.
const Calls = () => {
  const { t } = useTranslation();
  const role = useSalesRole();
  const calls = useFetch('/api/sales/calls');
  const list = calls.data?.calls ?? [];
  const mine = role === 'CallOperator' || role === 'Winback';
  const open = list.filter((c) => !c.handedInAt);
  const done = list.filter((c) => c.handedInAt);

  return (
    <>
      <PageHeader title={t('sales.calls.title')}>{t('sales.calls.hint')}</PageHeader>
      {calls.loading && !list.length && <SkeletonText height="6rem" />}
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {open.length > 0 && <h2 className="text-sm font-semibold uppercase tracking-wider text-brick">{t('sales.calls.waiting', { n: open.length })}</h2>}
          {open.map((c) => <CallCard key={c.id} call={c} mine={mine} onChanged={calls.reload} />)}
          {done.map((c) => <CallCard key={c.id} call={c} mine={mine} onChanged={calls.reload} />)}
          {!calls.loading && list.length === 0 && <p className="py-12 text-center text-sm text-ink-soft">{t('sales.calls.empty')}</p>}
        </div>
        <TryAgent />
      </div>
    </>
  );
};

export default Calls;
