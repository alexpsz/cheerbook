'use strict';
// Song pages and author pages, built from the cheer files when the
// site is built: /songs/<artist>/<song>/ lists every cheer of one song with its authors and a way into
// the editor to watch it; /authors/<name>/ lists everything one author is credited for, with the links
// the files give for them (credits.authors[].url). Chinese pages sit at the root, the other languages
// under their prefix (/ja/songs/…), like every page of the site; tools/build-site.js writes them.
//
// Addresses (URL rules). Each address depends on its own key only,
// never on which other songs or names the library holds, so a link once shared keeps working however the
// library grows (as long as the song or name is still in it).
// - A song is one song folder of cheers/: <artist folder>/<song folder>, as the community library tells
//   songs apart (lib/paths.js nameKey: "Group" and "group" are one song, "ß" and "ẞ" two). Its address is
//   /songs/<artist>/<song>/, each segment made from that key; segments are then compared as a
//   case-insensitive disk does (`fold`, which also takes "ẞ" for "ß"), so "ẞ" gets a hash and "ss" not.
// - An author is one name, trimmed of the format's blank characters (zero-width spaces too) and NFC
//   (`authorKey`); the page shows it as the first file by path
//   writes it. Two files with the same name are one page; CheerBook does not check who is behind a name,
//   and the page says so. Its address is /authors/<segment>/, made from the name as written.
// - A segment is plain, the text itself, only when the text is already one: written in lower case (as
//   folded), nothing dropped or replaced by the slug below, not cut, not empty, not a name Windows reserves
//   (CON, LPT1.log …), not ending like a file (.html) and not ending like a hashed segment (-0123abcd).
//   Distinct plain keys therefore have distinct plain segments. Every other text gets its slug, "-" and
//   the first 8 hex digits of the SHA-256 of its key: "Alexpsz" → "Alexpsz-…", "笑って フラジール" →
//   "笑って-フラジール-…". A reserved name also gets "_" in front, so no segment is ever reserved; a text
//   with nothing left after the slug gets "id-<hash>", never a bare hash a plain name could spell.
// - slug: NFC; invisible format and control characters dropped; whitespace and the characters that are
//   awkward in a path or an address (/ \ : * ? " < > | # % & +) become "-", runs of "-" fold to one, and
//   "-" or "." at either end go. Letters of every script and their case stay. At most 120 UTF-8 bytes
//   (a file name may hold 255), cut between characters.
// - Two keys can share an address only through a 32-bit hash collision; that stops the build.
// - Author links: anyone may credit any name, so the page's own links are those every file crediting the
//   name gives; a link only some files give is shown beside those files' works. A link with an invisible
//   or control character is not shown.
const crypto = require('node:crypto');
const I = require('../lib/i18n');
const { editorSearch } = require('../lib/browse');
const { artistName } = require('../lib/groups');
const { RESERVED, nameKey } = require('../lib/paths');
const { trimmed } = require('../lib/cheer');
const { shareId } = require('../lib/library');
const MP = require('./mypick');

const SLUG_BYTES = 120;
const AWKWARD = /[\s/\\:*?"<>|#%&+]+/gu;
const INVISIBLE = /[\p{Cf}\p{Cc}]/gu;
// Names a static host may read as a file rather than a folder (Cloudflare Pages drops ".html").
const FILE_LIKE = /\.html?$/i;
const HASHED = /-[0-9a-f]{8}$/;
const shortHash = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
// How two addresses compare on a case-insensitive disk. Folding down, up and down again also makes
// "ẞ" and "ß" one name (both "ss"), as APFS does; lib/paths.js nameKey stops one step short of that.
const fold = text => String(text).normalize('NFC').toLowerCase().toUpperCase().toLowerCase();
/** The key of an author name: trimmed of the format's blank characters (spec/README.md, lib/cheer.js trimmed), NFC. */
const authorKey = name => trimmed(String(name)).normalize('NFC');

/** `text` as a slug, and whether it was cut to fit. */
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
  return { slug, cut };
}

/** One path segment for `text`, from it and `key` alone (rules above). */
function segment(text, key) {
  const value = String(text).normalize('NFC');
  const { slug, cut } = slugPart(value);
  const plain = !cut && slug === value && slug !== '' && fold(slug) === slug && !RESERVED.test(slug) && !FILE_LIKE.test(slug) && !HASHED.test(slug);
  if (plain) return slug;
  const hash = shortHash(key);
  const base = RESERVED.test(slug) ? '_' + slug : slug;
  // A text with nothing left still gets a word before its hash, so it never looks like a plain name ("732c4e97").
  return `${base || 'id'}-${hash}`;
}

/** Stops the build if two different keys got one address (only a hash collision can do that). */
function unique(pages) {
  const taken = new Map();
  for (const page of pages) {
    const where = fold(page.segments.join('/'));
    if (taken.has(where) && taken.get(where) !== page.key) throw new Error(`作品页或作者页的地址重复：${JSON.stringify(page.segments.join('/'))}（${JSON.stringify(taken.get(where))} 与 ${JSON.stringify(page.key)}）。`);
    taken.set(where, page.key);
  }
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
    // A song is what the library calls one (lib/paths.js nameKey); its address is made from that key.
    const key = nameKey(artist + '/' + song);
    if (!songs.has(key)) songs.set(key, { key, segments: [segment(nameKey(artist), nameKey(artist)), segment(nameKey(song), key)], entries: [] });
    songs.get(key).entries.push(entry);
  }
  const authors = new Map();
  for (const entry of sorted) {
    const credited = files.get(entry.path)?.credits?.authors || [];
    for (const author of credited) {
      const key = authorKey(author.name);
      if (!authors.has(key)) authors.set(key, { key, name: String(author.name), segments: [segment(key, key)], entries: [], links: new Map() });
      const record = authors.get(key);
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
  const byAddress = (a, b) => (a.pathname < b.pathname ? -1 : a.pathname > b.pathname ? 1 : 0);
  const songList = [...songs.values()].map(song => ({ ...song, pathname: encodePath(['songs', ...song.segments]) })).sort(byAddress);
  const authorList = [...authors.values()].map(author => ({ ...author, pathname: encodePath(['authors', ...author.segments]) })).sort(byAddress);
  unique(songList);
  unique(authorList);
  return { songs: songList, authors: authorList, files };
}

/**
 * The pages of one cheer file, for its card on the home page: { song, authors } with Chinese addresses;
 * `authors` maps each credited name, as the file writes it, to its page.
 */
function entryPages(library, entry) {
  const song = library.songs.find(page => page.entries.some(other => other.path === entry.path));
  const credited = library.files.get(entry.path)?.credits?.authors || [];
  const byKey = new Map(library.authors.map(author => [author.key, author.pathname]));
  return { song: song?.pathname ?? null, authors: new Map(credited.map(author => [author.name, byKey.get(authorKey(author.name))]).filter(([, page]) => page)) };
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

/** The way into the web viewer for one cheer file, as every page links it ("在网页上观看") and as its short link (/s/<id>/) opens it. */
const watchHref = (file, locale) => I.localePath(locale, '/editor/') + editorSearch(file);
/**
 * "复制链接" for one cheer file: a real button that /share.js shows and runs (written hidden: it does nothing
 * without the script), with the short link's path; the script puts the site's address in front. The second
 * span is what the button says for a moment after copying, and the status beside it reads that out.
 */
function shareButton({ t }, escapeHTML, file) {
  return `<button type="button" class="share-copy" data-share-link="/s/${shareId(file)}/" data-failed-label="${escapeHTML(t('pages.action.copyFailed'))}" hidden>` +
    `<span data-share-idle>${escapeHTML(t('pages.action.copyLink'))}</span><span data-share-done hidden>${escapeHTML(t('pages.action.copied'))}</span></button>` +
    '<span class="visually-hidden" role="status" aria-live="polite" data-share-status></span>';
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
    return `<bdi translate="no"${lang ? ` lang="${lang}"` : ''}>${escapeHTML(text)}</bdi>`;
  };
  const to = target => I.localePath(locale, target);
  const songOf = new Map(library.songs.flatMap(song => song.entries.map(entry => [entry.path, song])));
  const authorPage = new Map(library.authors.map(author => [author.key, author]));
  const authorsOf = entry => [...new Set((files.get(entry.path)?.credits?.authors || []).map(author => authorPage.get(authorKey(author.name))).filter(Boolean))];
  const authorLinks = (entry, except = null) => authorsOf(entry).filter(author => author !== except)
    .map(author => `<a href="${escapeHTML(to(author.pathname))}">${name(author.name)}</a>`);
  const list = items => items.join(`<span class="sep">${escapeHTML(t('pages.listSeparator'))}</span>`);
  const linkHTML = url => `<a href="${escapeHTML(url)}" rel="noreferrer ugc" translate="no">${escapeHTML(url.replace(/^https?:\/\//i, '').replace(/\/$/, ''))}</a>`;
  const watch = entry => watchHref(entry.path, locale);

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
      shareButton(site, escapeHTML, entry.path) +
      `<a href="${escapeHTML(href(entry.path))}" download>${escapeHTML(t('pages.action.download'))}</a>` +
      `<a href="${escapeHTML(github)}">${escapeHTML(t('pages.action.github'))}</a></p>`;
  };
  const crumbs = trail => `<nav class="crumbs" aria-label="${escapeHTML(t('pages.crumbs.label'))}"><ol>` +
    `<li><a href="${escapeHTML(to('/'))}">${escapeHTML(t('pages.crumbs.home'))}</a></li>` +
    trail.map(item => `<li>${item}</li>`).join('') + '</ol></nav>';
  const page = ({ pathname, title, description, body }) => layout({
    ...site, pathname, title, description, current: '', body, page: 'p-work', styles: ['/works.css'], scripts: [{ src: '/share.js' }],

  });
  const fileOf = pathname => decodeURIComponent(I.localePath(locale, pathname)).slice(1) + 'index.html';

  const out = [];
  for (const song of library.songs) {
    const first = song.entries[0].song;
    const title = plain(first.title), artist = plain(artistName(first.artist));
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
    // The song's facts on the maintainer's MyPick site of that group, when the artist is one of the groups
    // that has one (tools/mypick.js); marked as a fan site, never as the group's own. Searched by the title as the
    // heading shows it.
    const mypick = MP.songSearchURL(first.artist, title);
    const related = mypick ? `<p class="related"><a href="${escapeHTML(mypick)}"${MP.LINK_ATTRIBUTES}>${escapeHTML(t('pages.song.mypick'))}</a><span class="meta">${escapeHTML(t('pages.song.mypickNote'))}</span></p>` : '';
    const body = `${crumbs([name(artist)])}
<div class="hero"><h1>${name(title)}</h1><p class="byline">${name(artist)}</p>${related}</div>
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
<p class="byline">${name(artistName(entry.song.artist))}</p>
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

module.exports = { ASSETS, watchHref, shareButton, catalog, entryPages, pagePaths, pages, socialTags, socialImages, slugPart, segment, fold, authorKey, langOf, ogImage, OG_LOCALES, OG_SIZE, SLUG_BYTES };
