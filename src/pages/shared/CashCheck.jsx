import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { Calculator } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { currentMonth, todayIso, formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const HEAD = 'border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft';

// Admin and Financier: do the records of the money agree with each other and with the cash box?
const CashCheck = () => {
  const { t, i18n } = useTranslation();
  const isAdmin = useSelector((state) => state.auth.user?.role) === 'Admin';
  const [month, setMonth] = useState(currentMonth());
  const [form, setForm] = useState(null); // { date, counted }
  const [cancel, setCancel] = useState(null); // { id, studentName, amount, date, reason }
  const [saving, setSaving] = useState(false);
  const check = useFetch(`/api/finance/money-check?month=${month}`);
  const days = check.data?.days ?? [];
  const problems = check.data?.problems ?? [];
  const money = (amount) => formatMoney(amount, i18n.language, t);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api('/api/finance/cash-counts', { method: 'POST', body: { date: form.date, counted: Number(form.counted) } });
      toast.success(t('cashCheck.saved'));
      setForm(null);
      check.reload();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  const cancelPayment = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api(`/api/finance/payments/${cancel.id}/cancel`, { method: 'POST', body: { reason: cancel.reason } });
      toast.success(t('cashCheck.cancelled'));
      setCancel(null);
      check.reload();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  const chargeLesson = async (id) => {
    setSaving(true);
    try {
      await api(`/api/finance/lessons/${id}/charge`, { method: 'POST' });
      toast.success(t('cashCheck.charged'));
      check.reload();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  const verdict = (day) => {
    if (day.counted === null) return <span className="text-ochre">{t('cashCheck.notCounted')}</span>;
    if (day.difference === 0) return <span className="text-moss">{t('cashCheck.match')}</span>;
    const text = t(day.difference < 0 ? 'cashCheck.short' : 'cashCheck.over', { amount: money(Math.abs(day.difference)) });
    return <span className={day.difference < 0 ? 'text-brick' : 'text-ochre'}>{text}</span>;
  };

  const skeleton = (columns) => Array.from({ length: 4 }, (_, i) => (
    <tr key={i}>{Array.from({ length: columns }, (_, j) => <td key={j} className="px-5 py-3"><SkeletonText width="80%" /></td>)}</tr>
  ));

  return (
    <>
      <PageHeader
        title={t('cashCheck.title')}
        action={<button className="btn-primary" onClick={() => setForm({ date: todayIso(), counted: '' })}><Calculator size={17} /> {t('cashCheck.count')}</button>}
      >
        {t('cashCheck.hint')}
      </PageHeader>

      <div className="mb-6 w-48">
        <label htmlFor="cash-month" className="field-label">{t('cashCheck.month')}</label>
        <input id="cash-month" type="month" className="field" value={month} max={currentMonth()} onChange={(e) => setMonth(e.target.value || currentMonth())} />
      </div>

      {check.error && <p role="alert" className="text-sm text-brick">{errorText(t, check.error)}</p>}

      {!check.error && (
        <div className="space-y-10">
          <section aria-labelledby="cash-days">
            <h2 id="cash-days" className="mb-3 font-display text-xl font-semibold text-ink">{t('cashCheck.days')}</h2>
            <div className="relative overflow-x-auto rounded-xl border border-line bg-card">
              <table className="w-full min-w-[560px] border-collapse text-left">
                <thead>
                  <tr className={HEAD}>
                    <th className="px-5 py-3">{t('finance.date')}</th>
                    <th className="px-5 py-3 text-right">{t('cashCheck.expected')}</th>
                    <th className="px-5 py-3 text-right">{t('cashCheck.counted')}</th>
                    <th className="px-5 py-3">{t('cashCheck.difference')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {check.loading && skeleton(4)}
                  {days.map((day) => (
                    <tr key={day.date} className="hover:bg-sunken/40">
                      <td className="px-5 py-3 text-ink">{formatDate(day.date, i18n.language)}</td>
                      <td className="px-5 py-3 text-right tabular-nums text-ink">{money(day.expected)}</td>
                      <td className="px-5 py-3 text-right tabular-nums text-ink">{day.counted === null ? '—' : money(day.counted)}</td>
                      <td className="px-5 py-3 font-semibold">{verdict(day)}</td>
                    </tr>
                  ))}
                  {!check.loading && days.length === 0 && (
                    <tr><td colSpan="4" className="px-5 py-12 text-center text-ink-soft">{t('cashCheck.noDays')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="cash-problems">
            <h2 id="cash-problems" className="mb-3 font-display text-xl font-semibold text-ink">{t('cashCheck.problems')}</h2>
            <div className="relative overflow-x-auto rounded-xl border border-line bg-card">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead>
                  <tr className={HEAD}>
                    <th className="px-5 py-3">{t('finance.date')}</th>
                    <th className="px-5 py-3">{t('finance.student')}</th>
                    <th className="px-5 py-3 text-right">{t('finance.amount')}</th>
                    <th className="px-5 py-3">{t('cashCheck.problem')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {check.loading && skeleton(4)}
                  {problems.map((p) => (
                    <tr key={`${p.kind}-${p.id}`} className="hover:bg-sunken/40">
                      <td className="whitespace-nowrap px-5 py-3 text-ink-soft">{formatDate(p.date, i18n.language)}</td>
                      <td className="px-5 py-3 font-semibold text-ink">{p.studentName ?? '—'}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-ink">{money(p.amount)}</td>
                      <td className="px-5 py-3 text-ink">
                        {t(`cashCheck.kinds.${p.kind}`, { amount: money(p.otherAmount ?? 0) })}
                        {p.kind === 'duplicate' && (
                          <button type="button" className="mt-1 block font-semibold text-mars hover:text-mars-deep" onClick={() => setCancel({ ...p, reason: '' })}>{t('cashCheck.cancel')}</button>
                        )}
                        {p.kind === 'lesson_not_charged' && (isAdmin
                          ? <button type="button" className="mt-1 block font-semibold text-mars hover:text-mars-deep" disabled={saving} onClick={() => chargeLesson(p.id)}>{t('cashCheck.charge')}</button>
                          : <span className="mt-1 block text-xs text-ink-soft">{t('cashCheck.askAdmin')}</span>)}
                      </td>
                    </tr>
                  ))}
                  {!check.loading && problems.length === 0 && (
                    <tr><td colSpan="4" className="px-5 py-12 text-center text-ink-soft">{t('cashCheck.noProblems')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {form && (
        <Modal title={t('cashCheck.count')} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-4">
            <p className="text-sm text-ink-soft">{t('cashCheck.countHint')}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cash-date" className="field-label">{t('finance.date')}</label>
                <input id="cash-date" type="date" className="field" required max={todayIso()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div>
                <label htmlFor="cash-counted" className="field-label">{t('cashCheck.counted')}</label>
                <input id="cash-counted" type="number" min="0" step="1" className="field" required value={form.counted} onChange={(e) => setForm({ ...form, counted: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setForm(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {cancel && (
        <Modal title={t('cashCheck.cancel')} onClose={() => setCancel(null)}>
          <form onSubmit={cancelPayment} className="space-y-4">
            <p className="font-semibold text-ink">{cancel.studentName ?? '—'}, {formatDate(cancel.date, i18n.language)}, {money(cancel.amount)}</p>
            <p className="text-sm text-ink-soft">{t('cashCheck.cancelHint')}</p>
            <div>
              <label htmlFor="cancel-reason" className="field-label">{t('cashCheck.reason')}</label>
              <input id="cancel-reason" className="field" required maxLength={200} value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} />
            </div>
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setCancel(null)}>{t('common.close')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{t('cashCheck.cancel')}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
};

export default CashCheck;
