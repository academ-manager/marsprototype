// The call agent: it reads the transcript of a call and checks it with three skills.
//   politeness - greeted, introduced themselves, said thank you, no rude words
//   sales      - asked about the need, invited to a branch at a set time, ended with a next step
//   product    - said the price AND the time of the course together; no false promises ("free", "guaranteed")
// The code decides the scores, so the same call always gets the same review. It also writes the
// ideal script for the next call. Works in Uzbek (Latin and Cyrillic), Russian and English.
// Nothing is sent outside: the transcript stays on the server.

const has = (text, words) => words.some((w) => text.includes(w));
const found = (text, words) => words.filter((w) => text.includes(w));

const WORDS = {
  greeting: ['assalom', 'salom', 'ассалом', 'салом', 'здравствуйте', 'добрый день', 'добрый вечер', 'доброе утро', 'hello', 'good morning', 'good afternoon'],
  introduce: ['mars', 'марс', 'meni ismim', 'меня зовут', 'мени исмим', 'my name is', 'bezovta qilyapman', 'беспокою'],
  thanks: ['rahmat', 'рахмат', 'раҳмат', 'спасибо', 'благодарю', 'thank you', 'thanks'],
  rude: ['tupoy', 'тупой', 'дурак', 'durak', 'ahmoq', 'аҳмоқ', 'ахмок', 'заткнись', 'отстань', 'idiot', 'shut up', 'нафиг', 'jim bo', 'жим бўл'],
  need: ['qaysi yo', 'nima qiziq', 'нима қизиқ', 'qancha yosh', 'что вас интерес', 'какое направление', 'сколько лет', 'what are you interested', 'how old', 'maqsad', 'цель'],
  invite: ['filial', 'филиал', 'branch', 'keling', 'келинг', 'приходите', 'ждём вас', 'ждем вас', 'probniy', 'пробн', 'trial', 'sinov dars'],
  time: ['soat', 'соат', 'час', ' в 1', ':00', ':30', 'ertaga', 'эртага', 'завтра', 'tomorrow', 'dushanba', 'понедельник', 'monday', 'kuni', 'куни'],
  price: ['so\'m', 'сум', 'сўм', 'so‘m', 'ming', 'минг', 'тысяч', 'narx', 'нарх', 'цена', 'стоимост', 'price', ' sum'],
  schedule: ['haftada', 'ҳафтада', 'в неделю', 'раз в', 'kun ora', 'кун ора', 'через день', 'jadval', 'жадвал', 'расписан', 'schedule', 'times a week', 'davomiyligi', 'длительност', 'oy davom', 'месяц'],
  falsePromise: ['tekin', 'текин', 'bepul', 'бепул', 'бесплатно', 'бесплатн', 'free', 'kafolat', 'кафолат', 'гарантир', 'guarantee', '100%'],
};

const clamp = (n) => Math.max(1, Math.min(5, n));

// Returns { scores: {politeness, sales, product}, mistakes: [{skill, text}], good: [...], idealScript: [...] }.
// The mistakes and good points are codes; the browser shows them in the user's language.
const reviewCall = (transcript) => {
  const text = ` ${String(transcript ?? '').toLowerCase().replace(/\s+/g, ' ')} `;
  const mistakes = [];
  const good = [];

  // Politeness
  let politeness = 5;
  if (has(text, WORDS.greeting)) good.push('greeted'); else { politeness -= 2; mistakes.push({ skill: 'politeness', code: 'noGreeting' }); }
  if (has(text, WORDS.introduce)) good.push('introduced'); else { politeness -= 1; mistakes.push({ skill: 'politeness', code: 'noIntroduce' }); }
  if (!has(text, WORDS.thanks)) { politeness -= 1; mistakes.push({ skill: 'politeness', code: 'noThanks' }); }
  const rude = found(text, WORDS.rude);
  if (rude.length) { politeness = 1; mistakes.push({ skill: 'politeness', code: 'rude', words: rude }); }

  // Sales
  let sales = 5;
  if (has(text, WORDS.need)) good.push('askedNeed'); else { sales -= 2; mistakes.push({ skill: 'sales', code: 'noNeed' }); }
  const invited = has(text, WORDS.invite);
  if (invited) good.push('invited'); else { sales -= 2; mistakes.push({ skill: 'sales', code: 'noInvite' }); }
  if (invited && !has(text, WORDS.time)) { sales -= 1; mistakes.push({ skill: 'sales', code: 'noVisitTime' }); }

  // Product: a price without the time of the course is a half truth (a cheap course at a bad hour).
  let product = 5;
  const price = has(text, WORDS.price);
  const schedule = has(text, WORDS.schedule);
  if (price && !schedule) { product -= 2; mistakes.push({ skill: 'product', code: 'priceWithoutTime' }); }
  if (!price) { product -= 1; mistakes.push({ skill: 'product', code: 'noPrice' }); }
  if (price && schedule) good.push('priceAndTime');
  const promises = found(text, WORDS.falsePromise);
  if (promises.length) { product = Math.min(product, 2); mistakes.push({ skill: 'product', code: 'falsePromise', words: promises }); }

  const scores = { politeness: clamp(politeness), sales: clamp(sales), product: clamp(product) };
  return {
    scores,
    average: Math.round(((scores.politeness + scores.sales + scores.product) / 3) * 10) / 10,
    mistakes,
    good,
    // The ideal call, step by step (keys of the translation files).
    idealScript: ['greet', 'introduce', 'askNeed', 'offer', 'priceAndTime', 'invite', 'confirm', 'thank'],
    reviewedAt: new Date().toISOString(),
  };
};

module.exports = { reviewCall, WORDS };
