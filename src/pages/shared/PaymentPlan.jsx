import { useState } from 'react';
import { useSelector } from 'react-redux';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Plus, CopyPlus, Pencil, Trash2 } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { currentMonth, formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const TEACHER = 'teacher_salaries';
const CATEGORIES = ['rent', 'utilities', TEACHER, 'salaries', 'advertising', 'materials', 'taxes', 'other'];
const ORDER = ['overdue', 'soon', 'later', 'no_date', 'paid'];
const TONE = {
  overdue: 'bg-brick-tint text-brick', soon: 'bg-ochre-tint text-ochre', later: 'bg-sky-tint text-sky',
  no_date: 'bg-sunken text-ink-soft', paid: 'bg-moss-tint text-moss',
};
const HEAD = 'border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft';
const BOX = 'relative overflow-x-auto rounded-xl border border-line bg-card';

// What the school has to pay and when, and the profit that is left after it.
// The Financier and the Admin keep the plan; the CEO and the auditor read it.
const PaymentPlan = () => {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const role = useSelector((state) => state.auth.user?.role);
  const keeps = role === 'Financier' || role === 'Admin';
  const [dialog, setDialog] = useState(null); // { kind: 'edit' | 'pay' | 'delete', row, form }
  const [saving, setSaving] = useState(false);
  const { data, error, loading, reload } = useFetch('/api/payment-plan');
  const teachers = useFetch(keeps && dialog?.kind === 'edit' ? '/api/finance/teachers' : null);
  const rows = [...(data?.plan ?? [])].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const money = (amount) => formatMoney(amount, i18n.language, t);
  const categoryName = (c) => (c === TEACHER ? t('paymentPlan.teacherSalary') : t(`expenses.categories.${c}`));
  const monthName = (m) => formatDate(`${m}-01`, i18n.language, { month: 'long', year: 'numeric' });
  const monthLabel = (m) => (i18n.language.startsWith('uz') ? monthName(m).replace(/^1-/, '') : monthName(m));

  const open = (kind, row = null) => setDialog({
    kind,
    row,
    form: {
      title: row?.title ?? '', category: row?.category ?? 'rent', dueDate: row?.dueDate ?? '',
      teacherId: row?.teacherId ?? '', period: row?.period ?? currentMonth(),
      amount: (kind === 'edit' ? row?.amount : null) ?? '',
    },
  });
  const set = (field) => (event) => setDialog({ ...dialog, form: { ...dialog.form, [field]: event.target.value } });

  const run = async (call, message) => {
    setSaving(true);
    try {
      const answer = await call();
      toast.success(message(answer));
      setDialog(null);
      reload();
    } catch (problem) {
      toast.error(errorText(t, problem));
      if (problem.status === 409) reload();
    } finally {
      setSaving(false);
    }
  };

  const save = (event) => {
    event.preventDefault();
    const { kind, row, form } = dialog;
    const url = `/api/payment-plan${row ? `/${row.id}` : ''}`;
    if (kind === 'delete') return run(() => api(url, { method: 'DELETE' }), () => t('common.success_delete'));
    if (kind === 'pay') return run(() => api(`${url}/payment`, { method: 'POST', body: { amount: Number(form.amount) } }), () => t('paymentPlan.paidSaved'));
    const body = {
      category: form.category, amount: form.amount === '' ? null : Number(form.amount), dueDate: form.dueDate || null,
      ...(form.category === TEACHER ? { teacherId: form.teacherId, period: form.period } : { title: form.title }),
    };
    return run(() => api(url, { method: row ? 'PATCH' : 'POST', body }), () => t('paymentPlan.saved'));
  };

  const copy = () => run(
    () => api('/api/payment-plan/copy', { method: 'POST' }),
    ({ added, month }) => t('paymentPlan.copied', { count: added, month: monthLabel(month) }),
  );

  const stateText = (row) => {
    if (row.state === 'overdue') return t('paymentPlan.states.overdue', { count: -row.days });
    if (row.state === 'soon') return row.days === 0 ? t('paymentPlan.states.today') : t('paymentPlan.states.soon', { count: row.days });
    return t(`paymentPlan.states.${row.state}`);
  };

  const f = data?.forecast;
  const lines = f && [
    ['income', f.income], ['expenses', -f.expenses], ['salaries', -f.salaries], ['profit', f.profit, true],
    ['planned', -f.planned], ['approved', -f.approved], ['expected', f.expected, true],
  ];

  const small = '!px-3 !py-1.5 text-xs whitespace-nowrap';
  const canPaySalary = pathname.startsWith('/admin') ? '/admin/salaries' : '/financier/salaries';

  return (
    <>
      <PageHeader
        title={t('paymentPlan.title')}
        action={keeps && (
          <div className="flex flex-wrap gap-3">
            <button className="btn-quiet" disabled={saving || loading} onClick={copy}><CopyPlus size={17} /> {t('paymentPlan.copy')}</button>
            <button className="btn-primary" onClick={() => open('edit')}><Plus size={17} /> {t('paymentPlan.add')}</button>
          </div>
        )}
      >
        {t('paymentPlan.hint')}
      </PageHeader>

      {error && <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p>}
      {!error && (
        <div className="space-y-10">
          <section aria-labelledby="plan-forecast" className="max-w-xl">
            <h2 id="plan-forecast" className="mb-3 font-display text-xl font-semibold text-ink">
              {t('paymentPlan.forecast')}{data ? `: ${monthLabel(data.month)}` : ''}
            </h2>
            <dl className="divide-y divide-line rounded-xl border border-line bg-card px-5 text-sm tabular-nums">
              {!lines && Array.from({ length: 7 }, (_, i) => <div key={i} className="py-3"><SkeletonText width="70%" /></div>)}
              {lines?.map(([key, value, strong]) => (
                <div key={key} className="flex items-baseline justify-between gap-4 py-3">
                  <dt className={strong ? 'font-semibold text-ink' : 'text-ink-soft'}>{t(`paymentPlan.lines.${key}`)}</dt>
                  <dd className={`whitespace-nowrap ${strong ? 'font-semibold' : ''} ${strong && value < 0 ? 'text-brick' : 'text-ink'}`}>{money(value === 0 ? 0 : value)}</dd>
                </div>
              ))}
            </dl>
            {f?.unknown > 0 && <p className="mt-3 text-sm font-medium text-ochre">{t('paymentPlan.unknown', { count: f.unknown })}</p>}
          </section>

          <section aria-labelledby="plan-rows">
            <h2 id="plan-rows" className="mb-3 font-display text-xl font-semibold text-ink">{t('paymentPlan.rows')}</h2>
            <div className={BOX}>
              <table className="w-full min-w-[820px] border-collapse text-left">
                <thead>
                  <tr className={HEAD}>
                    <th className="px-5 py-3">{t('paymentPlan.what')}</th>
                    <th className="px-5 py-3">{t('paymentPlan.dueDate')}</th>
                    <th className="px-5 py-3 text-right">{t('finance.amount')}</th>
                    <th className="px-5 py-3">{t('common.status')}</th>
                    <th className="px-5 py-3"><span className="sr-only">{t('common.actions')}</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {loading && Array.from({ length: 5 }, (_, i) => (
                    <tr key={i}>{Array.from({ length: 5 }, (_, j) => <td key={j} className="px-5 py-3.5"><SkeletonText width="80%" /></td>)}</tr>
                  ))}
                  {rows.map((row) => (
                    <tr key={row.id} className="align-top hover:bg-sunken/40">
                      <td className="max-w-[280px] px-5 py-3.5">
                        <div className="break-words font-semibold text-ink">{row.title}</div>
                        <div className="text-xs text-ink-soft">{categoryName(row.category)}{row.period ? ` · ${monthLabel(row.period)}` : ''}</div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-ink">{row.dueDate ? formatDate(row.dueDate, i18n.language) : t('paymentPlan.notKnown')}</td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-ink">
                        <div className="font-semibold">{row.amount === null ? t('paymentPlan.notKnown') : money(row.amount)}</div>
                        {row.given > 0 && row.state !== 'paid' && (
                          <div className="text-xs text-ink-soft">{t('paymentPlan.given', { amount: money(row.given) })}</div>
                        )}
                      </td>
                      <td className="px-5 py-3.5"><span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${TONE[row.state]}`}>{stateText(row)}</span></td>
                      <td className="px-5 py-3">
                        {keeps && row.state !== 'paid' && (
                          <div className="flex justify-end gap-2">
                            {row.teacherId
                              ? <Link className={`btn-quiet ${small}`} to={canPaySalary}>{t('paymentPlan.toSalaries')}</Link>
                              : <button className={`btn-primary ${small}`} onClick={() => open('pay', row)}>{t('paymentPlan.pay')}</button>}
                            <button className={`btn-quiet ${small}`} aria-label={`${t('common.edit')}: ${row.title}`} onClick={() => open('edit', row)}><Pencil size={14} /></button>
                            <button className={`btn-quiet ${small}`} aria-label={`${t('common.delete')}: ${row.title}`} onClick={() => open('delete', row)}><Trash2 size={14} /></button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!loading && rows.length === 0 && (
                    <tr><td colSpan="5" className="px-5 py-14 text-center text-ink-soft">{t('paymentPlan.empty')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="plan-history">
            <h2 id="plan-history" className="mb-3 font-display text-xl font-semibold text-ink">{t('finance.history')}</h2>
            <div className={BOX}>
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead>
                  <tr className={HEAD}>
                    <th className="px-5 py-3">{t('purchaseRequests.month')}</th>
                    {['income', 'expenses', 'salaries'].map((c) => <th key={c} className="px-5 py-3 text-right">{t(`paymentPlan.lines.${c}`)}</th>)}
                    <th className="px-5 py-3 text-right">{t('reports.profit')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm tabular-nums">
                  {[...(data?.history ?? [])].reverse().map((h) => (
                    <tr key={h.month} className="hover:bg-sunken/40">
                      <td className="px-5 py-3 text-ink">{monthLabel(h.month)}</td>
                      {['income', 'expenses', 'salaries'].map((c) => <td key={c} className="whitespace-nowrap px-5 py-3 text-right text-ink">{money(h[c])}</td>)}
                      <td className={`whitespace-nowrap px-5 py-3 text-right font-semibold ${h.profit < 0 ? 'text-brick' : 'text-ink'}`}>{money(h.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {dialog && (
        <Modal
          title={dialog.kind === 'edit' ? t(dialog.row ? 'paymentPlan.editTitle' : 'paymentPlan.add') : `${t(dialog.kind === 'pay' ? 'paymentPlan.pay' : 'common.delete')}: ${dialog.row.title}`}
          onClose={() => setDialog(null)}
        >
          <form onSubmit={save} className="space-y-4">
            {dialog.kind === 'edit' && (
              <>
                <div>
                  <label htmlFor="plan-cat" className="field-label">{t('expenses.category')}</label>
                  <select id="plan-cat" className="field" value={dialog.form.category} onChange={set('category')}>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{categoryName(c)}</option>)}
                  </select>
                </div>
                {dialog.form.category === TEACHER ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="plan-teacher" className="field-label">{t('finance.teacher')}</label>
                      <select id="plan-teacher" className="field" required value={dialog.form.teacherId} onChange={set('teacherId')}>
                        <option value="">{t('finance.chooseTeacher')}</option>
                        {(teachers.data?.teachers ?? []).map((x) => <option key={x.id} value={x.id}>{x.fullName}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="plan-period" className="field-label">{t('finance.period')}</label>
                      <input id="plan-period" type="month" className="field" required value={dialog.form.period} onChange={set('period')} />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label htmlFor="plan-title" className="field-label">{t('paymentPlan.what')}</label>
                    <input id="plan-title" className="field" maxLength={100} required value={dialog.form.title} onChange={set('title')} />
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="plan-date" className="field-label">{t('paymentPlan.dueDate')}</label>
                    <input id="plan-date" type="date" className="field" value={dialog.form.dueDate} onChange={set('dueDate')} />
                  </div>
                  <div>
                    <label htmlFor="plan-amount" className="field-label">{t('finance.amount')}</label>
                    <input id="plan-amount" type="number" min="1" step="1" className="field" value={dialog.form.amount} onChange={set('amount')} />
                  </div>
                </div>
                <p className="text-xs text-ink-soft">{t('paymentPlan.unknownHint')}</p>
              </>
            )}
            {dialog.kind === 'pay' && (
              <div>
                <label htmlFor="plan-paid" className="field-label">{t('paymentPlan.paidAmount')}</label>
                <input id="plan-paid" type="number" min="1" step="1" className="field" required value={dialog.form.amount} onChange={set('amount')} />
                <p className="mt-2 text-xs text-ink-soft">{t('paymentPlan.payHint')}</p>
              </div>
            )}
            {dialog.kind === 'delete' && <p className="text-sm text-ink-soft">{t('paymentPlan.deleteHint')}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setDialog(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{t(dialog.kind === 'delete' ? 'common.delete' : 'common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
};

export default PaymentPlan;
