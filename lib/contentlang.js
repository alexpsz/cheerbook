'use strict'; // Group declared tags by primary language (RFC 4647). Infer scripts for typography only.
const cheer = require('./cheer');
let segmenter; // Stop at the final grapheme cluster needed for a prefix.
function* graphemes(text) {
  if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') {
    yield* text;
    return;
  }
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const { segment } of segmenter.segment(text)) yield segment;
}
function graphemePrefix(text, budget, cost, suffix = '') {
  let end = 0;
  for (const glyph of graphemes(text)) {
    budget -= cost(glyph);
    if (budget < 0) return text.slice(0, end) + suffix;
    end += glyph.length;
  }
  return text;
}
const UNLABELED = '';
const ALL = '*'; // The value of "every language": `*` can never be a language tag, so no group can take its place.
/** Keep private-use codes whole. Treat absent, invalid and undetermined tags as unlabeled. */ function languageGroup(
  language
) {
  if (!cheer.isLanguageTag(language)) return UNLABELED;
  const tag = language.toLowerCase(),
    primary = tag.split('-')[0];
  return primary === 'x' ? tag : primary === 'und' ? UNLABELED : primary;
}
/** Show groups by descending count, breaking ties by code. Hide the filter if none are labeled. */ function languageGroups(
  entries
) {
  const counts = new Map();
  let unlabeled = 0;
  for (const entry of entries) {
    const code = languageGroup(entry && entry.language);
    if (code === UNLABELED) {
      unlabeled++;
      continue;
    }
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  const groups = [...counts]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { total: entries.length, unlabeled, groups };
}
/** Whether a file in group `code` is shown when the filter is set to `choice` (ALL, UNLABELED or a group). */
const shownFor = (code, choice) => choice === ALL || code === choice;
/** Fall back to the language code if Intl.DisplayNames cannot name it. */ function languageName(code, locale) {
  if (/^[a-z]{2,8}$/.test(code)) {
    try {
      const name = new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(code);
      if (name) return name;
    } catch {
      /* no data for this locale or code */
    }
  }
  return code;
}
// Kana and Hangul by their own script: the katakana middle dot and long mark (・ ー) are shared with Chinese.
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  HANGUL = /\p{Script=Hangul}/u,
  HAN = /\p{Script=Han}/gu;
const count = (text, pattern) => (text.match(pattern) || []).length;
/** Prefer a declared language for fonts and line breaking. Otherwise use script evidence. */ function textLang(
  text,
  declared
) {
  if (languageGroup(declared) !== UNLABELED) return cheer.normalizedLanguage(declared);
  const value = typeof text === 'string' ? text : '';
  if (HANGUL.test(value)) return 'ko';
  const kana = count(value, KANA);
  return kana && 2 * kana >= count(value, HAN) ? 'ja' : '';
}
module.exports = {
  graphemes,
  graphemePrefix,
  ALL,
  UNLABELED,
  languageGroup,
  languageGroups,
  shownFor,
  languageName,
  textLang,
};
