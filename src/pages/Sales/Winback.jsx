import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Card, LeadStatus } from './salesUi';
import { StatusForm } from './LeadActions';
import { useSalesRole } from './salesLogic';

// Winback writes why and when the client left; the dates go to the auditor, who checks them.
const ToAuditor = ({ lead, onDone }) => {
  const { t } = useTranslation();
  const [leftReason, setLeftReason] = useState(lead.leftReason ?? '');
  const [leftAt, setLeftAt] = useState(lead.leftAt ?? '');
  const submit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/sales/leads/${lead.id}/winback`, { method: 'POST', body: { leftReason, leftAt } });
      toast.success(t('sales.winback.sent'));
      onDone();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 md:grid-cols-[1fr_180px_auto] md:items-end">
      <div>
        <label htmlFor={`lr-${lead.id}`} className="field-label">{t('sales.field.leftReason')} *</label>
        <input id={`lr-${lead.id}`} className="field" value={leftReason} onChange={(e) => setLeftReason(e.target.value)} minLength="3" required />
      </div>
      <div>
        <label htmlFor={`la-${lead.id}`} className="field-label">{t('sales.field.leftAt')} *</label>
        <input id={`la-${lead.id}`} type="date" className="field" value={leftAt} onChange={(e) => setLeftAt(e.target.value)} required />
      </div>
      <button className="btn-quiet">{t('sales.winback.toAuditor')}</button>
    </form>
  );
};

// The clients who were not reached, said no or left: Winback calls them back.
const Winback = () => {
  const { t, i18n } = useTranslation();
  const role = useSalesRole();
  const leads = useFetch(role === 'Winback' ? '/api/sales/leads' : '/api/sales/leads?status=winback');
  const settings = useFetch('/api/sales/settings');
  const branches = settings.data?.settings?.branches ?? [];
  const rows = leads.data?.leads ?? [];

  return (
    <>
      <PageHeader title={t('sales.winback.title')}>{t('sales.winback.hint')}</PageHeader>
      {leads.loading && !rows.length && <SkeletonText height="6rem" />}
      <div className="space-y-4">
        {rows.map((lead) => (
          <Card key={lead.id + lead.status + lead.updatedAt}>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <div className="font-semibold text-ink">{lead.fullName}</div>
                <div className="text-xs text-ink-faint">{lead.phone}{lead.course ? ` · ${lead.course}` : ''}{lead.lostReason ? ` · ${lead.lostReason}` : ''}</div>
              </div>
              <div className="flex items-center gap-2">
                {lead.sentToAuditorAt && <span className="text-xs text-moss">{t('sales.winback.atAuditor', { date: formatDate(lead.sentToAuditorAt, i18n.language) })}</span>}
                <LeadStatus status={lead.status} />
              </div>
            </div>
            {role === 'Winback' && (
              <div className="space-y-4">
                {lead.status === 'winback' && <ToAuditor lead={lead} onDone={leads.reload} />}
                <StatusForm lead={lead} branches={branches} onDone={leads.reload} />
              </div>
            )}
          </Card>
        ))}
        {!leads.loading && rows.length === 0 && <p className="py-12 text-center text-sm text-ink-soft">{t('sales.winback.empty')}</p>}
      </div>
    </>
  );
};

export default Winback;
