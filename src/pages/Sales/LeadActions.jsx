import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { formatDate } from '../../lib/format';
import { NEXT } from './salesLogic';


// The operator moves the lead to the next status. The required fields:
// sold -> branch and visit time, not sold -> the reason.
export const StatusForm = ({ lead, branches, onDone }) => {
  const { t } = useTranslation();
  const [next, setNext] = useState('');
  const [branch, setBranch] = useState(branches[0] ?? '');
  const [visitAt, setVisitAt] = useState('');
  const [lostReason, setLostReason] = useState('');
  const [saving, setSaving] = useState(false);
  const options = NEXT[lead.status] ?? [];
  if (options.length === 0) return null;

  const ready = next && (next !== 'sold' || (branch && visitAt)) && (next !== 'not_sold' || lostReason.trim().length >= 3);

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const body = { status: next };
      if (next === 'sold') Object.assign(body, { branch, visitAt: new Date(visitAt).toISOString() });
      if (next === 'not_sold') body.lostReason = lostReason;
      await api(`/api/sales/leads/${lead.id}/status`, { method: 'POST', body });
      toast.success(t('settings.saved'));
      onDone();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {options.map((s) => (
          <button type="button" key={s} className={next === s ? 'btn-primary !py-1.5' : 'btn-quiet !py-1.5'} onClick={() => setNext(s)}>
            {t(s === 'not_reached' && lead.status === 'not_reached' ? 'sales.action.repeat' : `sales.action.${s}`)}
          </button>
        ))}
      </div>
      {next === 'sold' && (
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label htmlFor={`b-${lead.id}`} className="field-label">{t('sales.field.branch')} *</label>
            {branches.length ? (
              <select id={`b-${lead.id}`} className="field pr-8" value={branch} onChange={(e) => setBranch(e.target.value)} required>
                {branches.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            ) : <input id={`b-${lead.id}`} className="field" value={branch} onChange={(e) => setBranch(e.target.value)} required />}
          </div>
          <div>
            <label htmlFor={`v-${lead.id}`} className="field-label">{t('sales.field.visitAt')} *</label>
            <input id={`v-${lead.id}`} type="datetime-local" className="field" value={visitAt} onChange={(e) => setVisitAt(e.target.value)} required />
          </div>
        </div>
      )}
      {next === 'not_sold' && (
        <div>
          <label htmlFor={`r-${lead.id}`} className="field-label">{t('sales.field.lostReason')} *</label>
          <input id={`r-${lead.id}`} className="field" value={lostReason} onChange={(e) => setLostReason(e.target.value)} minLength="3" required />
        </div>
      )}
      {next && <button className="btn-primary" disabled={!ready || saving}>{t('sales.action.save')}</button>}
    </form>
  );
};

// The Head of Call gives the lead to an operator.
export const AssignForm = ({ lead, operators, onDone }) => {
  const { t } = useTranslation();
  const [operatorId, setOperatorId] = useState(lead.operator?.id ?? '');
  if (!['new', 'assigned', 'not_reached'].includes(lead.status)) return null;
  const submit = async () => {
    try {
      await api(`/api/sales/leads/${lead.id}/assign`, { method: 'POST', body: { operatorId } });
      toast.success(t('settings.saved'));
      onDone();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label htmlFor={`o-${lead.id}`} className="field-label">{t('sales.field.operator')}</label>
        <select id={`o-${lead.id}`} className="field pr-8" value={operatorId} onChange={(e) => setOperatorId(e.target.value)}>
          <option value="">—</option>
          {operators.map((o) => <option key={o.id} value={o.id}>{o.fullName}</option>)}
        </select>
      </div>
      <button className="btn-quiet" disabled={!operatorId} onClick={submit}>{t('sales.action.assign')}</button>
    </div>
  );
};

// The story of the lead.
export const LeadEvents = ({ leadId }) => {
  const { t, i18n } = useTranslation();
  const events = useFetch(`/api/sales/leads/${leadId}/events`);
  const list = events.data?.events ?? [];
  if (!list.length) return null;
  return (
    <ul className="space-y-1 text-xs text-ink-soft">
      {list.map((e) => (
        <li key={e.id}>
          {formatDate(e.at, i18n.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {e.by ?? '—'}: {e.from ? `${t(`sales.status.${e.from}`)} → ` : ''}{t(`sales.status.${e.to}`)}
        </li>
      ))}
    </ul>
  );
};
