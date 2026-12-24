// The call agent: it reads the transcript of a call and checks the operator with three skills.
//   politeness - greeted, introduced themselves, said thank you, no rude words
//   sales      - asked about the need, invited to a branch at a set time
//   product    - said the price AND the time of the course together; no false promises
// The code decides the scores, so the same call always gets the same review. Its character is a strict
// controller (the decision of the Head of Sales): facts only, no praise. Works in Uzbek (Latin and Cyrillic) and Russian.
const { DEFAULT_RULES, tokens, hasAny, findViolations } = require('./callRules');

const WORDS = {
  greeting: ['assalom*', 'salom*', 'здравствуйте', 'добрый день', 'добрый вечер', 'доброе утро', 'hello', 'good morning', 'good afternoon'],
  introduce: ['mars*', 'ismim', 'меня зовут', 'bezovta qil*', 'беспокою', 'my name is'],
  thanks: ['rahmat*', 'рахмат*', 'спасибо', 'благодарю', 'thank*'],
  need: ["qaysi yo'nalish*", 'nima qiziq*', 'necha yosh*', 'qancha yosh*', 'что вас интерес*', 'какое направление', 'сколько лет', 'maqsad*', 'цель', 'how old'],
  invite: ['filial*', 'филиал*', 'keling*', 'приходите', 'пробн*', 'sinov dars*', 'trial', 'branch'],
  time: ['soat*', 'час*', '00', '30', 'ertaga*', 'завтра', 'dushanba*', 'понедельник*', 'kuni', 'tomorrow'],
  price: ["so'm*", 'сум', 'сўм', 'ming*', 'тысяч*', 'narx*', 'цена', 'стоит', 'стоимост*', 'price'],
  schedule: ['haftada', 'в неделю', 'раз в', 'kun ora', 'через день', 'jadval*', 'расписан*', 'davomiyligi', 'oy davom*', 'месяц*', 'per week'],
};
// A mistake -> the step of the script that corrects it. The steps in the order of advice.
const FIX = {
  noGreeting: 'greet', noIntroduce: 'greet', noNeed: 'need', noInvite: 'invite', noVisitTime: 'invite', priceWithoutTime: 'price', noPrice: 'price', noThanks: 'thank',
};
const ORDER = ['greet', 'need', 'invite', 'price', 'thank'];
const MIN_QUALITY = 0.5;
const MAX_ADVICE = 2;
const clamp = (n) => Math.max(1, Math.min(5, n));

// A text without a recording: nobody knows who spoke.
const fromText = (text) => ({ segments: [{ start: 0, end: 0, speaker: 'unknown', text: String(text ?? '') }] });

// call: { segments, check, quality, separated } or a plain text. previous = the last review of this operator.
// The mistakes are codes; the browser shows them in the user's language.
const reviewCall = (call, { rules = DEFAULT_RULES, operatorName = '', previous = null } = {}) => {
  const transcript = typeof call === 'string' ? fromText(call) : call;
  const words = tokens(transcript.segments.filter((s) => s.speaker !== 'client').map((s) => s.text).join(' '));
  const has = (list) => hasAny(words, list);
  const violations = findViolations(transcript, rules);
  const of = (...ids) => violations.filter((v) => ids.includes(v.category));
  // The score drops only when it was surely the operator; otherwise a person listens first.
  const surely = (list) => list.some((v) => v.speaker === 'operator');
  const said = (list) => [...new Set(list.map((v) => v.word))];
  const mistakes = [];

  let politeness = 5;
  if (!has(WORDS.greeting)) { politeness -= 2; mistakes.push({ skill: 'politeness', code: 'noGreeting' }); }
  if (!has(WORDS.introduce)) { politeness -= 1; mistakes.push({ skill: 'politeness', code: 'noIntroduce' }); }
  if (!has(WORDS.thanks)) { politeness -= 1; mistakes.push({ skill: 'politeness', code: 'noThanks' }); }
  const rude = of('rude');
  if (rude.length) { if (surely(rude)) politeness = 1; mistakes.push({ skill: 'politeness', code: 'rude', words: said(rude) }); }

  let sales = 5;
  if (!has(WORDS.need)) { sales -= 2; mistakes.push({ skill: 'sales', code: 'noNeed' }); }
  const invited = has(WORDS.invite);
  if (!invited) { sales -= 2; mistakes.push({ skill: 'sales', code: 'noInvite' }); }
  if (invited && !has(WORDS.time)) { sales -= 1; mistakes.push({ skill: 'sales', code: 'noVisitTime' }); }

  // Product: a price without the time of the course is a half truth (a cheap course at a bad hour).
  let product = 5;
  const price = has(WORDS.price);
  if (price && !has(WORDS.schedule)) { product -= 2; mistakes.push({ skill: 'product', code: 'priceWithoutTime' }); }
  if (!price) { product -= 1; mistakes.push({ skill: 'product', code: 'noPrice' }); }
  const promises = of('falsePromise', 'freeOffer');
  if (promises.length) { if (surely(promises)) product = Math.min(product, 2); mistakes.push({ skill: 'product', code: 'falsePromise', words: said(promises) }); }

  // Up to two pieces of advice, each with a ready phrase.
  const advice = [];
  for (const { code } of mistakes.filter((m) => FIX[m.code]).sort((a, b) => ORDER.indexOf(FIX[a.code]) - ORDER.indexOf(FIX[b.code]))) {
    if (advice.length >= MAX_ADVICE || advice.some((a) => FIX[a.code] === FIX[code])) continue;
    const phrase = (language) => rules.script[language].find((s) => s.step === FIX[code]).text.replace(/\{(operator|оператор)\}/g, operatorName || '…');
    advice.push({ code, phrase: { uz: phrase('uz'), ru: phrase('ru') } });
  }
  const now = new Set(mistakes.map((m) => m.code));
  const asked = (previous?.mistakes ?? []).map((m) => m.code).filter((code) => FIX[code]);

  const scores = { politeness: clamp(politeness), sales: clamp(sales), product: clamp(product) };
  return {
    scores,
    average: Math.round(((scores.politeness + scores.sales + scores.product) / 3) * 10) / 10,
    mistakes,
    advice,
    followUp: { done: asked.filter((code) => !now.has(code)), again: asked.filter((code) => now.has(code)) },
    forbidden: rules.categories.filter((c) => of(c.id).length).map((c) => ({
      category: c.id, action: c.action, say: c.say,
      items: [...new Map(of(c.id).map((v) => [v.word, { word: v.word, at: v.at }])).values()],
    })),
    // false = hard to hear, the score is preliminary
    reliable: transcript.quality === undefined || transcript.quality >= MIN_QUALITY,
    speakersKnown: transcript.segments.some((s) => s.speaker === 'operator'),
    violations,
    reviewedAt: new Date().toISOString(),
  };
};

module.exports = { reviewCall };
