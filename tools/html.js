'use strict'; // Isolate names and chants after stripping bidi controls. Keep notes translatable.
const CL = require('../lib/contentlang'),
  { escapeHTML } = require('../lib/i18n');
const BIDI_CONTROLS = /[\u{061C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu,
  plain = value => String(value).replace(BIDI_CONTROLS, '');
const contentLang = value => {
  const lang = CL.textLang(value);
  return lang ? ` lang="${lang}"` : '';
};
function userText(value, { name = false } = {}) {
  const text = plain(value);
  return `<bdi${contentLang(text)}${name ? ' translate="no"' : ''}>${escapeHTML(text)}</bdi>`;
}
/** A name as the song, author and share pages write it (translate="no" first). */
const nameHTML = value => {
  const text = plain(value);
  return `<bdi translate="no"${contentLang(text)}>${escapeHTML(text)}</bdi>`;
};
/** Seconds as m:ss, the way players show a song's length. */
const clock = seconds => {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
/** Shared unindexed shell for embed, share and submission. Load the locale before page scripts. */
function barePage({
  locale,
  first = '<script src="/locale.js"></script>\n',
  head,
  styles = [],
  ready = '',
  scripts = [],
  bodyClass = '',
  body,
}) {
  return `<!doctype html>
<html lang="${escapeHTML(locale)}">
<head>
<meta charset="utf-8">
${first}<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
${head}<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/components.css">
${styles.map(href => `<link rel="stylesheet" href="${href}">\n`).join('')}<script defer src="/locale-ready.js"${ready}></script>
${scripts.map(src => `<script src="${src}" defer></script>\n`).join('')}</head>
<body${bodyClass && ` class="${bodyClass}"`}>
${body}
</body>
</html>
`;
}
module.exports = { escapeHTML, plain, contentLang, userText, nameHTML, clock, barePage };
