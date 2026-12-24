// The call agent: the same transcript always gets the same review (no database needed).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { reviewCall } = require('../services/callReview');

const codes = (review) => review.mistakes.map((m) => m.code);

describe('call agent review', () => {
  it('a good call: greeting, need, price with the time, invitation with a time', () => {
    const review = reviewCall('Assalomu alaykum, meni ismim Dilnoza, Mars IT School. Farzandingiz necha yoshda, qaysi yo\'nalish qiziq? '
      + 'Frontend kursi oyiga 600 ming so\'m, haftada 3 marta soat 15:00 da. Ertaga soat 16:00 da Chilonzor filialiga sinov darsiga keling. Rahmat!');
    expect(review.scores).toEqual({ politeness: 5, sales: 5, product: 5 });
    expect(review.mistakes).toEqual([]);
  });

  it('a price without the course time is a half truth (product skill)', () => {
    const review = reviewCall('Здравствуйте, меня зовут Аня, Mars. Что вас интересует? Курс стоит 600 тысяч сум. Приходите в филиал завтра в 11:00. Спасибо');
    expect(codes(review)).toContain('priceWithoutTime');
    expect(review.scores.product).toBeLessThan(5);
  });

  it('"free" is a false promise; rude words drop politeness to 1', () => {
    const review = reviewCall('Salom. 3 oy tekin o\'qiysiz, keyin to\'laysiz. Nima, tupoy savol berasizmi? filialga keling');
    expect(codes(review)).toEqual(expect.arrayContaining(['falsePromise', 'rude']));
    expect(review.scores.politeness).toBe(1);
    expect(review.scores.product).toBeLessThanOrEqual(2);
  });

  it('no greeting, no need, no invitation: the sales skill sees it', () => {
    const review = reviewCall('Ну курс есть, цена 500 тысяч, расписание три раза в неделю, думайте сами');
    expect(codes(review)).toEqual(expect.arrayContaining(['noGreeting', 'noNeed', 'noInvite']));
    expect(review.scores.sales).toBe(1);
    expect(review.idealScript[0]).toBe('greet');
  });
});
