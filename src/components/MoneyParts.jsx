import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { formatDate } from '../lib/format';
import { formatMoney } from '../lib/money';

// Parts of the two money screens: the first page of the Financier and the money page of the CEO.
const LEVELS = ['bad', 'decide', 'check'];
const TONE = { bad: 'bg-brick-tint text-brick', decide: 'bg-ochre-tint text-ochre', check: 'bg-sky-tint text-sky' };
export const PANEL = 'rounded-xl border border-line bg-card';
export const TITLE = 'font-display text-xl font-semibold text-ink';

export const Stat = ({ label, value, note, bad }) => (
  <div className="px-6 py-5">
    <dt className="text-sm text-ink-soft">{label}</dt>
    <dd className={`mt-1 font-display text-2xl font-semibold leading-tight tracking-tight tabular-nums ${bad ? 'text-brick' : 'text-ink'}`}>{value}</dd>
    {note && <dd className="mt-1 text-xs text-ink-soft">{note}</dd>}
  </div>
);

// What needs attention, the worst first. linkOf(item) = the page of this role, or null.
export const Attention = ({ items, linkOf }) => {
  const { t, i18n } = useTranslation();
  const money = (amount) => formatMoney(amount, i18n.language, t);
  return (
    <section aria-labelledby="money-look" className="mb-8">
      <h2 id="money-look" className={`mb-3 ${TITLE}`}>{t('ownerMoney.look')}</h2>
      {items.length === 0 && <p className={`${PANEL} px-5 py-6 text-sm text-ink-soft`}>{t('ownerMoney.nothing')}</p>}
      {items.length > 0 && (
        <ul className={`divide-y divide-line ${PANEL}`}>
          {LEVELS.flatMap((level) => items.filter((item) => item.level === level)).map((item) => (
            <li key={item.kind} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 text-sm">
              <span className={`w-28 shrink-0 rounded-md px-2 py-1 text-center text-xs font-semibold ${TONE[item.level]}`}>{t(`ownerMoney.levels.${item.level}`)}</span>
              <span className="min-w-[180px] flex-1 font-medium text-ink">{t(`ownerMoney.items.${item.kind}`, { count: item.count })}</span>
              {item.amount !== null && <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{money(item.amount)}</span>}
              {linkOf(item) && <Link to={linkOf(item)} className="font-semibold text-mars hover:text-mars-deep">{t('ownerMoney.open')} →</Link>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

// Six months side by side: the money that came in, and the money that went out with the salaries.
export const Months = ({ history, tableLink }) => {
  const { t, i18n } = useTranslation();
  const money = (amount) => formatMoney(amount, i18n.language, t);
  const spent = (h) => h.expenses + h.salaries;
  const peak = Math.max(1, ...history.flatMap((h) => [h.income, spent(h)]));
  return (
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
      <Link to={tableLink} className="mt-5 inline-flex text-sm font-semibold text-mars hover:text-mars-deep">{t('ownerMoney.table')} →</Link>
    </section>
  );
};
