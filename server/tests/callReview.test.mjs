// The call agent: the same transcript always gets the same review (no database needed).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { reviewCall } = require('../services/callReview');
const { DEFAULT_RULES, cleanRules } = require('../services/callRules');

const codes = (review) => review.mistakes.map((m) => m.code);
const lines = (list) => list.map(([speaker, text], i) => ({ speaker, text, start: i * 10, end: i * 10 + 5 }));
const said = (text, check) => reviewCall({ segments: lines([['operator', text]]), check: check ? lines([['operator', check]]) : null }).violations;
const GOOD = 'Assalomu alaykum, mening ismim Dilnoza, Mars IT School. Farzandingiz necha yoshda, qaysi yo\'nalish qiziq? '
  + 'Frontend kursi oyiga 600 ming so\'m, haftada 3 marta soat 15:00 da. Ertaga soat 16:00 da Chilonzor filialiga sinov darsiga keling. Rahmat!';

describe('call agent review', () => {
  it('a good call has no mistakes and no advice', () => {
    const review = reviewCall(GOOD);
    expect(review.scores).toEqual({ politeness: 5, sales: 5, product: 5 });
    expect(review.mistakes).toEqual([]);
    expect(review.advice).toEqual([]);
  });

  it('a price without the course time is a half truth (product skill)', () => {
    const review = reviewCall('Здравствуйте, меня зовут Аня, Mars. Что вас интересует? Курс стоит 600 тысяч сум. Приходите в филиал завтра в 11:00. Спасибо');
    expect(codes(review)).toContain('priceWithoutTime');
    expect(review.scores.product).toBeLessThan(5);
  });

  it('rude words and "free" of the operator drop the scores; up to two pieces of advice with a phrase', () => {
    const review = reviewCall({ segments: lines([['operator', '3 oy tekin o\'qiysiz. Nima, tupoy savol berasizmi?']]) }, { operatorName: 'Aziza' });
    expect(codes(review)).toEqual(expect.arrayContaining(['falsePromise', 'rude']));
    expect(review.scores.politeness).toBe(1);
    expect(review.scores.product).toBeLessThanOrEqual(2);
    expect(review.advice).toHaveLength(2);
    expect(review.advice[0].phrase.uz).toContain('Aziza');
  });

  it('the words of the client are not counted; on one track the score does not drop, a person listens', () => {
    const client = reviewCall({ segments: lines([['client', 'assalomu alaykum, ahmoq, tekinmi?'], ['operator', 'kurs kerakmi']]) });
    expect(client.violations).toEqual([]);
    expect(codes(client)).toContain('noGreeting');
    const oneTrack = reviewCall('Assalomu alaykum, Mars. Ahmoq. Rahmat');
    expect(oneTrack.violations[0].speaker).toBe('unknown');
    expect(oneTrack.scores.politeness).toBe(5);
  });

  it('whole words only: Cyrillic, Latin, apostrophes, exceptions', () => {
    for (const text of ['сиз аҳмоқ', 'jim bo‘l', 'жим бўлинг', '100% natija', 'гарантируем', 'birinchi oy bepul']) expect(said(text), text).toHaveLength(1);
    for (const text of ['сейчас суконный час', 'kafolat bera olmaymiz', 'мы не гарантируем', 'bepul sinov darsi', 'chegirma yo\'q', 'senator']) expect(said(text), text).toEqual([]);
  });

  it('two models: heard twice, heard once, heard only by the second', () => {
    expect(said('kafolat beramiz', 'кафалат берамыз')[0].confirmedTwice).toBe(true);
    expect(said('kafolat beramiz', 'salom yaxshimisiz')[0].confirmedTwice).toBe(false);
    expect(said('salom yaxshimisiz', 'kafolat beramiz')[0].confirmedTwice).toBe(false);
  });

  it('it checks whether the last advice was followed', () => {
    const previous = reviewCall('kurs kerakmi sizga bugun');
    const { followUp } = reviewCall('Assalomu alaykum, mening ismim Aziza, Mars', { previous });
    expect(followUp.done).toContain('noGreeting');
    expect(followUp.again).toContain('noNeed');
  });
});

describe('rules of a call', () => {
  const change = (part) => cleanRules({ ...DEFAULT_RULES, categories: DEFAULT_RULES.categories.map((c) => (c.id === 'rude' ? { ...c, ...part } : c)) });
  it('the draft is valid and nothing in it is lost', () => expect(cleanRules(DEFAULT_RULES)).toEqual(DEFAULT_RULES));
  it('bad amounts, too short stems and missing parts are refused', () => {
    for (const amount of [-1, 0, 1.5, '5000', 1e12]) expect(change({ amount }), String(amount)).toBeNull();
    expect(change({ words: ['ka*'] })).toBeNull();
    expect(change({ say: { uz: '', ru: 'x' } })).toBeNull();
    expect(cleanRules(null)).toBeNull();
    expect(cleanRules({ ...DEFAULT_RULES, categories: [] })).toBeNull();
  });
});
