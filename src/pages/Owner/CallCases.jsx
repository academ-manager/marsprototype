import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';
import { Card, CallRecord } from '../Sales/salesUi';

const RESULT_STYLE = { fined: 'text-brick', confirmed: 'text-ochre', rejected: 'text-ink-soft' };

// What a person must check before the decision: who spoke, did both models hear the word, does the operator agree.
const Doubts = ({ item }) => {
  const { t } = useTranslation();
  if (item.category === 'late') return item.handedInAt ? <p className="text-sm text-ochre">{t('sales.cases.handedInLater')}</p> : null;
  return (
    <ul className="space-y-0.5 text-sm">
      {item.speaker === 'unknown' && <li className="font-semibold text-brick">{t('sales.cases.whoUnknown')}</li>}
      {item.confirmedTwice === true && <li className="text-ink-soft">{t('sales.cases.twice')}</li>}
      {item.confirmedTwice === false && <li className="font-semibold text-ochre">{t('sales.cases.once')}</li>}
    </ul>
  );
};

const Decide = ({ item, approved, onDone }) => {
  const { t, i18n } = useTranslation();
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const decide = async (confirm) => {
    setSaving(true);
    try {
      const { status } = await api(`/api/sales/violations/${item.id}/decide`, { method: 'POST', body: { confirm, comment } });
      toast.success(t(`sales.cases.${status}`));
      onDone();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input className="field flex-1 basis-52" maxLength="500" aria-label={t('sales.cases.comment')} placeholder={t('sales.cases.comment')} value={comment} onChange={(e) => setComment(e.target.value)} />
      <button type="button" className="btn-primary" disabled={saving || !approved} onClick={() => decide(true)}>
        {item.amount ? t('sales.cases.fine', { amount: formatMoney(item.amount, i18n.language, t) }) : t('sales.cases.confirm')}
      </button>
      <button type="button" className="btn-quiet" disabled={saving || !approved} onClick={() => decide(false)}>{t('sales.cases.reject')}</button>
    </div>
  );
};

const Case = ({ item, approved, canDecide, onDone }) => {
  const { t, i18n } = useTranslation();
  const at = `${Math.floor(item.at / 60)}:${String(Math.floor(item.at % 60)).padStart(2, '0')}`;
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-semibold text-ink">{item.operatorName}</div>
          <div className="text-xs text-ink-faint">{formatDate(item.calledAt, i18n.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
        </div>
        {item.decidedAt && <span className={`text-sm font-semibold ${RESULT_STYLE[item.status]}`}>{t(`sales.cases.${item.status}`)} · {item.decidedBy}</span>}
      </div>
      <div className="space-y-3">
        <div>
          <div className="font-semibold text-brick">{t(`sales.category.${item.category}`)}{item.word && `: ${at} «${item.word}»`}</div>
          {item.quote && <blockquote className="mt-1 border-l-2 border-line pl-3 text-ink">{item.quote}</blockquote>}
        </div>
        <Doubts item={item} />
        {item.dispute && <p className="rounded-lg bg-ochre-tint p-3 text-sm text-ink"><b>{t('sales.cases.dispute')}:</b> {item.dispute}</p>}
        {item.comment && <p className="text-sm text-ink-soft">{t('sales.cases.auditorSaid')}: {item.comment}</p>}
        {item.hasRecording && <CallRecord callId={item.callId} />}
        {canDecide && !item.decidedAt && <Decide item={item} approved={approved} onDone={onDone} />}
      </div>
    </Card>
  );
};

// The cases of the call agent. The auditor listens and decides; the CEO only reads.
const CallCases = () => {
  const { t } = useTranslation();
  const canDecide = useSelector((state) => state.auth.user?.role) === 'Auditor';
  const [state, setState] = useState('open');
  const { data, loading, error, reload } = useFetch(`/api/sales/violations?state=${state}`);
  const approved = data?.rules.approved;
  return (
    <>
      <PageHeader title={t('sales.cases.title')}>{t('sales.cases.hint')}</PageHeader>
      {data && !approved && (
        <p className="mb-6 rounded-xl border border-ochre bg-ochre-tint p-4 text-sm text-ink">
          {t('sales.cases.notApproved')} <Link className="font-semibold underline" to="/owner/call-rules">{t('sales.cases.openRules')}</Link>
        </p>
      )}
      <div className="mb-5 flex gap-2">
        {['open', 'closed'].map((s) => <button key={s} type="button" className={s === state ? 'btn-primary' : 'btn-quiet'} aria-pressed={s === state} onClick={() => setState(s)}>{t(`sales.cases.${s}`)}</button>)}
      </div>
      {loading && !data && <SkeletonText height="8rem" />}
      {error && <p className="text-sm text-brick">{errorText(t, error)}</p>}
      <div className="max-w-3xl space-y-4">
        {data?.violations.map((v) => <Case key={v.id} item={v} approved={approved} canDecide={canDecide} onDone={reload} />)}
        {data?.violations.length === 0 && <p className="py-12 text-center text-sm text-ink-soft">{t('sales.cases.empty')}</p>}
      </div>
    </>
  );
};

export default CallCases;
