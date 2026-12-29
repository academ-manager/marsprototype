import { formatDate } from './format';
import { formatMoney } from './money';

const LEVELS = ['bad', 'decide', 'check'];

// The report for the CEO as plain text, ready to copy into a message. Every number comes from the server:
// nothing is counted here, and what nobody wrote down is called unknown.
export const moneyReportText = (r, t, language) => {
  const money = (amount) => formatMoney(amount, language, t);
  const day = (date) => formatDate(date, language);
  const line = (name, field) => `- ${name}: ${money(r.totals[field])} (${t('moneyReport.before', { amount: money(r.totalsBefore[field]) })})`;

  const cash = r.cashDays.map((d) => {
    if (d.counted === null) return `- ${day(d.date)}: ${t('moneyReport.notCounted', { expected: money(d.expected) })}`;
    if (d.difference === 0) return `- ${day(d.date)}: ${t('moneyReport.cashOk', { counted: money(d.counted) })}`;
    const text = d.difference < 0 ? 'moneyReport.cashShort' : 'moneyReport.cashExtra';
    return `- ${day(d.date)}: ${t(text, { amount: money(Math.abs(d.difference)), expected: money(d.expected), counted: money(d.counted) })}`;
  });
  const items = LEVELS.flatMap((level) => r.now.attention.filter((item) => item.level === level)).map((item) => (
    `- [${t(`ownerMoney.levels.${item.level}`)}] ${t(`ownerMoney.items.${item.kind}`, { count: item.count })}${item.amount === null ? '' : ` (${money(item.amount)})`}`
  ));

  return [
    r.period === 'day' ? t('moneyReport.dayTitle', { date: day(r.from) }) : t('moneyReport.weekTitle', { from: day(r.from), to: day(r.to) }),
    ...(r.finished ? [] : [t(`moneyReport.notFinished.${r.period}`)]),
    '',
    t('moneyReport.money'),
    line(t('ownerMoney.in'), 'income'),
    line(t('moneyReport.expenses'), 'expenses'),
    ...r.totals.byCategory.map((c) => `  · ${t(`expenses.categories.${c.category}`)}: ${money(c.amount)}`),
    line(t('moneyReport.salaries'), 'salaries'),
    line(t('moneyReport.result'), 'result'),
    '',
    t('moneyReport.cash'),
    ...(cash.length ? cash : [`- ${t('moneyReport.noCash')}`]),
    '',
    t('moneyReport.now', { date: day(r.today) }),
    `- ${t('ownerMoney.debt')}: ${money(r.now.debts.total)}. ${t('ownerMoney.debtors', { count: r.now.debts.count })}`,
    `- ${t('moneyReport.expected')}: ${money(r.now.expected)}${r.now.unknown > 0 ? `. ${t('ownerMoney.unknown', { count: r.now.unknown })}` : ''}`,
    ...(r.now.owed.amount > 0 || r.now.owed.unknown > 0
      ? [`- ${t('ownerMoney.owed')}: ${money(r.now.owed.amount)}${r.now.owed.unknown > 0 ? `. ${t('ownerMoney.owedUnknown', { count: r.now.owed.unknown })}` : ''}`] : []),
    '',
    t('ownerMoney.look'),
    ...(items.length ? items : [`- ${t('ownerMoney.nothing')}`]),
    '',
    t('moneyReport.source'),
  ].join('\n');
};
