'use strict';
// The home page's content-language filter. A cheer file may name the language of its cheer
// text in the optional top-level `language` (a BCP 47 tag, spec/README.md §3.1.1; the reader gives it
// already in its usual case). The filter groups files by the tag's primary language subtag, so choosing
// Chinese also shows zh-Hans and zh-Hant (RFC 4647 basic filtering on the primary subtag). A file without
// the field, or with `und` (undetermined), is "unlabeled": its language is never guessed from its text.
// No Node API: the build uses it, and the browser may.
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

module.exports = { ALL, UNLABELED, languageGroup, languageGroups, shownFor, languageName };
