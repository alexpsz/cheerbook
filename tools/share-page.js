'use strict';
// The short share link of one cheer file: /s/<id>/, a tiny page that sends the visitor straight to the
// published file in the web viewer, even when the visitor has a private draft. The id is
// lib/library.js shareId: 8 hex digits made from the file's repository path alone.
// a static page, not a redirect rule, because the site has no server of its own for pages and
// _headers/_redirects rules are capped; the page also carries the title a chat app shows for the link.
// The site's policy allows no inline script, so the page moves with <meta http-equiv="refresh"> and
// keeps a plain link for whoever is not moved. Everything a contributor wrote is escaped.
const I = require('../lib/i18n');
const P = require('./build-pages');
const CL = require('../lib/contentlang');
const { shareId } = require('../lib/library');
const { originalSearch } = require('../lib/browse');
const { artistName } = require('../lib/groups');

const PREFIX = '/s/';
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const BIDI_CONTROLS = /[\u{061C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
const plain = value => String(value).replace(BIDI_CONTROLS, '');
// A submitter's words: never translated by the browser, tagged with their script's language (lib/contentlang.js).
const userText = value => {
  const text = plain(value);
  const lang = CL.textLang(text);
  return `<bdi translate="no"${lang ? ` lang="${lang}"` : ''}>${escapeHTML(text)}</bdi>`;
};

/** The address of a cheer file's share page: cheers/A/S/F.cheer.json → /s/0123abcd/. */
const sharePath = file => PREFIX + shareId(file) + '/';
/** The file a share page is written to, relative to the site root. */
const shareFile = file => sharePath(file).slice(1) + 'index.html';

/**
 * Every entry's share id, as a Map from path to id. Two files with one id stop the build: a link must
 * never open another file than the one it was copied for.
 */
function shareIds(entries) {
  const taken = new Map();
  const ids = new Map();
  for (const entry of entries) {
    const id = shareId(entry.path);
    if (taken.has(id) && taken.get(id) !== entry.path) {
      throw new Error(`两份应援的短链接编号相同（/s/${id}/）：${JSON.stringify(taken.get(id))} 与 ${JSON.stringify(entry.path)}。请给其中一份换个文件名。`);
    }
    taken.set(id, entry.path);
    ids.set(entry.path, id);
  }
  return ids;
}

/**
 * The share page of one published cheer file. `site` is the build's { t, locale } for this language, `entry`
 * its index record, `origin` the site's address, `songPath` the address of its song page (may be null).
 */
function sharePage(site, entry, { origin, songPath = null }) {
  const { t, locale } = site;
  const pathname = sharePath(entry.path);
  const target = I.localePath(locale, '/editor/') + originalSearch(entry.path);
  const title = `${plain(entry.song.title)} · ${plain(artistName(entry.song.artist))}`;
  const description = t('pages.share.description');
  const canonical = origin + I.localePath(locale, songPath || pathname);
  return `<!doctype html>
<html lang="${escapeHTML(locale)}">
<head>
<meta charset="utf-8">
<script src="/locale.js"></script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${escapeHTML(target)}">
<title>${escapeHTML(title)}</title>
<meta name="description" content="${escapeHTML(description)}">
<link rel="canonical" href="${escapeHTML(canonical)}">
${P.socialTags({ t, locale, origin, pathname, title, description, escapeHTML })}<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/components.css">
<script defer src="/locale-ready.js"></script>
</head>
<body>
<main id="main"><div class="wrap">
<h1>${userText(entry.song.title)}</h1>
<p class="byline">${userText(artistName(entry.song.artist))}</p>
<p class="actions"><a class="button primary" href="${escapeHTML(target)}">${escapeHTML(t('pages.share.open'))}</a></p>
</div></main>
</body>
</html>
`;
}

module.exports = { PREFIX, sharePath, shareFile, shareIds, sharePage };
