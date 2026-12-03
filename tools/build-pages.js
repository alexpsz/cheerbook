'use strict';
// Song pages and author pages, built from the cheer files when the
// site is built: /songs/<artist>/<song>/ lists every cheer of one song with its authors and a way into
// the editor to watch it; /authors/<name>/ lists everything one author is credited for, with the links
// the files give for them (credits.authors[].url). Chinese pages sit at the root, the other languages
// under their prefix (/ja/songs/…), like every page of the site; tools/build-site.js writes them.
//
// Addresses (URL rules):
// - A song is one song folder of cheers/, as the library already groups it: <artist folder>/<song folder>,
//   compared case-insensitively (lib/paths.js nameKey). Its address is the two folder names, each made
//   into a slug (below), spelled as in the first of its files by path.
// - An author is one exact name (NFC, as credits.authors[].name is written; the library already trims
//   it). Two files with the same name are one page; CheerBook does not check who is behind a name, and
//   the page says so. Its address is the name made into a slug.
// - slug: NFC; invisible format and control characters dropped; whitespace and the characters that are
//   awkward in a path or an address (/ \ : * ? " < > | # % & +) become "-", runs of "-" fold to one, and
//   "-" or "." at either end go. Letters of every script and their case stay, so an address reads like the
//   name. At most 120 UTF-8 bytes (a file name may hold 255), cut between characters.
// - Clashes: addresses are compared as a case-insensitive disk does (macOS, Windows; "ẞ" = "ß"). When two
//   songs or two names would share one, each of them gets "-" and the first 8 hex digits of the SHA-256 of
//   its own key, so neither depends on the other or on the order of files. So does a slug that was cut,
//   came out empty, is a name Windows reserves or ends like a file (.html), and a plain address that
//   equals another's hashed one. A cut artist folder gets one hash for all its songs. Only a 32-bit hash
//   collision can still stop the build.
// - Author links: anyone may credit any name, so the page's own links are those every file crediting the
//   name gives; a link only some files give is shown beside those files' works. A link with an invisible
//   or control character is not shown.
const crypto = require('node:crypto');
const I = require('../lib/i18n');
const { nameKey, RESERVED } = require('../lib/paths');

const SLUG_BYTES = 120;
const AWKWARD = /[\s/\\:*?"<>|#%&+]+/gu;
const INVISIBLE = /[\p{Cf}\p{Cc}]/gu;
// Names a static host may read as a file rather than a folder (Cloudflare Pages drops ".html").
const FILE_LIKE = /\.html?$/i;
const shortHash = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
// How two addresses compare on a case-insensitive disk. Folding down, up and down again also makes
// "ẞ" and "ß" one name (both "ss"), as APFS does; lib/paths.js nameKey stops one step short of that.
const fold = text => String(text).normalize('NFC').toLowerCase().toUpperCase().toLowerCase();

/** `text` as one path segment, and whether it must carry a hash to stand on its own (cut, empty, reserved, file-like). */
function slugPart(text) {
  let slug = String(text).normalize('NFC').replace(INVISIBLE, '').replace(AWKWARD, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  let cut = false;
  if (Buffer.byteLength(slug) > SLUG_BYTES) {
    let kept = '';
    for (const { segment } of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(slug)) {
      if (Buffer.byteLength(kept + segment) > SLUG_BYTES) break;
      kept += segment;
    }
    slug = kept.replace(/[-.]+$/, '');
    cut = true;
  }
  return { slug, alone: !cut && slug !== '' && !RESERVED.test(slug) && !FILE_LIKE.test(slug) };
}
const withHash = (slug, key) => (slug ? `${slug}-${shortHash(key)}` : shortHash(key));

/**
 * Gives every key an address made of slugs. `items` is [{ key, parts: [text, …] }] with distinct keys;
 * the last part carries the hash when one is needed. Returns Map(key → [slug, …]).
 * An address keeps its plain form only when no other key's address, plain or hashed, folds to the same:
 * so a later name spelled like an earlier one's hashed address ("foo-2c26b46b") is hashed too, rather
 * than stopping the build. The result does not depend on the order of `items`.
 */
function assignSlugs(items) {
  const planned = items.map(({ key, parts }) => {
    const slugs = parts.map(part => slugPart(part));
    const last = slugs.length - 1;
    // A part before the last (the artist) that needs a hash gets the same one for every song under it.
    const segments = slugs.map((part, i) => (i < last && !part.alone ? withHash(part.slug, fold(parts.slice(0, i + 1).join('\0'))) : part.slug));
    const hashed = [...segments];
    hashed[last] = withHash(segments[last], key);
    return { key, plain: segments, hashed, alone: slugs[last].alone };
  });
  const address = segments => fold(segments.join('/'));
  const count = new Map();
  for (const item of planned) count.set(address(item.plain), (count.get(address(item.plain)) || 0) + 1);
  const hashedSet = new Set(planned.filter(item => !item.alone || count.get(address(item.plain)) > 1));
  for (let changed = true; changed;) {
    changed = false;
    const hashedAddresses = new Set([...hashedSet].map(item => address(item.hashed)));
    for (const item of planned) {
      if (!hashedSet.has(item) && hashedAddresses.has(address(item.plain))) { hashedSet.add(item); changed = true; }
    }
  }
  const out = new Map();
  const taken = new Map();
  for (const item of planned) {
    const segments = hashedSet.has(item) ? item.hashed : item.plain;
    const where = address(segments);
    // Only two keys with the same 32-bit hash prefix can still meet here.
    if (taken.has(where)) throw new Error(`作品页或作者页的地址重复：${JSON.stringify(segments.join('/'))}（${JSON.stringify(taken.get(where))} 与 ${JSON.stringify(item.key)}）。`);
    taken.set(where, item.key);
    out.set(item.key, segments);
  }
  return out;
}

const encodePath = segments => '/' + segments.map(encodeURIComponent).join('/') + '/';
// An author's link as the file gives it, if it can be shown as it is: http(s), and no invisible or
// control character that would make the address differ from the text a reader sees.
const usableURL = url => typeof url === 'string' && /^https?:\/\//i.test(url) && !/[\p{Cf}\p{Cc}\s]/u.test(url);

/**
 * The songs and authors of a library, with their addresses. `entries` are lib/library.js index entries
 * (path order not needed); `files` maps each entry's path to its parsed file.
 * Returns { songs: [{ key, segments, pathname, entries }], authors: [{ name, segments, pathname, entries, links, urls }], files },
 * songs and authors each sorted by address; `pathname` is the Chinese address, percent-encoded.
 * An author's `links` maps each of their files to the links that file gives for the name; `urls` are the
 * links every one of those files gives. Anyone may credit any name, so a link only one file gives is
 * shown beside that file's work, never as the page's own.
 */
function catalog(entries, files) {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const songs = new Map();
  for (const entry of sorted) {
    const [, artist, song] = entry.path.split('/');
    const key = nameKey(artist + '/' + song);
    if (!songs.has(key)) songs.set(key, { key, folders: [artist, song], entries: [] });
    songs.get(key).entries.push(entry);
  }
  const authors = new Map();
  for (const entry of sorted) {
    const credited = files.get(entry.path)?.credits?.authors || [];
    for (const author of credited) {
      const name = String(author.name).normalize('NFC');
      if (!authors.has(name)) authors.set(name, { name, entries: [], links: new Map() });
      const record = authors.get(name);
      if (!record.entries.includes(entry)) record.entries.push(entry);
      const links = record.links.get(entry.path) || [];
      if (usableURL(author.url) && !links.includes(author.url)) links.push(author.url);
      record.links.set(entry.path, links);
    }
  }
  for (const record of authors.values()) {
    const lists = [...record.links.values()];
    record.urls = lists[0].filter(url => lists.every(list => list.includes(url)));
  }
  const songSlugs = assignSlugs([...songs.values()].map(song => ({ key: song.key, parts: song.folders })));
  const authorSlugs = assignSlugs([...authors.values()].map(author => ({ key: author.name, parts: [author.name] })));
  const byAddress = (a, b) => (a.pathname < b.pathname ? -1 : a.pathname > b.pathname ? 1 : 0);
  return {
    songs: [...songs.values()].map(song => {
      const segments = songSlugs.get(song.key);
      return { ...song, segments, pathname: encodePath(['songs', ...segments]) };
    }).sort(byAddress),
    authors: [...authors.values()].map(author => {
      const segments = authorSlugs.get(author.name);
      return { ...author, segments, pathname: encodePath(['authors', ...segments]) };
    }).sort(byAddress),
    files,
  };
}

/** The Chinese addresses of every song and author page, for the sitemap. */
const pagePaths = ({ songs, authors }) => [...songs, ...authors].map(page => page.pathname);

// ---------------------------------------------------------------------------------------------
// The pages.

// Social cards (Open Graph): one fixed picture per language, site/og/<locale>.png (tools/make-og.cjs).
const OG_LOCALES = Object.freeze({ 'zh-Hans': 'zh_CN', ja: 'ja_JP', en: 'en_US', ko: 'ko_KR' });
const OG_SIZE = Object.freeze({ width: 1200, height: 630 });
const ogImage = locale => `/og/${locale}.png`;
/** The pictures as [[file, bytes]], read through the build's `read` (repository files only). */
const socialImages = read => I.LOCALES.map(locale => [ogImage(locale).slice(1), read('site' + ogImage(locale))]);
// The stylesheet of these pages, among the site's shared files (versioned like the others).
const ASSETS = Object.freeze(['works.css']);
/** The Open Graph and card tags of a page: its title, description, address and its language's picture. */
function socialTags({ t, locale, origin, pathname, title, description, escapeHTML }) {
  const tags = [
    ['og:type', 'website'], ['og:site_name', t('common.brand')], ['og:title', title], ['og:description', description],
    ['og:url', origin + I.localePath(locale, pathname)], ['og:locale', OG_LOCALES[locale]],
    ['og:image', origin + ogImage(locale)], ['og:image:width', String(OG_SIZE.width)], ['og:image:height', String(OG_SIZE.height)],
    ['og:image:alt', t('pages.og.alt')],
  ];
  return tags.map(([property, content]) => `<meta property="${property}" content="${escapeHTML(content)}">\n`).join('') +
    '<meta name="twitter:card" content="summary_large_image">\n';
}

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;
/** The language of a submitter's name or title where its script tells; otherwise the page's. */
const langOf = text => (KANA.test(text) ? 'ja' : HANGUL.test(text) ? 'ko' : '');

const LICENSE_NAMES = { 'CC0-1.0': 'CC0', 'CC-BY-4.0': 'CC BY 4.0', 'CC-BY-SA-4.0': 'CC BY-SA 4.0' };
const PERMISSION_KEYS = { original: 'pages.permission.original', 'open-license': 'pages.permission.openLicense', consented: 'pages.permission.consented' };
const clock = seconds => { const total = Math.round(seconds); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; };

/**
 * Every song and author page of `site` (its words, language and languages) as [[file, html]].
 * `library` comes from catalog(). `shell` is the page shell, escaping and the site's addresses of
 * tools/build-site.js, which passes them in (its exports are not ready while it runs as a command).
 */
function pages(site, library, shell = require('./build-site')) {
  const { files } = library;
  const { t, locale } = site;
  const { escapeHTML, href, layout, REPO, SITE_ORIGIN } = shell;
  const BIDI = /[\u{061C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
  const plain = value => String(value).replace(BIDI, '');
  // A submitter's words: isolated, never translated by the browser, tagged with their script's language.
  const name = value => {
    const text = plain(value);
    const lang = langOf(text);
    return `<bdi translate="no"${lang && lang !== locale ? ` lang="${lang}"` : ''}>${escapeHTML(text)}</bdi>`;
  };
  const to = target => I.localePath(locale, target);
  const songOf = new Map(library.songs.flatMap(song => song.entries.map(entry => [entry.path, song])));
  const authorPage = new Map(library.authors.map(author => [author.name, author]));
  const authorsOf = entry => [...new Set((files.get(entry.path)?.credits?.authors || []).map(author => authorPage.get(String(author.name).normalize('NFC'))).filter(Boolean))];
  const authorLinks = (entry, except = null) => authorsOf(entry).filter(author => author !== except)
    .map(author => `<a href="${escapeHTML(to(author.pathname))}">${name(author.name)}</a>`);
  const list = items => items.join(`<span class="sep">${escapeHTML(t('pages.listSeparator'))}</span>`);
  const linkHTML = url => `<a href="${escapeHTML(url)}" rel="noreferrer ugc" translate="no">${escapeHTML(url.replace(/^https?:\/\//i, '').replace(/\/$/, ''))}</a>`;
  const watch = entry => to('/editor/') + '?cheer=' + encodeURIComponent(href(entry.path));

  /** The facts and ways in of one cheer file, shared by both kinds of page. */
  const facts = entry => {
    const file = files.get(entry.path) || {};
    const videos = Array.isArray(file.videos) ? file.videos.length : 0;
    const license = entry.license ? LICENSE_NAMES[entry.license] || entry.license : t('pages.license.byConsent');
    return [
      PERMISSION_KEYS[entry.permission] ? t(PERMISSION_KEYS[entry.permission]) : entry.permission,
      clock(entry.song.duration),
      t('pages.fact.events', { count: entry.events }),
      ...(videos ? [t('pages.fact.videos', { count: videos })] : []),
      license,
    ].map(fact => `<span class="fact">${escapeHTML(fact)}</span>`).join(' · ');
  };
  const actions = (entry, lead = true) => {
    const github = `${REPO}/blob/main/${entry.path.split('/').map(encodeURIComponent).join('/')}`;
    return `<p class="actions"><a class="button${lead ? ' primary' : ''}" href="${escapeHTML(watch(entry))}">${escapeHTML(t('pages.action.watch'))}</a>` +
      `<a href="liveglow://cheer/import?path=${encodeURIComponent(entry.path).replace(/'/g, '%27')}">${escapeHTML(t('pages.action.liveglow'))}</a>` +
      `<a href="${escapeHTML(href(entry.path))}" download>${escapeHTML(t('pages.action.download'))}</a>` +
      `<a href="${escapeHTML(github)}">${escapeHTML(t('pages.action.github'))}</a></p>`;
  };
  const crumbs = trail => `<nav class="crumbs" aria-label="${escapeHTML(t('pages.crumbs.label'))}"><ol>` +
    `<li><a href="${escapeHTML(to('/'))}">${escapeHTML(t('pages.crumbs.home'))}</a></li>` +
    trail.map(item => `<li>${item}</li>`).join('') + '</ol></nav>';
  const page = ({ pathname, title, description, body }) => layout({
    ...site, pathname, title, description, current: '', body, page: 'p-work', styles: ['/works.css'], scripts: [],
    head: socialTags({ t, locale, origin: SITE_ORIGIN, pathname, title, description, escapeHTML }),
  });
  const fileOf = pathname => decodeURIComponent(I.localePath(locale, pathname)).slice(1) + 'index.html';

  const out = [];
  for (const song of library.songs) {
    const first = song.entries[0].song;
    const title = plain(first.title), artist = plain(first.artist);
    const count = song.entries.length;
    const versions = song.entries.map((entry, i) => {
      const file = files.get(entry.path) || {};
      const note = typeof file.credits?.note === 'string' && file.credits.note.trim() ? file.credits.note : '';
      const album = entry.song.album ? `<dt>${escapeHTML(t('pages.song.album'))}</dt><dd>${name(entry.song.album)}</dd>` : '';
      return `<li class="group-row version" id="v${i + 1}">
<h3>${list(authorLinks(entry))}</h3>
<p class="meta">${facts(entry)}</p>
${album || note ? `<dl class="facts">${album}${note ? `<dt>${escapeHTML(t('pages.song.note'))}</dt><dd data-user-content><bdi>${escapeHTML(plain(note))}</bdi></dd>` : ''}</dl>` : ''}
${actions(entry)}
</li>`;
    }).join('\n');
    const body = `${crumbs([name(artist)])}
<div class="hero"><h1>${name(title)}</h1><p class="byline">${name(artist)}</p></div>
<section aria-labelledby="versions"><h2 id="versions">${escapeHTML(t('pages.song.versions', { count }))}</h2>
<ol class="group versions">
${versions}
</ol></section>`;
    out.push([fileOf(song.pathname), page({ pathname: song.pathname, body,
      title: t('pages.song.title', { title, artist }), description: t('pages.song.description', { title, artist, count }) })]);
  }
  for (const author of library.authors) {
    const count = author.entries.length;
    const works = author.entries.map(entry => {
      const song = songOf.get(entry.path);
      const others = authorLinks(entry, author);
      // Links this file alone gives for the name: shown with its work, as that file's.
      const own = (author.links.get(entry.path) || []).filter(url => !author.urls.includes(url));
      return `<li class="group-row work">
<h3><a href="${escapeHTML(to(song.pathname))}">${name(entry.song.title)}</a></h3>
<p class="byline">${name(entry.song.artist)}</p>
<p class="meta">${facts(entry)}</p>
${others.length || own.length ? `<dl class="facts">${others.length ? `<dt>${escapeHTML(t('pages.author.with'))}</dt><dd>${list(others)}</dd>` : ''}${own.length ? `<dt>${escapeHTML(t('pages.author.fileLinks'))}</dt><dd>${list(own.map(linkHTML))}</dd>` : ''}</dl>` : ''}
${actions(entry, false)}
</li>`;
    }).join('\n');
    const links = author.urls.length ? `<ul class="links">${author.urls.map(url => `<li>${linkHTML(url)}</li>`).join('')}</ul>` : '';
    const plainName = plain(author.name);
    const body = `${crumbs([])}
<div class="hero"><h1>${name(author.name)}</h1>${links}<p class="meta">${escapeHTML(t('pages.author.identity'))}</p></div>
<section aria-labelledby="works"><h2 id="works">${escapeHTML(t('pages.author.works', { count }))}</h2>
<ol class="group works">
${works}
</ol></section>`;
    out.push([fileOf(author.pathname), page({ pathname: author.pathname, body,
      title: t('pages.author.title', { name: plainName }), description: t('pages.author.description', { name: plainName, count }) })]);
  }
  return out;
}

module.exports = { ASSETS, catalog, pagePaths, pages, socialTags, socialImages, slugPart, assignSlugs, langOf, ogImage, OG_LOCALES, OG_SIZE, SLUG_BYTES };
