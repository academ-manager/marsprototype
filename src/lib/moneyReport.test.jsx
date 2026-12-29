import { describe, it, expect } from 'vitest';
import i18next from 'i18next';
import en from '../i18n/locales/en.json';
import ru from '../i18n/locales/ru.json';
import uz from '../i18n/locales/uz.json';
import { moneyReportText } from './moneyReport';

const report = {
  period: 'week', from: '2026-12-14', to: '2026-12-20', finished: false, today: '2026-12-20',
  totals: { income: 2300, expenses: 1500, byCategory: [{ category: 'rent', amount: 1500 }], salaries: 200, result: 600 },
  totalsBefore: { income: 1000, expenses: 0, salaries: 0, result: 1000 },
  cashDays: [
    { date: '2026-12-14', expected: 90, counted: 50, difference: -40 }, { date: '2026-12-15', expected: 70, counted: 70, difference: 0 },
    { date: '2026-12-16', expected: 30, counted: null, difference: null },
  ],
  now: { attention: [{ level: 'check', kind: 'records', count: 3, amount: null }, { level: 'bad', kind: 'cash_short', count: 1, amount: 40 }], debts: { total: 900, count: 4 }, expected: -77, unknown: 1, owed: { amount: 555, unknown: 2 } },
};
const write = async (lng, data = report) => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, resources: { en, ru, uz }, interpolation: { escapeValue: false } });
  return moneyReportText(data, i18n.t, lng);
};

describe('money report text', () => {
  it.each(['en', 'ru', 'uz'])('is complete in %s', async (lng) => {
    const text = await write(lng);
    expect(text).not.toMatch(/undefined|null|NaN|\{\{|moneyReport\.|ownerMoney\.|expenses\./);
    expect(text.split('\n')).toHaveLength(25);
  });

  it('says plainly what is short, not counted and not finished, the worst first', async () => {
    const text = await write('uz');
    expect(text).toContain('Hafta tugamagan');
    expect(text).toContain("14-dek 2026: 40 so'm kam (bo'lishi kerak 90 so'm, sanalgan 50 so'm)");
    expect(text).toContain("16-dek 2026: kassa sanalmagan, bo'lishi kerak 30 so'm");
    expect(text).toContain("[Muammo] Kassa kam chiqqan kunlar: 1 (40 so'm)");
    expect(text).toMatch(/hali berilmagan .*: 555 so'm\. Narxi qo'yilmagan, .*: 2/);
    expect(text.indexOf('[Muammo]')).toBeLessThan(text.indexOf('[Tekshirish]'));
  });

  it('says so when there was no cash and nothing needs attention', async () => {
    const text = await write('uz', { ...report, finished: true, cashDays: [], now: { ...report.now, attention: [], owed: { amount: 0, unknown: 0 } } });
    expect(text).toContain("naqd pul bo'lmagan");
    expect(text).toContain("e'tibor kerak bo'lgan ish yo'q");
    expect(text).not.toContain('tugamagan');
    expect(text).not.toContain('hali berilmagan');
  });
});
