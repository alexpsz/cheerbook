#!/usr/bin/env node
'use strict';
// Builds the CheerBook website: a home page listing every accepted cheer file by artist and song,
// a MIX page (the built-in library and the artist MIX), the web editor and its MIX form, and the
// machine-readable files players and tools fetch (index.json, the cheer and MIX files, the Schema,
// the MIX library, and /mix/artists.json, every artist MIX in one file for the editor). Everything contributors wrote is
// escaped, and the pages carry no inline script or style, so the Content-Security-Policy in
// _headers can forbid both. Cloudflare Pages runs it on every push to main (build command
// `node tools/build-site.js`, output folder `_site`).
//   node tools/build-site.js [output folder, default _site] [--root <repository root>]
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { checkLibrary, buildIndex, regularFile } = require('../lib/library');
const { POSITION_TITLES: POSITIONS, PROPOSALS_DIR } = require('../lib/mixes');
const B = require('../lib/browse');
const T = require('./i18n');
const I = require('../lib/i18n');
const P = require('./build-pages');
const E = require('./embed-page');
const CL = require('../lib/contentlang');

const REPO = 'https://github.com/alexpsz/cheerbook';
// The site's own address, for canonical links, hreflang and the sitemap (lib/handoff.js and worker/index.js name the same).
const SITE_ORIGIN = 'https://cheerbook.kozueginko.com';
const LIVEGLOW = 'https://github.com/alexpsz/liveglow';
const MARKER = '.cheerbook-site';
const LICENSE_NAMES = { 'CC0-1.0': 'CC0', 'CC-BY-4.0': 'CC BY 4.0', 'CC-BY-SA-4.0': 'CC BY-SA 4.0' };

const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Text contributors wrote: bidirectional controls removed (they could make one name look like
// another), escaped, and isolated with <bdi> so it cannot reorder the text around it.
const BIDI_CONTROLS = /[\u{061C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
// Text with kana is marked Japanese and text with Hangul Korean, for the fonts and line breaking
// of that language whatever the page's; names and chants (`name`) are never machine-translated (translate="no"),
// notes are left to the browser's translator (data-user-content on their container).
const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/u;
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/u;
const HAN = /\p{Script=Han}/gu;
const count = (text, pattern) => (text.match(new RegExp(pattern.source, 'gu')) || []).length;
// Kana marks Japanese only when there is at least half as much of it as of Han: a Chinese title quoting one
// Japanese word stays Chinese.
const contentLang = value => (HANGUL.test(value) ? ' lang="ko"' : KANA.test(value) && 2 * count(value, KANA) >= count(value, HAN) ? ' lang="ja"' : '');
function userText(value, { name = false } = {}) {
  const text = String(value).replace(BIDI_CONTROLS, '');
  return `<bdi${contentLang(text)}${name ? ' translate="no"' : ''}>${escapeHTML(text)}</bdi>`;
}
const nameText = value => userText(value, { name: true });
const plainUserText = value => String(value).replace(BIDI_CONTROLS, '');
/** A site path with every segment percent-encoded, for href attributes. */
const href = file => '/' + file.split('/').map(encodeURIComponent).join('/');
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Seconds as m:ss, the way players show a song's length. */
const clock = seconds => { const total = Math.round(seconds); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; };

// `viewportFit`: the page lays itself out around the notch and home indicator (env(safe-area-inset-*)); only
// the editor, whose phone watching layout fills the screen.
// The language menu, in MyPick's order: Auto, 简体中文, English, 日本語, 한국어. Each
// language is a plain link to this page in it, named in its own language; /locale.js remembers the
// choice and shows Auto, which needs the script. Not drawn while the page exists in one language only.
const MENU_ORDER = ['zh-Hans', 'en', 'ja', 'ko'];
const LANGUAGE_NAMES = { 'zh-Hans': '简体中文', ja: '日本語', en: 'English', ko: '한국어' };
function localeMenu({ t, locale, locales, pathname }) {
  if (locales.length < 2 || pathname === null) return '';
  const items = MENU_ORDER.filter(other => locales.includes(other)).map(other =>
    `<li><a href="${escapeHTML(I.localePath(other, pathname))}" hreflang="${escapeHTML(other)}" lang="${escapeHTML(other)}" data-locale-choice="${escapeHTML(other)}"${other === locale ? ' aria-current="true"' : ''}>${escapeHTML(LANGUAGE_NAMES[other])}</a></li>`);
  const auto = `<li data-locale-auto hidden><a href="${escapeHTML(I.localePath(locale, pathname))}" data-locale-choice="auto">${escapeHTML(t('common.locale.auto'))}<span class="meta" data-locale-auto-note data-template="${escapeHTML(t('common.locale.autoNote', { language: '{language}' }))}"></span></a></li>`;
  return `<details class="locale-menu" data-locale-menu><summary>${escapeHTML(t('common.locale.label'))}</summary><ul>${auto}${items.join('')}</ul></details>`;
}

// The site a page belongs to: `t` its words, `locale` its language, `locales` every language
// the site is built in. Every page function takes it first and passes it on here.
// - `locale` sets <html lang> and the language of every link to another page (lib/i18n.js localePath), or
//   `to(target)` does: the page in this language where it exists, else in Chinese (buildSite).
// - `pathname` (the page's Chinese address) gives its canonical link, and hreflang when the site has
//   several languages; `indexable: false` (404) gives neither, and /locale.js never moves it.
// - `bundle`: the page's words for its scripts, /i18n/<bundle>.<locale>.js, run before them.
// - `head`: more links before the stylesheets. `blocking`: classic scripts that must run before anything
//   is drawn, first in <head>, ahead of the stylesheets; /locale.js is always the first.
function layout({ t, locale = I.SOURCE_LOCALE, locales = [locale], to: link = null, pathname = null, indexable = true, bundle = null, title, description, current, body, scripts = [{ src: '/app.js' }], styles = [], wide = false, viewportFit = false, page = '', footerNote = '', head = '', blocking = [] }) {
  const to = link || (target => I.localePath(locale, target));
  const listed = indexable && pathname !== null;
  blocking = [{ src: '/locale.js', data: { locale, locales: (listed ? locales : [locale]).join(' ') } }, ...blocking];
  head = (listed ? alternateLinks(pathname, locale, locales) + socialCard({ t, title, description, pathname, locale, locales }) : '') + head;
  if (scripts.some(script => script.src === '/app.js')) scripts = [{ src: '/i18n-lib.js' }, ...scripts];
  if (bundle && scripts.length) scripts = [{ src: `/i18n/${bundle}.${locale}.js` }, ...scripts];
  const nav = [[to('/'), t('common.nav.browse'), 'home'], [to('/editor/'), t('common.nav.make'), 'editor'], [to('/mix/'), t('common.nav.mix'), 'mix'], [to('/guide/'), t('common.nav.contribute'), 'guide'], [REPO, t('common.nav.github'), '']];
  const sheets = ['/components.css', ...(current === 'home' ? ['/home.css'] : styles)];
  const footerLinks = [[to('/privacy/'), t('common.footer.privacy')], [to('/report/'), t('common.footer.takedown')], [REPO, t('common.footer.source')], [LIVEGLOW, t('common.footer.liveglow')]]
    .map(([url, label]) => `<a href="${escapeHTML(url)}">${escapeHTML(label)}</a>`).join('<span aria-hidden="true"> · </span>');
  return `<!doctype html>
<html lang="${escapeHTML(locale)}">
<head>
<meta charset="utf-8">
${blocking.map(script => `<script src="${escapeHTML(script.src)}"${Object.entries(script.data || {}).map(([key, value]) => ` data-${key}="${escapeHTML(value)}"`).join('')}></script>\n`).join('')}<meta name="viewport" content="width=device-width, initial-scale=1${viewportFit ? ', viewport-fit=cover' : ''}">
<meta name="color-scheme" content="light dark">
<title>${escapeHTML(title)}</title>
<meta name="description" content="${escapeHTML(description)}">
${head}<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/tokens.css">
${sheets.map(sheet => `<link rel="stylesheet" href="${escapeHTML(sheet)}">`).join('\n')}
${scripts.map(script => script.module ? `<script type="module" src="${escapeHTML(script.src)}"></script>` : `<script src="${escapeHTML(script.src)}" defer></script>`).join('\n')}
</head>
<body${page ? ` class="${escapeHTML(page)}"` : ''}>
<a class="skip" href="#main">${escapeHTML(t('common.skip'))}</a>
<header class="site"><div class="wrap">
<a class="brand" href="${escapeHTML(to('/'))}"><img src="/favicon.svg" alt="" width="28" height="28">${escapeHTML(t('common.brand'))}</a>
<nav class="site" aria-label="${escapeHTML(t('common.nav.label'))}">${nav.map(([link, label, key]) => `<a href="${escapeHTML(link)}"${key && key === current ? ' aria-current="page"' : ''}>${escapeHTML(label)}</a>`).join('')}</nav>${localeMenu({ t, locale, locales: listed ? locales : [locale], pathname })}
</div></header>
<main id="main"><div class="wrap${wide ? ' wide' : ''}">
${body}
</div></main>
<footer class="site"><div class="wrap">
${footerNote}
<p>${escapeHTML(t('common.footer.about'))}</p>
<p>${escapeHTML(t('common.footer.licenses'))}</p>
<nav class="actions" aria-label="${escapeHTML(t('common.footer.label'))}">${footerLinks}</nav>
</div></footer>
</body>
</html>
`;
}

// A file's videos. The page names each by site and kind; ids sit only in a data attribute for the
// page's script (lib/browse.js). Nothing is fetched from a video site for the page: covers come only after
// the visitor turns them on, and a click on a card is the visitor's choice to load that video.
const YOUTUBE_TERMS = 'https://www.youtube.com/t/terms';
/** A link for a word with tags (`rich`): `<a href="…">` around what the tag holds. */
const anchor = (url, attributes = '') => inner => `<a href="${escapeHTML(url)}"${attributes}>${inner}</a>`;
/** The first character a reader sees in a title, for the placeholder where a cover would be. */
function firstGlyph(text) {
  const value = plainUserText(text).trim();
  for (const { segment } of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(value)) return segment;
  return '♪';
}
// Keys named one by one, so the catalog check (tools/i18n.js usedKeys) sees each of them.
const PERMISSION_KEYS = { original: 'site.permission.original', 'open-license': 'site.permission.openLicense', consented: 'site.permission.consented' };
const VIDEO_KIND_KEYS = { mv: 'site.video.kind.mv', audio: 'site.video.kind.audio', performance: 'site.video.kind.performance', live: 'site.video.kind.live', other: 'site.video.kind.other' };
const POSITION_KEYS = { intro: 'site.mix.position.intro', afterMix: 'site.mix.position.afterMix', interlude: 'site.mix.position.interlude', chorusLead: 'site.mix.position.chorusLead', outro: 'site.mix.position.outro', verse: 'site.mix.position.verse' };
const permissionLabel = ({ t }, permission) => (PERMISSION_KEYS[permission] ? t(PERMISSION_KEYS[permission]) : permission);
/** The names of the video kinds in the page's language, for lib/browse.js videoLabels. */
const videoKinds = ({ t }) => Object.fromEntries(Object.entries(VIDEO_KIND_KEYS).map(([kind, key]) => [kind, t(key)]));
function licenseLabel({ t }, entry) {
  if (entry.license) return LICENSE_NAMES[entry.license] || entry.license;
  return t('site.license.consented');
}
/**
 * A file's authors (`credits.authors`, each `{ name, url? }`), each name a link to the page the author gave
 * (credit sends readers to the author). Only web addresses are links; `ugc nofollow`: the
 * address is the contributor's, not the site's recommendation. Without the file's list, the index's names.
 */
function authorsHTML(site, authors, names, pages = null) {
  const list = Array.isArray(authors) && authors.length ? authors : names.map(name => ({ name }));
  return joinList(site, list.map(author => {
    const name = nameText(author.name);
    // A name with an author page (tools/build-pages.js) links there; the page carries the name's own links.
    if (pages?.has(author.name)) return `<a href="${escapeHTML(pages.get(author.name))}">${name}</a>`;
    let url = null;
    try { url = typeof author.url === 'string' && /^https?:$/.test(new URL(author.url).protocol) ? author.url : null; } catch { url = null; }
    return url ? `<a href="${escapeHTML(url)}" rel="noreferrer nofollow ugc">${name}</a>` : name;
  }));
}
/** Pieces of HTML joined the way the page's language lists things (、 in Chinese and Japanese). */
const joinList = ({ t }, items) => items.join(escapeHTML(t('common.list.separator')));

// Native disclosures expose their expanded state and keyboard behaviour without page script.
function mixSources(site, label, links, date = '') {
  if (!links.length) return '';
  const items = links.map(link => `<li>${link}</li>`).join('');
  return `<details class="sources"><summary>${label}</summary><ul>${items}</ul>${date ? `<p>${escapeHTML(site.t('site.mix.retrieved', { date }))}</p>` : ''}</details>`;
}

function referenceLinks(site, items, collapsible = false) {
  if (!Array.isArray(items)) return '';
  const links = [];
  for (const reference of items) {
    if (reference.url) {
      const label = reference.title || reference.url;
      links.push(`<a href="${escapeHTML(reference.url)}" rel="noreferrer">${userText(label)}</a>`);
    } else if (reference.title) links.push(userText(reference.title));
  }
  if (collapsible) return mixSources(site, escapeHTML(site.t('site.references.title')), links);
  return links.length ? `<span class="meta" data-user-content>${escapeHTML(site.t('site.references.label'))}${joinList(site, links)}</span>` : '';
}

// One card per cheer file, in path order (artist folder, then song folder, then file), so no-video cheers
// stay where they always were. A card with videos plays one with a click (site/browse.js); without the
// script it is a plain link to the editor, which then asks before loading a video.
function tileHTML(site, entry) {
  const { t, to } = site;
  // The song's and authors' pages (tools/build-pages.js), in this page's language where they exist in it.
  const workPath = pathname => (entry.pages?.locales.includes(site.locale) ? to(pathname) : pathname);
  const songPage = entry.pages?.song ? workPath(entry.pages.song) : null;
  const authorPages = entry.pages ? new Map([...entry.pages.authors].map(([name, pathname]) => [name, workPath(pathname)])) : null;
  const videos = entry.videos || [];
  const title = plainUserText(entry.song.title);
  const plain = to(`/editor/?cheer=${encodeURIComponent(href(entry.path))}`);
  const search = plainUserText([entry.song.artist, entry.song.title, ...entry.authors].join(' '));
  const first = videos[0];
  const labels = B.videoLabels(videos, videoKinds(site));
  // Keep the same printed sleeve across searches and builds; separate editions may have different tints.
  const edition = crypto.createHash('sha256').update(title + '\0' + entry.path).digest().readUInt32BE(0);
  const palette = edition % 2 ? 'blue' : 'rose';
  const coverLabel = first ? t('site.tile.coverPlay', { title, video: labels[0] }) : t('site.tile.coverNoVideo', { title });
  const cover = `<a class="cover" href="${plain}"${first ? ' data-video="0"' : ''} aria-label="${escapeHTML(coverLabel)}">
<span class="poster" data-palette="${palette}" aria-hidden="true"><span class="initial" translate="no">${escapeHTML(firstGlyph(title))}</span></span>
<span class="chip badge${first ? ' play' : ''}"${first ? ' data-chip' : ''}>${escapeHTML(first ? labels[0] : t('site.tile.noVideo'))}</span></a>`;
  // With one video the list starts hidden: the page shows it when the cover plays the listener's own choice.
  const separator = `<span class="sep">${escapeHTML(t('common.list.separator'))}</span>`;
  const others = videos.length
    ? `<p class="also"${videos.length === 1 ? ' hidden' : ''}>${escapeHTML(t('site.tile.otherVideos'))}${videos.map((video, i) => `<a href="${plain}" data-video="${i}" aria-label="${escapeHTML(t('site.tile.coverPlay', { title, video: labels[i] }))}"${i === 0 ? ' hidden' : ''}>${escapeHTML(labels[i])}</a>`).join(separator)}</p>`
    : '';
  // Each fact stays on one line ("CC BY 4.0" never breaks); the line breaks between them.
  const facts = [permissionLabel(site, entry.permission), clock(entry.song.duration), t('site.tile.marks', { count: entry.events }), licenseLabel(site, entry)]
    .map(fact => `<span class="fact">${escapeHTML(fact)}</span>`).join(' · ');
  const more = t('site.tile.moreShort');
  // The card's content-language group (lib/contentlang.js), and its embed page in the home page's language
  // where the embed pages are in it (the site's embedLocale, set by homePage), else in Chinese.
  const language = CL.languageGroup(entry.language);
  const embed = E.embedHref(entry.path, site.embedLocale || site.locale);
  return `<li class="tile" data-search="${escapeHTML(search)}"${language ? ` data-lang="${escapeHTML(language)}"` : ''} ${videos.length ? ` data-key="${escapeHTML(B.recordKey(entry.path, entry.song) ?? '')}"` : ''}${videos.length ? ` data-videos="${escapeHTML(JSON.stringify(videos))}"` : ''}>
${cover}
<div class="tile-body">
<div class="tile-heading"><h3>${songPage ? `<a href="${escapeHTML(songPage)}">${nameText(entry.song.title)}</a>` : nameText(entry.song.title)}</h3>
<p class="byline">${nameText(entry.song.artist)} · ${authorsHTML(site, entry.credits, entry.authors, authorPages)}</p></div>
<p class="meta">${facts}</p>
<details class="more"><summary aria-label="${escapeHTML(t('site.tile.more', { title }))}" title="${escapeHTML(more)}"><span class="visually-hidden">${escapeHTML(more)}</span></summary>
${others}
${entry.note ? `<p class="meta" data-user-content>${escapeHTML(t('site.tile.noteLabel'))}${userText(entry.note)}</p>` : ''}${videos.length ? `<p class="meta">${escapeHTML(t('site.tile.videosUnchecked'))}</p>` : ''}${referenceLinks(site, entry.references)}
<p class="actions">${videos.length ? `<a href="${plain}">${escapeHTML(t('site.tile.watchOnly'))}</a>` : ''}<a href="liveglow://cheer/import?path=${encodeURIComponent(entry.path).replace(/'/g, '%27')}">${escapeHTML(t('site.tile.openInLiveglow'))}</a><a href="${href(entry.path)}" download>${escapeHTML(t('site.tile.download'))}</a><a href="${escapeHTML(embed)}">${escapeHTML(t('embed.share'))}</a><a href="${REPO}/blob/main/${entry.path.split('/').map(encodeURIComponent).join('/')}">GitHub</a></p>
</details>
</div>
</li>`;
}

// The content-language filter, drawn only when some file names its language (lib/contentlang.js);
// files without one are listed under "unlabeled", never guessed. /langfilter.js shows and runs it.
function languageFilter({ t, locale }, entries) {
  const { total, unlabeled, groups } = CL.languageGroups(entries);
  if (!groups.length) return '';
  const options = [`<option value="${CL.ALL}">${escapeHTML(t('site.langFilter.all', { count: total }))}</option>`,
    ...groups.map(({ code, count }) => `<option value="${escapeHTML(code)}">${escapeHTML(t('site.langFilter.option', { language: CL.languageName(code, locale), count }))}</option>`),
    ...(unlabeled ? [`<option value="">${escapeHTML(t('site.langFilter.unlabeled', { count: unlabeled }))}</option>`] : [])];
  return `<div class="language-filter" hidden><label for="language-filter">${escapeHTML(t('site.langFilter.label'))}</label><select class="field" id="language-filter">${options.join('')}</select></div>`;
}

function homePage(site, { entries, library, mixRecords, embedLocales = [I.SOURCE_LOCALE] }) {
  const { t, rich, to } = site;
  const embedLocale = embedLocales.includes(site.locale) ? site.locale : I.SOURCE_LOCALE;
  const songCount = new Set(entries.map(entry => entry.path.split('/').slice(1, 3).join('/').toLowerCase())).size;
  const listed = [...entries].sort((a, b) => byCodePoint(a.path, b.path));
  const withVideos = listed.some(entry => entry.videos && entry.videos.length);
  const guide = to('/guide/');
  const browse = entries.length === 0
    ? `<div class="group empty"><p>${escapeHTML(t('site.home.empty'))}</p><p><a href="${escapeHTML(guide)}">${escapeHTML(t('site.home.emptyGuide'))}</a></p></div>`
    : `<div class="browse-bar"><div class="filter" hidden><label for="filter">${escapeHTML(t('site.filter.label'))}</label><input class="field" id="filter" type="search" placeholder="${escapeHTML(t('site.home.filterPlaceholder'))}" autocomplete="off" data-found="site.filter.foundCheers"><span id="filter-status" role="status" aria-live="polite"></span></div>
${languageFilter(site, entries)}
${withVideos ? `<button type="button" class="switch" id="covers" role="switch" aria-checked="${B.coversOn(null)}" hidden><span class="knob" aria-hidden="true"></span>${escapeHTML(t('site.home.covers'))}</button>` : ''}</div>
<ul class="tiles">
${listed.map(entry => tileHTML({ ...site, embedLocale }, entry)).join('\n')}
</ul>
${withVideos ? `<dialog class="dialog" id="covers-dialog" aria-labelledby="covers-dialog-title" aria-describedby="covers-dialog-text">
<h2 id="covers-dialog-title">${escapeHTML(t('site.home.coversDialogTitle'))}</h2>
<p id="covers-dialog-text">${escapeHTML(t('site.home.coversDialogText'))}</p>
<div class="dialog-actions"><button type="button" class="button" id="covers-cancel" autofocus>${escapeHTML(t('site.home.coversCancel'))}</button><button type="button" class="button primary" id="covers-confirm">${escapeHTML(t('site.home.coversConfirm'))}</button></div>
</dialog>` : ''}`;
  const code = inner => `<code>${inner}</code>`;
  const editor = anchor(to('/editor/'));
  const stat = (count, key) => `<li><strong>${count}</strong><span>${escapeHTML(t(key, { count }))}</span></li>`;
  const body = `<div class="hero">
<div class="hero-copy"><h1><span>${escapeHTML(t('site.home.heroLine1'))}</span><span>${escapeHTML(t('site.home.heroLine2'))}</span></h1>
<p>${rich('site.home.heroText', { code })}</p>
</div>
<p class="cta"><a class="button primary" href="${escapeHTML(to('/editor/'))}">${escapeHTML(t('site.home.cta'))}</a><span class="meta">${escapeHTML(t('site.home.ctaNote'))}</span></p>
</div>
<section class="catalog" aria-labelledby="browse"><div class="catalog-heading"><h2 id="browse">${escapeHTML(t('site.home.browseHeading'))}</h2>
<ul class="stats" aria-label="${escapeHTML(t('site.home.statsLabel'))}">
${stat(entries.length, 'site.home.stat.cheers')}
${stat(songCount, 'site.home.stat.songs')}
${stat(library.entries.length, 'site.home.stat.mixes')}
${stat(mixRecords.length, 'site.home.stat.artistMixes')}
</ul></div>
${browse}
</section>
<section aria-labelledby="use"><h2 id="use">${escapeHTML(t('site.home.useHeading'))}</h2>
<div class="guide group">
<div class="group-row"><h3>${escapeHTML(t('site.home.webTitle'))}</h3><ol class="steps"><li>${rich('site.home.webStep1', { editor })}</li><li>${rich('site.home.webStep2')}</li><li>${rich('site.home.webStep3')}</li></ol></div>
<div class="group-row"><h3>${escapeHTML(t('site.home.appTitle'))}</h3><ol class="steps"><li>${rich('site.home.appStep1')}</li><li>${rich('site.home.appStep2', { liveglow: anchor(LIVEGLOW) })}</li><li>${rich('site.home.appStep3')}</li></ol></div>
<div class="group-row"><h3>${escapeHTML(t('site.home.contributeTitle'))}</h3><p>${rich('site.home.contributeText', { editor, guide: anchor(guide) })}</p></div>
<div class="group-row"><h3>${escapeHTML(t('site.home.mixTitle'))}</h3><p>${rich('site.home.mixText', { mix: anchor(to('/mix/')), proposal: anchor(to('/editor/mix/?type=proposal')), artist: anchor(to('/editor/mix/?type=artist')) })}</p></div>
<div class="group-row"><h3>${escapeHTML(t('site.home.devTitle'))}</h3><p>${rich('site.home.devText', { spec: anchor(`${REPO}/blob/main/spec/README.md`), index: anchor('/index.json'), schema: anchor('/spec/cheer.schema.json'), library: anchor('/spec/mix-library.json'), artists: anchor('/mix/artists.json') })}</p></div>
</div>
</section>`;
  return layout({ ...site, title: t('site.home.title'), description: t('site.home.description'), current: 'home', body, page: 'home-page',
    footerNote: withVideos ? `<p class="meta browse-note">${rich('site.home.videoNote', { terms: anchor(YOUTUBE_TERMS, ' rel="noreferrer"'), privacy: anchor(to('/privacy/')) })}</p>` : '',
    scripts: [{ src: '/app.js' }, ...(CL.languageGroups(entries).groups.length ? [{ src: '/langfilter.js' }] : []), { src: '/browse.js', module: true }] });
}

function artistMixSection(site, mixRecords) {
  const { t, to } = site;
  if (!mixRecords.length) {
    return `<div class="group empty"><p>${escapeHTML(t('site.mix.artistEmpty'))}</p></div>`;
  }
  // Grouped by folder, which already folds case and spacing, as on the home page.
  const artists = new Map();
  for (const record of [...mixRecords].sort((a, b) => byCodePoint(a.path, b.path))) {
    const folder = record.path.split('/')[2].toLowerCase();
    const artist = artists.get(folder) || { name: record.artist, items: [] };
    artist.items.push(record);
    artists.set(folder, artist);
  }
  return `<div class="filter" hidden><label for="filter">${escapeHTML(t('site.filter.label'))}</label><input class="field" id="filter" type="search" placeholder="${escapeHTML(t('site.mix.filterPlaceholder'))}" autocomplete="off" data-found="site.filter.foundMixes"><span id="filter-status" role="status" aria-live="polite"></span></div>
${[...artists.values()].map(artist => `<div class="artist" data-artist><h3>${nameText(artist.name)}</h3><ul class="mix-grid">
${artist.items.map(record => {
    const search = plainUserText([record.artist, record.name, record.text, ...(record.songs || []), ...record.authors].join(' '));
    const file = record.path.split('/').map(encodeURIComponent).join('/');
    return `<li class="group mix-card" data-search="${escapeHTML(search)}"><header class="mix-head"><h4>${nameText(record.name)}</h4><span class="badge">${record.kind === 'call' ? 'CALL' : 'MIX'}</span></header>
<p class="chant">${nameText(record.text)}</p>
<p class="meta">${record.songs ? `${escapeHTML(t('site.mix.onlyFor'))}${joinList(site, record.songs.map(nameText))}` : escapeHTML(t('site.mix.allSongs'))} · ${authorsHTML(site, record.credits, record.authors)} · ${escapeHTML(permissionLabel(site, record.permission))} · ${escapeHTML(licenseLabel(site, record))}</p>
${referenceLinks(site, record.references, true)}
<p class="actions"><a href="${escapeHTML(to(`/editor/mix/?mix=${encodeURIComponent(href(record.path))}`))}">${escapeHTML(t('site.mix.editInWeb'))}</a><a href="${href(record.path)}" download>${escapeHTML(t('site.tile.download'))}</a><a href="${REPO}/blob/main/${file}">GitHub</a></p></li>`;
  }).join('\n')}
</ul></div>`).join('\n')}`;
}

/**
 * A built-in entry's note or reading note (spec/mix-library.json, written in Chinese) in the page's language:
 * the website's own translation (i18n/<locale>/mix-library.json, `mixLibrary.entry.<id>.<field>`) when there
 * is one for the Chinese as it is now; else the Chinese, marked as such (a missing or outdated
 * translation only warns).
 */
function libraryNote(site, entry, field) {
  const chinese = entry[field];
  if (site.locale === I.SOURCE_LOCALE) return escapeHTML(chinese);
  const translated = site.mixNotes && site.mixNotes(entry.id, field, chinese);
  if (translated) return escapeHTML(translated);
  return `<span lang="${I.SOURCE_LOCALE}">${escapeHTML(chinese)}</span> <span class="meta">${escapeHTML(site.t('site.mix.originalNote'))}</span>`;
}

function mixPage(site, { library, listedMixes: mixRecords }) {
  const { t, rich, to } = site;
  const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
  const bars = ([low, high]) => t('site.mix.bars', { count: high, bars: low === high ? low : `${low}–${high}` });
  // Entry ids get a prefix so they can never clash with the page's own ids.
  // Name, kind and length on one line; the chant and its romaji; then the quieter facts.
  const items = library.entries.map(entry => `<article class="group mix-card" id="mix-${escapeHTML(entry.id)}">
<header class="mix-head"><h3 lang="ja" translate="no">${escapeHTML(entry.name)}</h3><span class="badge">${entry.kind === 'call' ? 'CALL' : 'MIX'}</span><span class="bars">${escapeHTML(bars(entry.bars))}</span></header>
<p class="chant" lang="ja" translate="no">${escapeHTML(entry.text)}</p>
<p class="romaji" lang="ja-Latn" translate="no">${escapeHTML(entry.romaji)}</p>
<dl class="facts">
${entry.positions.length ? `<dt>${escapeHTML(t('site.mix.positions'))}</dt><dd>${joinList(site, entry.positions.map(position => escapeHTML(POSITION_KEYS[position] ? t(POSITION_KEYS[position]) : position)))}</dd>` : ''}
${entry.note ? `<dt>${escapeHTML(t('site.mix.note'))}</dt><dd>${libraryNote(site, entry, 'note')}</dd>` : ''}
${entry.readingNote ? `<dt>${escapeHTML(t('site.mix.readingNote'))}</dt><dd>${libraryNote(site, entry, 'readingNote')}</dd>` : ''}
</dl>
${mixSources(site, escapeHTML(t('site.mix.sources')), entry.sources.map(code => `<a href="${escapeHTML(library.sources[code])}">${escapeHTML(host(library.sources[code]))}</a>`), entry.retrieved || library.retrieved)}
</article>`).join('\n');
  // Each kind keeps its own way in beside its own heading, so the page has no row of equal buttons.
  const body = `<div class="hero">
<h1>MIX</h1>
<p>${rich('site.mix.intro', { code: inner => `<code>${inner}</code>` })}</p>
<nav class="jump" aria-label="${escapeHTML(t('site.mix.jumpLabel'))}"><a href="#builtin">${escapeHTML(t('site.mix.builtin'))} <span>${library.entries.length}</span></a><a href="#artists">${escapeHTML(t('site.mix.artists'))} <span>${mixRecords.length}</span></a></nav>
</div>
<section aria-labelledby="builtin"><div class="section-head"><div><h2 id="builtin">${escapeHTML(t('site.mix.builtin'))}</h2>
<p class="meta">${rich('site.mix.builtinText', { json: anchor('/spec/mix-library.json'), credit: inner => (site.locale === I.SOURCE_LOCALE ? inner : `<span lang="${I.SOURCE_LOCALE}" translate="no">${inner}</span>`) }, { credit: library.credit })}</p></div>
<a class="button" href="${escapeHTML(to('/editor/mix/?type=proposal'))}">${escapeHTML(t('site.mix.propose'))}</a></div>
<div class="mix-grid">
${items}
</div>
</section>
<section aria-labelledby="artists"><div class="section-head"><div><h2 id="artists">${escapeHTML(t('site.mix.artists'))}</h2>
<p class="meta">${rich('site.mix.artistsText', { json: anchor('/mix/artists.json') })}</p></div>
<a class="button" href="${escapeHTML(to('/editor/mix/?type=artist'))}">${escapeHTML(t('site.mix.submitArtist'))}</a></div>
${artistMixSection(site, mixRecords)}
</section>`;
  return layout({ ...site, title: t('site.mix.title'), description: t('site.mix.description'), current: 'mix', body, page: 'p-mix', styles: ['/mix-library.css'] });
}

function notFoundPage(site) {
  const { t, to } = site;
  const body = `<div class="hero"><h1>${escapeHTML(t('site.notFound.title'))}</h1><p>${escapeHTML(t('site.notFound.text'))}</p><p class="actions"><a class="button primary" href="${escapeHTML(to('/'))}">${escapeHTML(t('site.notFound.home'))}</a><a class="button" href="${escapeHTML(to('/mix/'))}">${escapeHTML(t('site.notFound.mix'))}</a></p></div>`;
  return layout({ ...site, title: `${t('site.notFound.title')} · ${t('common.brand')}`, description: t('site.notFound.description'), current: '', body, page: 'p-404', styles: ['/information.css'] });
}

// What the site keeps, and which other services it reaches and when. Loading a YouTube video
// uses YouTube API Services, whose terms ask for this page: that the site says so, links YouTube's
// terms and Google's privacy policy, and tells what it does with user information (nothing).
function privacyPage(site) {
  const { t, rich, to } = site;
  const strong = inner => `<strong>${inner}</strong>`;
  const list = keys => `<ul>\n${keys.map(([key, tags]) => `<li>${rich(key, { strong, ...tags })}</li>`).join('\n')}\n</ul>`;
  const body = `<div class="hero"><h1>${escapeHTML(t('site.privacy.heading'))}</h1>${referenceNote(site)}<p>${escapeHTML(t('site.privacy.intro'))}</p></div>
<section aria-labelledby="privacy-local"><h2 id="privacy-local">${escapeHTML(t('site.privacy.localHeading'))}</h2>
${list([['site.privacy.localAudio'], ['site.privacy.localLyrics'], ['site.privacy.localDrafts'], ['site.privacy.localEditKey'], ['site.privacy.localCovers'], ['site.privacy.localHandoff']])}</section>
<section aria-labelledby="privacy-third"><h2 id="privacy-third">${escapeHTML(t('site.privacy.thirdHeading'))}</h2>
<p>${escapeHTML(t('site.privacy.thirdIntro'))}</p>
${list([['site.privacy.thirdLrclib'], ['site.privacy.thirdTurnstile'], ['site.privacy.thirdYoutube', { terms: anchor(YOUTUBE_TERMS), google: anchor('http://www.google.com/policies/privacy') }], ['site.privacy.thirdBilibili'], ['site.privacy.thirdNiconico'], ['site.privacy.thirdCovers']])}
<p>${escapeHTML(t('site.privacy.thirdVideos'))}</p>
<p>${escapeHTML(t('site.privacy.thirdHost'))}</p></section>
<section aria-labelledby="privacy-public"><h2 id="privacy-public">${escapeHTML(t('site.privacy.publicHeading'))}</h2>
<p>${rich('site.privacy.publicText', { takedown: anchor(to('/report/')) })}</p></section>
<section aria-labelledby="privacy-contact"><h2 id="privacy-contact">${escapeHTML(t('site.privacy.contactHeading'))}</h2>
<p>${rich('site.privacy.contactText', { github: anchor(`${REPO}/issues`) })}</p></section>`;
  return layout({ ...site, page: 'p-doc', styles: ['/information.css'], title: t('site.privacy.title'), description: t('site.privacy.description'), current: '', body, scripts: [] });
}

// Rules and policies are Chinese first: every other language says it is a reference translation and
// links the Chinese page, which decides.
function referenceNote(site) {
  if (site.locale === I.SOURCE_LOCALE) return '';
  return `<p class="meta doc-note">${site.rich('site.doc.referenceNote', { source: anchor(site.pathname, ` hreflang="${I.SOURCE_LOCALE}" lang="${I.SOURCE_LOCALE}" data-locale-stay`) })}</p>`;
}
/** A page of rules (guide, takedown): sections of a heading and paragraphs or a list, each item a word with tags. */
function rulesPage(site, { keys, current = '', sections, tags = {} }) {
  const { t, rich } = site;
  const strong = inner => `<strong>${inner}</strong>`;
  const block = part => (Array.isArray(part)
    ? `<ul>\n${part.map(key => `<li>${rich(key, { strong, ...tags })}</li>`).join('\n')}\n</ul>`
    : `<p>${rich(part, { strong, ...tags })}</p>`);
  const body = `<div class="hero"><h1>${escapeHTML(t(keys.heading))}</h1>${referenceNote(site)}${sections.intro ? `<p>${rich(sections.intro, tags)}</p>` : ''}</div>
${sections.list.map(([id, heading, ...parts]) => `<section aria-labelledby="${id}"><h2 id="${id}">${escapeHTML(t(heading))}</h2>
${parts.map(block).join('\n')}</section>`).join('\n')}`;
  return layout({ ...site, page: 'p-doc', styles: ['/information.css'], title: t(keys.title), description: t(keys.description), current, body, scripts: [] });
}

// What contributors need to read, in the site's languages; CONTRIBUTING.md stays the full rules.
function guidePage(site) {
  const { to } = site;
  return rulesPage(site, {
    keys: { heading: 'site.guide.heading', title: 'site.guide.title', description: 'site.guide.description' }, current: 'guide',
    tags: { editor: anchor(to('/editor/')), contributing: anchor(`${REPO}/blob/main/CONTRIBUTING.md`), takedown: anchor(to('/takedown/')), mixform: anchor(to('/editor/mix/')) },
    sections: {
      intro: 'site.guide.intro',
      list: [
        ['guide-what', 'site.guide.whatHeading', ['site.guide.whatOriginal', 'site.guide.whatRepost', 'site.guide.whatOfficial', 'site.guide.whatNoLyrics', 'site.guide.whatCredit', 'site.guide.whatVideos']],
        ['guide-how', 'site.guide.howHeading', 'site.guide.howEditor', 'site.guide.howLiveglow', 'site.guide.howGithub'],
        ['guide-license', 'site.guide.licenseHeading', 'site.guide.licenseText'],
        ['guide-review', 'site.guide.reviewHeading', ['site.guide.reviewNew', 'site.guide.reviewEdit', 'site.guide.reviewMix'], 'site.guide.reviewAfter'],
        ['guide-update', 'site.guide.updateHeading', 'site.guide.updateText'],
        ['guide-mix', 'site.guide.mixHeading', 'site.guide.mixText'],
      ],
    },
  });
}

// docs/takedown.md on the site, so rights holders who do not read Chinese can ask; a request
// may be written in any language.
const TAKEDOWN_ISSUE = `${REPO}/issues/new?template=takedown.yml`;
function takedownPage(site) {
  return rulesPage(site, {
    keys: { heading: 'site.takedown.heading', title: 'site.takedown.title', description: 'site.takedown.description' },
    tags: { issue: anchor(TAKEDOWN_ISSUE), rules: anchor(`${REPO}/blob/main/docs/takedown.md`) },
    sections: {
      intro: 'site.takedown.intro',
      list: [
        ['takedown-who', 'site.takedown.whoHeading', ['site.takedown.whoRights', 'site.takedown.whoAuthor', 'site.takedown.whoVideo', 'site.takedown.whoSubmitter']],
        ['takedown-how', 'site.takedown.howHeading', 'site.takedown.howText', ['site.takedown.howFiles', 'site.takedown.howRelation', 'site.takedown.howReason'], 'site.takedown.howLanguage'],
        ['takedown-handle', 'site.takedown.handleHeading', ['site.takedown.handleFirst', 'site.takedown.handleRestore', 'site.takedown.handleVideo', 'site.takedown.handleHistory'], 'site.takedown.handleResult'],
      ],
    },
  });
}

function editorPage(site, { editorMarkup }) {
  return layout({ ...site,
    title: site.t('site.pages.editor.title'), current: 'editor', body: T.renderTemplate(editorMarkup, site.t), wide: true, viewportFit: true,
    description: site.t('site.pages.editor.description'),
    scripts: [{ src: '/editor/app.js', module: true }], styles: ['/editor/editor.css'],
    // The home page's cover, drawn where the video goes before the first frame (site/editor/cover-sync.js).
    blocking: [{ src: '/editor/cover-sync.js' }],
  });
}

// The MIX form lives under /editor/ for the editor's policy: it reads this site's MIX library and
// the artist MIX being edited.
function mixFormPage(site, { mixFormMarkup }) {
  return layout({ ...site,
    title: site.t('site.pages.mixForm.title'), current: 'mix', body: T.renderTemplate(mixFormMarkup, site.t), page: 'p-mixform',
    description: site.t('site.pages.mixForm.description'),
    scripts: [{ src: '/editor/mix.js', module: true }], styles: ['/editor/mix.css'],
  });
}

// A page template names this site's pages by their Chinese address; each language's copy links to its own.
const localLinks = (html, to) => html.replace(/href="(\/(?:editor|mix|privacy|guide|takedown|report)\/[^"]*)"/g, (whole, pathname) => `href="${escapeHTML(to(pathname))}"`);

// Takedown requests and corrections without a GitHub account: the form posts to the submission
// service, which opens the issue (worker/reports.js). Its script and style live in site/report/.
function reportPage(site, { reportMarkup }) {
  return layout({ ...site, title: site.t('takedown.page.title'), description: site.t('takedown.page.description'),
    current: '', body: localLinks(T.renderTemplate(reportMarkup, site.t), site.to), page: 'p-doc p-report', styles: ['/information.css', '/report/report.css'],
    scripts: [{ src: '/report/report.js', module: true }] });
}

// Every page the site writes in each of its languages, in one list, so a new page is one entry:
// `pathname` its Chinese address (the others put /ja/, /en/, /ko/ in front), `file` where it is written for
// Chinese, `bundle` the words its scripts read (/i18n/<bundle>.<locale>.js), `indexable: false` never listed
// (no canonical, hreflang, menu or sitemap entry), `when(data)` written only when it holds, `render(site, data)`
// the page. A page is written in a language only when every word it and its scripts use is there (see buildSite).
const PAGES = [
  { pathname: '/', file: 'index.html', bundle: 'site', render: homePage },
  { pathname: '/mix/', file: 'mix/index.html', bundle: 'site', render: mixPage },
  { pathname: '/editor/', file: 'editor/index.html', bundle: 'editor', render: editorPage },
  { pathname: '/editor/mix/', file: 'editor/mix/index.html', bundle: 'mix-form', when: data => data.mixFormMarkup !== null, render: mixFormPage },
  { pathname: '/privacy/', file: 'privacy/index.html', bundle: null, render: privacyPage },
  { pathname: '/guide/', file: 'guide/index.html', bundle: null, render: guidePage },
  { pathname: '/takedown/', file: 'takedown/index.html', bundle: null, render: takedownPage },
  { pathname: '/report/', file: 'report/index.html', bundle: 'takedown', when: data => data.reportMarkup !== null, render: reportPage },
  { pathname: '/404.html', file: '404.html', bundle: 'site', indexable: false, render: notFoundPage },
];

/** The site's own scripts and styles, wherever a page or a script names one in quotes: `"/editor/app.js"` → `"/editor/app.js?v=…"`. */
const ASSET_PATH = /\/(?:(?:editor|submit|report)\/[A-Za-z0-9._-]+|i18n\/[a-z-]+\.[A-Za-z-]+|tokens|components|home|information|mix-library|works|app|browse|browse-lib|i18n-lib|locale|viewer|langfilter)\.(?:js|css)/.source;
const ASSET = new RegExp(`(["'])(${ASSET_PATH})\\1`, 'g');
const stampAssets = (text, version) => text.replace(ASSET, (whole, quote, file) => `${quote}${file}?v=${version}${quote}`);

// The browser bundle of the pure modules in lib/ (no file system), so the web editor runs the
// same reader, rules and analysis as the command-line checks. Each file becomes a function in
// one ES module; `require('./x')` between them resolves inside the bundle and nowhere else.
const BROWSER_EXCLUDED = new Set(['library.js']);
function bundleLib(read, files) {
  const names = files.filter(file => file.endsWith('.js') && !BROWSER_EXCLUDED.has(file)).sort().map(file => file.slice(0, -3));
  const parts = names.map(name => {
    const source = read('lib/' + name + '.js').toString('utf8');
    if (/require\(\s*['"](?!\.\/)/.test(source)) throw new Error(`lib/${name}.js 引用了包外的模块，不能放进浏览器包。`);
    // The bundle holds lib/'s top level only: './i18n/ja.json' would pass the check above and fail in the browser.
    if (/require\(\s*['"]\.\/[^'"]*[/\\]/.test(source)) throw new Error(`lib/${name}.js 引用了子目录里的文件，浏览器包只收 lib/ 顶层的模块。`);
    return `${JSON.stringify(name)}: function (module, exports, require) {\n${source}\n}`;
  });
  return `// Generated by tools/build-site.js from lib/ (GPL-3.0-only); do not edit.
const factories = {
${parts.join(',\n')}
};
const cache = {};
function load(name) {
  if (cache[name]) return cache[name].exports;
  const module = { exports: {} };
  cache[name] = module;
  factories[name](module, module.exports, request => {
    const target = String(request).replace(/^\\.\\//, '').replace(/\\.js$/, '');
    if (!Object.hasOwn(factories, target)) throw new Error('Not in the browser bundle: ' + request);
    return load(target);
  });
  return module.exports;
}
const lib = {};
for (const name of Object.keys(factories)) lib[name] = load(name);
export default lib;
`;
}

// The page Liveglow embeds to submit without leaving the app: only the challenge and this site's
// own script, no site chrome. Never indexed; opened in a browser it only points to the editor.
function submitPage() {
  return `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>投稿验证 · CheerBook 应援本</title>
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/components.css">
<link rel="stylesheet" href="/submit/embed.css">
<script src="/submit/embed.js" defer></script>
</head>
<body>
<div id="challenge"></div>
<p id="standalone" class="group" hidden>这个页面供映场（Liveglow）里的投稿面板使用。在浏览器里请到<a href="/editor/">制作页</a>投稿。</p>
</body>
</html>
`;
}

// Cloudflare Pages reads this file for response headers. Pages may only use this site's own
// files; the data files may be fetched from anywhere, so other players and tools can read them.
// The editor also plays the chosen audio file (blob: URLs), analyses it in a worker of this site,
// reads this site's own data, and, only when the visitor asks, looks lyrics up on lrclib.net.
const EDITOR_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src blob:; worker-src 'self'; connect-src 'self' https://lrclib.net; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Only the chart editor embeds the opt-in Turnstile script and frame. Its API stays same-origin.
// It is also the only page that can show a video the visitor pasted a link to: YouTube's
// IFrame Player API script and player, and Bilibili's player frame (two hosts: phones are sent to
// the second). Nothing from them is in the page until the visitor chooses to load a video.
// niconico needs only its embed player's frame: the page talks to it with postMessage, so no
// script of niconico's runs in this page and nothing is fetched from it here (site/editor/niconico.js).
const VIDEO_SCRIPTS = ['https://www.youtube.com'];
const VIDEO_FRAMES = ['https://www.youtube.com', 'https://player.bilibili.com', 'https://www.bilibili.com', 'https://embed.nicovideo.jp'];
// A cover clicked on the home page is drawn again where its video loads, from the image the card already showed
// (site/editor/cover-sync.js): YouTube's image host, the only one, and only after the visitor chose that video.
const SUBMISSION_CSP = EDITOR_CSP.replace("script-src 'self';", `script-src 'self' https://challenges.cloudflare.com ${VIDEO_SCRIPTS.join(' ')}; frame-src https://challenges.cloudflare.com ${VIDEO_FRAMES.join(' ')};`)
  .replace("img-src 'self';", `img-src 'self' ${B.COVER_ORIGINS.join(' ')};`);
// The embedded submission page runs the challenge and posts to this site, and nothing else.
const EMBED_CSP = "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Every page's policy. The home page alone may also show cover images from YouTube's image host
// (lib/browse.js COVER_ORIGINS), which its script asks for only after the visitor turns covers on.
const SITE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HOME_CSP = SITE_CSP.replace("img-src 'self';", `img-src 'self' ${B.COVER_ORIGINS.join(' ')};`);
// The takedown and correction form (/report/) runs the challenge and posts to this site.
const REPORT_CSP = SITE_CSP.replace("script-src 'self';", "script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self';");
// The headers every file gets, and those of the data files other players and tools read.
const COMMON_HEADERS = `/*
  Content-Security-Policy: ${SITE_CSP}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/index.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300

/extras/*
  Content-Type: text/javascript; charset=utf-8
  Cache-Control: public, max-age=300

/mix/artists.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300

/mix/artists/*
  Access-Control-Allow-Origin: *

/cheers/*
  Access-Control-Allow-Origin: *

/spec/*
  Access-Control-Allow-Origin: *
`;
// The pages whose policy is not SITE_CSP, each in every language the site is built in, named
// one by one: no `/ja/*` pattern, whose overlap with `!` removals is easy to get wrong. `/submit/` is
// Liveglow's and exists in Chinese only.
const PAGE_POLICIES = [['/', HOME_CSP], ['/editor/mix/', EDITOR_CSP], ['/editor/', SUBMISSION_CSP], ['/report/', REPORT_CSP]];
const SINGLE_LANGUAGE_POLICIES = [['/submit/', EMBED_CSP]];
// Cloudflare Pages reads at most 100 rules from _headers, and ignores a line over 2,000 characters
// (developers.cloudflare.com/pages/configuration/headers/). A rule is one URL block with all its header
// lines: Wrangler's parser (workers-sdk, packages/workers-shared/utils/configuration/parseHeaders.ts,
// MAX_HEADER_RULES) counts a rule per URL line and drops every block past the hundredth. Past 90 blocks
// the build stops, with room to spare; a line too long to be read stops it too.
const MAX_HEADER_RULES = 90;
const MAX_HEADER_LINE = 2000;

/** `_headers` for a site built in `locales` (Chinese first), whose embed pages are in `embedLocales`. */
function headersFor(locales = [I.SOURCE_LOCALE], pages = PAGE_POLICIES, embedLocales = locales) {
  const rules = [];
  const page = (pathname, csp) => {
    for (const address of [pathname, pathname + 'index.html']) rules.push(`${address}\n  ! Content-Security-Policy\n  Content-Security-Policy: ${csp}\n`);
  };
  for (const locale of locales) {
    for (const [pathname, csp] of pages) page(I.localePath(locale, pathname), csp);
    if (locale === I.SOURCE_LOCALE) for (const [pathname, csp] of SINGLE_LANGUAGE_POLICIES) page(pathname, csp);
  }
  // The read-only embed pages, the only ones other sites may frame (tools/embed-page.js), in the
  // languages they are written in.
  for (const locale of I.LOCALES.filter(other => embedLocales.includes(other))) {
    rules.push(`${I.localePath(locale, E.PREFIX)}*\n  ! Content-Security-Policy\n  Content-Security-Policy: ${E.VIEWER_CSP}\n`);
  }
  const text = [COMMON_HEADERS, ...rules].join('\n');
  const count = (text.match(/^\/\S*$/gm) || []).length;
  const longest = Math.max(...text.split('\n').map(line => line.trim().length));
  if (count > MAX_HEADER_RULES || longest > MAX_HEADER_LINE) {
    throw new Error(`_headers 有 ${count} 条规则（上限 ${MAX_HEADER_RULES}），最长一行 ${longest} 个字符（上限 ${MAX_HEADER_LINE}）；Cloudflare Pages 最多读 100 条规则，超过 2000 个字符的行会被忽略。`);
  }
  return text;
}
const HEADERS = headersFor();

// Search engines. Every page that may be listed names itself as canonical; where the
// page exists in more than one language, each copy names all of them and x-default points to English.
// /submit/ and the 404 page are never listed.
const HREFLANG = { 'zh-Hans': 'zh-Hans', ja: 'ja', en: 'en', ko: 'ko' };
const X_DEFAULT = 'en';
const absolute = pathname => SITE_ORIGIN + pathname;
/** The <link> lines for `pathname` (Chinese address) in `locale`, given the locales it exists in. */
function alternateLinks(pathname, locale, locales) {
  const lines = [`<link rel="canonical" href="${escapeHTML(absolute(I.localePath(locale, pathname)))}">`];
  if (locales.length > 1) {
    for (const other of locales) lines.push(`<link rel="alternate" hreflang="${HREFLANG[other]}" href="${escapeHTML(absolute(I.localePath(other, pathname)))}">`);
    if (locales.includes(X_DEFAULT)) lines.push(`<link rel="alternate" hreflang="x-default" href="${escapeHTML(absolute(I.localePath(X_DEFAULT, pathname)))}">`);
  }
  return lines.map(line => line + '\n').join('');
}
// Social cards: the page's own title and description in its language, and which other languages it is in.
// No image yet; each language is to get its own.
const OG_LOCALES = { 'zh-Hans': 'zh_CN', ja: 'ja_JP', en: 'en_US', ko: 'ko_KR' };
function socialCard({ t, title, description, pathname, locale, locales }) {
  const meta = (attribute, key, value) => `<meta ${attribute}="${key}" content="${escapeHTML(value)}">\n`;
  return meta('property', 'og:type', 'website') + meta('property', 'og:site_name', t('common.brand')) + meta('property', 'og:title', title)
    + meta('property', 'og:description', description) + meta('property', 'og:url', absolute(I.localePath(locale, pathname)))
    + meta('property', 'og:locale', OG_LOCALES[locale]) + locales.filter(other => other !== locale).map(other => meta('property', 'og:locale:alternate', OG_LOCALES[other])).join('')
    + meta('name', 'twitter:card', 'summary');
}
/** sitemap.xml: every listed page in every language it is in (`locales`, or `locales(pathname)` page by page),
 *  each with its other languages (xhtml:link) when there are any. */
function sitemap(pathnames, localesOf) {
  const urls = [];
  for (const pathname of pathnames) {
    const locales = typeof localesOf === 'function' ? localesOf(pathname) : localesOf;
    for (const locale of locales) {
      const links = locales.length > 1
        ? [...locales.map(other => `    <xhtml:link rel="alternate" hreflang="${HREFLANG[other]}" href="${escapeHTML(absolute(I.localePath(other, pathname)))}"/>`),
          ...(locales.includes(X_DEFAULT) ? [`    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeHTML(absolute(I.localePath(X_DEFAULT, pathname)))}"/>`] : [])]
        : [];
      urls.push(`  <url>\n    <loc>${escapeHTML(absolute(I.localePath(locale, pathname)))}</loc>\n${links.map(link => link + '\n').join('')}  </url>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

// A word a page needs and its language does not have yet. Only this, and never any other error, keeps a
// page out of a language: anything else still stops the build.
class MissingWord extends Error {
  constructor(locale, key, problem = '缺少词条') { super(`${locale} ${problem} ${key}`); this.key = key; }
}
// The words the site bundle's scripts (site/app.js, site/browse.js) read: the rest of `site.*` is only written into
// the pages, so it is neither sent again with every home page nor waited for before the home page appears.
const SCRIPT_WORDS = { site: key => /^(?:common\.|site\.(?:filter|tile|video)\.)/.test(key) };
/** `catalogs` reduced to the words bundle `name`'s scripts read (all of them for a bundle not listed above). */
function scriptCatalogs(catalogs, name) {
  const keep = SCRIPT_WORDS[name];
  if (!keep) return catalogs;
  return Object.fromEntries(Object.entries(catalogs).map(([locale, files]) => [locale, Object.fromEntries(Object.entries(files)
    .map(([namespace, file]) => [namespace, { ...file, messages: Object.fromEntries(Object.entries(file.messages || {}).filter(([key]) => keep(key))) }]))]));
}
/**
 * The words of the pages in `locale`: `t(key, params)` and `rich(key, renderers, params)` (lib/i18n.js
 * richHTML: tags are looked up and the plural form chosen before the parameters go in, so a parameter can
 * never become a tag). Both throw MissingWord for a word that is not there.
 */
function pageWords(catalogs, locale) {
  const messages = T.flatten(catalogs, locale);
  const chinese = T.flatten(catalogs, I.SOURCE_LOCALE);
  const base = T.buildTranslator(catalogs, locale);
  const need = key => { if (!usableWord(chinese[key], messages[key], locale)) throw new MissingWord(locale, key); };
  // In another language, a word that cannot be filled in (a parameter the Chinese does not have) keeps the page out
  // of that language like a missing one, rather than stopping the build for every language (tools/i18n.js
  // checkCatalogs reports it in npm test; the host builds without the tests).
  const guard = (key, run) => {
    try { return run(); } catch (error) {
      if (locale === I.SOURCE_LOCALE || error instanceof MissingWord) throw error;
      throw new MissingWord(locale, key, `词条无法填入（${error.message}）`);
    }
  };
  const t = (key, params) => { need(key); return guard(key, () => base(key, params)); };
  t.locale = locale;
  t.has = key => base.has(key);
  t.list = key => { need(key); return base.list(key); };
  const rich = (key, renderers = {}, params = {}) => {
    need(key);
    let template = messages[key];
    if (I.isPlural(template)) template = template[I.plural(locale, params.count)] ?? template.other;
    return guard(key, () => I.richHTML(template, renderers, params, { strict: true }));
  };
  return { t, rich, messages, usable: key => usableWord(chinese[key], messages[key], locale) };
}
/**
 * Whether `value` (a word as the catalog of `locale` gives it, translations reduced to their text) can stand for
 * the Chinese `source`: the same shape (text, plural forms with every category `locale` uses, or a list of texts),
 * nothing empty. A translation kept as `{ src }` without its text, or of another shape, is missing: the page that
 * needs it, or whose scripts read it, is not written in that language, and no script ever shows a key.
 */
function usableWord(source, value, locale) {
  const text = item => typeof item === 'string' && item.trim() !== '';
  if (typeof source === 'string') return text(value);
  if (Array.isArray(source)) return Array.isArray(value) && value.length > 0 && value.every(text);
  if (I.isPlural(source)) return I.isPlural(value) && I.pluralCategories(locale).every(category => text(value[category]));
  return value !== undefined && value !== '';
}
/** The built-in entries' translated notes in `locale` (i18n/<locale>/mix-library.json): the text for the
 *  Chinese as it is now, else null (missing, or written for a Chinese note that has changed since). */
function libraryNotes(catalogs, locale) {
  const messages = catalogs[locale]?.['mix-library']?.messages || {};
  return (id, field, chinese) => {
    const entry = messages[`mixLibrary.entry.${id}.${field}`];
    const ok = entry && typeof entry === 'object' && typeof entry.text === 'string' && entry.text.trim() && entry.src === T.sourceHash(chinese);
    return ok ? entry.text : null;
  };
}

/**
 * Writes `pages` (see PAGES) in Chinese and in every other language of `catalogLocales` they can be written in,
 * and returns `{ written: [{ pathname, indexable, locales }], skipped: ['/ja/mix/（缺少 …）'] }`.
 * A page is in a language when every word it uses there is in that language's catalog, and so is every word its
 * scripts read (its bundle, as in Chinese): no page shows a word of another language, and none falls back at run
 * time. npm test (tools/i18n.js checkCatalogs) still asks every catalog to be complete; this is the safety net for a
 * build that runs without the tests (the host), so one missing or broken word costs a page, not the site.
 * Each copy then names exactly the languages its page is in (menu, hreflang, /locale.js), and its links go to
 * another page in the same language where that page is in it, else to the Chinese page.
 */
function writePages(pages, catalogs, catalogLocales, data, write) {
  const words = Object.fromEntries(catalogLocales.map(locale => [locale, pageWords(catalogs, locale)]));
  const bundleKeys = name => Object.keys(T.flatten(scriptCatalogs(catalogs, name), I.SOURCE_LOCALE, T.BUNDLES[name]));
  const site = (page, locale, locales, to = target => I.localePath(locale, target)) => ({
    t: words[locale].t, rich: words[locale].rich, locale, locales, to, mixNotes: libraryNotes(catalogs, locale),
    pathname: page.pathname, bundle: page.bundle, indexable: page.indexable !== false,
  });
  const exists = new Map(pages.map(page => [page.pathname, new Set([I.SOURCE_LOCALE])]));
  const skipped = [];
  for (const locale of catalogLocales.filter(other => other !== I.SOURCE_LOCALE)) {
    for (const page of pages) {
      const absent = page.bundle ? bundleKeys(page.bundle).find(key => !words[locale].usable(key)) : undefined;
      let missing = absent === undefined ? undefined : `缺少 ${absent}`;
      if (missing === undefined) {
        try { page.render(site(page, locale, [I.SOURCE_LOCALE, locale]), data); }
        catch (error) { if (!(error instanceof MissingWord)) throw error; missing = error.message; }
      }
      if (missing === undefined) exists.get(page.pathname).add(locale);
      else skipped.push(`${I.localePath(locale, page.pathname)}（${missing}）`);
    }
  }
  const written = [];
  for (const page of pages) {
    const locales = I.LOCALES.filter(locale => exists.get(page.pathname).has(locale));
    for (const locale of locales) {
      const to = target => {
        const known = exists.get(target.replace(/[?#][\s\S]*$/, ''));
        return known && !known.has(locale) ? target : I.localePath(locale, target);
      };
      write(I.localePath(locale, '/' + page.file).slice(1), page.render(site(page, locale, locales, to), data));
    }
    written.push({ pathname: page.pathname, indexable: page.indexable !== false, locales });
  }
  return { written, skipped };
}

/** Writes the site into `output`, which must be missing, empty or an earlier build of this tool. */
const USER_SCRIPT = 'extras/bilibili-sync.user.js';
const REPORT_FILES = ['report.js', 'report.css'];

function buildSite(root, output) {
  if (fs.existsSync(output)) {
    const existing = fs.readdirSync(output);
    if (existing.length && !existing.includes(MARKER)) throw new Error(`${output} 不是空文件夹，也不是之前生成的网站，不会覆盖。`);
    fs.rmSync(output, { recursive: true, force: true });
  }
  const checked = checkLibrary(root);
  const { entries, mixes: mixRecords } = checked;
  // Proposals are not published, so one that cannot be accepted does not stop the site.
  const problems = checked.problems.filter(found => !found.file.startsWith(PROPOSALS_DIR + '/'));
  if (problems.length) {
    // The messages are already quoted safely (lib/library.js); the file names are a submitter's too.
    // As tools/check.js does for line breaks: nothing here can break a line or begin a workflow command in a CI log.
    const list = problems.map(found => `${found.file}：${found.message}`
      .replace(/[\x00-\x1F\x7F\x85\u2028\u2029]/g, ' ').replace(/##\[/g, '##\\u005b')).join('\n');
    throw new Error(`有 ${problems.length} 个问题，网站没有生成：\n${list}`);
  }
  // Every file the site copies must be a real file inside the repository, never a symbolic link.
  const read = relative => { regularFile(root, relative); return fs.readFileSync(path.join(root, relative)); };
  const library = JSON.parse(read('spec/mix-library.json').toString('utf8'));
  // The words of the pages: Chinese always, and every other language with a catalog, page by page.
  const catalogs = T.loadCatalogs(root);
  for (const file of T.catalogFiles(root)) regularFile(root, file);
  const catalogLocales = I.LOCALES.filter(locale => Object.hasOwn(catalogs, locale));
  if (catalogLocales[0] !== I.SOURCE_LOCALE) throw new Error('缺少 i18n/zh-Hans，网站没有生成。');
  // The words each page's scripts read, one classic script per bundle and language.
  const wordFiles = Object.keys(T.BUNDLES).flatMap(name => catalogLocales.map(locale => [`i18n/${name}.${locale}.js`, T.bundleScript(scriptCatalogs(catalogs, name), name, locale)]));
  // Browsers keep this site's scripts and styles for hours (the host adds that to static files) but
  // fetch a page afresh every time. Right after an update a returning visitor would get the new page
  // with the old scripts, and buttons that do nothing. So every address a page or a script uses for
  // them carries this build's version: new pages ask for new files, and the files of one build are
  // only ever used together.
  const bundle = bundleLib(read, fs.readdirSync(path.join(root, 'lib')));
  const editorFiles = fs.readdirSync(path.join(root, 'site', 'editor')).sort();
  const hash = crypto.createHash('sha256').update(bundle);
  // The home page's script gets only the modules it uses (its words through lib/i18n.js), not the editor's whole bundle.
  const browseBundle = bundleLib(read, ['browse.js', 'video.js', 'i18n.js']);
  hash.update('\0browse-lib.js\0').update(browseBundle);
  // lib/i18n.js as a classic script for site/app.js, which is not a module: its words are formatted exactly as
  // the module scripts' are (plural forms, Korean particles, {{ }}), from the one implementation.
  const i18nLib = `// Generated by tools/build-site.js from lib/i18n.js (GPL-3.0-only); do not edit.\n(function () {\nconst module = { exports: {} };\n${read('lib/i18n.js').toString('utf8')}\nglobalThis.CB_I18N = Object.freeze(module.exports);\n})();\n`;
  hash.update('\0i18n-lib.js\0').update(i18nLib);
  for (const [file, text] of wordFiles) hash.update('\0' + file + '\0').update(text);
  const sharedAssets = ['tokens.css', 'components.css', 'home.css', 'information.css', 'mix-library.css', 'app.js', 'browse.js', 'locale.js', 'viewer.css', 'viewer.js', 'langfilter.js', ...P.ASSETS];
  for (const file of [...sharedAssets, ...editorFiles.map(name => 'editor/' + name), 'submit/embed.js', 'submit/embed.css', ...REPORT_FILES.map(name => 'report/' + name)]) hash.update('\0' + file + '\0').update(read('site/' + file));
  const version = hash.digest('hex').slice(0, 10);
  const stamped = file => file.endsWith('.html') || file === 'browse.js' || (/^(?:editor|submit|report)\/[^/]+\.js$/.test(file) && file !== 'editor/lib.js');
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(output, file)), { recursive: true });
    fs.writeFileSync(path.join(output, file), stamped(file) ? stampAssets(content.toString('utf8'), version) : content);
  };
  write(MARKER, 'Generated by tools/build-site.js; the whole folder is replaced on every build.\n');
  for (const [file, text] of wordFiles) write(file, text);
  write('editor/lib.js', bundle);
  write('browse-lib.js', browseBundle);
  write('i18n-lib.js', i18nLib);
  const templates = new Set(['page.html', 'mix.html']);
  for (const entry of fs.readdirSync(path.join(root, 'site', 'editor'), { withFileTypes: true })) {
    if (!templates.has(entry.name)) write('editor/' + entry.name, read('site/editor/' + entry.name));
  }
  // The user script a visitor may install for "Bilibili 自动跟随", as it is in the
  // repository and at a fixed address (no version in it), so script managers can check for updates.
  write(USER_SCRIPT, read('site/' + USER_SCRIPT));
  write('submit/index.html', submitPage());
  for (const file of ['embed.js', 'embed.css']) write('submit/' + file, read('site/submit/' + file));
  for (const file of REPORT_FILES) write('report/' + file, read('site/report/' + file));
  write('index.json', JSON.stringify(buildIndex(entries, mixRecords), null, 2) + '\n');
  const publishFile = record => {
    const bytes = read(record.path);
    write(record.path, bytes);
    return JSON.parse(bytes.toString('utf8'));
  };
  // Song and author pages (tools/build-pages.js), from the files the site publishes, in every language that has all
  // their words; one missing keeps them out of that language (as writePages does for the fixed pages).
  const works = P.catalog(entries, new Map(entries.map(entry => [entry.path, JSON.parse(read(entry.path).toString('utf8'))])));
  const shell = { escapeHTML, href, layout, REPO, SITE_ORIGIN };
  const workSite = (locale, locales) => {
    const words = pageWords(catalogs, locale);
    return { t: words.t, rich: words.rich, locale, locales, to: target => I.localePath(locale, target), mixNotes: libraryNotes(catalogs, locale), bundle: null, indexable: true };
  };
  const workSkipped = [];
  const workLocales = catalogLocales.filter(locale => {
    if (locale === I.SOURCE_LOCALE) return true;
    try { P.pages(workSite(locale, [I.SOURCE_LOCALE, locale]), works, shell); return true; } catch (error) {
      if (!(error instanceof MissingWord)) throw error;
      workSkipped.push(`${I.localePath(locale, '/songs/')}、${I.localePath(locale, '/authors/')}（${error.message}）`);
      return false;
    }
  });
  const workLanguages = I.LOCALES.filter(locale => workLocales.includes(locale));
  const listedEntries = entries.map(entry => {
    const file = publishFile(entry);
    const pages = { ...P.entryPages(works, entry), locales: workLanguages };
    return { ...entry, references: file.credits?.references, credits: file.credits?.authors, videos: B.cardVideos(file.videos), pages };
  });
  const artistMixes = mixRecords.map(record => ({ path: record.path, ...publishFile(record) }));
  const listedMixes = mixRecords.map((record, i) => ({ ...record, references: artistMixes[i].credits?.references, credits: artistMixes[i].credits?.authors }));
  write('mix/artists.json', JSON.stringify({
    format: 'cheerbook-artist-mixes', version: 1,
    description: 'Every artist MIX in CheerBook (mix/artists/), each file\'s content plus its path, for the web editor. Generated by tools/build-site.js.',
    mixes: artistMixes,
  }, null, 2) + '\n');

  // The pages, in every language they can be written in.
  const template = file => (fs.existsSync(path.join(root, file)) ? read(file).toString('utf8') : null);
  // The embed pages are in Chinese and in every language with all their words (the `embed` catalog);
  // one missing keeps them out of that language, as writePages does for the fixed pages.
  const embedKeys = Object.keys(T.flatten(catalogs, I.SOURCE_LOCALE, ['embed']));
  const embedSkipped = [];
  const embedLocales = catalogLocales.filter(locale => {
    if (locale === I.SOURCE_LOCALE) return true;
    const words = pageWords(catalogs, locale);
    const absent = embedKeys.find(key => !words.usable(key));
    if (absent !== undefined) embedSkipped.push(`${I.localePath(locale, E.PREFIX)} ${new MissingWord(locale, absent).message}`);
    return absent === undefined;
  });
  const data = { embedLocales, entries: listedEntries, library, mixRecords, listedMixes, editorMarkup: template('site/editor/page.html'), mixFormMarkup: template('site/editor/mix.html'), reportMarkup: template('site/report/page.html') };
  const { written, skipped } = writePages(PAGES.filter(page => !page.when || page.when(data)), catalogs, catalogLocales, data, write);
  skipped.push(...workSkipped, ...embedSkipped);
  for (const locale of embedLocales) {
    const { t } = pageWords(catalogs, locale);
    for (const entry of entries) write(E.embedFile(entry.path, locale), E.embedPage({ t, locale }, entry, read(entry.path), SITE_ORIGIN, library));
  }
  for (const locale of workLanguages) for (const [file, html] of P.pages(workSite(locale, workLanguages), works, shell)) write(file, html);
  for (const [file, bytes] of P.socialImages(read)) write(file, bytes);
  // The languages any page is in name the policies of every page in them; a policy for a page a language
  // lacks is harmless. A catalog alone adds nothing: without its pages a language is named nowhere.
  write('_headers', headersFor(I.LOCALES.filter(locale => written.some(page => page.locales.includes(locale))), PAGE_POLICIES, embedLocales));
  const localesOf = new Map(written.map(page => [page.pathname, page.locales]));
  write('sitemap.xml', sitemap([...written.filter(page => page.indexable).map(page => page.pathname), ...P.pagePaths(works)], pathname => localesOf.get(pathname) || workLanguages));
  for (const file of ['cheer.schema.json', 'mix-library.json']) write('spec/' + file, read('spec/' + file));
  for (const file of [...sharedAssets, 'favicon.svg']) write(file, read('site/' + file));
  // Pages left out of a language for a missing word, for the command line to name; absent when there are none.
  return { entries: entries.length, mixes: mixRecords.length, ...(skipped.length ? { skipped } : {}) };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const rootFlag = args.indexOf('--root');
  const root = path.resolve(rootFlag >= 0 ? args[rootFlag + 1] : path.join(__dirname, '..'));
  const positional = args.filter((arg, i) => arg !== '--root' && args[i - 1] !== '--root');
  const output = path.resolve(positional[0] || path.join(root, '_site'));
  try {
    const { entries, mixes, skipped = [] } = buildSite(root, output);
    console.log(`网站已生成：${output}（${entries} 份应援，${mixes} 条艺人专属 MIX）。`);
    if (skipped.length) console.log(`以下页面缺少词条，这次只生成了中文或其他已齐全的语言：\n${skipped.join('\n')}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { REPO, buildSite, tileHTML, VIEWER_CSP: E.VIEWER_CSP, bundleLib, PAGES, pageWords, authorsHTML, contentLang, escapeHTML, href, clock, layout, headersFor, alternateLinks, sitemap, EDITOR_CSP, EMBED_CSP, REPORT_CSP, SITE_CSP, HOME_CSP, SUBMISSION_CSP, HEADERS, MAX_HEADER_RULES, MAX_HEADER_LINE, SITE_ORIGIN, USER_SCRIPT, ASSET_PATH };
