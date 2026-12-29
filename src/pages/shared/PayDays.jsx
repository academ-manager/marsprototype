import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Copy, Pencil } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const ORDER = ['overdue', 'soon', 'later', 'unknown', 'paid'];
const TONE = {
  overdue: 'bg-brick-tint text-brick', soon: 'bg-ochre-tint text-ochre', later: 'bg-sky-tint text-sky',
  unknown: 'bg-sunken text-ink-soft', paid: 'bg-moss-tint text-moss',
};
const nextMonth = (month) => {
  const [year, number] = month.split('-').map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
};

// Which student pays on which day, and how much is left. The Admin and the Financier write what was agreed,
// the CEO and the auditor read. The button copies a ready text: the site sends nothing itself.
const PayDays = () => {
  const { t, i18n } = useTranslation();
  const role = useSelector((state) => state.auth.user?.role);
  const keeps = role === 'Financier' || role === 'Admin';
  const { data, error, loading, reload } = useFetch('/api/agreements');
  const [dialog, setDialog] = useState(null); // { student, form }
  const [saving, setSaving] = useState(false);
  const money = (amount) => formatMoney(amount, i18n.language, t);
  const day = (date) => formatDate(date, i18n.language, { day: 'numeric', month: 'long' });
  const monthName = (m) => formatDate(`${m}-01`, i18n.language, { month: 'long', year: 'numeric' }).replace(/^1-/, '');

  const rows = [...(data?.students ?? [])].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)
    || (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || a.studentName.localeCompare(b.studentName));
  const month = data?.today.slice(0, 7);

  // The first agreement starts now; a new price starts with the next month.
  // The form shows what is written for the chosen month, so a correction of this month never takes the price of the next one.
  const formFor = (student, fromMonth) => {
    const known = [student.coming, student.agreement].find((a) => a && fromMonth >= a.fromMonth) ?? student.agreement;
    return {
      fromMonth, amount: known?.amount ?? '', payDay: known?.payDay ?? '', note: known?.note ?? '',
      restart: known?.fromMonth === fromMonth && known.restart,
    };
  };
  const open = (student) => setDialog({ student, form: formFor(student, student.agreement ? nextMonth(month) : month) });
  const set = (field) => (event) => setDialog({ ...dialog, form: { ...dialog.form, [field]: event.target.value } });

  const save = async (event) => {
    event.preventDefault();
    const { student, form } = dialog;
    setSaving(true);
    try {
      await api(`/api/agreements/${student.studentId}`, {
        method: 'PUT', body: { ...form, amount: Number(form.amount), payDay: Number(form.payDay) },
      });
      toast.success(t('payDays.saved'));
      setDialog(null);
      reload();
    } catch (problem) {
      toast.error(errorText(t, problem));
    } finally {
      setSaving(false);
    }
  };

  const copy = async (row) => {
    try {
      await navigator.clipboard.writeText(t('payDays.text', { name: row.studentName, date: day(row.dueDate), amount: money(row.left) }));
      toast.success(t('moneyReport.copied'));
    } catch {
      toast.error(t('moneyReport.copyFailed'));
    }
  };

  const stateText = (row) => {
    if (row.state === 'overdue') return t('paymentPlan.states.overdue', { count: -row.days });
    if (row.state === 'soon') return row.days === 0 ? t('payDays.today') : t('paymentPlan.states.soon', { count: row.days });
    return t(`payDays.states.${row.state}`);
  };
  const small = '!px-3 !py-1.5 text-xs whitespace-nowrap';
  const summary = data?.summary;

  return (
    <>
      <PageHeader title={t('payDays.title')}>{t('payDays.hint')}</PageHeader>
      {error && <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p>}
      {summary && (
        <p className="mb-5 text-sm text-ink-soft">
          {t('payDays.toCome')}: <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{money(summary.left)}</span>
          {summary.late > 0 && `. ${t('payDays.late', { amount: money(summary.late) })}`}
          {summary.unknown > 0 && `. ${t('payDays.noAgreement', { count: summary.unknown })}`}
        </p>
      )}
      {!error && (
        <div className="relative overflow-x-auto rounded-xl border border-line bg-card">
          <table className="w-full min-w-[860px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                <th className="px-5 py-3">{t('payDays.student')}</th>
                <th className="px-5 py-3">{t('payDays.agreement')}</th>
                <th className="px-5 py-3 text-right">{t('payDays.left')}</th>
                <th className="px-5 py-3">{t('common.status')}</th>
                <th className="px-5 py-3"><span className="sr-only">{t('common.actions')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {loading && Array.from({ length: 5 }, (_, i) => (
                <tr key={i}>{Array.from({ length: 5 }, (_, j) => <td key={j} className="px-5 py-3.5"><SkeletonText width="80%" /></td>)}</tr>
              ))}
              {rows.map((row) => (
                <tr key={row.studentId} className="align-top hover:bg-sunken/40">
                  <td className="max-w-[240px] px-5 py-3.5">
                    <div className="break-words font-semibold text-ink">{row.studentName}</div>
                    <div className="text-xs text-ink-soft">{row.groups.join(', ')}</div>
                    <div className="text-xs text-ink-soft">{t('payDays.balance', { amount: money(row.balance) })}</div>
                  </td>
                  <td className="max-w-[260px] px-5 py-3.5 text-ink">
                    {!row.agreement && t('paymentPlan.notKnown')}
                    {row.agreement && (
                      <>
                        <div className="font-semibold tabular-nums">{money(row.agreement.amount)}</div>
                        <div className="text-xs text-ink-soft">{t('payDays.everyMonth', { day: row.agreement.payDay })}</div>
                        {row.agreement.note && <div className="break-words text-xs text-ink-soft">{row.agreement.note}</div>}
                        {row.coming && <div className="text-xs text-ink-soft">{t('payDays.coming', { month: monthName(row.coming.fromMonth), amount: money(row.coming.amount), day: row.coming.payDay })}</div>}
                        {row.lessons && <div className="mt-1 text-xs text-ochre">{t('payDays.lessons', { count: row.lessons.count, amount: money(row.lessons.cost) })}</div>}
                      </>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3.5 text-right font-semibold tabular-nums text-ink">{row.agreement ? money(row.left) : '—'}</td>
                  <td className="px-5 py-3.5">
                    <span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${TONE[row.state]}`}>{stateText(row)}</span>
                    {row.check && <p className="mt-1.5 max-w-[220px] text-xs font-medium text-brick">{t('payDays.check')}</p>}
                    {row.dueDate && <div className="mt-1 text-xs text-ink-soft">{t(row.state === 'paid' ? 'payDays.next' : 'payDays.day', { date: day(row.dueDate) })}</div>}
                  </td>
                  <td className="px-5 py-3">
                    {keeps && (
                      <div className="flex justify-end gap-2">
                        {['overdue', 'soon'].includes(row.state) && !row.check && <button className={`btn-quiet ${small}`} onClick={() => copy(row)}><Copy size={14} /> {t('lowBalance.copy')}</button>}
                        {row.agreement
                          ? <button className={`btn-quiet ${small}`} aria-label={`${t('common.edit')}: ${row.studentName}`} onClick={() => open(row)}><Pencil size={14} /></button>
                          : <button className={`btn-primary ${small}`} onClick={() => open(row)}>{t('payDays.write')}</button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan="5" className="px-5 py-14 text-center text-ink-soft">{t('payDays.empty')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {dialog && (
        <Modal title={`${t('payDays.agreement')}: ${dialog.student.studentName}`} onClose={() => setDialog(null)}>
          <form onSubmit={save} className="space-y-4">
            <div>
              <label htmlFor="pd-month" className="field-label">{t('payDays.from')}</label>
              <select id="pd-month" className="field pr-8" value={dialog.form.fromMonth}
                onChange={(event) => setDialog({ ...dialog, form: formFor(dialog.student, event.target.value) })}
              >
                {[month, nextMonth(month)].map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="pd-amount" className="field-label">{t('payDays.amount')}</label>
              <input id="pd-amount" type="number" min="1" step="1" required className="field" value={dialog.form.amount} onChange={set('amount')} />
            </div>
            <div>
              <label htmlFor="pd-day" className="field-label">{t('payDays.payDay')}</label>
              <input id="pd-day" type="number" min="1" max="28" step="1" required className="field" value={dialog.form.payDay} onChange={set('payDay')} />
            </div>
            <div>
              <label htmlFor="pd-note" className="field-label">{t('finance.note')}</label>
              <input id="pd-note" maxLength={200} className="field" value={dialog.form.note} onChange={set('note')} />
            </div>
            {dialog.student.agreement && (
              <label className="flex items-start gap-3 text-sm text-ink">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-mars" checked={dialog.form.restart} onChange={(event) => setDialog({ ...dialog, form: { ...dialog.form, restart: event.target.checked } })} />
                {t('payDays.restart')}
              </label>
            )}
            <p className="text-xs text-ink-soft">{t('payDays.formHint')}</p>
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

export default PayDays;
