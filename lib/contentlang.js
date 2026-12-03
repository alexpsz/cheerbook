'use strict';
// The home page's content-language filter. A cheer file may name the language of its cheer
// text in the optional top-level `language` (a BCP 47 tag, spec/README.md §3.1.1; the reader gives it
// already in its usual case). The filter groups files by the tag's primary language subtag, so choosing
// Chinese also shows zh-Hans and zh-Hant (RFC 4647 basic filtering on the primary subtag). A file without
// the field, or with `und` (undetermined), is "unlabeled": its language is never guessed from its text.
// No Node API: the build uses it, and the browser may.

const UNLABELED = '';

/**
 * The group a file's `language` falls in: its primary subtag in lower case (`ja`, `zh`, `mul`), the
 * whole lower-cased tag for a private-use (`x-…`) or grandfathered (`i-…`) one, or UNLABELED when
 * there is no usable tag.
 */
function languageGroup(language) {
  if (typeof language !== 'string') return UNLABELED;
  const tag = language.toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag)) return UNLABELED;
  const primary = tag.split('-')[0];
  if (primary === 'x' || primary === 'i') return tag;
  if (!/^[a-z]{2,8}$/.test(primary) || primary === 'und') return UNLABELED;
  return primary;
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

/** Whether a file in group `code` is shown when the filter is set to `choice` ('all', UNLABELED or a group). */
function shownFor(code, choice) {
  return choice === 'all' || code === choice;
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

module.exports = { UNLABELED, languageGroup, languageGroups, shownFor, languageName };
