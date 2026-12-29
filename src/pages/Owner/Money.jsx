import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageHeader from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { Attention, Months, PANEL, Stat, TITLE } from '../../components/MoneyParts';
import { errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';
import DebtDecisions from './DebtDecisions';

// The money of the school on one screen: first what the CEO has to look at, then the numbers.
const Money = () => {
  const { t, i18n } = useTranslation();
  const { data, error, reload } = useFetch('/api/money-summary');
  const money = (amount) => formatMoney(amount, i18n.language, t);

  if (!data) {
    return (
      <>
        <PageHeader title={t('ownerMoney.title')}>{t('ownerMoney.hint')}</PageHeader>
        {error ? <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p> : <Skeleton height="24rem" className="!rounded-xl" />}
      </>
    );
  }

  const { forecast: f, owed, toCome, history, debts, cashDays, incomeBefore, spikes } = data;
  const change = incomeBefore > 0 ? Math.round(((f.income - incomeBefore) / incomeBefore) * 100) : null;

  return (
    <>
      <PageHeader title={t('ownerMoney.title')}>{t('ownerMoney.hint')}</PageHeader>

      <Attention items={data.attention} linkOf={(item) => item.link} />

      <DebtDecisions debts={debts.decide} onSaved={reload} />

      <dl className={`grid overflow-hidden sm:grid-cols-2 xl:grid-cols-4 [&>div]:border-b [&>div]:border-r [&>div]:border-line ${PANEL}`}>
        <Stat label={t('paymentPlan.lines.expected')} value={money(f.expected)} bad={f.expected < 0} note={f.unknown > 0 ? t('ownerMoney.unknown', { count: f.unknown }) : null} />
        <Stat label={t('paymentPlan.lines.profit')} value={money(f.profit)} bad={f.profit < 0} />
        <Stat
          label={t('paymentPlan.lines.income')} value={money(f.income)}
          note={change === null ? t('ownerMoney.noCompare') : t('ownerMoney.change', { percent: `${change > 0 ? '+' : ''}${change}%` })}
        />
        <Stat label={t('ownerMoney.debt')} value={money(debts.total)} bad={debts.total > 0} note={t('ownerMoney.debtors', { count: debts.count })} />
      </dl>

      {(owed.amount > 0 || owed.unknown > 0) && (
        <p className="mt-3 text-sm text-ink-soft">
          {t('ownerMoney.owed')}: <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{money(owed.amount)}</span>
          {owed.unknown > 0 && `. ${t('ownerMoney.owedUnknown', { count: owed.unknown })}`}
        </p>
      )}

      {toCome.known > 0 && (
        <p className="mt-3 text-sm text-ink-soft">
          {t('ownerMoney.toCome')}: <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{money(toCome.left)}</span>
          {toCome.late > 0 && `. ${t('payDays.late', { amount: money(toCome.late) })}`}
          {toCome.unknown > 0 && `. ${t('payDays.noAgreement', { count: toCome.unknown })}`}
          {' '}<Link to="/owner/pay-days" className="font-semibold text-mars hover:text-mars-deep">{t('ownerMoney.open')} →</Link>
        </p>
      )}

      <Months history={history} tableLink="/owner/payment-plan" />

      {spikes.length > 0 && (
        <section aria-labelledby="money-spikes" className="mt-8">
          <h2 id="money-spikes" className={`mb-3 ${TITLE}`}>{t('ownerMoney.spikes')}</h2>
          <ul className={`divide-y divide-line text-sm ${PANEL}`}>
            {spikes.map((s) => (
              <li key={s.category} className="flex items-start justify-between gap-4 px-5 py-3.5">
                <div>
                  <div className="font-semibold text-ink">{t(`expenses.categories.${s.category}`)}</div>
                  <div className="text-xs text-ink-soft">{t('ownerMoney.spikeLine', { before: money(s.before), now: money(s.now) })}</div>
                </div>
                <span className="whitespace-nowrap font-semibold tabular-nums text-ochre">+{s.percent}%</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="money-debts">
          <h2 id="money-debts" className={`mb-3 ${TITLE}`}>{t('ownerMoney.topDebts')}</h2>
          <ul className={`divide-y divide-line text-sm ${PANEL}`}>
            {debts.top.map((d) => (
              <li key={d.studentId} className="flex items-start justify-between gap-4 px-5 py-3.5">
                <div className="min-w-0">
                  <div className="font-semibold text-ink">{d.studentName}</div>
                  <div className="text-xs text-ink-soft">
                    {[d.since && t('ownerMoney.since', { date: formatDate(d.since, i18n.language) }), t(`debtCalls.steps.${d.step}`, { date: d.stepDate ? formatDate(d.stepDate, i18n.language) : '' })].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{money(d.debt)}</span>
              </li>
            ))}
            {debts.top.length === 0 && <li className="px-5 py-6 text-ink-soft">{t('ownerMoney.noDebts')}</li>}
          </ul>
        </section>
        <section aria-labelledby="money-cash">
          <h2 id="money-cash" className={`mb-3 ${TITLE}`}>{t('ownerMoney.cash')}</h2>
          <ul className={`divide-y divide-line text-sm ${PANEL}`}>
            {cashDays.map((d) => (
              <li key={d.date} className="flex items-start justify-between gap-4 px-5 py-3.5">
                <div>
                  <div className="font-semibold text-ink">{formatDate(d.date, i18n.language)}</div>
                  <div className="text-xs text-ink-soft">{t('ownerMoney.cashLine', { expected: money(d.expected), counted: money(d.counted) })}</div>
                </div>
                <span className={`whitespace-nowrap font-semibold tabular-nums ${d.difference < 0 ? 'text-brick' : 'text-ochre'}`}>{d.difference > 0 ? '+' : ''}{money(d.difference)}</span>
              </li>
            ))}
            {cashDays.length === 0 && <li className="px-5 py-6 text-ink-soft">{t('ownerMoney.noCash')}</li>}
          </ul>
        </section>
      </div>
    </>
  );
};

export default Money;
