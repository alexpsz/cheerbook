'use strict';
// Text in the pages the build writes. Text contributors wrote: bidirectional controls removed (they could make
// one name look like another), escaped, and isolated with <bdi> so it cannot reorder the text around it. It is
// tagged with the language its script tells (lib/contentlang.js textLang), for the fonts and line breaking of
// that language whatever the page's; names and chants (`name`) are never machine-translated (translate="no"),
// notes are left to the browser's translator (data-user-content on their container).
const CL = require('../lib/contentlang');

const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const BIDI_CONTROLS = /[\u{061C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
const plain = value => String(value).replace(BIDI_CONTROLS, '');
const contentLang = value => { const lang = CL.textLang(value); return lang ? ` lang="${lang}"` : ''; };
function userText(value, { name = false } = {}) {
  const text = plain(value);
  return `<bdi${contentLang(text)}${name ? ' translate="no"' : ''}>${escapeHTML(text)}</bdi>`;
}
/** A name as the song, author and share pages write it (translate="no" first). */
const nameHTML = value => { const text = plain(value); return `<bdi translate="no"${contentLang(text)}>${escapeHTML(text)}</bdi>`; };
/** Seconds as m:ss, the way players show a song's length. */
const clock = seconds => { const total = Math.round(seconds); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; };
/**
 * The document of a page without the site's header and footer (the embed page, the share link, the page Liveglow
 * submits through): never indexed, the two shared sheets, then its own `styles` and deferred `scripts`. `first` is
 * what the head starts with (/locale.js, unless the page loads it later with attributes of its own) and `head` the
 * page's own tags, the title among them, both ending in a line break; `ready` is the attributes of /locale-ready.js.
 */
function barePage({ locale, first = '<script src="/locale.js"></script>\n', head, styles = [], ready = '', scripts = [], bodyClass = '', body }) {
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
