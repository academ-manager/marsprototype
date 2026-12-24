// The rules of a call: the script and the forbidden words. The search goes by whole words
// ("час" is not found inside "сейчас"); Cyrillic and Latin are brought to one form.
// The same logic as in the agent (Mars_Sales_Agent/mcp-sales/src/orchestra/call-rules.ts).
const DEFAULT_RULES = require('../data/callRules.json');

const CYRILLIC = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
  ö: 'o', ğ: 'g', ş: 'sh', ç: 'ch',
};
// The apostrophes are dropped: a transcription writes both "qongiroq" and "qo'ng'iroq".
const tokens = (text) => String(text ?? '').toLowerCase().normalize('NFC').replace(/[ʻʼ‘’`´']/g, '').replace(/%/g, ' foiz ')
  .replace(/[а-яёўқғҳöğşç]/g, (c) => CYRILLIC[c] ?? c).match(/[a-z0-9]+/g) ?? [];

// "kafolat* ber* olmay*" -> words; * = any ending
const parse = (pattern) => pattern.trim().split(/\s+/).flatMap((word) => {
  const parts = tokens(word.replace(/\*$/, ''));
  return parts.map((stem, i) => ({ stem, open: word.endsWith('*') && i === parts.length - 1 }));
});
// Every place of the pattern: [from, to) in words
const findAll = (words, pattern) => {
  const wanted = parse(pattern);
  const places = [];
  if (!wanted.length) return places;
  for (let i = 0; i + wanted.length <= words.length; i += 1) {
    if (wanted.every((w, j) => (w.open ? words[i + j].startsWith(w.stem) : words[i + j] === w.stem))) places.push([i, i + wanted.length]);
  }
  return places;
};
const hasAny = (words, patterns) => patterns.some((p) => findAll(words, p).length > 0);

const scan = (segments, rules) => {
  const found = [];
  for (const segment of segments) {
    if (segment.speaker === 'client') continue; // an operator does not answer for the words of a client
    const words = tokens(segment.text);
    for (const category of rules.categories) {
      const allowed = category.unless.flatMap((u) => findAll(words, u));
      for (const pattern of category.words) {
        for (const [from, to] of findAll(words, pattern)) {
          if (allowed.some(([a, b]) => from < b && to > a)) continue;
          found.push({
            category: category.id, action: category.action, word: words.slice(from, to).join(' '), quote: segment.text,
            at: segment.start, speaker: segment.speaker, confirmedTwice: null,
          });
        }
      }
    }
  }
  return found;
};

// The second model writes Uzbek with mistakes ("kafalat"), so it is compared roughly.
const fold = (word) => word.replace(/kh|x/g, 'h').replace(/q/g, 'k').replace(/o/g, 'a');
const similar = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
};
const heardAgain = (violation, check) => {
  const heard = check.filter((s) => s.speaker === violation.speaker && s.start < violation.at + 4 && s.end > violation.at - 4)
    .flatMap((s) => tokens(s.text.toLowerCase().replace(/ə/g, 'a').replace(/[іı]/g, 'i'))).map(fold);
  return violation.word.split(' ').every((w) => heard.some((h) => similar(fold(w), h) >= 0.6));
};

// The forbidden words of a call. What only the second model heard is added too, marked as "not confirmed".
const findViolations = ({ segments, check }, rules) => {
  const main = scan(segments, rules);
  if (!check) return main;
  const second = scan(check, rules);
  const near = (a, b) => a.category === b.category && a.speaker === b.speaker && Math.abs(a.at - b.at) < 4;
  return [
    ...main.map((v) => ({ ...v, confirmedTwice: second.some((x) => near(v, x)) || heardAgain(v, check) })),
    ...second.filter((v) => !main.some((x) => near(v, x))).map((v) => ({ ...v, confirmedTwice: false })),
  ].sort((a, b) => a.at - b.at);
};

const MAX_FINE = 100000000;
const LANGUAGES = ['uz', 'ru'];
const amount = (value) => (value === null || (Number.isInteger(value) && value > 0 && value <= MAX_FINE) ? value : undefined);
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const cleanWords = (value) => (Array.isArray(value) ? [...new Set(value.map((w) => cleanText(w, 80)).filter((w) => parse(w).length))].slice(0, 300) : []);

// The form of the Head of Sales -> the rules to save, or null. The categories and the steps are fixed:
// the site has their names in three languages. "к*" would catch half of the language, so a stem has 3+ letters.
const cleanRules = (input) => {
  const categories = DEFAULT_RULES.categories.map(({ id }) => {
    const c = input?.categories?.find?.((x) => x?.id === id);
    const sum = c && amount(c.amount ?? null);
    if (!c || sum === undefined || !['fine', 'warn'].includes(c.action)) return null;
    const words = cleanWords(c.words);
    if (words.some((w) => parse(w).some((p) => p.open && p.stem.length < 3))) return null;
    return { id, action: c.action, amount: c.action === 'fine' ? sum : null, say: Object.fromEntries(LANGUAGES.map((l) => [l, cleanText(c.say?.[l], 300)])), words, unless: cleanWords(c.unless) };
  });
  const script = Object.fromEntries(LANGUAGES.map((l) => [l, DEFAULT_RULES.script[l].map(({ step }) => ({ step, text: cleanText(input?.script?.[l]?.find?.((s) => s?.step === step)?.text, 500) }))]));
  const late = amount(input?.late?.amount ?? null);
  const empty = categories.some((c) => !c || LANGUAGES.some((l) => !c.say[l])) || LANGUAGES.some((l) => script[l].some((s) => !s.text));
  return empty || late === undefined ? null : { script, categories, late: { amount: late } };
};

module.exports = { DEFAULT_RULES, tokens, hasAny, findViolations, cleanRules };
