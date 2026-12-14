'use strict';
// Keep URLs stable as files arrive. Hash unsafe keys and lookalikes. First path sets spelling. Equal names do not imply identity.
const crypto = require('node:crypto'),
  I = require('../lib/i18n'),
  { graphemePrefix } = require('../lib/contentlang');
const { editorSearch, encodeSegments } = require('../lib/browse'),
  { artistName } = require('../lib/groups'),
  { RESERVED, nameKey, licenseName } = require('../lib/paths');
const { trimmed } = require('../lib/cheer'),
  { shareId } = require('../lib/library'),
  MP = require('./mypick'),
  H = require('./html');
const SLUG_BYTES = 120,
  AWKWARD = /[\s/\\:*?"<>|#%&+]+/gu,
  INVISIBLE = /[\p{Cf}\p{Cc}]/gu;
const FILE_LIKE = /\.html?$/i,
  HASHED = /-[0-9a-f]{8}$/; // Static hosts can mistake these for files. Pages strips .html.
const shortHash = text => crypto.hash('sha256', text).slice(0, 8);
const fold = text => String(text).normalize('NFC').toLowerCase().toUpperCase().toLowerCase(); // Fold twice so ẞ and ß compare equal on every disk.
/** The key of an author name: trimmed of the format's blank characters (spec/README.md, lib/cheer.js trimmed), NFC. */
const authorKey = name => trimmed(String(name)).normalize('NFC');
/** `text` as a slug, and whether it was cut to fit. */ function slugPart(text) {
  const slug = String(text)
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(AWKWARD, '-')
    .replace(/-{2,}/g, '-')
    .replace(/[-.]+/g, (run, i, all) => (i === 0 || i + run.length === all.length ? '' : run));
  if (Buffer.byteLength(slug) <= SLUG_BYTES) return { slug, cut: false };
  return { slug: graphemePrefix(slug, SLUG_BYTES, Buffer.byteLength).replace(/[-.]+$/, ''), cut: true };
}
/** One path segment for `text`, from it and `key` alone (rules above). */ function segment(text, key) {
  const value = String(text).normalize('NFC'),
    { slug } = slugPart(value);
  if (
    slug === value &&
    slug !== '' &&
    fold(slug) === slug &&
    !RESERVED.test(slug) &&
    !FILE_LIKE.test(slug) &&
    !HASHED.test(slug)
  )
    return slug;
  const hash = shortHash(key),
    base = RESERVED.test(slug) ? '_' + slug : slug;
  return `${base || 'id'}-${hash}`; // Use a fallback word to distinguish a bare hash like 732c4e97 from a name.
}
/** Stops the build if two different keys got one address (only a hash collision can do that). */ function pageList(
  group,
  records
) {
  const pages = [...records.values()].map(record => ({
    ...record,
    pathname: '/' + encodeSegments([group, ...record.segments]) + '/',
  }));
  pages.sort((a, b) => (a.pathname < b.pathname ? -1 : a.pathname > b.pathname ? 1 : 0));
  const taken = new Map();
  for (const page of pages) {
    const where = fold(page.segments.join('/'));
    if (taken.has(where) && taken.get(where) !== page.key)
      throw new Error(
        `作品页或作者页的地址重复：${JSON.stringify(page.segments.join('/'))}（${JSON.stringify(taken.get(where))} 与 ${JSON.stringify(page.key)}）。`
      );
    taken.set(where, page.key);
  }
  return pages;
}
// Reject invisible and control characters before the browser can reinterpret an author's URL.
const usableURL = url => typeof url === 'string' && /^https?:\/\//i.test(url) && !/[\p{Cf}\p{Cc}\s]/u.test(url);
/** Only links credited by every work belong on the author page. Other links stay with their work. */ function catalog(
  entries,
  files
) {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    songs = new Map(),
    authors = new Map();
  for (const entry of sorted) {
    const [, artist, song] = entry.path.split('/');
    const key = nameKey(artist + '/' + song); // Share the library's song identity for the URL (lib/paths.js nameKey).
    if (!songs.has(key)) {
      const group = nameKey(artist);
      songs.set(key, { key, segments: [segment(group, group), segment(nameKey(song), key)], entries: [] });
    }
    songs.get(key).entries.push(entry);
    for (const author of files.get(entry.path)?.credits?.authors || []) {
      const key = authorKey(author.name);
      if (!authors.has(key))
        authors.set(key, {
          key,
          name: String(author.name),
          segments: [segment(key, key)],
          entries: new Set(),
          links: new Map(),
        });
      const record = authors.get(key);
      record.entries.add(entry);
      const links = record.links.get(entry.path) || new Set();
      if (usableURL(author.url)) links.add(author.url);
      record.links.set(entry.path, links);
    }
  }
  for (const record of authors.values()) {
    record.entries = [...record.entries];
    const lists = [...record.links.values()];
    record.urls = [...lists[0]].filter(url => lists.every(list => list.has(url)));
    for (const [file, links] of record.links) record.links.set(file, [...links]);
  }
  return { songs: pageList('songs', songs), authors: pageList('authors', authors), files };
}
const pageIndex = ({ songs, authors }) => ({
  songOf: new Map(songs.flatMap(song => song.entries.map(entry => [entry.path, song]))),
  authorPage: new Map(authors.map(author => [author.key, author])),
});
/** The song page and author pages keyed by credited spelling for this file's card. */
function entryPages(library, entry, { songOf, authorPage } = pageIndex(library)) {
  const song = songOf.get(entry.path),
    credited = library.files.get(entry.path)?.credits?.authors || [];
  return {
    song: song?.pathname ?? null,
    authors: new Map(
      credited.map(author => [author.name, authorPage.get(authorKey(author.name))?.pathname]).filter(([, page]) => page)
    ),
  };
}
/** The Chinese addresses of every song and author page, for the sitemap. */
const pagePaths = ({ songs, authors }) => [...songs, ...authors].map(page => page.pathname);

const OG_LOCALES = Object.freeze({ 'zh-Hans': 'zh_CN', ja: 'ja_JP', en: 'en_US', ko: 'ko_KR' }); // One site/og/<locale>.png from tools/make-og.cjs.
const OG_SIZE = Object.freeze({ width: 1200, height: 630 }),
  ogImage = locale => `/og/${locale}.png`;
/** The pictures as [[file, bytes]], read through the build's `read` (repository files only). */
const socialImages = read => I.LOCALES.map(locale => [ogImage(locale).slice(1), read('site' + ogImage(locale))]);
const ASSETS = Object.freeze(['works.css']); // The stylesheet of these pages, among the site's shared files (versioned like the others).
/** The Open Graph and card tags of a page: its title, description, address and its language's picture. */
function socialTags({ t, locale, origin, pathname, title, description, escapeHTML }) {
  const tags = [
    ['og:type', 'website'],
    ['og:site_name', t('common.brand')],
    ['og:title', title],
    ['og:description', description],
    ['og:url', origin + I.localePath(locale, pathname)],
    ['og:locale', OG_LOCALES[locale]],
    ['og:image', origin + ogImage(locale)],
    ['og:image:width', String(OG_SIZE.width)],
    ['og:image:height', String(OG_SIZE.height)],
    ['og:image:alt', t('pages.og.alt')],
  ];
  return (
    tags.map(([property, content]) => `<meta property="${property}" content="${escapeHTML(content)}">\n`).join('') +
    '<meta name="twitter:card" content="summary_large_image">\n'
  );
}
/** The way into the web viewer for one cheer file, as every page links it ("在网页上观看") and as its short link (/s/<id>/) opens it. */
const watchHref = (file, locale) => I.localePath(locale, '/editor/') + editorSearch(file);
/** Only /share.js reveals the copy button. Its status announces the temporary confirmation. */ function importAndShare(
  { t },
  file
) {
  const { escapeHTML } = H;
  return (
    `<a href="liveglow://cheer/import?path=${encodeURIComponent(file).replace(/'/g, '%27')}">${escapeHTML(t('site.tile.openInLiveglow'))}</a>` +
    `<button type="button" class="share-copy" data-share-link="/s/${shareId(file)}/" data-failed-label="${escapeHTML(t('pages.action.copyFailed'))}" hidden>` +
    `<span data-share-idle>${escapeHTML(t('pages.action.copyLink'))}</span><span data-share-done hidden>${escapeHTML(t('pages.action.copied'))}</span></button>` +
    '<span class="visually-hidden" role="status" aria-live="polite" data-share-status></span>'
  );
}
function rightsLabels({ t }, entry, consentKey = 'site.permission.consented') {
  const keys = {
      original: 'site.permission.original',
      'open-license': 'site.permission.openLicense',
      consented: consentKey,
    },
    key = keys[entry.permission];
  return [key ? t(key) : entry.permission, entry.license ? licenseName(entry.license) : t('site.license.consented')];
}
/** Only the song and author pages count videos. The home card lists them separately. */ function fileFacts(
  site,
  entry,
  consentKey,
  videos
) {
  const [permission, license] = rightsLabels(site, entry, consentKey);
  const facts = [permission, H.clock(entry.song.duration), site.t('site.tile.marks', { count: entry.events })];
  if (Array.isArray(videos) && videos.length) facts.push(site.t('pages.fact.videos', { count: videos.length }));
  return [...facts, license].map(fact => `<span class="fact">${H.escapeHTML(fact)}</span>`).join(' · ');
}
/** Render catalog pages with the supplied shell because build-site may still be initializing its exports. */
function pages(site, library, shell = require('./build-site'), { songOf, authorPage } = pageIndex(library)) {
  const { files } = library,
    { t, locale } = site,
    { escapeHTML, href, layout, REPO } = shell;
  const { plain, nameHTML: name } = H,
    to = target => I.localePath(locale, target); // Isolate user text, tag by script and disable translation.
  const authorsOf = entry => [
    ...new Set(
      (files.get(entry.path)?.credits?.authors || [])
        .map(author => authorPage.get(authorKey(author.name)))
        .filter(Boolean)
    ),
  ];
  const authorLinks = (entry, except = null) =>
    authorsOf(entry)
      .filter(author => author !== except)
      .map(author => `<a href="${escapeHTML(to(author.pathname))}">${name(author.name)}</a>`);
  const list = items => items.join(`<span class="sep">${escapeHTML(t('common.list.separator'))}</span>`);
  const linkHTML = url =>
    `<a href="${escapeHTML(url)}" rel="noreferrer ugc" translate="no">${escapeHTML(url.replace(/^https?:\/\//i, '').replace(/\/$/, ''))}</a>`;
  const actions = (entry, lead) =>
    `<p class="actions"><a class="button${lead ? ' primary' : ''}" href="${escapeHTML(watchHref(entry.path, locale))}">${escapeHTML(t('pages.action.watch'))}</a>` +
    importAndShare(site, entry.path) +
    `<a href="${escapeHTML(href(entry.path))}" download>${escapeHTML(t('site.tile.download'))}</a>` +
    `<a href="${escapeHTML(REPO + '/blob/main' + href(entry.path))}">${escapeHTML(t('common.nav.github'))}</a></p>`;
  const crumbs = trail =>
    `<nav class="crumbs" aria-label="${escapeHTML(t('pages.crumbs.label'))}"><ol>` +
    `<li><a href="${escapeHTML(to('/'))}">${escapeHTML(t('common.nav.browse'))}</a></li>` +
    trail.map(item => `<li>${item}</li>`).join('') +
    '</ol></nav>';
  const out = [];
  const item = (
    entry,
    heading,
    details,
    version = null
  ) => `<li ${version ? `class="group-row version" id="v${version}"` : 'class="group-row work"'}>
${heading}
<p class="meta">${fileFacts(site, entry, 'pages.permission.consented', files.get(entry.path)?.videos)}</p>
${details ? `<dl class="facts">${details}</dl>` : ''}
${actions(entry, version)}
</li>`;
  function addPage({ pathname }, { title, description, trail = [], subject, intro, id, heading, rows }) {
    const body = `${crumbs(trail)}
<div class="hero"><h1>${name(subject)}</h1>${intro}</div>
<section aria-labelledby="${id}"><h2 id="${id}">${escapeHTML(heading)}</h2>
<ol class="group ${id}">
${rows.join('\n')}
</ol></section>`;
    out.push([
      decodeURIComponent(to(pathname)).slice(1) + 'index.html',
      layout({
        ...site,
        pathname,
        title,
        description,
        current: '',
        body,
        page: 'p-work',
        styles: ['/works.css'],
        scripts: [{ src: '/share.js' }],
      }),
    ]);
  }
  for (const song of library.songs) {
    const first = song.entries[0].song,
      title = plain(first.title),
      artist = plain(artistName(first.artist)),
      count = song.entries.length;
    const versions = song.entries.map((entry, i) => {
      const file = files.get(entry.path) || {},
        note = typeof file.credits?.note === 'string' && file.credits.note.trim() ? file.credits.note : '';
      const album = entry.song.album
        ? `<dt>${escapeHTML(t('pages.song.album'))}</dt><dd>${name(entry.song.album)}</dd>`
        : '';
      const detail = note
        ? `<dt>${escapeHTML(t('pages.song.note'))}</dt><dd data-user-content><bdi>${escapeHTML(plain(note))}</bdi></dd>`
        : '';
      return item(entry, `<h3>${list(authorLinks(entry))}</h3>`, album + detail, i + 1);
    });
    const mypick = MP.songSearchURL(first.artist, title); // Link matching groups to the fan site using the displayed song title.
    const related = mypick
      ? `<p class="related"><a href="${escapeHTML(mypick)}"${MP.LINK_ATTRIBUTES}>${escapeHTML(t('pages.song.mypick'))}</a><span class="meta">${escapeHTML(t('pages.song.mypickNote'))}</span></p>`
      : '';
    addPage(song, {
      title: t('pages.song.title', { title, artist }),
      description: t('pages.song.description', { title, artist, count }),
      subject: title,
      trail: [name(artist)],
      intro: `<p class="byline">${name(artist)}</p>${related}`,
      id: 'versions',
      heading: t('pages.song.versions', { count }),
      rows: versions,
    });
  }
  for (const author of library.authors) {
    const count = author.entries.length,
      plainName = plain(author.name),
      common = new Set(author.urls),
      works = author.entries.map(entry => {
        const song = songOf.get(entry.path),
          others = authorLinks(entry, author);
        const own = (author.links.get(entry.path) || []).filter(url => !common.has(url)); // Show file-specific links only beside that work.
        const heading = `<h3><a href="${escapeHTML(to(song.pathname))}">${name(entry.song.title)}</a></h3>
<p class="byline">${name(artistName(entry.song.artist))}</p>`;
        const withAuthors = others.length
          ? `<dt>${escapeHTML(t('pages.author.with'))}</dt><dd>${list(others)}</dd>`
          : '';
        const fileLinks = own.length
          ? `<dt>${escapeHTML(t('pages.author.fileLinks'))}</dt><dd>${list(own.map(linkHTML))}</dd>`
          : '';
        return item(entry, heading, withAuthors + fileLinks);
      });
    const links = author.urls.length
      ? `<ul class="links">${author.urls.map(url => `<li>${linkHTML(url)}</li>`).join('')}</ul>`
      : '';
    addPage(author, {
      title: t('pages.author.title', { name: plainName }),
      description: t('pages.author.description', { name: plainName, count }),
      subject: author.name,
      intro: `${links}<p class="meta">${escapeHTML(t('pages.author.identity'))}</p>`,
      id: 'works',
      heading: t('pages.author.works', { count }),
      rows: works,
    });
  }
  return out;
}
module.exports = {
  ASSETS,
  watchHref,
  importAndShare,
  fileFacts,
  rightsLabels,
  catalog,
  pageIndex,
  entryPages,
  pagePaths,
  pages,
  socialTags,
  socialImages,
  slugPart,
  segment,
  fold,
  ogImage,
  OG_SIZE,
  SLUG_BYTES,
};
