import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { LeadStatus, Card } from './salesUi';
import { StatusForm, AssignForm, LeadEvents } from './LeadActions';
import { useSalesRole } from './salesLogic';

const FILTERS = ['', 'new', 'assigned', 'not_reached', 'contact', 'sold', 'not_sold', 'winback'];
const EMPTY = { fullName: '', phone: '', course: '', source: '' };

// Lines "Name; phone; course" -> leads.
const parseLines = (value) => value.split('\n').map((line) => line.split(/[;\t]/).map((x) => x.trim())).filter((p) => p[0] && p[1])
  .map(([fullName, phone, course]) => ({ fullName, phone, course }));

// The Head of Sales takes the leads from Marketing: one by one or many lines at once.
const AddLeads = ({ onAdded }) => {
  const { t } = useTranslation();
  const [form, setForm] = useState(EMPTY);
  const [bulk, setBulk] = useState('');
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  const send = async (leads) => {
    try {
      const result = await api('/api/sales/leads', { method: 'POST', body: { leads } });
      toast.success(t('sales.leads.added', { added: result.added, skipped: result.skipped }));
      setForm(EMPTY);
      setBulk('');
      onAdded();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };

  return (
    <Card title={t('sales.leads.fromMarketing')} className="mb-6">
      <form onSubmit={(e) => { e.preventDefault(); send([form]); }} className="grid gap-3 md:grid-cols-5">
        <input className="field" aria-label={t('sales.field.fullName')} placeholder={t('sales.field.fullName')} value={form.fullName} onChange={set('fullName')} required />
        <input className="field" aria-label={t('sales.field.phone')} placeholder={t('sales.field.phonePlaceholder')} value={form.phone} onChange={set('phone')} required />
        <input className="field" aria-label={t('sales.field.course')} placeholder={t('sales.field.course')} value={form.course} onChange={set('course')} />
        <input className="field" aria-label={t('sales.field.source')} placeholder={t('sales.field.source')} value={form.source} onChange={set('source')} />
        <button className="btn-primary">{t('sales.leads.add')}</button>
      </form>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-ink-soft">{t('sales.leads.bulk')}</summary>
        <textarea className="field mt-2 h-28 font-mono text-xs" aria-label={t('sales.leads.bulk')} placeholder={t('sales.leads.bulkPlaceholder')} value={bulk} onChange={(e) => setBulk(e.target.value)} />
        <button className="btn-quiet mt-2" disabled={parseLines(bulk).length === 0} onClick={() => send(parseLines(bulk))}>
          {t('sales.leads.addMany', { n: parseLines(bulk).length })}
        </button>
      </details>
    </Card>
  );
};

const LeadRow = ({ lead, role, operators, branches, onChanged }) => {
  const { i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const manager = role === 'HeadOfSales' || role === 'HeadOfCall';
  const canMove = role === 'CallOperator' || role === 'HeadOfCall' || role === 'Winback';

  return (
    <>
      <tr className="cursor-pointer hover:bg-sunken/40" onClick={() => setOpen(!open)}>
        <td className="px-4 py-3 text-sm font-semibold text-ink">
          {lead.fullName}
          <span className="block text-xs font-normal text-ink-faint">{lead.phone}{lead.course ? ` · ${lead.course}` : ''}</span>
        </td>
        <td className="px-4 py-3"><LeadStatus status={lead.status} /></td>
        <td className="px-4 py-3 text-sm text-ink-soft">{lead.operator?.name ?? '—'}</td>
        <td className="px-4 py-3 text-sm text-ink-soft">{lead.attempts}</td>
        <td className="px-4 py-3 text-sm text-ink-soft">
          {lead.status === 'sold' ? `${lead.branch} · ${formatDate(lead.visitAt, i18n.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : lead.lostReason ?? ''}
        </td>
      </tr>
      {open && (
        <tr className="bg-sunken/30">
          <td colSpan="5" className="space-y-4 px-4 py-4">
            {manager && <AssignForm lead={lead} operators={operators} onDone={onChanged} />}
            {canMove && <StatusForm lead={lead} branches={branches} onDone={onChanged} />}
            {lead.note && <p className="text-sm text-ink-soft">{lead.note}</p>}
            <LeadEvents leadId={lead.id} />
          </td>
        </tr>
      )}
    </>
  );
};

// The leads: the Head of Sales adds them, the Head of Call shares them out, an operator works own leads.
const Leads = () => {
  const { t } = useTranslation();
  const role = useSalesRole();
  const [filter, setFilter] = useState('');
  const leads = useFetch(`/api/sales/leads${filter ? `?status=${filter}` : ''}`);
  const manager = role === 'HeadOfSales' || role === 'HeadOfCall';
  const team = useFetch(manager ? '/api/sales/team' : null);
  const settings = useFetch('/api/sales/settings');
  const operators = (team.data?.accounts ?? []).filter((a) => a.role === 'CallOperator' && a.status === 'active');
  const branches = settings.data?.settings?.branches ?? [];
  const rows = leads.data?.leads ?? [];

  const distribute = async () => {
    try {
      const result = await api('/api/sales/leads/distribute', { method: 'POST', body: {} });
      toast.success(t('sales.leads.distributed', { n: result.assigned }));
      leads.reload();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };

  return (
    <>
      <PageHeader
        title={t(role === 'CallOperator' ? 'sales.leads.myTitle' : 'sales.leads.title')}
        action={manager && <button className="btn-primary" onClick={distribute}>{t('sales.leads.distribute')}</button>}
      >
        {t(role === 'CallOperator' ? 'sales.leads.myHint' : 'sales.leads.hint')}
      </PageHeader>

      {role === 'HeadOfSales' && <AddLeads onAdded={leads.reload} />}

      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f || 'all'} className={f === filter ? 'btn-primary !py-1' : 'btn-quiet !py-1'} onClick={() => setFilter(f)}>
            {f ? t(`sales.status.${f}`) : t('sales.leads.all')}
          </button>
        ))}
      </div>

      {leads.loading && !rows.length && <SkeletonText height="6rem" />}
      <div className="overflow-x-auto rounded-xl border border-line bg-card">
        <table className="w-full min-w-[760px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
              <th className="px-4 py-3">{t('sales.field.client')}</th>
              <th className="px-4 py-3">{t('owner.statusLabel')}</th>
              <th className="px-4 py-3">{t('sales.field.operator')}</th>
              <th className="px-4 py-3">{t('sales.field.attempts')}</th>
              <th className="px-4 py-3">{t('sales.field.result')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((lead) => (
              <LeadRow key={lead.id + lead.status + lead.updatedAt} lead={lead} role={role} operators={operators} branches={branches} onChanged={leads.reload} />
            ))}
            {!leads.loading && rows.length === 0 && (
              <tr><td colSpan="5" className="px-5 py-12 text-center text-sm text-ink-soft">{t('sales.leads.empty')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
};

export default Leads;
