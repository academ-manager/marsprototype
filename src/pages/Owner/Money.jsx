import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageHeader from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';

const LEVELS = ['bad', 'decide', 'check'];
const TONE = { bad: 'bg-brick-tint text-brick', decide: 'bg-ochre-tint text-ochre', check: 'bg-sky-tint text-sky' };
const PANEL = 'rounded-xl border border-line bg-card';
const TITLE = 'font-display text-xl font-semibold text-ink';

const Stat = ({ label, value, note, bad }) => (
  <div className="px-6 py-5">
    <dt className="text-sm text-ink-soft">{label}</dt>
    <dd className={`mt-1 font-display text-2xl font-semibold leading-tight tracking-tight tabular-nums ${bad ? 'text-brick' : 'text-ink'}`}>{value}</dd>
    {note && <dd className="mt-1 text-xs text-ink-soft">{note}</dd>}
  </div>
);

// The money of the school on one screen: first what the CEO has to look at, then the numbers. Nothing is changed here.
const Money = () => {
  const { t, i18n } = useTranslation();
  const { data, error } = useFetch('/api/money-summary');
  const money = (amount) => formatMoney(amount, i18n.language, t);

  if (!data) {
    return (
      <>
        <PageHeader title={t('ownerMoney.title')}>{t('ownerMoney.hint')}</PageHeader>
        {error ? <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p> : <Skeleton height="24rem" className="!rounded-xl" />}
      </>
    );
  }

  const { forecast: f, owed, history, debts, cashDays, incomeBefore, spikes } = data;
  const change = incomeBefore > 0 ? Math.round(((f.income - incomeBefore) / incomeBefore) * 100) : null;
  const spent = (h) => h.expenses + h.salaries;
  const peak = Math.max(1, ...history.flatMap((h) => [h.income, spent(h)]));

  return (
    <>
      <PageHeader title={t('ownerMoney.title')}>{t('ownerMoney.hint')}</PageHeader>

      <section aria-labelledby="money-look" className="mb-8">
        <h2 id="money-look" className={`mb-3 ${TITLE}`}>{t('ownerMoney.look')}</h2>
        {data.attention.length === 0 && <p className={`${PANEL} px-5 py-6 text-sm text-ink-soft`}>{t('ownerMoney.nothing')}</p>}
        {data.attention.length > 0 && (
          <ul className={`divide-y divide-line ${PANEL}`}>
            {LEVELS.flatMap((level) => data.attention.filter((item) => item.level === level)).map((item) => (
              <li key={item.kind} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 text-sm">
                <span className={`w-28 shrink-0 rounded-md px-2 py-1 text-center text-xs font-semibold ${TONE[item.level]}`}>{t(`ownerMoney.levels.${item.level}`)}</span>
                <span className="min-w-[180px] flex-1 font-medium text-ink">{t(`ownerMoney.items.${item.kind}`, { count: item.count })}</span>
                {item.amount !== null && <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{money(item.amount)}</span>}
                {item.link && <Link to={item.link} className="font-semibold text-mars hover:text-mars-deep">{t('ownerMoney.open')} →</Link>}
              </li>
            ))}
          </ul>
        )}
      </section>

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

      <section aria-labelledby="money-months" className={`mt-8 p-6 ${PANEL}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="money-months" className={TITLE}>{t('finance.history')}</h2>
          <div className="flex gap-4 text-xs text-ink-soft">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-moss" />{t('ownerMoney.in')}</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-sky" />{t('ownerMoney.out')}</span>
          </div>
        </div>
        <ul className="mt-6 grid grid-cols-6 gap-2 sm:gap-3">
          {history.map((h) => (
            <li key={h.month} className="flex min-w-0 flex-col items-center">
              <div className="flex h-44 w-full items-end justify-center gap-1.5">
                <div className="w-1/3 max-w-[28px] rounded-t bg-moss" style={{ height: `${(h.income / peak) * 100}%` }} title={`${t('ownerMoney.in')}: ${money(h.income)}`} />
                <div className="w-1/3 max-w-[28px] rounded-t bg-sky" style={{ height: `${(spent(h) / peak) * 100}%` }} title={`${t('ownerMoney.out')}: ${money(spent(h))}`} />
              </div>
              <span className="mt-2 text-xs font-medium text-ink-soft">{formatDate(`${h.month}-01`, i18n.language, { month: 'short' }).replace(/^1-/, '')}</span>
            </li>
          ))}
        </ul>
        <Link to="/owner/payment-plan" className="mt-5 inline-flex text-sm font-semibold text-mars hover:text-mars-deep">{t('ownerMoney.table')} →</Link>
      </section>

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
                    {[d.since && t('ownerMoney.since', { date: formatDate(d.since, i18n.language) }), t(`debtCalls.steps.${d.step}`, { date: d.promiseDate ? formatDate(d.promiseDate, i18n.language) : '' })].filter(Boolean).join(' · ')}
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
