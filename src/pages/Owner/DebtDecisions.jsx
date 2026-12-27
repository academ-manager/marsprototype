import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import Modal from '../../components/Modal';
import { PANEL, TITLE } from '../../components/MoneyParts';
import { api, errorText } from '../../lib/api';
import { formatDate, todayIso } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const DECISIONS = ['wait', 'freeze', 'stop'];
const DECIDED = ['freeze', 'stop', 'wait']; // the CEO has decided and may change it

// Debts where calls did not help. The CEO decides, a person carries it out: the site freezes nobody.
const DebtDecisions = ({ debts, onSaved }) => {
  const { t, i18n } = useTranslation();
  const role = useSelector((state) => state.auth.user?.role);
  const [form, setForm] = useState(null); // { debt, decision, until, note }
  const [saving, setSaving] = useState(false);
  if (!debts.length) return null;

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { decision, until, note } = form;
      await api(`/api/money-summary/debts/${form.debt.studentId}/decision`, { method: 'POST', body: { decision, note, ...(decision === 'wait' ? { until } : {}) } });
      toast.success(t('debtDecision.saved'));
      setForm(null);
      onSaved();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="money-decide" className="mb-8">
      <h2 id="money-decide" className={TITLE}>{t('debtDecision.title')}</h2>
      <p className="mb-3 mt-1 text-sm text-ink-soft">{t('debtDecision.hint')}</p>
      <ul className={`divide-y divide-line text-sm ${PANEL}`}>
        {debts.map((d) => (
          <li key={d.studentId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
            <div className="min-w-[180px] flex-1">
              <div className="font-semibold text-ink">{d.studentName}</div>
              <div className="text-xs text-ink-soft">
                {[d.since && t('ownerMoney.since', { date: formatDate(d.since, i18n.language) }), t(`debtCalls.steps.${d.step}`, { date: d.stepDate ? formatDate(d.stepDate, i18n.language) : '' })].filter(Boolean).join(' · ')}
              </div>
            </div>
            <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(d.debt, i18n.language, t)}</span>
            {role === 'Owner' && (
              <button className="btn-quiet whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => setForm({ debt: d, decision: 'wait', until: '', note: '' })}>
                {t(DECIDED.includes(d.step) ? 'debtDecision.change' : 'debtDecision.decide')}
              </button>
            )}
          </li>
        ))}
      </ul>

      {form && (
        <Modal title={t('debtDecision.for', { name: form.debt.studentName })} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-4">
            <fieldset>
              <legend className="field-label">{t('debtDecision.decision')}</legend>
              <div className="space-y-2">
                {DECISIONS.map((d) => (
                  <label key={d} className="flex cursor-pointer items-center gap-3 rounded-lg border border-line px-3.5 py-2.5 text-sm text-ink hover:bg-sunken/60">
                    <input type="radio" name="decision" className="accent-mars" value={d} checked={form.decision === d} onChange={() => setForm({ ...form, decision: d })} />
                    {t(`debtDecision.options.${d}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            {form.decision === 'wait' && (
              <div>
                <label htmlFor="decision-until" className="field-label">{t('debtDecision.until')}</label>
                <input id="decision-until" type="date" className="field" required min={todayIso()} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} />
              </div>
            )}
            <div>
              <label htmlFor="decision-note" className="field-label">{t('finance.note')}</label>
              <input id="decision-note" className="field" maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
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

export default DebtDecisions;
