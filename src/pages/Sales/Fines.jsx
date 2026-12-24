import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const FineRow = ({ fine, canCancel, onChanged }) => {
  const { t, i18n } = useTranslation();
  const [comment, setComment] = useState('');
  const cancel = async () => {
    try {
      await api(`/api/sales/fines/${fine.id}/cancel`, { method: 'POST', body: { comment } });
      toast.success(t('settings.saved'));
      onChanged();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };
  return (
    <tr>
      <td className="px-5 py-3 text-sm font-semibold text-ink">{fine.person.name}</td>
      <td className="px-5 py-3 text-sm">{formatMoney(fine.amount, i18n.language, t)}</td>
      <td className="px-5 py-3 text-sm text-ink-soft">{formatDate(fine.issuedAt, i18n.language)}</td>
      <td className={`px-5 py-3 text-sm ${fine.status === 'issued' ? 'text-brick' : 'text-ink-faint'}`}>
        {t(`sales.fine.${fine.status}`)}{fine.comment ? ` · ${fine.comment}` : ''}
      </td>
      <td className="px-5 py-3">
        {canCancel && fine.status === 'issued' && (
          <div className="flex gap-2">
            <input className="field !w-48 !py-1.5" aria-label={t('sales.fine.reason')} placeholder={t('sales.fine.reason')} value={comment} onChange={(e) => setComment(e.target.value)} />
            <button className="btn-quiet !py-1.5" disabled={comment.trim().length < 3} onClick={cancel}>{t('sales.fine.cancel')}</button>
          </div>
        )}
      </td>
    </tr>
  );
};

// Fines of the department. A fine is here only after the auditor confirmed the case (Owner/CallCases.jsx).
const Fines = () => {
  const { t } = useTranslation();
  const role = useSelector((state) => state.auth.user?.role);
  const fines = useFetch('/api/sales/fines');
  const rows = fines.data?.fines ?? [];
  const canCancel = role === 'HeadOfSales' || role === 'Owner';
  return (
    <>
      <PageHeader title={t('sales.fine.title')}>{t('sales.fine.hint')}</PageHeader>
      {fines.loading && !rows.length && <SkeletonText height="6rem" />}
      <div className="overflow-x-auto rounded-xl border border-line bg-card">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
              <th className="px-5 py-3">{t('audit.who')}</th>
              <th className="px-5 py-3">{t('sales.fine.amount')}</th>
              <th className="px-5 py-3">{t('sales.fine.date')}</th>
              <th className="px-5 py-3">{t('owner.statusLabel')}</th>
              <th className="px-5 py-3">{t('owner.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((f) => <FineRow key={f.id + f.status} fine={f} canCancel={canCancel} onChanged={fines.reload} />)}
            {!fines.loading && rows.length === 0 && <tr><td colSpan="5" className="px-5 py-12 text-center text-sm text-ink-soft">{t('sales.fine.empty')}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
};

export default Fines;
