'use strict';
// The language of a cheer file's words. A file may name the language of its cheer text in the optional
// top-level `language` (a BCP 47 tag, spec/README.md §3.1.1; the reader gives it already in its usual case).
// The home page's content-language filter groups files by the tag's primary language subtag, so choosing
// Chinese also shows zh-Hans and zh-Hant (RFC 4647 basic filtering on the primary subtag). A file without
// the field, or with `und` (undetermined), is "unlabeled": the filter never guesses its language from its
// text. Only the tag a page puts on the words for their fonts and line breaking (textLang) falls back to
// their script, and only where the script tells.
// No Node API: the build uses it, and the browser (the editor and the MIX form, through /editor/lib.js).
const cheer = require('./cheer');

const UNLABELED = '';
// The value of "every language": `*` can never be a language tag, so no group can take its place.
const ALL = '*';

/**
 * The group a file's `language` falls in: its primary subtag in lower case (`ja`, `zh`, `mul`), the
 * whole lower-cased tag for a private-use one (`x-…`), or UNLABELED when there is no tag, `und`, or a
 * value the content-language reader would not accept (lib/cheer.js isLanguageTag, the same rule).
 */
function languageGroup(language) {
  if (!cheer.isLanguageTag(language)) return UNLABELED;
  const tag = language.toLowerCase();
  const primary = tag.split('-')[0];
  if (primary === 'x') return tag;
  return primary === 'und' ? UNLABELED : primary;
}

/**
 * The options of the filter for `entries` (index records, each with an optional `language`):
 * `{ total, unlabeled, groups: [{ code, count }] }`, groups by count (most first), then by code.
 * `groups` is empty when no file names a language; the page then draws no filter.
 */
function languageGroups(entries) {
  const counts = new Map();
  let unlabeled = 0;
  for (const entry of entries) {
    const code = languageGroup(entry && entry.language);
    if (code === UNLABELED) { unlabeled++; continue; }
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  const groups = [...counts].map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { total: entries.length, unlabeled, groups };
}

/** Whether a file in group `code` is shown when the filter is set to `choice` (ALL, UNLABELED or a group). */
function shownFor(code, choice) {
  return choice === ALL || code === choice;
}

/**
 * The name of a group in the page's language: the language's own name from Intl.DisplayNames when it
 * has one (`ja` in Chinese → 日语), else the code itself, so a private-use tag still reads as written.
 */
function languageName(code, locale) {
  if (/^[a-z]{2,8}$/.test(code)) {
    try {
      const name = new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(code);
      if (name) return name;
    } catch { /* no data for this locale or code */ }
  }
  return code;
}

// Kana and Hangul by their own script: the katakana middle dot and long mark (・ ー) are shared with Chinese.
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HANGUL = /\p{Script=Hangul}/u;
const HAN = /\p{Script=Han}/gu;
const count = (text, pattern) => (text.match(pattern) || []).length;

/**
 * The language tag a page puts on `text` from a cheer file, for its fonts and line breaking whatever the page's
 * language: `declared`, the file's `language`, when the reader accepts it and it names a language (in its usual
 * case); else Korean for text with Hangul; else Japanese for text with kana, when there is at least half as
 * much of it as of Han (a Chinese title quoting one Japanese word stays Chinese); else '' (no tag: the page's
 * language holds; Chinese and Latin letters cannot be told apart from other languages by their script).
 * `declared` speaks for a file's cheers (their words and names), not for its song's title, artist or lyrics.
 */
function textLang(text, declared) {
  if (languageGroup(declared) !== UNLABELED) return cheer.normalizedLanguage(declared);
  const value = typeof text === 'string' ? text : '';
  if (HANGUL.test(value)) return 'ko';
  const kana = count(value, KANA);
  return kana && 2 * kana >= count(value, HAN) ? 'ja' : '';
}

module.exports = { ALL, UNLABELED, languageGroup, languageGroups, shownFor, languageName, textLang };
