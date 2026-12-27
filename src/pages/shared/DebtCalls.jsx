import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Phone } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { todayIso, formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';
import LowBalances from './LowBalances';

const RESULTS = ['no_answer', 'promised', 'refused'];
const TO_CALL = ['call', 'call_again', 'promise_today'];
const TO_DECIDE = ['refused', 'promise_broken', 'wait_over'];
const TO_DO = ['freeze', 'stop']; // the CEO decided, a person has to do it
const QUIET = ['waiting', 'wait', 'frozen', 'stopped'];

const tone = (step) => {
  if (TO_DECIDE.includes(step) || TO_DO.includes(step)) return 'bg-brick-tint text-brick';
  return QUIET.includes(step) ? 'bg-sky-tint text-sky' : 'bg-ochre-tint text-ochre';
};

// Admin and Financier: students with a balance below zero, and what each of them answered on the phone.
const DebtCalls = () => {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState(null); // { student, result, promiseDate }
  const [saving, setSaving] = useState(false);
  const list = useFetch('/api/finance/debts');
  const debts = list.data?.debts ?? [];
  const money = (amount) => formatMoney(amount, i18n.language, t);
  const count = (steps) => debts.filter((d) => steps.includes(d.step)).length;

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const body = { result: form.result, ...(form.result === 'promised' ? { promiseDate: form.promiseDate } : {}) };
      await api(`/api/finance/debts/${form.student.studentId}/calls`, { method: 'POST', body });
      toast.success(t('debtCalls.saved'));
      setForm(null);
      list.reload();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  const summary = [
    ['total', money(list.data?.total ?? 0)],
    ['count', debts.length],
    ['toCall', count(TO_CALL)],
    ['needsDecision', count(TO_DECIDE)],
  ];

  return (
    <>
      <PageHeader title={t('debtCalls.title')}>{t('debtCalls.hint')}</PageHeader>

      {list.error && <p role="alert" className="mb-5 text-sm text-brick">{errorText(t, list.error)}</p>}

      {!list.error && (
        <>
          <dl className="mb-6 grid grid-cols-2 gap-x-8 gap-y-4 lg:grid-cols-4">
            {summary.map(([key, value]) => (
              <div key={key}>
                <dt className="text-sm text-ink-soft">{t(`debtCalls.${key}`)}</dt>
                <dd className="mt-1 font-display text-2xl font-semibold text-ink">{list.loading ? <SkeletonText width="5rem" /> : value}</dd>
              </div>
            ))}
          </dl>

          <div className="relative overflow-x-auto rounded-xl border border-line bg-card">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                  <th className="px-5 py-3">{t('common.name')}</th>
                  <th className="px-5 py-3 text-right">{t('debtCalls.debt')}</th>
                  <th className="px-5 py-3">{t('debtCalls.since')}</th>
                  <th className="px-5 py-3">{t('debtCalls.next')}</th>
                  <th className="px-5 py-3"><span className="sr-only">{t('common.actions')}</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.loading && Array.from({ length: 5 }, (_, i) => (
                  <tr key={i}>{Array.from({ length: 5 }, (_, j) => <td key={j} className="px-5 py-3.5"><SkeletonText width="80%" /></td>)}</tr>
                ))}
                {debts.map((d) => (
                  <tr key={d.studentId} className="align-top hover:bg-sunken/40">
                    <td className="max-w-[320px] px-5 py-3.5">
                      <div className="text-sm font-semibold text-ink">{d.studentName}</div>
                      <div className="text-xs text-ink-soft">
                        {[d.groups.join(', '), d.status !== 'active' && t(`peoplePage.${d.status}`)].filter(Boolean).join(' · ') || t('students.noGroup')}
                      </div>
                      {d.attended && (
                        <p className="mt-1.5 text-xs font-medium text-ochre">{t('debtCalls.attended', { date: formatDate(d.attended, i18n.language, { day: 'numeric', month: 'long' }) })}</p>
                      )}
                      {d.notOnBalance > 0 && (
                        <p className="mt-1.5 text-xs font-medium text-brick">{t('debtCalls.notOnBalance', { amount: money(d.notOnBalance) })}</p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right text-sm font-semibold tabular-nums text-ink">{money(d.debt)}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-sm text-ink-soft">
                      {d.since ? formatDate(d.since, i18n.language) : t('debtCalls.unknown')}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${tone(d.step)}`}>
                        {t(`debtCalls.steps.${d.step}`, { date: formatDate(d.stepDate, i18n.language, { day: 'numeric', month: 'long' }) })}
                      </span>
                      {d.decision?.note && <p className="mt-1.5 max-w-[260px] text-xs text-ink-soft">{t('debtCalls.ceoNote', { note: d.decision.note })}</p>}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        className="btn-quiet whitespace-nowrap !px-3 !py-1.5 text-xs"
                        onClick={() => setForm({ student: d, result: 'promised', promiseDate: '' })}
                      >
                        <Phone size={14} /> {t('debtCalls.record')}
                      </button>
                    </td>
                  </tr>
                ))}
                {!list.loading && debts.length === 0 && (
                  <tr><td colSpan="5" className="px-5 py-14 text-center text-sm text-ink-soft">{t('debtCalls.empty')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <LowBalances />

      {form && (
        <Modal title={t('debtCalls.recordFor', { name: form.student.studentName })} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-4">
            <fieldset>
              <legend className="field-label">{t('debtCalls.result')}</legend>
              <div className="space-y-2">
                {RESULTS.map((r) => (
                  <label key={r} className="flex cursor-pointer items-center gap-3 rounded-lg border border-line px-3.5 py-2.5 text-sm text-ink hover:bg-sunken/60">
                    <input type="radio" name="result" className="accent-mars" value={r} checked={form.result === r} onChange={() => setForm({ ...form, result: r })} />
                    {t(`debtCalls.results.${r}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            {form.result === 'promised' && (
              <div>
                <label htmlFor="debt-promise" className="field-label">{t('debtCalls.promiseDate')}</label>
                <input
                  id="debt-promise" type="date" className="field" required min={todayIso()}
                  value={form.promiseDate} onChange={(e) => setForm({ ...form, promiseDate: e.target.value })}
                />
              </div>
            )}
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setForm(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
};

export default DebtCalls;
