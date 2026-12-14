'use strict';
// Use the supplied page catalog. Intl.PluralRules chooses by count. Double braces are literal.
// Korean parameters may include a particle such as {name|을}, selected by the final sound.
// Parse caller-approved rich tags before substitution so parameters always remain text.
const LOCALES = Object.freeze(['zh-Hans', 'ja', 'en', 'ko']),
  SOURCE_LOCALE = 'zh-Hans';
const NOT_SAME_ORIGIN = /^[\/\\][\/\\]|[\u0000-\u001f\u007f]/; // Double separators, even backslashes, can introduce a foreign host.
/** All four languages share a URL. Preserve the page pathname. */ function localePath(locale, pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || NOT_SAME_ORIGIN.test(pathname))
    throw new Error(`不是站内地址：${pathname}`);
  return pathname;
}
const PLURAL_CATEGORIES = Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Whether `value` is a set of plural forms: an object whose keys are plural categories, `other` among them. */
const isPlural = value =>
  isObject(value) &&
  typeof value.other === 'string' &&
  Object.keys(value).every(key => PLURAL_CATEGORIES.includes(key) && typeof value[key] === 'string');
const rulesCache = new Map();
function pluralRules(locale) {
  if (!rulesCache.has(locale)) rulesCache.set(locale, new Intl.PluralRules(locale));
  return rulesCache.get(locale);
}
/** The plural category of `count` in `locale` ('one', 'other', …). */ const plural = (locale, count) =>
  pluralRules(locale).select(Number(count));
/** The plural categories `locale` uses, which every plural message in its catalog must give. */
const pluralCategories = locale => pluralRules(locale).resolvedOptions().pluralCategories.slice().sort();
// Korean particles: [after a final consonant, after a vowel]. 으로/로 also takes 로 after ㄹ.
const JOSA = [
  ['을', '를'],
  ['이', '가'],
  ['은', '는'],
  ['과', '와'],
  ['아', '야'],
  ['으로', '로'],
  ['이나', '나'],
  ['이랑', '랑'],
];
const JOSA_FORMS = new Map(JOSA.flatMap(pair => pair.map(form => [form, pair])));
// The final sound of each digit as read in Sino-Korean (영 일 이 삼 사 오 육 칠 팔 구): 0 none, 8 ㄹ, else a consonant.
// A number ending in 0 is read 영/십/백/천/만…, all with a final consonant that is not ㄹ.
const DIGIT_FINAL = ['C', 'L', '', 'C', '', '', 'C', 'L', 'L', ''];
/** 'C' (a final consonant), 'L' (final ㄹ), '' (a vowel), or null when the sound is unknown. */ function finalSound(
  text
) {
  const word = String(text).trimEnd(),
    code = word.charCodeAt(word.length - 1); // Hangul syllables and digits each occupy one UTF-16 unit.
  if (code >= 0xac00 && code <= 0xd7a3) {
    const final = (code - 0xac00) % 28;
    return final === 0 ? '' : final === 8 ? 'L' : 'C';
  }
  return code >= 48 && code <= 57 ? DIGIT_FINAL[code - 48] : null;
}
/** `value` with the Korean particle `marker` (either form) that fits it; unknown sounds get "을(를)". */ function josa(
  value,
  marker
) {
  const pair = JOSA_FORMS.get(marker);
  if (!pair) return String(value) + marker;
  const sound = finalSound(value);
  if (sound === null) return `${value}${pair[0]}(${pair[1]})`;
  const vowel = !sound || (sound === 'L' && pair[0] === '으로');
  return String(value) + (vowel ? pair[1] : pair[0]);
}
const TOKEN = /\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)(?:\|([^{}|]+))?\}/g;
/** Missing parameters stay visible unless strict mode requests an error. */
function interpolate(template, params = {}, { strict = false } = {}) {
  const text = String(template);
  if (!text.includes('{') && !text.includes('}}')) return text;
  return text.replace(TOKEN, (whole, name, marker) => {
    if (whole === '{{' || whole === '}}') return whole[0];
    if (!Object.hasOwn(params, name)) {
      if (strict) throw new Error(`缺少参数 ${name}：${template}`);
      return whole;
    }
    const value = params[name];
    return marker === undefined ? String(value) : josa(value, marker);
  });
}
/** Names are unique in first-use order. Preserve every particle, including repeats. */ function parameters(
  template,
  field
) {
  const text = String(template),
    values = [];
  for (let m; (m = TOKEN.exec(text));) if (m[field]) values.push(m[field]);
  return values;
}
const placeholders = template => [...new Set(parameters(template, 1))],
  particles = template => parameters(template, 2);
/** The text of an entry as stored in a catalog source: a string, plural forms, or a translation `{ text, src }`. */
const entryText = entry => (isObject(entry) && Object.hasOwn(entry, 'src') ? entry.text : entry);
/** Select the localized plural form before interpolation. Strict mode rejects missing keys. */
function template(
  catalog,
  key,
  params = {},
  { locale = SOURCE_LOCALE, strict = false, fallback = null, onMissing = null } = {}
) {
  const entry = catalog && Object.hasOwn(catalog, key) ? entryText(catalog[key]) : undefined;
  if (entry === undefined || entry === '') {
    if (strict) throw new Error(`词条缺少 ${key}`);
    if (onMissing) onMissing(key);
    return fallback && Object.hasOwn(fallback, key) ? template(fallback, key, params, { locale: SOURCE_LOCALE }) : null;
  }
  if (typeof entry === 'string') return entry;
  if (isPlural(entry)) {
    const count = Object.hasOwn(params, 'count') ? params.count : NaN,
      text = entry[plural(locale, count)] ?? entry.other;
    if (typeof text === 'string') return text;
  }
  if (strict) throw new Error(`词条 ${key} 不是文字`);
  return null;
}
/** Interpolate the selected template, returning the key if no fallback exists. */ function format(
  catalog,
  key,
  params = {},
  options = {}
) {
  const found = template(catalog, key, params, options);
  return found === null ? key : interpolate(found, params, { strict: !!options.strict });
}
/** Bind a page catalog with Chinese fallback and optional strict diagnostics. */
function translator({ locale = SOURCE_LOCALE, messages = {}, fallback = null, strict = false, warn = null } = {}) {
  const warned = new Set(),
    options = {
      locale,
      strict,
      fallback,
      onMissing(key) {
        if (!warn || warned.has(key)) return;
        warned.add(key);
        warn(`[i18n] ${locale} 缺少词条 ${key}`);
      },
    };
  const t = (key, params = {}) => format(messages, key, params, options);
  const render =
    (draw, tags, missing) =>
    (key, allowed = tags, params = {}) => {
      const found = template(messages, key, params, options);
      return found === null ? missing(key) : draw(found, allowed, params, { strict });
    };
  Object.assign(t, { rich: render(rich, [], key => [{ text: key }]), richHTML: render(richHTML, {}, escapeHTML) });
  t.locale = locale;
  t.has = key => Object.hasOwn(messages, key);
  /** A list kept as is (content tables such as content.quickNotes); [] when absent. */
  t.list = key => {
    const value = entryText(Object.hasOwn(messages, key) ? messages[key] : fallback && fallback[key]);
    if (Array.isArray(value)) return value.slice();
    if (strict) throw new Error(`词条 ${key} 不是列表`);
    return [];
  };
  return t;
}
/** Keep one callable translator in long-lived components while their page changes language. */ function liveTranslator(
  read,
  options = {}
) {
  let previous, current;
  const get = () => {
    const words = read();
    if (current && words === previous) return current;
    current = translator({ ...options, ...words });
    previous = words;
    return current;
  };
  const t = (...args) => get()(...args);
  for (const name of ['list', 'has', 'rich', 'richHTML']) t[name] = (...args) => get()[name](...args);
  Object.defineProperty(t, 'locale', { get: () => get().locale });
  return t;
}
const TAG = /<(\/?)([a-z][a-z0-9-]*)>/g; // Tags a message may carry: a lower-case name, no attributes (the caller supplies them).
/** Read only allowed tags into a tree. Unknown tags remain text. */ function rich(
  template,
  allowed = [],
  params = {},
  options = {}
) {
  const source = String(template),
    tokens = [],
    open = new Map(),
    path = [];
  let at = 0;
  for (const match of source.matchAll(TAG)) {
    // Resolve pairs first. Keep a lone opening at its original position.
    const [text, closing, tag] = match;
    if (!allowed.includes(tag) || (closing ? path.at(-1) !== tag : open.has(tag))) continue;
    if (at < match.index) tokens.push(source.slice(at, match.index));
    at = match.index + text.length;
    if (closing) {
      open.delete(tag);
      path.pop();
      tokens.push(null);
    } else {
      open.set(tag, tokens.length);
      path.push(tag);
      tokens.push({ tag, children: [] });
    }
  }
  if (at < source.length) tokens.push(source.slice(at));
  for (const [tag, index] of open) tokens[index] = '<' + tag + '>';
  const stack = [[]];
  for (const token of tokens) {
    const parts = stack.at(-1);
    if (token === null) stack.pop();
    else if (typeof token === 'string') {
      const text = interpolate(token, params, options);
      if (parts.at(-1)?.text !== undefined) parts.at(-1).text += text;
      else parts.push({ text });
    } else {
      parts.push(token);
      stack.push(token.children);
    }
  }
  return stack[0];
}
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => entities[c]);
/** Escape text and delegate each allowed tag’s markup to its renderer. */
function richHTML(template, renderers = {}, params = {}, options = {}) {
  const draw = parts =>
    parts.map(part => (part.tag ? renderers[part.tag](draw(part.children)) : escapeHTML(part.text))).join('');
  return draw(rich(template, Object.keys(renderers), params, options));
}
module.exports = {
  LOCALES,
  SOURCE_LOCALE,
  PLURAL_CATEGORIES,
  localePath,
  format,
  translator,
  liveTranslator,
  interpolate,
  placeholders,
  particles,
  plural,
  pluralCategories,
  isObject,
  isPlural,
  josa,
  finalSound,
  rich,
  richHTML,
  escapeHTML,
  entryText,
};
