#!/usr/bin/env node
'use strict'; // Escape submissions and keep scripts and styles external. Run node tools/build-site.js [output] [--root <repo>].
const crypto = require('node:crypto'),
  fs = require('node:fs'),
  path = require('node:path'),
  { checkLibrary, buildIndex, readBytes } = require('../lib/library');
const { librarySources } = require('./library-sources');
const { PROPOSALS_DIR, POSITION_KEYS } = require('../lib/mixes'),
  B = require('../lib/browse'),
  { GROUPS, artistName } = require('../lib/groups');
const T = require('./i18n'),
  { expandEditorMarkup } = require('./editor-markup'),
  Localized = require('./localized-page'),
  I = require('../lib/i18n');
const LICENSE_BANNER = (() => {
  // The bundles the site serves are copies of this code, so they carry its licence and the lines NOTICE.md requires.
  const notices = fs
    .readFileSync(path.join(__dirname, '..', 'NOTICE.md'), 'utf8')
    .split('\n')
    .filter(line => line.startsWith('Required Notice:'));
  return `/*\n${notices.join('\n')}\nPolyForm Noncommercial License 1.0.0: https://polyformproject.org/licenses/noncommercial/1.0.0\n*/\n`;
})();
const P = require('./build-pages'),
  E = require('./embed-page'),
  S = require('./share-page'),
  CL = require('../lib/contentlang'),
  MP = require('./mypick');
const REPO = 'https://github.com/alexpsz/cheerbook';
// The site's own address, for canonical links and the sitemap (lib/handoff.js and worker/index.js name the same).
const SITE_ORIGIN = 'https://cheerbook.kozueginko.com',
  LIVEGLOW = 'https://github.com/alexpsz/liveglow',
  MARKER = '.cheerbook-site';
const { escapeHTML, plain: plainUserText, contentLang, userText, clock, barePage } = require('./html');
const nameText = value => userText(value, { name: true });
const { href } = B,
  byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
// Only the editor handles the notch and home indicator with safe-area insets.
const MENU_ORDER = ['zh-Hans', 'en', 'ja', 'ko'],
  LANGUAGE_NAMES = { 'zh-Hans': '简体中文', ja: '日本語', en: 'English', ko: '한국어' };
function localeMenu({ t, locales }) {
  if (locales.length < 2) return '';
  const items = MENU_ORDER.filter(locale => locales.includes(locale)).map(
    locale =>
      `<li><button type="button" lang="${locale}" data-locale-choice="${locale}">${LANGUAGE_NAMES[locale]}</button></li>`
  );
  const auto = `<li><button type="button" data-locale-choice="auto">${escapeHTML(t('common.locale.auto'))}<span class="meta" data-locale-auto-note data-template="${escapeHTML(t('common.locale.autoNote', { language: '{language}' }))}"></span></button></li>`;
  return `<details class="locale-menu" data-locale-menu hidden><summary><svg class="locale-globe" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg><span class="visually-hidden">${escapeHTML(t('common.locale.label'))}</span></summary><ul>${auto}${items.join('')}</ul></details>`;
}
function layout({
  t,
  locale = I.SOURCE_LOCALE,
  locales = [locale],
  to: link = null,
  pathname = null,
  indexable = true,
  bundle = null,
  title,
  description,
  current,
  body,
  scripts = [{ src: '/app.js' }],
  styles = [],
  wide = false,
  viewportFit = false,
  page = '',
  footer = null,
  blocking = [],
}) {
  const to = link || (target => I.localePath(locale, target)),
    listed = indexable && pathname !== null;
  blocking = [{ src: '/locale.js' }, ...blocking];
  const head = listed
    ? alternateLinks(pathname) +
      P.socialTags({ t, locale, title, description, pathname, origin: SITE_ORIGIN, escapeHTML })
    : indexable
      ? ''
      : '<meta name="robots" content="noindex">\n';
  if (scripts.some(script => script.src === '/app.js')) scripts = [{ src: '/i18n-lib.js' }, ...scripts];
  const nav = [
    [to('/'), t('common.nav.browse'), 'home'],
    [to('/editor/'), t('common.nav.make'), 'editor'],
    [to('/mix/'), t('common.nav.mix'), 'mix'],
    [to('/guide/'), t('common.nav.contribute'), 'guide'],
    [REPO, t('common.nav.github'), ''],
  ];
  const sheets = ['/components.css', ...(current === 'home' ? ['/home.css'] : styles)];
  const footerLinks = [
    [to('/privacy/'), t('common.footer.privacy')],
    [to('/takedown/'), t('common.footer.takedown')],
    [REPO, t('common.footer.source')],
    [LIVEGLOW, t('common.footer.liveglow')],
  ]
    .map(([url, label]) => `<a href="${escapeHTML(url)}">${escapeHTML(label)}</a>`)
    .join('<span aria-hidden="true"> · </span>');
  return `<!doctype html>
<html lang="${escapeHTML(locale)}">
<head>
<meta charset="utf-8">
${blocking
  .map(
    script =>
      `<script src="${escapeHTML(script.src)}"${Object.entries(script.data || {})
        .map(([key, value]) => ` data-${key}="${escapeHTML(value)}"`)
        .join('')}></script>\n`
  )
  .join(
    ''
  )}<meta name="viewport" content="width=device-width, initial-scale=1${viewportFit ? ', viewport-fit=cover' : ''}">
<meta name="color-scheme" content="light dark">
<title>${escapeHTML(title)}</title>
<meta name="description" content="${escapeHTML(description)}">
${head}<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/tokens.css">
${sheets.map(sheet => `<link rel="stylesheet" href="${escapeHTML(sheet)}">`).join('\n')}
<script defer src="/locale-ready.js"${bundle ? ` data-fallback="/i18n/${bundle}.en.js"` : ''}></script>
${scripts.map(script => (script.module ? `<script type="module" src="${escapeHTML(script.src)}"></script>` : `<script src="${escapeHTML(script.src)}" defer></script>`)).join('\n')}
</head>
<body${page ? ` class="${escapeHTML(page)}"` : ''}>
<a class="skip" href="#main">${escapeHTML(t('common.skip'))}</a>
<header class="site"><div class="wrap">
<a class="brand" href="${escapeHTML(to('/'))}"><img src="/favicon.svg" alt="" width="28" height="28">${escapeHTML(t('common.brand'))}</a>
<nav class="site" aria-label="${escapeHTML(t('common.nav.label'))}">${nav.map(([link, label, key]) => `<a href="${escapeHTML(link)}"${key && key === current ? ' aria-current="page"' : ''}>${escapeHTML(label)}</a>`).join('')}</nav>${localeMenu({ t, locales })}
</div></header>
<main id="main"><div class="wrap${wide ? ' wide' : ''}">
${body}
</div></main>
<footer class="site"><div class="wrap">
${
  footer ??
  `
<p>${escapeHTML(t('common.footer.about'))}</p>
<p>${escapeHTML(t('common.footer.licenses'))}</p>
<nav class="actions" aria-label="${escapeHTML(t('common.footer.label'))}">${footerLinks}</nav>`
}
</div></footer>
</body>
</html>
`;
}
// Show site and kind. Keep IDs in data attributes so lib/browse.js can select the matching cover.
const YOUTUBE_TERMS = 'https://www.youtube.com/t/terms';
/** A link for a word with tags (`rich`): `<a href="…">` around what the tag holds. */
const anchor =
  (url, attributes = '') =>
  inner =>
    `<a href="${escapeHTML(url)}"${attributes}>${inner}</a>`;
/** The first character a reader sees in a title, for the placeholder where a cover would be. */
const firstGlyph = text => CL.graphemes(plainUserText(text).trim()).next().value ?? '♪';
/** Prefer the file's author links (external, ugc nofollow). Fall back to names in the index. */
function authorsHTML(site, authors, names, pages = null) {
  const list = Array.isArray(authors) && authors.length ? authors : names.map(name => ({ name }));
  return joinList(
    site,
    list.map(author => {
      const name = nameText(author.name);
      if (pages?.has(author.name)) return `<a href="${escapeHTML(pages.get(author.name))}">${name}</a>`; // Author pages carry the individual links.
      let url = null;
      try {
        url = typeof author.url === 'string' && /^https?:$/.test(new URL(author.url).protocol) ? author.url : null;
      } catch {
        url = null;
      }
      return url ? `<a href="${escapeHTML(url)}" rel="noreferrer nofollow ugc">${name}</a>` : name;
    })
  );
}
/** Pieces of HTML joined the way the page's language lists things (、 in Chinese and Japanese). */
const joinList = ({ t }, items) => items.join(escapeHTML(t('common.list.separator')));
/** Native disclosures expose their expanded state and keyboard behaviour without page script. */ function mixSources(
  site,
  label,
  links,
  date = ''
) {
  if (!links.length) return '';
  const items = links.map(link => `<li>${link}</li>`).join('');
  return `<details class="sources"><summary>${label}</summary><ul>${items}</ul>${date ? `<p>${escapeHTML(site.t('site.mix.retrieved', { date }))}</p>` : ''}</details>`;
}
function referenceLinks(site, items, collapsible = false) {
  if (!Array.isArray(items)) return '';
  const links = items
    .filter(ref => ref.url || ref.title)
    .map(({ url, title }) =>
      url ? `<a href="${escapeHTML(url)}" rel="noreferrer">${userText(title || url)}</a>` : userText(title)
    );
  if (collapsible) return mixSources(site, escapeHTML(site.t('site.references.title')), links);
  return links.length
    ? `<span class="meta" data-user-content>${escapeHTML(site.t('site.references.label'))}${joinList(site, links)}</span>`
    : '';
}
function artistSearchText(artist) {
  const display = artistName(artist),
    group = GROUPS.find(group => group.name === display);
  return group ? [...new Set([artist, display, group.id, ...group.aliases])].join(' ') : artist;
}
/** One card per path. Without script its cover still opens the file in the editor. */ function tileHTML(site, entry) {
  const { t, to } = site,
    songPage = entry.pages?.song,
    authorPages = entry.pages?.authors;
  const videos = entry.videos || [],
    title = plainUserText(entry.song.title),
    plain = to('/editor/' + B.editorSearch(entry.path));
  const search = plainUserText([artistSearchText(entry.song.artist), entry.song.title, ...entry.authors].join(' '));
  const first = videos[0],
    labels = B.videoLabels(videos, B.videoKindNames(t));
  // Keep the same printed sleeve across searches and builds; separate editions may have different tints.
  const edition = crypto
      .createHash('sha256')
      .update(title + '\0' + entry.path)
      .digest()
      .readUInt32BE(0),
    palette = edition % 2 ? 'blue' : 'rose';
  const coverLabel = first
    ? t('site.tile.coverPlay', { title, video: labels[0] })
    : t('site.tile.coverNoVideo', { title });
  const cover = `<a class="cover" href="${plain}"${first ? ' data-video="0"' : ''} aria-label="${escapeHTML(coverLabel)}">
<span class="poster" data-palette="${palette}" aria-hidden="true"><span class="initial" translate="no">${escapeHTML(firstGlyph(title))}</span></span>
<span class="chip badge${first ? ' play' : ''}"${first ? ' data-chip' : ''}>${escapeHTML(first ? labels[0] : t('site.tile.noVideo'))}</span></a>`;
  const separator = `<span class="sep">${escapeHTML(t('common.list.separator'))}</span>`; // Show a single alternative only for a personal cover choice.
  const others = videos.length
    ? `<p class="also"${videos.length === 1 ? ' hidden' : ''}>${escapeHTML(t('site.tile.otherVideos'))}${videos.map((video, i) => `<a href="${plain}" data-video="${i}" aria-label="${escapeHTML(t('site.tile.coverPlay', { title, video: labels[i] }))}"${i === 0 ? ' hidden' : ''}>${escapeHTML(labels[i])}</a>`).join(separator)}</p>`
    : '';
  const more = t('site.tile.moreShort'),
    language = CL.languageGroup(entry.language),
    embed = E.embedHref(entry.path);
  return `<li class="tile" data-search="${escapeHTML(search)}"${language ? ` data-lang="${escapeHTML(language)}"` : ''} ${videos.length ? ` data-key="${escapeHTML(B.recordKey(entry.path, entry.song) ?? '')}" data-song-key="${escapeHTML(B.recordKey(null, entry.song) ?? '')}"` : ''}${videos.length ? ` data-videos="${escapeHTML(JSON.stringify(videos))}"` : ''}>
${cover}
<div class="tile-body">
<div class="tile-heading"><h3>${songPage ? `<a href="${escapeHTML(songPage)}">${nameText(entry.song.title)}</a>` : nameText(entry.song.title)}</h3>
<p class="byline">${nameText(artistName(entry.song.artist))} · ${authorsHTML(site, entry.credits, entry.authors, authorPages)}</p></div>
<p class="meta">${P.fileFacts(site, entry)}</p>
<details class="more"><summary aria-label="${escapeHTML(t('site.tile.more', { title }))}" title="${escapeHTML(more)}"><span class="visually-hidden">${escapeHTML(more)}</span></summary>
${others}
${entry.note ? `<p class="meta" data-user-content>${escapeHTML(t('site.tile.noteLabel'))}${userText(entry.note)}</p>` : ''}${referenceLinks(site, entry.references)}
<p class="actions">${P.importAndShare(site, entry.path)}<a href="${href(entry.path)}" download>${escapeHTML(t('site.tile.download'))}</a><a href="${escapeHTML(embed)}">${escapeHTML(t('embed.share'))}</a><a href="${REPO}/blob/main${href(entry.path)}">GitHub</a></p>
</details>
</div>
</li>`;
}
/** Only offer filters if a file declares its language. Group missing values under “unlabeled”. */
function languageFilter({ t, locale }, { total, unlabeled, groups }) {
  if (!groups.length) return '';
  const options = [
    `<option value="${CL.ALL}">${escapeHTML(t('site.langFilter.all', { count: total }))}</option>`,
    ...groups.map(
      ({ code, count }) =>
        `<option value="${escapeHTML(code)}">${escapeHTML(t('site.langFilter.option', { language: CL.languageName(code, locale), count }))}</option>`
    ),
    ...(unlabeled
      ? [`<option value="">${escapeHTML(t('site.langFilter.unlabeled', { count: unlabeled }))}</option>`]
      : []),
  ];
  return `<div class="language-filter" hidden><label for="language-filter">${escapeHTML(t('site.langFilter.label'))}</label><select class="field" id="language-filter">${options.join('')}</select></div>`;
}
function homePage(site, { entries }) {
  const { t, rich, to } = site,
    listed = [...entries].sort(byPath),
    languages = CL.languageGroups(entries);
  const guide = to('/guide/'),
    withVideos = listed.some(entry => entry.videos?.length);
  const browse =
    entries.length === 0
      ? `<div class="group empty"><p>${escapeHTML(t('site.home.empty'))}</p><p><a href="${escapeHTML(guide)}">${escapeHTML(t('site.home.emptyGuide'))}</a></p></div>`
      : `<div class="browse-bar"><div class="filter" hidden><label for="filter">${escapeHTML(t('site.filter.label'))}</label><input class="field" id="filter" type="search" placeholder="${escapeHTML(t('site.home.filterPlaceholder'))}" autocomplete="off" data-found="site.filter.foundCheers"><span id="filter-status" role="status" aria-live="polite"></span></div>
${languageFilter(site, languages)}
</div>
<ul class="tiles">
${listed.map(entry => tileHTML(site, entry)).join('\n')}
</ul>`;
  const body = `<section class="catalog" aria-labelledby="browse"><h1 id="browse">${escapeHTML(t('site.home.browseHeading'))}</h1>
${browse}
</section>`;
  const helpLinks = [
    [to('/privacy/'), t('common.footer.privacy')],
    [to('/takedown/'), t('common.footer.takedown')],
    [to('/editor/mix/?type=proposal'), t('mixForm.type.proposal')],
    [to('/editor/mix/?type=artist'), t('mixForm.type.artist')],
    [LIVEGLOW, t('common.footer.liveglow')],
    [REPO, t('common.footer.source')],
  ];
  const sisters = MP.siteList(); // Keep unofficial MyPick links on the home page. Open them in a new tab without fetching third-party content.
  const footer = `<details class="home-help"><summary><span translate="no">CheerBook</span><span class="help-label">${escapeHTML(t('site.home.footer.about'))}</span></summary>
<nav aria-label="${escapeHTML(t('common.footer.label'))}">${helpLinks.map(([url, label]) => `<a href="${escapeHTML(url)}">${escapeHTML(label)}</a>`).join('')}</nav>
<div class="help-notes">
<p>${escapeHTML(t('common.footer.about'))}</p>
<p>${escapeHTML(t('common.footer.licenses'))}</p>
${withVideos ? `<p>${rich('site.home.videoNote', { terms: anchor(YOUTUBE_TERMS, ' rel="noreferrer"'), privacy: anchor(to('/privacy/')) })}</p>` : ''}
<p>${rich('site.home.devText', { spec: anchor(`${REPO}/blob/main/spec/README.md`), index: anchor('/index.json'), schema: anchor('/spec/cheer.schema.json'), library: anchor('/spec/mix-library.json'), artists: anchor('/mix/artists.json') })}</p>
${sisters.length ? `<p>${escapeHTML(t('site.home.mypick'))}</p>` : ''}
</div>
${sisters.length ? `<nav class="help-sister" aria-label="MyPick">${sisters.map(sister => `<a href="${escapeHTML(sister.url)}"${MP.LINK_ATTRIBUTES} translate="no">MyPick ${escapeHTML(sister.name)}</a>`).join('')}</nav>` : ''}
</details>`;
  return layout({
    ...site,
    title: t('site.home.title'),
    description: t('site.home.description'),
    current: 'home',
    body,
    page: 'home-page',
    footer,
    scripts: [
      { src: '/app.js' },
      ...(languages.groups.length ? [{ src: '/langfilter.js' }] : []),
      { src: '/share.js' },
      { src: '/browse.js', module: true },
    ],
  });
}
function artistMixSection(site, mixRecords) {
  const { t, to } = site;
  if (!mixRecords.length) return `<div class="group empty"><p>${escapeHTML(t('site.mix.artistEmpty'))}</p></div>`;
  const artists = Map.groupBy([...mixRecords].sort(byPath), record => record.path.split('/')[2].toLowerCase()); // First folder spelling wins.
  return `<div class="filter" hidden><label for="filter">${escapeHTML(t('site.filter.label'))}</label><input class="field" id="filter" type="search" placeholder="${escapeHTML(t('site.mix.filterPlaceholder'))}" autocomplete="off" data-found="site.filter.foundMixes"><span id="filter-status" role="status" aria-live="polite"></span></div>
${[...artists.values()]
  .map(
    records => `<div class="artist" data-artist><h3>${nameText(artistName(records[0].artist))}</h3><ul class="mix-grid">
${records
  .map(record => {
    const search = plainUserText(
      [artistSearchText(record.artist), record.name, record.text, ...(record.songs || []), ...record.authors].join(' ')
    );
    return `<li class="group mix-card" data-search="${escapeHTML(search)}"><header class="mix-head"><h4>${nameText(record.name)}</h4><span class="badge">${record.kind === 'call' ? 'CALL' : 'MIX'}</span></header>
<p class="chant">${nameText(record.text)}</p>
<p class="meta">${record.songs ? `${escapeHTML(t('site.mix.onlyFor'))}${joinList(site, record.songs.map(nameText))}` : escapeHTML(t('site.mix.allSongs'))} · ${authorsHTML(site, record.credits, record.authors)} · ${P.rightsLabels(site, record).map(escapeHTML).join(' · ')}</p>
${referenceLinks(site, record.references, true)}
<p class="actions"><a href="${escapeHTML(to(`/editor/mix/?mix=${encodeURIComponent(href(record.path))}`))}">${escapeHTML(t('site.mix.editInWeb'))}</a><a href="${href(record.path)}" download>${escapeHTML(t('site.tile.download'))}</a><a href="${REPO}/blob/main${href(record.path)}">GitHub</a></p></li>`;
  })
  .join('\n')}
</ul></div>`
  )
  .join('\n')}`;
}
/** Mark the original Chinese when no translation matches the current revision of a MIX note. */ function libraryNote(
  site,
  entry,
  field
) {
  const chinese = entry[field];
  if (site.locale === I.SOURCE_LOCALE) return escapeHTML(chinese);
  const translated = site.mixNotes && site.mixNotes(entry.id, field, chinese);
  if (translated) return escapeHTML(translated);
  return `<span lang="${I.SOURCE_LOCALE}">${escapeHTML(chinese)}</span> <span class="meta">${escapeHTML(site.t('site.mix.originalNote'))}</span>`;
}
function mixPage(site, { library, listedMixes: mixRecords }) {
  const { t, rich, to } = site;
  const host = url => {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  };
  const bars = ([low, high]) => t('site.mix.bars', { count: high, bars: low === high ? low : `${low}–${high}` });
  // Prefix MIX entry IDs to avoid collisions with page controls.
  const items = library.entries
    .map(
      entry => `<article class="group mix-card" id="mix-${escapeHTML(entry.id)}">
<header class="mix-head"><h3 lang="ja" translate="no">${escapeHTML(entry.name)}</h3><span class="badge">${entry.kind === 'call' ? 'CALL' : 'MIX'}</span><span class="bars">${escapeHTML(bars(entry.bars))}</span></header>
<p class="chant" lang="ja" translate="no">${escapeHTML(entry.text)}</p>
<p class="romaji" lang="ja-Latn" translate="no">${escapeHTML(entry.romaji)}</p>
<dl class="facts">
${
  entry.positions.length
    ? `<dt>${escapeHTML(t('mixForm.group.positions'))}</dt><dd>${joinList(
        site,
        entry.positions.map(position => escapeHTML(POSITION_KEYS[position] ? t(POSITION_KEYS[position]) : position))
      )}</dd>`
    : ''
}
${entry.note ? `<dt>${escapeHTML(t('site.mix.note'))}</dt><dd>${Localized.raw(libraryNote(site, entry, 'note'))}</dd>` : ''}
${entry.readingNote ? `<dt>${escapeHTML(t('site.mix.readingNote'))}</dt><dd>${Localized.raw(libraryNote(site, entry, 'readingNote'))}</dd>` : ''}
</dl>
${mixSources(
  site,
  escapeHTML(t('site.mix.sources')),
  entry.sources.map(
    code => `<a href="${escapeHTML(library.sources[code])}">${escapeHTML(host(library.sources[code]))}</a>`
  ),
  entry.retrieved || library.retrieved
)}
</article>`
    )
    .join('\n');
  // Only add a jump to the artist section when it has entries.
  const body = `<div class="hero">
<h1>MIX</h1>
<p>${rich('site.mix.intro', { code: inner => `<code>${inner}</code>` })}</p>
${mixRecords.length ? `<nav class="jump" aria-label="${escapeHTML(t('site.mix.jumpLabel'))}"><a href="#artists">${escapeHTML(t('site.mix.artists'))} <span>${mixRecords.length}</span></a></nav>` : ''}
</div>
<section aria-labelledby="builtin"><div class="section-head"><div><h2 id="builtin">${escapeHTML(t('site.mix.builtin'))} <span class="count">${library.entries.length}</span></h2>
<p class="meta">${rich('site.mix.builtinText', { json: anchor('/spec/mix-library.json'), credit: inner => (site.locale === I.SOURCE_LOCALE ? inner : `<span lang="${I.SOURCE_LOCALE}" translate="no">${inner}</span>`) }, { credit: library.credit })}</p></div>
<a class="button" href="${escapeHTML(to('/editor/mix/?type=proposal'))}">${escapeHTML(t('mixForm.type.proposal'))}</a></div>
<div class="mix-grid">
${items}
</div>
</section>
<section aria-labelledby="artists"><div class="section-head"><div><h2 id="artists">${escapeHTML(t('site.mix.artists'))}${mixRecords.length ? ` <span class="count">${mixRecords.length}</span>` : ''}</h2>
<p class="meta">${rich('site.mix.artistsText', { json: anchor('/mix/artists.json') })}</p></div>
<a class="button" href="${escapeHTML(to('/editor/mix/?type=artist'))}">${escapeHTML(t('mixForm.type.artist'))}</a></div>
${artistMixSection(site, mixRecords)}
</section>`;
  return layout({
    ...site,
    title: t('site.mix.title'),
    description: t('site.mix.description'),
    current: 'mix',
    body,
    page: 'p-mix',
    styles: ['/mix-library.css'],
  });
}
function notFoundPage(site) {
  const { t, to } = site;
  const body = `<div class="hero"><h1>${escapeHTML(t('site.notFound.title'))}</h1><p>${escapeHTML(t('site.notFound.text'))}</p><p class="actions"><a class="button primary" href="${escapeHTML(to('/'))}">${escapeHTML(t('site.notFound.home'))}</a><a class="button" href="${escapeHTML(to('/mix/'))}">${escapeHTML(t('site.notFound.mix'))}</a></p></div>`;
  return layout({
    ...site,
    title: `${t('site.notFound.title')} · ${t('common.brand')}`,
    description: t('site.notFound.description'),
    current: '',
    body,
    page: 'p-404',
    styles: ['/information.css'],
  });
}
/** The three policies have the same sections, reference note and layout. Only approved words get inline links. */
function documentPage(site, [title, description, heading, intro], sections, { current = '', tags, links = {} }) {
  const { t, rich, pathname } = site,
    source = anchor(pathname, ` hreflang="${I.SOURCE_LOCALE}" lang="${I.SOURCE_LOCALE}" data-locale-stay`);
  const strong = inner => `<strong>${inner}</strong>`,
    paragraph = key => {
      const allowed = tags ? (key === intro ? tags : { strong, ...tags }) : links[key];
      return `<p>${allowed ? rich(key, allowed) : escapeHTML(t(key))}</p>`;
    };
  const item = key => `<li>${rich(key, { strong, ...tags, ...links[key] })}</li>`;
  const block = part => (Array.isArray(part) ? `<ul>\n${part.map(item).join('\n')}\n</ul>` : paragraph(part));
  const body = `<div class="hero"><h1>${escapeHTML(t(heading))}</h1><p class="meta doc-note">${rich('site.doc.referenceNote', { source })}</p>${paragraph(intro)}</div>
${sections
  .map(
    ([id, label, ...parts]) => `<section aria-labelledby="${id}"><h2 id="${id}">${escapeHTML(t(label))}</h2>
${parts.map(block).join('\n')}</section>`
  )
  .join('\n')}`;
  return layout({
    ...site,
    page: 'p-doc',
    styles: ['/information.css'],
    title: t(title),
    description: t(description),
    current,
    body,
    scripts: [],
  });
}
const privacyPage = site =>
  documentPage(
    site,
    ['site.privacy.title', 'site.privacy.description', 'site.privacy.heading', 'site.privacy.intro'],
    [
      [
        'privacy-local',
        'site.privacy.localHeading',
        [
          'site.privacy.localAudio',
          'site.privacy.localLyrics',
          'site.privacy.localDrafts',
          'site.privacy.localEditKey',
          'site.privacy.localSubmission',
          'site.privacy.localVideoChoice',
          'site.privacy.localHandoff',
        ],
      ],
      [
        'privacy-third',
        'site.privacy.thirdHeading',
        'site.privacy.thirdIntro',
        [
          'site.privacy.thirdLrclib',
          'site.privacy.thirdTurnstile',
          'site.privacy.thirdYoutube',
          'site.privacy.thirdBilibili',
          'site.privacy.thirdNiconico',
          'site.privacy.thirdCovers',
        ],
        'site.privacy.thirdVideos',
      ],
      ['privacy-public', 'site.privacy.publicHeading', 'site.privacy.publicText'],
      ['privacy-contact', 'site.privacy.contactHeading', 'site.privacy.contactText'],
    ],
    {
      links: {
        'site.privacy.thirdYoutube': {
          terms: anchor(YOUTUBE_TERMS),
          google: anchor('https://policies.google.com/privacy'),
        },
        'site.privacy.publicText': { guide: anchor(site.to('/guide/#guide-public')) },
        'site.privacy.contactText': { github: anchor(`${REPO}/issues`) },
      },
    }
  );
function guidePage(site) {
  const tags = {
    editor: anchor(site.to('/editor/')),
    contributing: anchor(`${REPO}/blob/main/CONTRIBUTING.md`),
    takedown: anchor(site.to('/takedown/')),
    mixform: anchor(site.to('/editor/mix/')),
  };
  return documentPage(
    site,
    ['site.guide.title', 'site.guide.description', 'site.guide.heading', 'site.guide.intro'],
    [
      [
        'guide-what',
        'site.guide.whatHeading',
        [
          'site.guide.whatOriginal',
          'site.guide.whatRepost',
          'site.guide.whatOfficial',
          'site.guide.whatNoLyrics',
          'site.guide.whatCredit',
          'site.guide.whatVideos',
        ],
      ],
      ['guide-how', 'site.guide.howHeading', 'site.guide.howEditor', 'site.guide.howLiveglow', 'site.guide.howGithub'],
      ['guide-public', 'site.guide.publicHeading', 'site.guide.publicText', 'site.guide.publicEdit'],
      ['guide-license', 'site.guide.licenseHeading', 'site.guide.licenseText'],
      [
        'guide-review',
        'site.guide.reviewHeading',
        ['site.guide.reviewNew', 'site.guide.reviewEdit', 'site.guide.reviewMix'],
        'site.guide.reviewLyrics',
        'site.guide.reviewAfter',
      ],
      ['guide-update', 'site.guide.updateHeading', 'site.guide.updateText', 'site.guide.updateKey'],
      ['guide-mix', 'site.guide.mixHeading', 'site.guide.mixText'],
    ],
    { current: 'guide', tags }
  );
}
function takedownPage(site) {
  const tags = {
    issue: anchor(`${REPO}/issues/new?template=takedown.yml`),
    rules: anchor(`${REPO}/blob/main/docs/takedown.md`),
  };
  return documentPage(
    site,
    ['site.takedown.title', 'site.takedown.description', 'site.takedown.heading', 'site.takedown.intro'],
    [
      [
        'takedown-who',
        'site.takedown.whoHeading',
        ['site.takedown.whoRights', 'site.takedown.whoAuthor', 'site.takedown.whoVideo', 'site.takedown.whoSubmitter'],
      ],
      [
        'takedown-how',
        'site.takedown.howHeading',
        'site.takedown.howText',
        ['site.takedown.howFiles', 'site.takedown.howRelation', 'site.takedown.howReason'],
        'site.takedown.howLanguage',
      ],
      [
        'takedown-handle',
        'site.takedown.handleHeading',
        [
          'site.takedown.handleFirst',
          'site.takedown.handleRestore',
          'site.takedown.handleVideo',
          'site.takedown.handleHistory',
        ],
        'site.takedown.handleResult',
      ],
    ],
    { tags }
  );
}
function editorPage(site, { editorMarkup }) {
  return layout({
    ...site,
    title: site.t('site.pages.editor.title'),
    current: 'editor',
    body: T.renderTemplate(editorMarkup, site.t, site.rich),
    wide: true,
    viewportFit: true,
    description: site.t('site.pages.editor.description'),
    scripts: [{ src: '/editor/app.js', module: true }],
    styles: ['/editor/editor.css'],
    blocking: [{ src: '/editor/cover-sync.js' }], // Paint the home cover in the player slot before frame one (cover-sync.js).
  });
}
/** Serve the MIX form under the editor's policy so it can fetch local libraries and artist files. */
const mixFormPage = (site, { mixFormMarkup }) =>
  layout({
    ...site,
    title: site.t('site.pages.mixForm.title'),
    current: 'mix',
    body: T.renderTemplate(mixFormMarkup, site.t, site.rich),
    page: 'p-mixform',
    description: site.t('site.pages.mixForm.description'),
    scripts: [{ src: '/editor/mix.js', module: true }],
    styles: ['/editor/mix.css'],
  });
const PAGES = [
  // One URL and language bundle per page. List only indexable pages in the sitemap.
  { pathname: '/', file: 'index.html', bundle: 'site', render: homePage },
  { pathname: '/mix/', file: 'mix/index.html', bundle: 'site', render: mixPage },
  { pathname: '/editor/', file: 'editor/index.html', bundle: 'editor', render: editorPage },
  { pathname: '/editor/mix/', file: 'editor/mix/index.html', bundle: 'mix-form', render: mixFormPage },
  { pathname: '/privacy/', file: 'privacy/index.html', bundle: null, render: privacyPage },
  { pathname: '/guide/', file: 'guide/index.html', bundle: null, render: guidePage },
  { pathname: '/takedown/', file: 'takedown/index.html', bundle: null, render: takedownPage },
  { pathname: '/submit/', file: 'submit/index.html', bundle: 'submission', indexable: false, render: submitPage },
  { pathname: '/404.html', file: '404.html', bundle: 'site', indexable: false, render: notFoundPage },
];
/** The site's own scripts and styles, wherever a page or a script names one in quotes: `"/editor/app.js"` → `"/editor/app.js?v=…"`. */
const ASSET_PATH =
  /\/(?:(?:editor|submit)\/[A-Za-z0-9._-]+|i18n\/[a-z-]+\.[A-Za-z-]+|tokens|components|home|information|mix-library|works|app|browse|browse-lib|i18n-lib|locale-ready|locale|viewer|langfilter|share)\.(?:js|css)/
    .source;
const ASSET = new RegExp(`(["'])(${ASSET_PATH})\\1`, 'g');
/** Whether the build stamps its version into `file` (an output path): pages and the scripts that name other files. */
const stamped = file =>
  file.endsWith('.html') ||
  file === 'browse.js' ||
  (/^(?:editor|submit)\/[^/]+\.js$/.test(file) && file !== 'editor/lib.js');
const stampAssets = (text, version) =>
  text.replace(ASSET, (whole, quote, file) => `${quote}${file}?v=${version}${quote}`);
const BROWSER_EXCLUDED = new Set(['library.js', 'contributors.js']); // Resolve shared top-level lib imports inside the editor bundle.
function bundleLib(read, files) {
  const factories = files
    .filter(file => file.endsWith('.js') && !BROWSER_EXCLUDED.has(file))
    .map(file => {
      const name = file.slice(0, -3),
        source = read('lib/' + file).toString('utf8');
      if (/require\(\s*['"](?!\.\/)/.test(source)) throw new Error(`lib/${file} 引用了包外的模块，不能放进浏览器包。`);
      // The bundle holds lib/'s top level only: './i18n/ja.json' would pass the check above and fail in the browser.
      if (/require\(\s*['"]\.\/[^'"]*[/\\]/.test(source))
        throw new Error(`lib/${file} 引用了子目录里的文件，浏览器包只收 lib/ 顶层的模块。`);
      return `${JSON.stringify(name)}: function (module, exports, require) {\n${source}\n}`;
    })
    .join(',\n');
  return `// Generated by tools/build-site.js from lib/; do not edit.
${LICENSE_BANNER}
const factories = {
${factories}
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
/** Preserve both entry points and the embedded page's independence from the editor bundle. */ function siteAsset(
  read,
  file
) {
  const bytes = read('site/' + file);
  if (file === 'editor/cover-sync.js') {
    // Use the exact home rules in the tested and hashed script that runs before the editor bundle.
    const rules = {
      KEY: B.COVER_KEY,
      PLAY_KEY: B.PLAY_KEY,
      TTL: B.PLAY_TTL,
      MAX_INTENT: B.MAX_INTENT,
      HOME: B.HOME_PATH,
      SRC: B.COVER_SRC,
      ID: require('../lib/video-links').YOUTUBE_ID,
    };
    const keys = Object.entries(rules).map(
      ([name, value]) => 'var ' + name + ' = ' + (typeof value === 'string' ? "'" + value + "'" : value) + ';'
    );
    const helpers = [B.editorLocation, B.fromHome, B.coverLook, B.quietTransition, B.skipTransition];
    return ['(function () {', ...keys, ...helpers, bytes, '})();'].join('\n');
  }
  if (file === 'submit/embed.js' || file === 'editor/submission.js')
    return read('site/submit/client.js') + '\n' + bytes;
  return file.endsWith('.html') ? expandEditorMarkup(bytes.toString('utf8')) : bytes;
}
/** The unindexed Liveglow frame loads the challenge and local script. Direct visitors get an editor link. */ function submitPage({
  t,
  rich,
  locale,
}) {
  return barePage({
    locale,
    first: '',
    styles: ['/submit/embed.css'],
    ready: ' data-fallback="/i18n/submission.en.js"',
    scripts: ['/submit/embed.js'],
    head: `<title>${escapeHTML(t('messages.bridge.title'))}</title>\n<script src="/locale.js" data-submission></script>\n`,
    body: `<div id="challenge"></div>
<p id="standalone" class="group">${rich('messages.bridge.standalone', { editor: anchor('/editor/') })}</p>`,
  });
}
// The editor needs local audio, a same-origin worker and on-demand access to LRCLIB.
const EDITOR_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src blob:; worker-src 'self'; connect-src 'self' https://lrclib.net; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Bilibili uses a separate mobile host. The niconico frame only needs postMessage.
const VIDEO_SCRIPTS = ['https://www.youtube.com'];
const VIDEO_FRAMES = [
  'https://www.youtube.com',
  'https://player.bilibili.com',
  'https://www.bilibili.com',
  'https://embed.nicovideo.jp',
];
// Allow the editor to redraw the chosen YouTube cover while its player loads.
const SUBMISSION_CSP = EDITOR_CSP.replace(
  "script-src 'self';",
  `script-src 'self' https://challenges.cloudflare.com ${VIDEO_SCRIPTS.join(' ')}; frame-src https://challenges.cloudflare.com ${VIDEO_FRAMES.join(' ')};`
).replace("img-src 'self';", `img-src 'self' ${B.COVER_ORIGINS.join(' ')};`);
// The embedded submission page runs the challenge and posts to this site, and nothing else.
const EMBED_CSP =
  "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// The home page may also display YouTube thumbnails from lib/browse.js COVER_ORIGINS.
const SITE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HOME_CSP = SITE_CSP.replace("img-src 'self';", `img-src 'self' ${B.COVER_ORIGINS.join(' ')};`);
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
// Exceptions to the default site policy apply to a canonical URL in every language.
const PAGE_POLICIES = [
  ['/', HOME_CSP],
  ['/editor/mix/', EDITOR_CSP],
  ['/editor/', SUBMISSION_CSP],
  ['/submit/', EMBED_CSP],
];
// Stay below 100 URL blocks. Pages drops long lines and overflow (developers.cloudflare.com/pages/configuration/headers/).
const MAX_HEADER_RULES = 90,
  MAX_HEADER_LINE = 2000;
/** All locales share these route policies. Retain the existing positional pages argument. */
function headersFor(_locales = [], pages = PAGE_POLICIES) {
  const rules = [],
    page = (pathname, csp) => {
      for (const address of [pathname, pathname + 'index.html'])
        rules.push(`${address}\n  ! Content-Security-Policy\n  Content-Security-Policy: ${csp}\n`);
    };
  for (const [pathname, csp] of pages) page(pathname, csp);
  rules.push(`${E.PREFIX}*\n  ! Content-Security-Policy\n  Content-Security-Policy: ${E.VIEWER_CSP}\n`);
  const text = [COMMON_HEADERS, ...rules].join('\n'),
    count = (text.match(/^\/\S*$/gm) || []).length;
  const longest = Math.max(...text.split('\n').map(line => line.trim().length));
  if (count > MAX_HEADER_RULES || longest > MAX_HEADER_LINE)
    throw new Error(
      `_headers 有 ${count} 条规则（上限 ${MAX_HEADER_RULES}），最长一行 ${longest} 个字符（上限 ${MAX_HEADER_LINE}）；Cloudflare Pages 最多读 100 条规则，超过 2000 个字符的行会被忽略。`
    );
  return text;
}
const HEADERS = headersFor();
const absolute = pathname => SITE_ORIGIN + pathname;
function alternateLinks(pathname) {
  return `<link rel="canonical" href="${escapeHTML(absolute(pathname))}">\n`;
}
function sitemap(pathnames) {
  const urls = [...new Set(pathnames)].map(pathname => `  <url><loc>${escapeHTML(absolute(pathname))}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
/** Only a missing translation may disable a language for a page. All other errors must fail the build. */ class MissingWord extends Error {
  constructor(locale, key, problem = '缺少词条') {
    super(`${locale} ${problem} ${key}`);
    this.key = key;
  }
}
const siteKeys = /^(?:common\.|site\.(?:filter|tile|video)\.)/; // Most site words already appear in the HTML.
/** Require usable messages for both plain and rich text. Substitutions never introduce markup. */
function pageWords(catalogs, locale, chinese = T.flatten(catalogs, I.SOURCE_LOCALE)) {
  const messages = locale === I.SOURCE_LOCALE ? chinese : T.flatten(catalogs, locale),
    base = I.translator({ locale, messages, strict: true });
  const usable = key => usableWord(chinese[key], messages[key], locale);
  const guard =
    render =>
    (key, ...args) => {
      // Missing parameters have the same effect on a translation as missing words.
      if (!usable(key)) throw new MissingWord(locale, key);
      try {
        return render(key, ...args);
      } catch (error) {
        if (locale === I.SOURCE_LOCALE || error instanceof MissingWord || render === base.list) throw error;
        throw new MissingWord(locale, key, `词条无法填入（${error.message}）`);
      }
    };
  const t = Object.assign(guard(base), { locale, has: base.has, list: guard(base.list) });
  const rich = guard((key, renderers, params = {}) => {
    // Templates can render lists, plurals and plain messages as strings.
    const entry = messages[key],
      text = I.isPlural(entry) ? (entry[I.plural(locale, params.count)] ?? entry.other) : entry;
    return I.richHTML(text, renderers, params, { strict: true });
  });
  return { t, rich, messages, usable };
}
/** A page can use only nonempty translations matching the source shape and the locale's plural categories. */
function usableWord(source, value, locale) {
  const text = item => typeof item === 'string' && item.trim() !== '';
  if (typeof source === 'string') return text(value);
  if (Array.isArray(source)) return Array.isArray(value) && value.length > 0 && value.every(text);
  if (I.isPlural(source))
    return I.isPlural(value) && I.pluralCategories(locale).every(category => text(value[category]));
  return value !== undefined && value !== '';
}
/** Use a translated MIX note only when its Chinese source revision still matches. */ function libraryNotes(
  catalogs,
  locale
) {
  const messages = catalogs[locale]?.['mix-library']?.messages || {};
  return (id, field, chinese) => {
    const entry = messages[`mixLibrary.entry.${id}.${field}`];
    const ok =
      entry &&
      typeof entry === 'object' &&
      typeof entry.text === 'string' &&
      entry.text.trim() &&
      entry.src === T.sourceHash(chinese);
    return ok ? entry.text : null;
  };
}
/** Only offer complete translations. Every published page needs a complete static English version. */
function writePages(pages, languages, data, write) {
  const skipped = [];
  for (const page of pages) {
    const files = new Map(),
      dictionaries = {};
    for (const { site, bundles, usable } of languages) {
      const { locale } = site;
      try {
        if (page.bundle) {
          const missing = Object.keys(languages[0].bundles[page.bundle]).find(key => !usable(key));
          if (missing) throw new MissingWord(locale, missing);
        }
        const rendered = page.render(
          { ...site, bundle: page.bundle, pathname: page.pathname, indexable: page.indexable !== false },
          data
        );
        for (const [file, html] of page.file ? [[page.file, rendered]] : rendered) {
          if (!files.has(file)) files.set(file, {});
          files.get(file)[locale] = html;
        }
        if (page.bundle) dictionaries[locale] = bundles[page.bundle];
      } catch (error) {
        if (!(error instanceof MissingWord) || locale === 'en' || locale === I.SOURCE_LOCALE) throw error;
        skipped.push(`${page.pathname} (${error.message})`);
      }
    }
    for (const [file, variants] of files) Localized.writePage(file, variants, dictionaries, write);
  }
  return skipped;
}
const USER_SCRIPT = 'extras/bilibili-sync.user.js';
function buildSite(root, output, { onVersion = null } = {}) {
  // Write to new, empty or generated directories. Pass the stamp to onVersion.
  if (fs.existsSync(output)) {
    const existing = fs.readdirSync(output);
    if (existing.length && !existing.includes(MARKER))
      throw new Error(`${output} 不是空文件夹，也不是之前生成的网站，不会覆盖。`);
    fs.rmSync(output, { recursive: true, force: true });
  }
  const charts = new Map(),
    downloads = new Map(),
    sources = new Map();
  const checked = checkLibrary(
    root,
    (file, bytes, chart) => charts.set(file, chart),
    (file, bytes, value) => {
      downloads.set(file, bytes);
      sources.set(file, value);
    },
    librarySources(root)
  );
  const { entries, mixes: mixRecords } = checked;
  const problems = checked.problems.filter(found => !found.file.startsWith(PROPOSALS_DIR + '/')); // Unpublished proposals cannot block the site.
  if (problems.length) {
    // Escape submitted filenames for workflow logs just like messages from lib/library.js.
    const list = problems
      .map(found =>
        `${found.file}：${found.message}`.replace(/[\x00-\x1F\x7F\x85\u2028\u2029]/g, ' ').replace(/##\[/g, '##\\u005b')
      )
      .join('\n');
    throw new Error(`有 ${problems.length} 个问题，网站没有生成：\n${list}`);
  }
  const read = relative => readBytes(root, relative),
    library = sources.get('spec/mix-library.json');
  // The words of the pages: Chinese always, and every other language with a catalog, page by page.
  const catalogs = T.loadCatalogs(root, read),
    catalogLocales = I.LOCALES.filter(locale => Object.hasOwn(catalogs, locale));
  if (catalogLocales[0] !== I.SOURCE_LOCALE) throw new Error('缺少 i18n/zh-Hans，网站没有生成。');
  if (!catalogLocales.includes('en')) throw new Error('缺少 i18n/en，网站没有生成。');
  const chinese = T.flatten(catalogs, I.SOURCE_LOCALE),
    languages = catalogLocales.map(locale => {
      const { t, rich, usable } = pageWords(catalogs, locale, chinese);
      const site = {
        t,
        rich: (...args) => Localized.raw(rich(...args)),
        locale,
        locales: catalogLocales,
        to: target => I.localePath(locale, target),
        mixNotes: libraryNotes(catalogs, locale),
      };
      const bundles = Object.fromEntries(
        Object.entries(T.BUNDLES).map(([name, groups]) => [
          name,
          T.flatten(catalogs, locale, groups, name === 'site' && siteKeys),
        ])
      );
      return { site, bundles, usable };
    });
  const wordFiles = Object.keys(T.BUNDLES).flatMap(name =>
    languages.map(({ site: { locale }, bundles }) => [
      `i18n/${name}.${locale}.js`,
      T.formatBundle(name, locale, bundles[name]),
    ])
  );
  const bundle = bundleLib(read, fs.readdirSync(path.join(root, 'lib')).sort()); // Stamp pages and imports together to prevent mixed builds.
  const editorFiles = fs.readdirSync(path.join(root, 'site', 'editor')).sort(),
    hash = crypto.createHash('sha256').update(bundle);
  const videoRules = require('../lib/cheer').videoRules; // Include only home dependencies, with words from lib/i18n.js.
  const browseRead = file => (file === 'lib/cheer.js' ? 'module.exports.videoRules = ' + videoRules + ';' : read(file));
  const browseBundle = bundleLib(browseRead, ['browse.js', 'cheer.js', 'i18n.js', 'video-links.js']);
  // Classic scripts and modules must format translations with the same lib/i18n.js.
  const i18nLib = `// Generated by tools/build-site.js from lib/i18n.js; do not edit.\n${LICENSE_BANNER}(function () {\nconst module = { exports: {} };\n${read('lib/i18n.js').toString('utf8')}\nglobalThis.CB_I18N = Object.freeze(module.exports);\n})();\n`;
  const sharedAssets = [
    'tokens.css',
    'components.css',
    'home.css',
    'information.css',
    'mix-library.css',
    'app.js',
    'browse.js',
    'locale.js',
    'locale-ready.js',
    'viewer.css',
    'viewer.js',
    'langfilter.js',
    'share.js',
    ...P.ASSETS,
  ];
  const assets = new Map([['browse-lib.js', browseBundle], ['i18n-lib.js', i18nLib], ...wordFiles]);
  for (const file of [
    ...sharedAssets,
    ...editorFiles.map(name => 'editor/' + name),
    'submit/embed.js',
    'submit/embed.css',
  ])
    assets.set(file, siteAsset(read, file));
  for (const [file, bytes] of assets) hash.update('\0' + file + '\0').update(bytes);
  const version = hash.digest('hex').slice(0, 10),
    templates = {};
  for (const [name, file] of Object.entries({ editorMarkup: 'editor/page.html', mixFormMarkup: 'editor/mix.html' })) {
    templates[name] = (assets.get(file) ?? read('site/' + file)).toString('utf8');
    assets.delete(file);
  }
  if (typeof onVersion === 'function') onVersion(version); // site-snapshot.js strips only this version.
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(output, file)), { recursive: true });
    fs.writeFileSync(path.join(output, file), stamped(file) ? stampAssets(content.toString('utf8'), version) : content);
  };
  write(MARKER, 'Generated by tools/build-site.js; the whole folder is replaced on every build.\n');
  write('editor/lib.js', bundle);
  for (const [file, bytes] of assets) write(file, bytes);
  S.shareIds(entries); // checked before anything names a short link (/s/<id>/), so two files can never share one.
  for (const [file, bytes] of downloads) write(file, bytes);
  const works = P.catalog(entries, sources),
    pageIndex = P.pageIndex(works),
    shell = { escapeHTML, href, layout, REPO }; // Require complete catalogs.
  const listedEntries = entries.map(entry => {
    const file = works.files.get(entry.path),
      pages = P.entryPages(works, entry, pageIndex);
    return {
      ...entry,
      references: file.credits?.references,
      credits: file.credits?.authors,
      videos: B.cardVideos(file.videos),
      pages,
    };
  });
  const songPages = new Map(listedEntries.map(entry => [entry.path, entry.pages.song])); // Other sites get song URLs from the index.
  write('index.json', JSON.stringify(buildIndex(entries, mixRecords, songPages), null, 2) + '\n');
  const artistMixes = mixRecords.map(({ path }) => ({ path, ...sources.get(path) }));
  const listedMixes = mixRecords.map((record, i) => ({
    ...record,
    references: artistMixes[i].credits?.references,
    credits: artistMixes[i].credits?.authors,
  }));
  write(
    'mix/artists.json',
    JSON.stringify(
      {
        format: 'cheerbook-artist-mixes',
        version: 1,
        description:
          "Every artist MIX in CheerBook (mix/artists/), each file's content plus its path, for the web editor. Generated by tools/build-site.js.",
        mixes: artistMixes,
      },
      null,
      2
    ) + '\n'
  );

  const data = { entries: listedEntries, library, listedMixes, ...templates }; // The pages, in every language they can be written in.
  const workPages = { pathname: '/songs/、/authors/', render: site => P.pages(site, works, shell, pageIndex) };
  const embeds = entries.map(entry => ({
    file: E.embedFile(entry.path),
    pathname: E.embedPath(entry.path),
    render: site => E.embedChart(site, entry, charts.get(entry.path), SITE_ORIGIN, library),
  }));
  // The short share links (tools/share-page.js): one small page per file, in every language that has its words.
  const shares = entries.map(entry => ({
    file: S.shareFile(entry.path),
    pathname: S.sharePath(entry.path),
    indexable: false,
    render: site => S.sharePage(site, entry, { origin: SITE_ORIGIN, songPath: songPages.get(entry.path) }),
  }));
  const skipped = writePages([...PAGES, workPages, ...embeds, ...shares], languages, data, write);
  for (const [file, bytes] of P.socialImages(read)) write(file, bytes);
  write('_headers', headersFor());
  write(
    'sitemap.xml',
    sitemap([...PAGES.filter(page => page.indexable !== false).map(page => page.pathname), ...P.pagePaths(works)])
  );
  write('spec/cheer.schema.json', read('spec/cheer.schema.json'));
  for (const file of [USER_SCRIPT, 'favicon.svg']) write(file, read('site/' + file));
  return { entries: entries.length, mixes: mixRecords.length, ...(skipped.length ? { skipped } : {}) }; // Report missing translations only if any.
}
if (require.main === module) {
  const args = process.argv.slice(2),
    rootFlag = args.indexOf('--root'),
    root = path.resolve(rootFlag >= 0 ? args[rootFlag + 1] : path.join(__dirname, '..'));
  const positional = args.filter((arg, i) => arg !== '--root' && args[i - 1] !== '--root'),
    output = path.resolve(positional[0] || path.join(root, '_site'));
  try {
    const { entries, mixes, skipped = [] } = buildSite(root, output);
    console.log(`网站已生成：${output}（${entries} 份应援，${mixes} 条艺人专属 MIX）。`);
    if (skipped.length) console.log(`以下页面缺少词条，这次仅生成词条齐全的语种：\n${skipped.join('\n')}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = {
  REPO,
  buildSite,
  siteAsset,
  tileHTML,
  VIEWER_CSP: E.VIEWER_CSP,
  bundleLib,
  PAGES,
  pageWords,
  authorsHTML,
  contentLang,
  escapeHTML,
  href,
  clock,
  layout,
  headersFor,
  alternateLinks,
  sitemap,
  EDITOR_CSP,
  EMBED_CSP,
  SITE_CSP,
  HOME_CSP,
  SUBMISSION_CSP,
  HEADERS,
  MAX_HEADER_RULES,
  MAX_HEADER_LINE,
  SITE_ORIGIN,
  USER_SCRIPT,
  ASSET_PATH,
  stamped,
};
