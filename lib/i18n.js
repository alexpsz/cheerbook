'use strict';
// Words of the site in four languages. Pure and flat: no file system, no DOM, and no
// catalog of its own. The caller passes the catalog, built from i18n/<locale>/*.json (by
// tools/build-site.js for pages, as /i18n/<page>.<locale>.js for scripts), so this module stays
// in the editor's browser bundle without pulling every language into it.
//
// A message is a string, or for a count, an object of plural forms ({ one, other } in English,
// { other } in Chinese, Japanese and Korean), chosen by Intl.PluralRules on `params.count`.
// In a string:
//   {name}      the parameter `name`;
//   {name|을}   Korean only: `name` followed by the particle that fits its last sound (을/를, 이/가,
//               은/는, 과/와, 아/야, 으로/로, 이나/나, 이랑/랑); either form may be written;
//   {{ and }}   a literal brace, as in "{{name}} 代表成员名字".
// `rich` additionally reads the caller's own tags, <link>…</link>, never markup from parameters.

const LOCALES = Object.freeze(['zh-Hans', 'ja', 'en', 'ko']);
const SOURCE_LOCALE = 'zh-Hans';
// Chinese stays at the root; the others are under a prefix (/ja/editor/). Shared files (scripts, styles,
// /cheers/, /spec/, /index.json) exist once, at the root, for every language.
const PREFIXES = Object.freeze({ ja: '/ja', en: '/en', ko: '/ko' });

// A path the browser would read as another site's: two slashes (or a backslash, which browsers read as
// one) at the start, or a control character, which the URL parser drops ('/\t/host' is '//host').
const NOT_SAME_ORIGIN = /^[\/\\][\/\\]|[\u0000-\u001f\u007f]/;

/** A page's address in `locale`: `path('ja', '/editor/')` → '/ja/editor/'; Chinese keeps the root. Only a
 *  path on this site is accepted, so the result is one too. */
function localePath(locale, pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || NOT_SAME_ORIGIN.test(pathname)) throw new Error(`不是站内地址：${pathname}`);
  return pathname;
}
/**
 * The language of a page address and the address without its prefix: '/en/mix/' → { locale: 'en', rest: '/mix/' }.
 * '/ja' without its slash is the Japanese home page, as /locale.js reads it. `rest` is always a path on
 * this site: one leading slash, whatever came before ('/ja//host/' → '/host/'), and no control character.
 */
function pathLocale(pathname) {
  const path = String(pathname).replace(/[\u0000-\u001f\u007f]/g, '');
  const match = /^\/(ja|en|ko)(\/.*)?$/.exec(path);
  const rest = '/' + (match ? match[2] || '/' : path).replace(/^[\/\\]+/, '');
  return { locale: match ? match[1] : SOURCE_LOCALE, rest };
}
const PLURAL_CATEGORIES = Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other']);

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Whether `value` is a set of plural forms: an object whose keys are plural categories, `other` among them. */
const isPlural = value => isObject(value) && typeof value.other === 'string'
  && Object.keys(value).every(key => PLURAL_CATEGORIES.includes(key) && typeof value[key] === 'string');

const rulesCache = new Map();
function pluralRules(locale) {
  if (!rulesCache.has(locale)) rulesCache.set(locale, new Intl.PluralRules(locale));
  return rulesCache.get(locale);
}
/** The plural category of `count` in `locale` ('one', 'other', …). */
const plural = (locale, count) => pluralRules(locale).select(Number(count));
/** The plural categories `locale` uses, which every plural message in its catalog must give. */
const pluralCategories = locale => pluralRules(locale).resolvedOptions().pluralCategories.slice().sort();

// Korean particles: [after a final consonant, after a vowel]. 으로/로 also takes 로 after ㄹ.
const JOSA = [['을', '를'], ['이', '가'], ['은', '는'], ['과', '와'], ['아', '야'], ['으로', '로'], ['이나', '나'], ['이랑', '랑']];
const JOSA_FORMS = new Map(JOSA.flatMap(pair => pair.map(form => [form, pair])));
// The final sound of each digit as read in Sino-Korean (영 일 이 삼 사 오 육 칠 팔 구): 0 none, 8 ㄹ, else a consonant.
// A number ending in 0 is read 영/십/백/천/만…, all with a final consonant that is not ㄹ.
const DIGIT_FINAL = ['C', 'L', '', 'C', '', '', 'C', 'L', 'L', ''];
/** 'C' (a final consonant), 'L' (final ㄹ), '' (a vowel), or null when the sound is unknown. */
function finalSound(text) {
  const last = [...String(text).trim()].at(-1);
  if (last === undefined) return null;
  const code = last.codePointAt(0);
  if (code >= 0xAC00 && code <= 0xD7A3) {
    const final = (code - 0xAC00) % 28;
    return final === 0 ? '' : final === 8 ? 'L' : 'C';
  }
  if (/[0-9]/.test(last)) return DIGIT_FINAL[Number(last)];
  return null;
}
/** `value` with the Korean particle `marker` (either form) that fits it; unknown sounds get "을(를)". */
function josa(value, marker) {
  const pair = JOSA_FORMS.get(marker);
  if (!pair) return String(value) + marker;
  const sound = finalSound(value);
  if (sound === null) return `${value}${pair[0]}(${pair[1]})`;
  if (pair[0] === '으로') return String(value) + (sound === 'C' ? '으로' : '로');
  return String(value) + (sound === '' ? pair[1] : pair[0]);
}

const TOKEN = /\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)(?:\|([^{}|]+))?\}/g;
/**
 * Fills `{name}` and `{name|을}` in `template` from `params`. A missing parameter stays as written,
 * or throws when `strict`.
 */
function interpolate(template, params = {}, { strict = false } = {}) {
  return String(template).replace(TOKEN, (whole, name, marker) => {
    if (whole === '{{') return '{';
    if (whole === '}}') return '}';
    if (!Object.hasOwn(params, name)) {
      if (strict) throw new Error(`缺少参数 ${name}：${template}`);
      return whole;
    }
    const value = params[name];
    return marker === undefined ? String(value) : josa(value, marker);
  });
}

/** The parameter names a message uses, plain or with a particle, in order of first use. */
function placeholders(template) {
  const names = [];
  for (const match of String(template).matchAll(TOKEN)) if (match[1] && !names.includes(match[1])) names.push(match[1]);
  return names;
}
/** The particle markers a message uses (`{name|을}` → '을'). */
function particles(template) {
  return [...String(template).matchAll(TOKEN)].filter(match => match[2] !== undefined).map(match => match[2]);
}

/** The text of an entry as stored in a catalog source: a string, plural forms, or a translation `{ text, src }`. */
const entryText = entry => (isObject(entry) && Object.hasOwn(entry, 'src') ? entry.text : entry);

/**
 * The template of `key` in `catalog` before its parameters are filled in: plural forms chosen by
 * `params.count` in `locale`. A missing key throws when `strict`, else gives `fallback`'s template
 * (chosen in Chinese) or the key itself.
 */
function template(catalog, key, params = {}, { locale = SOURCE_LOCALE, strict = false, fallback = null, onMissing = null } = {}) {
  let entry = catalog && Object.hasOwn(catalog, key) ? entryText(catalog[key]) : undefined;
  if (entry === undefined || entry === '') {
    if (strict) throw new Error(`词条缺少 ${key}`);
    if (onMissing) onMissing(key);
    if (fallback && Object.hasOwn(fallback, key)) return template(fallback, key, params, { locale: SOURCE_LOCALE });
    return null;
  }
  if (isPlural(entry)) {
    const count = Object.hasOwn(params, 'count') ? params.count : NaN;
    entry = entry[plural(locale, count)] ?? entry.other;
  }
  if (typeof entry !== 'string') {
    if (strict) throw new Error(`词条 ${key} 不是文字`);
    return null;
  }
  return entry;
}

/**
 * The message `key` of `catalog` with `params` filled in. Plural forms are chosen by `params.count`
 * in `locale`. A missing key throws when `strict`, else gives `fallback`'s message or the key itself.
 */
function format(catalog, key, params = {}, options = {}) {
  const found = template(catalog, key, params, options);
  return found === null ? key : interpolate(found, params, { strict: !!options.strict });
}

/**
 * A `t(key, params)` bound to one page's catalog. In tests and with `?i18n-debug` (`strict`) a missing
 * key throws; otherwise it falls back to the Chinese message and warns once per key.
 */
function translator({ locale = SOURCE_LOCALE, messages = {}, fallback = null, strict = false, warn = null } = {}) {
  const warned = new Set();
  const onMissing = key => {
    if (warned.has(key)) return;
    warned.add(key);
    if (warn) warn(`[i18n] ${locale} 缺少词条 ${key}`);
  };
  const t = (key, params = {}) => format(messages, key, params, { locale, strict, fallback, onMissing });
  const options = { locale, strict, fallback, onMissing };
  /** The message as parts ({ text } or { tag, children }), the caller's `allowed` tags read before the
   *  parameters go in, so a parameter never becomes a tag. */
  t.rich = (key, allowed = [], params = {}) => {
    const found = template(messages, key, params, options);
    return found === null ? [{ text: key }] : rich(found, allowed, params, { strict });
  };
  /** `t.rich` as HTML: text escaped, each tag drawn by `renderers[tag](innerHTML)`. */
  t.richHTML = (key, renderers = {}, params = {}) => {
    const found = template(messages, key, params, options);
    return found === null ? escapeHTML(key) : richHTML(found, renderers, params, { strict });
  };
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

/** Keep one callable translator in long-lived components while their page changes language. */
function liveTranslator(read, options = {}) {
  let previous, current;
  const get = () => {
    const words = read();
    if (!current || words !== previous) {
      current = translator({ ...options, ...words });
      previous = words;
    }
    return current;
  };
  const t = (...args) => get()(...args);
  for (const name of ['list', 'has', 'rich', 'richHTML']) t[name] = (...args) => get()[name](...args);
  Object.defineProperty(t, 'locale', { get: () => get().locale });
  return t;
}

// Tags a message may carry: a lower-case name, no attributes (the caller supplies them).
const TAG = /<(\/?)([a-z][a-z0-9-]*)>/g;
/**
 * The caller's tags in `template` read as a tree, everything else text. Only names in `allowed` are tags;
 * any other `<…>`, and a tag left open or closed out of turn, stays text. Parameters are filled into the
 * text afterwards, so a parameter can never become a tag. Returns parts: `{ text }` or `{ tag, children }`.
 */
function rich(template, allowed = [], params = {}, options = {}) {
  const root = { children: [] };
  const stack = [root];
  let at = 0;
  const pushText = text => { if (text) stack.at(-1).children.push({ text }); };
  const source = String(template);
  for (const match of source.matchAll(TAG)) {
    const [whole, closing, name] = match;
    if (!allowed.includes(name)) continue;
    const top = stack.at(-1);
    if (closing && top.tag !== name) continue;
    if (!closing && stack.some(node => node.tag === name)) continue;
    pushText(source.slice(at, match.index));
    at = match.index + whole.length;
    if (closing) stack.pop();
    else { const node = { tag: name, children: [] }; top.children.push(node); stack.push(node); }
  }
  pushText(source.slice(at));
  // Tags never closed: their opening marks go back into the text, their contents stay in place.
  while (stack.length > 1) {
    const node = stack.pop();
    const parent = stack.at(-1);
    const index = parent.children.indexOf(node);
    parent.children.splice(index, 1, { text: `<${node.tag}>` }, ...node.children);
  }
  const fill = parts => parts.map(part => (part.tag ? { tag: part.tag, children: fill(part.children) } : { text: interpolate(part.text, params, options) }));
  // Adjacent text parts are joined, so a reopened-tag fallback reads as one run of text.
  const join = parts => parts.reduce((out, part) => {
    if (part.tag) out.push({ tag: part.tag, children: join(part.children) });
    else if (out.length && !out.at(-1).tag) out.at(-1).text += part.text;
    else out.push({ ...part });
    return out;
  }, []);
  return join(fill(root.children));
}

const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/**
 * `rich` as HTML for a page built ahead of time: all text escaped, each allowed tag drawn by
 * `renderers[tag](innerHTML)`, whose own markup the caller is responsible for.
 */
function richHTML(template, renderers = {}, params = {}, options = {}) {
  const draw = parts => parts.map(part => (part.tag ? renderers[part.tag](draw(part.children)) : escapeHTML(part.text))).join('');
  return draw(rich(template, Object.keys(renderers), params, options));
}

module.exports = {
  LOCALES, SOURCE_LOCALE, PLURAL_CATEGORIES,
  localePath, pathLocale, format, translator, liveTranslator, interpolate, placeholders, particles, plural, pluralCategories, isPlural, josa, finalSound,
  rich, richHTML, entryText,
};
