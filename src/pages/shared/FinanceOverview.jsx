import { useTranslation } from 'react-i18next';
import PageHeader from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { Attention, Months, PANEL, Stat } from '../../components/MoneyParts';
import { errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { formatMoney } from '../../lib/money';

// Where the Financier works on each kind of problem. The rest come with a page of the CEO that the Financier has too.
const PAGES = {
  cash_short: 'cash-check', cash_extra: 'cash-check', cash_not_counted: 'cash-check', records: 'cash-check',
  debts: 'debt-calls', debts_undone: 'debt-calls', spike: 'expenses',
};
const linkOf = ({ kind, link }) => (PAGES[kind] ? `/financier/${PAGES[kind]}` : link?.replace('/owner/', '/financier/'));

// Financier front page: what to do first, then the real profit of this month. The same numbers as the CEO sees.
const FinanceOverview = () => {
  const { t, i18n } = useTranslation();
  const { data, error } = useFetch('/api/money-summary');
  const money = (amount) => formatMoney(amount, i18n.language, t);
  const header = <PageHeader title={t('finance.overviewTitle')}>{t('finance.overviewSubtitle')}</PageHeader>;

  if (!data) return <>{header}{error ? <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p> : <Skeleton height="24rem" className="!rounded-xl" />}</>;

  const { forecast: f, debts, history } = data;
  const now = history.at(-1);
  return (
    <>
      {header}
      <Attention items={data.attention} linkOf={linkOf} />
      <dl className={`mb-8 grid overflow-hidden sm:grid-cols-2 xl:grid-cols-3 [&>div]:border-b [&>div]:border-r [&>div]:border-line ${PANEL}`}>
        <Stat label={t('paymentPlan.lines.profit')} value={money(f.profit)} bad={f.profit < 0} />
        <Stat label={t('paymentPlan.lines.expected')} value={money(f.expected)} bad={f.expected < 0} note={f.unknown > 0 ? t('ownerMoney.unknown', { count: f.unknown }) : null} />
        <Stat label={t('ownerMoney.debt')} value={money(debts.total)} bad={debts.total > 0} note={t('ownerMoney.debtors', { count: debts.count })} />
        <Stat label={t('paymentPlan.lines.income')} value={money(f.income)} />
        <Stat label={t('ownerMoney.out')} value={money(now.expenses + now.salaries)} />
      </dl>
      <Months history={history} tableLink="/financier/payment-plan" />
    </>
  );
};

export default FinanceOverview;
