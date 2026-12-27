import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Copy } from 'lucide-react';
import { errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { formatMoney } from '../../lib/money';

// Students whose balance does not pay for the next lesson: remind them before there is a debt.
// The button copies a ready text, a person sends it.
const LowBalances = () => {
  const { t, i18n } = useTranslation();
  const { data, error } = useFetch('/api/finance/low-balances');
  const money = (amount) => formatMoney(amount, i18n.language, t);

  const copy = async (student) => {
    try {
      await navigator.clipboard.writeText(t('lowBalance.text', { name: student.studentName, balance: money(student.balance), price: money(data.lessonPrice) }));
      toast.success(t('moneyReport.copied'));
    } catch {
      toast.error(t('moneyReport.copyFailed'));
    }
  };

  return (
    <section aria-labelledby="low-balance" className="mt-10">
      <h2 id="low-balance" className="font-display text-xl font-semibold text-ink">{t('lowBalance.title')}</h2>
      <p className="mb-3 mt-1 text-sm text-ink-soft">{t('lowBalance.hint')}</p>
      {error && <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p>}
      {data && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-card text-sm">
          {data.students.map((s) => (
            <li key={s.studentId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
              <div className="min-w-[180px] flex-1">
                <div className="font-semibold text-ink">{s.studentName}</div>
                <div className="text-xs text-ink-soft">{s.groups.join(', ')}</div>
                {s.notOnBalance > 0 && <p className="mt-1.5 text-xs font-medium text-brick">{t('lowBalance.notOnBalance', { amount: money(s.notOnBalance) })}</p>}
              </div>
              <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{money(s.balance)}</span>
              {!s.notOnBalance && (
                <button className="btn-quiet whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => copy(s)}><Copy size={14} /> {t('lowBalance.copy')}</button>
              )}
            </li>
          ))}
          {data.students.length === 0 && <li className="px-5 py-6 text-ink-soft">{t('lowBalance.empty')}</li>}
        </ul>
      )}
    </section>
  );
};

export default LowBalances;
