import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Pencil } from 'lucide-react';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { currentMonth } from '../../lib/format';
import { formatMoney } from '../../lib/money';

// The budget of a month by category. Only the CEO sets the limits. onSaved tells the page to read the requests again.
const BudgetTable = ({ canEdit, version, onSaved }) => {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(currentMonth());
  const [form, setForm] = useState(null); // { category, amount }
  const [saving, setSaving] = useState(false);
  // version changes when a request changes: the reserved money is then read again.
  const budget = useFetch(`/api/purchases/budget?month=${month}&v=${version}`);
  const money = (amount) => formatMoney(amount, i18n.language, t);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api('/api/purchases/budget', { method: 'PUT', body: { month, category: form.category, amount: Number(form.amount) } });
      toast.success(t('purchaseRequests.limitSaved'));
      setForm(null);
      budget.reload();
      onSaved();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  const left = (row) => {
    if (row.left === null) return <span className="text-ink-soft">{t('purchaseRequests.noLimit')}</span>;
    if (row.left < 0) return <span className="font-semibold text-brick">{t('purchaseRequests.overBy', { amount: money(-row.left) })}</span>;
    return <span className="font-semibold text-ink">{money(row.left)}</span>;
  };

  return (
    <section aria-labelledby="budget-title">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-4">
        <h2 id="budget-title" className="font-display text-xl font-semibold text-ink">{t('purchaseRequests.budget')}</h2>
        <input
          type="month" className="field w-48" aria-label={t('purchaseRequests.month')}
          value={month} onChange={(e) => setMonth(e.target.value || currentMonth())}
        />
      </div>
      {budget.error && <p role="alert" className="text-sm text-brick">{errorText(t, budget.error)}</p>}
      {!budget.error && (
        <div className="relative overflow-x-auto rounded-xl border border-line bg-card">
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                <th className="px-5 py-3">{t('expenses.category')}</th>
                {['limit', 'spent', 'reserved', 'left'].map((c) => <th key={c} className="px-5 py-3 text-right">{t(`purchaseRequests.${c}`)}</th>)}
                {canEdit && <th className="px-5 py-3"><span className="sr-only">{t('common.actions')}</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm tabular-nums">
              {budget.loading && Array.from({ length: 6 }, (_, i) => (
                <tr key={i}>{Array.from({ length: 5 }, (_, j) => <td key={j} className="px-5 py-3"><SkeletonText width="80%" /></td>)}</tr>
              ))}
              {(budget.data?.rows ?? []).map((row) => (
                <tr key={row.category} className="hover:bg-sunken/40">
                  <td className="px-5 py-3 font-semibold text-ink">{t(`expenses.categories.${row.category}`)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right text-ink">{row.limit === null ? '—' : money(row.limit)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right text-ink">{money(row.spent)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right text-ink">{money(row.reserved)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right">{left(row)}</td>
                  {canEdit && (
                    <td className="px-5 py-2 text-right">
                      <button
                        className="btn-quiet !px-3 !py-1.5"
                        aria-label={`${t('purchaseRequests.setLimit')}: ${t(`expenses.categories.${row.category}`)}`}
                        onClick={() => setForm({ category: row.category, amount: row.limit ?? '' })}
                      >
                        <Pencil size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <Modal title={`${t('purchaseRequests.setLimit')}: ${t(`expenses.categories.${form.category}`)}`} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-4">
            <div>
              <label htmlFor="budget-amount" className="field-label">{t('purchaseRequests.limit')}</label>
              <input
                id="budget-amount" type="number" min="0" step="1" required className="field"
                value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </div>
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setForm(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
};

export default BudgetTable;
