import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { CalendarPlus } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { currentMonth, formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const COLUMNS = ['lessons', 'rate', 'extra', 'total', 'given', 'left'];

// The salary of every teacher for a month: lessons x price. The CEO sets the price and the bonus,
// the Financier and the Admin write down what was paid, the auditor reads.
const Payroll = () => {
  const { t, i18n } = useTranslation();
  const role = useSelector((state) => state.auth.user?.role);
  const decides = role === 'Owner';
  const pays = role === 'Financier' || role === 'Admin';
  const [month, setMonth] = useState(currentMonth());
  const [dialog, setDialog] = useState(null); // { kind: 'rate' | 'bonus' | 'pay', row, amount, text }
  const [saving, setSaving] = useState(false);
  const { data, error, loading, reload } = useFetch(`/api/payroll?month=${month}`);
  const rows = data?.rows ?? [];
  const money = (amount) => formatMoney(amount, i18n.language, t);
  const monthText = formatDate(`${month}-01`, i18n.language, { month: 'long', year: 'numeric' }).replace(/^1-/, '');
  const small = '!px-3 !py-1.5 text-xs whitespace-nowrap';

  const open = (kind, row) => setDialog({
    kind, row,
    amount: { rate: row.rate, bonus: row.bonus || null, pay: row.left || null }[kind] ?? '',
    text: kind === 'bonus' ? row.bonusReason ?? '' : '',
  });

  const run = async (call, message) => {
    setSaving(true);
    try {
      toast.success(message(await call()));
      setDialog(null);
      reload();
    } catch (problem) {
      toast.error(errorText(t, problem));
    } finally {
      setSaving(false);
    }
  };

  const save = (event) => {
    event.preventDefault();
    const { kind, row, text } = dialog;
    const amount = Number(dialog.amount);
    const { teacherId } = row;
    const calls = {
      rate: () => api('/api/payroll/rate', { method: 'PUT', body: { teacherId, month, perLesson: amount } }),
      bonus: () => api('/api/payroll/bonus', { method: 'PUT', body: { teacherId, month, amount, reason: text } }),
      pay: () => api('/api/finance/salaries', { method: 'POST', body: { teacherId, period: month, amount, note: text } }),
    };
    run(calls[kind], () => t(kind === 'pay' ? 'finance.salarySaved' : 'payroll.saved'));
  };

  const toPlan = () => run(
    () => api('/api/payroll/plan', { method: 'POST', body: { month } }),
    ({ saved, unknown }) => [t('payroll.planned', { count: saved }), unknown > 0 && t('payroll.plannedUnknown', { count: unknown })].filter(Boolean).join('. '),
  );

  return (
    <>
      <PageHeader
        title={t('payroll.title')}
        action={(
          <div className="flex flex-wrap gap-3">
            <input
              type="month" className="field w-48" aria-label={t('purchaseRequests.month')} max={currentMonth()}
              value={month} onChange={(e) => setMonth(e.target.value || currentMonth())}
            />
            {pays && data?.closed && (
              <button className="btn-primary" disabled={saving} onClick={toPlan}><CalendarPlus size={17} /> {t('payroll.toPlan')}</button>
            )}
          </div>
        )}
      >
        {t('payroll.hint')}
      </PageHeader>

      {error && <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p>}
      {data && !data.closed && <p className="mb-4 text-sm font-medium text-ochre">{t('payroll.open')}</p>}
      {data?.unknownLessons > 0 && <p className="mb-4 text-sm font-medium text-brick">{t('payroll.unknownLessons', { count: data.unknownLessons })}</p>}
      {!error && (
        <div className="relative overflow-x-auto rounded-xl border border-line bg-card">
          <table className="w-full min-w-[960px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                <th className="px-4 py-3">{t('finance.teacher')}</th>
                {COLUMNS.map((c) => <th key={c} className="px-4 py-3 text-right">{t(`payroll.${c}`)}</th>)}
                <th className="px-4 py-3">{t('payroll.check')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {loading && Array.from({ length: 5 }, (_, i) => (
                <tr key={i}>{Array.from({ length: 8 }, (_, j) => <td key={j} className="px-4 py-3.5"><SkeletonText width="80%" /></td>)}</tr>
              ))}
              {!loading && rows.map((row) => (
                <tr key={row.teacherId} className="align-top tabular-nums hover:bg-sunken/40">
                  <td className="px-4 py-3.5 font-semibold text-ink">{row.name}</td>
                  <td className="px-4 py-3.5 text-right text-ink">{row.lessons}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-right text-ink">{row.rate === null ? t('payroll.notSet') : money(row.rate)}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-right text-ink">
                    {row.bonus > 0 && <div title={row.bonusReason}>+{money(row.bonus)}</div>}
                    {row.deducted > 0 && <div className="text-brick">{t('payroll.fine', { amount: money(row.deducted) })}</div>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-right font-semibold text-ink">{row.total === null ? t('payroll.notKnown') : money(row.total)}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-right text-ink">{money(row.given)}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-right font-semibold text-ink">{row.left === null ? t('payroll.notKnown') : money(row.left)}</td>
                  <td className="min-w-[180px] px-4 py-3.5">
                    {row.issues.length === 0 && <span className="text-ink-soft">{t('payroll.fine_ok')}</span>}
                    {row.issues.map((issue) => (
                      <p key={issue.kind} className={issue.kind === 'fines_waiting' ? 'text-ochre' : 'text-brick'}>
                        {t(`payroll.issues.${issue.kind}`, { amount: issue.amount === undefined ? '' : money(issue.amount) })}
                      </p>
                    ))}
                    <div className="mt-2 flex gap-2 empty:hidden">
                      {decides && <button className={`btn-quiet ${small}`} onClick={() => open('rate', row)}>{t('payroll.setRate')}</button>}
                      {decides && <button className={`btn-quiet ${small}`} onClick={() => open('bonus', row)}>{t('payroll.setBonus')}</button>}
                      {pays && row.left !== 0 && <button className={`btn-primary ${small}`} onClick={() => open('pay', row)}>{t('payroll.pay')}</button>}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && rows.length > 0 && (
                <tr className="font-semibold tabular-nums text-ink">
                  <td colSpan="6" className="px-4 py-3.5">{t('payroll.sum')}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-right">{money(rows.reduce((sum, row) => sum + (row.left ?? 0), 0))}</td>
                  <td className="px-4 py-3.5 font-normal text-ochre">
                    {rows.some((row) => row.left === null) && t('payroll.plannedUnknown', { count: rows.filter((row) => row.left === null).length })}
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && <tr><td colSpan="8" className="px-4 py-14 text-center text-ink-soft">{t('payroll.empty')}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {dialog && (
        <Modal title={`${t({ rate: 'payroll.rate', bonus: 'payroll.setBonus', pay: 'payroll.pay' }[dialog.kind])}: ${dialog.row.name}`} onClose={() => setDialog(null)}>
          <form onSubmit={save} className="space-y-4">
            <div>
              <label htmlFor="pr-amount" className="field-label">{t('finance.amount')}</label>
              <input
                id="pr-amount" type="number" min={dialog.kind === 'bonus' ? 0 : 1} step="1" required className="field"
                value={dialog.amount} onChange={(e) => setDialog({ ...dialog, amount: e.target.value })}
              />
            </div>
            {dialog.kind !== 'rate' && (
              <div>
                <label htmlFor="pr-text" className="field-label">{t(dialog.kind === 'bonus' ? 'purchaseRequests.reason' : 'finance.note')}</label>
                <input
                  id="pr-text" maxLength={200} required={dialog.kind === 'bonus'} className="field"
                  value={dialog.text} onChange={(e) => setDialog({ ...dialog, text: e.target.value })}
                />
              </div>
            )}
            <p className="text-xs text-ink-soft">{t(`payroll.${dialog.kind}Hint`, { month: monthText })}</p>
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setDialog(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
};

export default Payroll;
