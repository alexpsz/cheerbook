'use strict';
// The read-only embed page: one page per cheer file at /embed/<artist>/<song>/<file>/ (and
// /<loc>/embed/… in every language the site is built in), which other sites may show in an iframe.
// It shows the song, the cheer timeline and a silent clock that plays it, and nothing else: no
// submission, no editing, no video, no request to another site, no storage. Its words come from the
// `embed` catalog (i18n/<locale>/embed.json); everything a contributor wrote is escaped.
//
// Only these pages may be framed by other sites: _headers gives /embed/* (and /<loc>/embed/*) its own
// policy, VIEWER_CSP, whose `frame-ancestors *` is the one place the site lets anyone frame it. Every
// other page keeps `frame-ancestors 'none'`. Like every page it has one address for all four
// languages and loads /locale.js, which shows the visitor's language in place; a framed page never moves
// itself to another address. In the snippet's sandbox the page cannot read its stored language choice, so
// there the browser's language decides.
const cheer = require('../lib/cheer');
const editor = require('../lib/editor');
const suggest = require('../lib/suggest');
const I = require('../lib/i18n');
const { editorSearch } = require('../lib/browse');
const { artistName } = require('../lib/groups');
const CL = require('../lib/contentlang');

const PREFIX = '/embed/';
const VIEWER_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors *";
// The snippet's iframe: sandboxed so the page can run its own script and open the site in a new tab, and
// do nothing else in the embedding page (no top navigation, no forms, no storage of its own origin).
const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
// Literal keys, so the catalog check (tools/i18n.js usedKeys) sees every word this page uses.
const KIND_KEYS = { mix: 'embed.kind.mix', call: 'embed.kind.call', part: 'embed.kind.part', note: 'embed.kind.note' };
const PERMISSION_KEYS = { original: 'embed.permission.original', 'open-license': 'embed.permission.open-license', consented: 'embed.permission.consented' };
const { licenseName } = require('../lib/paths');

const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const BIDI_CONTROLS = /[\u{061C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
const plain = value => String(value).replace(BIDI_CONTROLS, '');
const userText = value => `<bdi>${escapeHTML(plain(value))}</bdi>`;
// The song's title and artist and the authors' names, which the file's `language` does not speak for: tagged with
// their script's language (lib/contentlang.js textLang).
const scriptText = value => {
  const text = plain(value), lang = CL.textLang(text);
  return `<bdi${lang ? ` lang="${lang}"` : ''}>${escapeHTML(text)}</bdi>`;
};
const encodePath = pathname => pathname.split('/').map(encodeURIComponent).join('/');
// Whole seconds, rounded down, as the page's clock shows them while it plays (site/viewer.js), so a row
// marked 0:10 shows 0:10 when chosen and a 201.5 s song ends at 3:21 / 3:21.
const clock = seconds => {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
const round = value => Math.round(value * 1000) / 1000;
// The artist as every page shows it (lib/groups.js artistName: "nearly-equal-joy" is ≒JOY); the file is not changed.
const shownArtist = song => plain(artistName(song.artist));

/** The Chinese address of a cheer file's embed page: cheers/A/S/F.cheer.json → /embed/A/S/F/ (not encoded). */
function embedPath(file) {
  const parts = file.split('/');
  if (parts.length !== 4 || parts[0] !== 'cheers' || !parts[3].endsWith('.cheer.json')) throw new Error(`not a cheer file path: ${file}`);
  return PREFIX + [parts[1], parts[2], parts[3].slice(0, -'.cheer.json'.length)].join('/') + '/';
}
/** The file an embed page is written to, relative to the site root, in `locale`. */
const embedFile = (file, locale) => I.localePath(locale, embedPath(file)).slice(1) + 'index.html';
/** The address of an embed page in `locale`, encoded, as a link or an iframe's src (with `origin`). */
const embedHref = (file, locale, origin = '') => origin + encodePath(I.localePath(locale, embedPath(file)));

/** The iframe an author copies into their own page. */
function snippet({ t }, entry, src) {
  const title = t('embed.code.frameTitle', { title: plain(entry.song.title), artist: shownArtist(entry.song) });
  return `<iframe src="${escapeHTML(src)}" title="${escapeHTML(title)}" width="100%" height="520" style="border:0;max-width:720px" loading="lazy" sandbox="${SANDBOX}"></iframe>`;
}

/**
 * What the countdown calls an event (spec/README.md §4.3, the rule of lib/editor.js eventTitle) in the page's
 * language: the sing-along word and the kind labels ("Call：", "提示：") come from the `embed` catalog, never
 * the editor's Chinese; names and texts are the file's own.
 */
function cueTitle(t, event, chart, library) {
  if (event.echo === true) return t('embed.kind.echo');
  if (typeof event.name === 'string' && cheer.trimmed(event.name)) return cheer.trimmed(event.name);
  const entry = suggest.mixEntry(library, event.mixRef) ?? suggest.libraryEntries(library).find(item => item.text === event.text);
  if (entry) return entry.name;
  const label = Object.hasOwn(KIND_KEYS, event.kind) ? t(KIND_KEYS[event.kind]) : event.kind;
  const text = typeof event.text === 'string' ? editor.fillSlots(event.text, event.members, chart.members) : '';
  if (event.kind === 'mix') {
    const words = cheer.words(text);
    return words.length ? words.slice(0, 2).join('') + (words.length > 2 ? '\u2026' : '') : label;
  }
  if (event.kind === 'call' || event.kind === 'note') {
    const chars = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(part => part.segment);
    const short = chars.length > 8 ? chars.slice(0, 8).join('') + '\u2026' : text;
    return short ? t('embed.cueTitle', { label, text: short }) : label;
  }
  return label;
}

function eventRow({ t }, event, chart, library) {
  const offset = chart.offset || 0;
  const start = round(Math.max(0, event.start - offset));
  const end = round(Math.max(start, event.end - offset));
  // A negative offset can put a row past the song's end (spec/README.md §3.1): it is still listed, but the
  // clock never reaches it, so it cannot be jumped to and is never announced as next.
  const reachable = start < chart.song.duration;
  // What the countdown calls it (spec/README.md §4.3); the row shows the full text.
  const title = cueTitle(t, event, chart, library);
  const label = event.echo === true ? t('embed.kind.echo') : Object.hasOwn(KIND_KEYS, event.kind) ? t(KIND_KEYS[event.kind]) : event.kind;
  const roster = new Map(chart.members.map(member => [member.id, member]));
  const who = (event.members || []).filter(id => roster.has(id)).map(id => {
    const member = roster.get(id);
    return `<span class="viewer-member"><span class="viewer-dot" data-color="${escapeHTML(member.color)}" aria-hidden="true"></span><span translate="no">${userText(member.name)}</span></span>`;
  }).join('');
  const text = typeof event.text === 'string' && event.echo !== true ? editor.fillSlots(event.text, event.members, chart.members) : '';
  const name = typeof event.name === 'string' && cheer.trimmed(event.name) ? cheer.trimmed(event.name) : '';
  // The cheer's words, name and title in the file's own language when it names one, else in the one their script
  // tells (lib/contentlang.js textLang); untagged, they read in the page's. site/viewer.js gives the line it shows
  // above the list the same.
  const lang = (value, attribute = 'lang') => { const tag = CL.textLang(value, chart.language); return tag ? ` ${attribute}="${escapeHTML(tag)}"` : ''; };
  return `<li class="viewer-event" data-kind="${escapeHTML(event.kind)}" data-start="${start}" data-end="${end}" data-title="${escapeHTML(plain(title))}"${lang(plain(title), 'data-title-lang')}${reachable ? '' : ' data-unreachable'}>
<button type="button" class="viewer-at" aria-label="${escapeHTML(t('embed.jump', { time: clock(start) }))}"${reachable ? '' : ' disabled'}>${clock(start)}</button><span class="badge viewer-kind" data-kind="${escapeHTML(event.kind)}">${escapeHTML(label)}</span>${name ? `<span class="viewer-name" translate="no"${lang(name)}>${userText(name)}</span>` : ''}
${text ? `<span class="viewer-text" translate="no"${lang(text)}>${userText(text)}</span>` : ''}${who ? `<span class="viewer-who">${who}</span>` : ''}
</li>`;
}

/**
 * The embed page of one published cheer file. `site` is the build's { t, locale } for this language,
 * `entry` its index record, `bytes` the file, `origin` the site's address (for the snippet), `library` the
 * parsed MIX library (names of library MIX in the countdown; may be null).
 */
function embedPage(site, entry, bytes, origin, library = null) {
  const { t, locale } = site;
  const result = cheer.parse(bytes);
  if (!result.valid) throw new Error(`${entry.path} cannot be read for its embed page`);
  const { chart } = result;
  const song = chart.song;
  const separator = t('embed.listSeparator');
  const authors = entry.authors.map(scriptText).join(separator);
  const permission = Object.hasOwn(PERMISSION_KEYS, entry.permission) ? t(PERMISSION_KEYS[entry.permission]) : entry.permission;
  const license = entry.license ? licenseName(entry.license) : t('embed.license.consented');
  const open = encodePath(I.localePath(locale, '/editor/')) + editorSearch(entry.path);
  const download = '/' + encodePath(entry.path);
  const src = embedHref(entry.path, locale, origin);
  const rows = chart.events.map(event => eventRow(site, event, chart, library)).join('\n');
  const duration = round(song.duration);
  return `<!doctype html>
<html lang="${escapeHTML(locale)}">
<head>
<meta charset="utf-8">
<script src="/locale.js"></script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${escapeHTML(t('embed.title', { title: plain(song.title), artist: shownArtist(song) }))}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/components.css">
<link rel="stylesheet" href="/viewer.css">
<script defer src="/locale-ready.js"></script>
<script src="/viewer.js" defer></script>
</head>
<body class="viewer">
<main class="viewer-main" data-duration="${duration}">
<header class="viewer-head">
<h1 translate="no">${scriptText(song.title)}</h1>
<p class="viewer-byline"><span translate="no">${scriptText(shownArtist(song))}</span> · ${escapeHTML(t('embed.by'))}<span translate="no">${authors}</span></p>
</header>
<div class="viewer-player" data-player hidden>
<button type="button" class="button primary viewer-play" data-play data-play-label="${escapeHTML(t('embed.play'))}" data-pause-label="${escapeHTML(t('embed.pause'))}">${escapeHTML(t('embed.play'))}</button>
<input type="range" class="viewer-seek" data-seek min="0" max="${duration}" step="0.1" value="0" aria-label="${escapeHTML(t('embed.seek'))}">
<span class="viewer-clock"><span data-clock>0:00</span> / ${clock(duration)}</span>
</div>
<p class="viewer-cue" data-cue aria-hidden="true" hidden><span class="viewer-cue-label" data-cue-label data-now-label="${escapeHTML(t('embed.now'))}" data-next-label="${escapeHTML(t('embed.next'))}"></span><span class="viewer-cue-text" data-cue-text translate="no"></span></p>
<p class="viewer-note">${escapeHTML(t('embed.silent'))}</p>
<section class="viewer-timeline" aria-labelledby="viewer-events-title">
<h2 id="viewer-events-title" class="visually-hidden">${escapeHTML(t('embed.events'))}</h2>
${rows ? `<ol class="viewer-events" data-events>\n${rows}\n</ol>` : `<p class="viewer-empty">${escapeHTML(t('embed.empty'))}</p>`}
</section>
<footer class="viewer-foot">
<p class="viewer-facts"><span>${escapeHTML(permission)}</span> · <span>${escapeHTML(license)}</span> · <span>${escapeHTML(t('embed.brand'))}</span></p>
<p class="viewer-actions"><a href="${escapeHTML(open)}" target="_blank" rel="noopener">${escapeHTML(t('embed.open'))}</a><a href="${escapeHTML(download)}" download data-download>${escapeHTML(t('embed.download'))}</a></p>
<details class="viewer-share" data-share>
<summary>${escapeHTML(t('embed.code.title'))}</summary>
<p>${escapeHTML(t('embed.code.hint'))}</p>
<label class="visually-hidden" for="viewer-code">${escapeHTML(t('embed.code.label'))}</label>
<textarea class="field viewer-code" id="viewer-code" rows="4" readonly spellcheck="false" translate="no">${escapeHTML(snippet(site, entry, src))}</textarea>
<p class="viewer-copy"><button type="button" class="button" data-copy data-copied-label="${escapeHTML(t('embed.code.copied'))}" hidden>${escapeHTML(t('embed.code.copy'))}</button><span data-copy-status role="status"></span></p>
</details>
</footer>
</main>
</body>
</html>
`;
}

module.exports = { cueTitle, PREFIX, VIEWER_CSP, SANDBOX, embedPath, embedFile, embedHref, embedPage, snippet };
