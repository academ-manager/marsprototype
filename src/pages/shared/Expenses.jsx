import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Plus, Pencil, Trash2, Paperclip } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { currentMonth, todayIso, formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const CATEGORIES = ['rent', 'salaries', 'advertising', 'utilities', 'materials', 'taxes', 'other'];
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const FILES = 'image/jpeg,image/png,image/webp,application/pdf';

const blank = () => ({ category: 'rent', amount: '', date: todayIso(), comment: '', file: null });

// Admin and Financier: expenses of the school. Add, change, delete (with a question), filter by month and category.
const Expenses = () => {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(currentMonth());
  const [category, setCategory] = useState('');
  const [form, setForm] = useState(null); // the expense being edited (has id) or a new one
  const [removing, setRemoving] = useState(null);
  const [onlyMissing, setOnlyMissing] = useState(false);

  const query = [month && `month=${month}`, category && `category=${category}`].filter(Boolean).join('&');
  const list = useFetch(`/api/finance/expenses${query ? `?${query}` : ''}`);
  const all = list.data?.expenses ?? [];
  const missing = all.filter((e) => !e.hasReceipt);
  const expenses = onlyMissing ? missing : all;
  const money = (amount) => formatMoney(amount, i18n.language, t);

  const set = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  // Sends the photo or PDF as it is.
  const sendReceipt = async (id, file) => {
    if (file.size > MAX_FILE_BYTES) return toast.error(t('apiMessages.the_receipt_must_be_up_to_4_mb'));
    try {
      await api(`/api/finance/expenses/${id}/receipt`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
      return toast.success(t('expenses.receiptSaved'));
    } catch (error) {
      return toast.error(errorText(t, error));
    }
  };

  const attach = async (id, input) => {
    const file = input.files[0];
    if (!file) return;
    await sendReceipt(id, file);
    list.reload();
  };

  const openReceipt = async (id) => {
    try {
      const { url } = await api(`/api/finance/expenses/${id}/receipt`);
      window.open(url, '_blank', 'noopener');
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };

  const save = async (event) => {
    event.preventDefault();
    const body = { category: form.category, amount: Number(form.amount), date: form.date, comment: form.comment };
    try {
      const { expense } = await api(form.id ? `/api/finance/expenses/${form.id}` : '/api/finance/expenses', { method: form.id ? 'PATCH' : 'POST', body });
      toast.success(t('expenses.saved'));
      if (form.file) await sendReceipt(expense.id, form.file); // the expense stays even if the file fails
      setForm(null);
      list.reload();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };

  const remove = async () => {
    try {
      await api(`/api/finance/expenses/${removing.id}`, { method: 'DELETE' });
      toast.success(t('common.success_delete'));
      setRemoving(null);
      list.reload();
    } catch (error) {
      toast.error(errorText(t, error));
    }
  };

  return (
    <>
      <PageHeader
        title={t('expenses.title')}
        action={<button className="btn-primary" onClick={() => setForm(blank())}><Plus size={17} /> {t('expenses.add')}</button>}
      >
        {t('expenses.hint')}
      </PageHeader>

      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="exp-month" className="field-label">{t('expenses.month')}</label>
          <input id="exp-month" type="month" className="field" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <div>
          <label htmlFor="exp-cat" className="field-label">{t('expenses.category')}</label>
          <select id="exp-cat" className="field pr-8" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t('expenses.allCategories')}</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{t(`expenses.categories.${c}`)}</option>)}
          </select>
        </div>
        {month && <button className="btn-quiet" onClick={() => setMonth('')}>{t('expenses.allMonths')}</button>}
        {missing.length > 0 && (
          <button className="btn-quiet" aria-pressed={onlyMissing} onClick={() => setOnlyMissing(!onlyMissing)}>
            {onlyMissing ? t('expenses.showAll') : t('expenses.onlyMissing', { count: missing.length })}
          </button>
        )}
        <p className="ml-auto text-sm text-ink-soft">{t('expenses.total')}: <b className="text-ink">{money(list.data?.total ?? 0)}</b></p>
      </div>

      <div className="relative overflow-x-auto rounded-xl border border-line bg-card">
        <table className="w-full min-w-[760px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
              <th className="px-5 py-3">{t('finance.date')}</th>
              <th className="px-5 py-3">{t('expenses.category')}</th>
              <th className="px-5 py-3">{t('expenses.comment')}</th>
              <th className="px-5 py-3">{t('expenses.receipt')}</th>
              <th className="px-5 py-3 text-right">{t('finance.amount')}</th>
              <th className="px-5 py-3"><span className="sr-only">{t('common.actions')}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {list.loading && Array.from({ length: 5 }, (_, i) => (
              <tr key={i}>{Array.from({ length: 6 }, (_, j) => <td key={j} className="px-5 py-3"><SkeletonText width="80%" /></td>)}</tr>
            ))}
            {!list.loading && expenses.map((e) => (
              <tr key={e.id} className="hover:bg-sunken/40">
                <td className="px-5 py-3 text-sm text-ink-soft">{formatDate(e.date, i18n.language)}</td>
                <td className="px-5 py-3 text-sm font-semibold text-ink">{t(`expenses.categories.${e.category}`)}</td>
                <td className="px-5 py-3 text-sm text-ink-soft">{e.comment ?? ''}</td>
                <td className="whitespace-nowrap px-5 py-3 text-sm">
                  {e.hasReceipt
                    ? <button className="font-semibold text-mars hover:text-mars-deep" onClick={() => openReceipt(e.id)}>{t('expenses.openReceipt')}</button>
                    : (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-ochre-tint px-2 py-1 text-xs font-semibold text-ochre focus-within:outline focus-within:outline-2">
                        <Paperclip size={13} aria-hidden /> {t('expenses.noReceipt')}
                        <input type="file" accept={FILES} className="sr-only" aria-label={t('expenses.attach')} onChange={(event) => attach(e.id, event.target)} />
                      </label>
                    )}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-right text-sm font-semibold text-ink">{money(e.amount)}</td>
                <td className="px-5 py-3 text-right">
                  <button className="btn-quiet" aria-label={t('common.edit')} onClick={() => setForm({ id: e.id, category: e.category, amount: e.amount, date: e.date, comment: e.comment ?? '', file: null })}><Pencil size={16} /></button>
                  <button className="btn-quiet" aria-label={t('common.delete')} onClick={() => setRemoving(e)}><Trash2 size={16} /></button>
                </td>
              </tr>
            ))}
            {!list.loading && expenses.length === 0 && (
              <tr><td colSpan="6" className="px-5 py-14 text-center text-sm text-ink-soft">{t('expenses.empty')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal title={form.id ? t('expenses.edit') : t('expenses.add')} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="exp-f-cat" className="field-label">{t('expenses.category')}</label>
                <select id="exp-f-cat" className="field" value={form.category} onChange={set('category')}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{t(`expenses.categories.${c}`)}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="exp-f-date" className="field-label">{t('finance.date')}</label>
                <input id="exp-f-date" type="date" className="field" max={todayIso()} value={form.date} onChange={set('date')} />
              </div>
            </div>
            {form.category === 'salaries' && <p className="text-xs text-ink-soft">{t('expenses.salariesHint')}</p>}
            <div>
              <label htmlFor="exp-f-amount" className="field-label">{t('finance.amount')}</label>
              <input id="exp-f-amount" type="number" min="1" step="1" className="field" value={form.amount} onChange={set('amount')} />
            </div>
            <div>
              <label htmlFor="exp-f-comment" className="field-label">{t('expenses.comment')}</label>
              <input id="exp-f-comment" className="field" maxLength={300} value={form.comment} onChange={set('comment')} />
            </div>
            <div>
              <label htmlFor="exp-f-file" className="field-label">{t('expenses.receipt')}</label>
              <input id="exp-f-file" type="file" accept={FILES} className="block w-full text-sm text-ink-soft" onChange={(e) => setForm({ ...form, file: e.target.files[0] ?? null })} />
              <p className="mt-1 text-xs text-ink-soft">{t('expenses.receiptHint')}</p>
            </div>
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setForm(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={!form.amount || !form.date}>{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {removing && (
        <Modal title={t('expenses.deleteTitle')} onClose={() => setRemoving(null)}>
          <p className="text-sm text-ink-soft">
            {t('expenses.deleteConfirm', { category: t(`expenses.categories.${removing.category}`), amount: money(removing.amount) })}
          </p>
          <div className="mt-6 flex justify-end gap-3">
            <button className="btn-quiet" onClick={() => setRemoving(null)}>{t('common.cancel')}</button>
            <button className="btn-primary" onClick={remove}>{t('common.delete')}</button>
          </div>
        </Modal>
      )}
    </>
  );
};

export default Expenses;
