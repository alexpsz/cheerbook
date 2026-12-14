'use strict'; // Only silent read-only timelines may be embedded. They need neither storage nor external requests.
const cheer = require('../lib/cheer'),
  editor = require('../lib/editor'),
  I = require('../lib/i18n');
const { editorSearch, encodePath, href } = require('../lib/browse'),
  { artistName } = require('../lib/groups'),
  CL = require('../lib/contentlang');
const PREFIX = '/embed/';
const VIEWER_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors *";
const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox'; // Allow playback and new tabs. Keep other sandbox restrictions.
const PERMISSION_KEYS = {
  original: 'site.permission.original',
  'open-license': 'site.permission.openLicense',
  consented: 'embed.permission.consented',
};
const { licenseName } = require('../lib/paths');
const { escapeHTML, plain, userText: scriptText, barePage } = require('./html'); // Use each author's script for type, regardless of song language.
const userText = value => `<bdi>${escapeHTML(plain(value))}</bdi>`;
const { clock } = require('../lib/suggest'); // Truncate to seconds even at fractional track ends.
const round = value => Math.round(value * 1000) / 1000;
const shownArtist = song => plain(artistName(song.artist)); // Show artistName as on the site (nearly-equal-joy → ≒JOY). Leave the file unchanged.
/** The address of a cheer file's embed page: cheers/A/S/F.cheer.json → /embed/A/S/F/ (not encoded). */ function embedPath(
  file
) {
  const parts = file.split('/');
  if (parts.length !== 4 || parts[0] !== 'cheers' || !parts[3].endsWith('.cheer.json'))
    throw new Error(`not a cheer file path: ${file}`);
  return PREFIX + [parts[1], parts[2], parts[3].slice(0, -'.cheer.json'.length)].join('/') + '/';
}
/** The file an embed page is written to, relative to the site root, in `locale`. */
const embedFile = (file, locale) => I.localePath(locale, embedPath(file)).slice(1) + 'index.html';
/** The address of an embed page in `locale`, encoded, as a link or an iframe's src (with `origin`). */
const embedHref = (file, locale, origin = '') => origin + encodePath(I.localePath(locale, embedPath(file)));
/** The iframe an author copies into their own page. */ function snippet({ t }, entry, src) {
  const title = t('embed.code.frameTitle', { title: plain(entry.song.title), artist: shownArtist(entry.song) });
  return `<iframe src="${escapeHTML(src)}" title="${escapeHTML(title)}" width="100%" height="520" style="border:0;max-width:720px" loading="lazy" sandbox="${SANDBOX}"></iframe>`;
}
const cueWords = t => ({
  echo: () => t(editor.eventLabelKey('echo')),
  label: kind => editor.eventLabel(kind, t),
  titled: (label, text) => t('embed.cueTitle', { label, text }),
});
const cueTitle = (t, event, chart, library) => editor.eventTitle(event, chart, library, cueWords(t));
function eventRow({ t }, event, chart, library, roster, words) {
  const offset = chart.offset || 0,
    start = round(Math.max(0, event.start - offset)),
    end = round(Math.max(start, event.end - offset));
  const reachable = start < chart.song.duration; // A negative offset can leave a visible row beyond the clock's reach (spec §3.1).
  // What the countdown calls it (spec/README.md §4.3); the row shows the full text.
  const title = editor.eventTitle(event, chart, library, words),
    label = event.echo === true ? words.echo() : words.label(event.kind);
  const who = (event.members || [])
    .filter(id => roster.has(id))
    .map(id => {
      const member = roster.get(id);
      return `<span class="viewer-member"><span class="viewer-dot" data-color="${escapeHTML(member.color)}" aria-hidden="true"></span><span translate="no">${userText(member.name)}</span></span>`;
    })
    .join('');
  const text =
    typeof event.text === 'string' && event.echo !== true
      ? editor.fillSlots(event.text, event.members, chart.members)
      : '';
  const name = typeof event.name === 'string' && cheer.trimmed(event.name) ? cheer.trimmed(event.name) : '';
  // Match site/viewer.js. Prefer the file language, then infer it from the text.
  const lang = (value, attribute = 'lang') => {
    const tag = CL.textLang(value, chart.language);
    return tag ? ` ${attribute}="${escapeHTML(tag)}"` : '';
  };
  return `<li class="viewer-event" data-kind="${escapeHTML(event.kind)}" data-start="${start}" data-end="${end}" data-title="${escapeHTML(plain(title))}"${lang(plain(title), 'data-title-lang')}${reachable ? '' : ' data-unreachable'}>
<button type="button" class="viewer-at" aria-label="${escapeHTML(t('embed.jump', { time: clock(start) }))}"${reachable ? '' : ' disabled'}>${clock(start)}</button><span class="badge viewer-kind" data-kind="${escapeHTML(event.kind)}">${escapeHTML(label)}</span>${name ? `<span class="viewer-name" translate="no"${lang(name)}>${userText(name)}</span>` : ''}
${text ? `<span class="viewer-text" translate="no"${lang(text)}>${userText(text)}</span>` : ''}${who ? `<span class="viewer-who">${who}</span>` : ''}
</li>`;
}
/** Render one published file in the current language. Library names in the countdown are optional. */
function embedPage(site, entry, bytes, origin, library = null) {
  const result = cheer.parse(bytes);
  if (!result.valid) throw new Error(`${entry.path} cannot be read for its embed page`);
  return embedChart(site, entry, result.chart, origin, library);
}
function embedChart(site, entry, chart, origin, library) {
  const { t, locale } = site,
    song = chart.song,
    separator = t('common.list.separator'),
    authors = entry.authors.map(scriptText).join(separator);
  const permission = Object.hasOwn(PERMISSION_KEYS, entry.permission)
    ? t(PERMISSION_KEYS[entry.permission])
    : entry.permission;
  const license = entry.license ? licenseName(entry.license) : t('embed.license.consented');
  const open = encodePath(I.localePath(locale, '/editor/')) + editorSearch(entry.path),
    download = href(entry.path);
  const src = embedHref(entry.path, locale, origin),
    roster = new Map(chart.members.map(member => [member.id, member])),
    words = cueWords(t);
  const rows = chart.events.map(event => eventRow(site, event, chart, library, roster, words)).join('\n'),
    duration = round(song.duration);
  return barePage({
    locale,
    styles: ['/viewer.css'],
    scripts: ['/viewer.js'],
    bodyClass: 'viewer',
    head: `<title>${escapeHTML(t('embed.title', { title: plain(song.title), artist: shownArtist(song) }))}</title>\n<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n`,
    body: `<main class="viewer-main" data-duration="${duration}">
<header class="viewer-head">
<h1 translate="no">${scriptText(song.title)}</h1>
<p class="viewer-byline"><span translate="no">${scriptText(shownArtist(song))}</span> · ${escapeHTML(t('embed.by'))}<span translate="no">${authors}</span></p>
</header>
<div class="viewer-player" data-player hidden>
<button type="button" class="button primary viewer-play" data-play data-play-label="${escapeHTML(t('editor.transport.play'))}" data-pause-label="${escapeHTML(t('editor.transport.pause'))}">${escapeHTML(t('editor.transport.play'))}</button>
<input type="range" class="viewer-seek" data-seek min="0" max="${duration}" step="0.1" value="0" aria-label="${escapeHTML(t('editor.transport.seek'))}">
<span class="viewer-clock"><span data-clock>0:00</span> / ${clock(duration)}</span>
</div>
<p class="viewer-cue" data-cue aria-hidden="true" hidden><span class="viewer-cue-label" data-cue-label data-now-label="${escapeHTML(t('embed.now'))}" data-next-label="${escapeHTML(t('embed.next'))}"></span><span class="viewer-cue-text" data-cue-text translate="no"></span></p>
<p class="viewer-note">${escapeHTML(t('embed.silent'))}</p>
<section class="viewer-timeline" aria-labelledby="viewer-events-title">
<h2 id="viewer-events-title" class="visually-hidden">${escapeHTML(t('embed.events'))}</h2>
${rows ? `<ol class="viewer-events" data-events>\n${rows}\n</ol>` : `<p class="viewer-empty">${escapeHTML(t('embed.empty'))}</p>`}
</section>
<footer class="viewer-foot">
<p class="viewer-facts"><span>${escapeHTML(permission)}</span> · <span>${escapeHTML(license)}</span> · <span>${escapeHTML(t('common.brand'))}</span></p>
<p class="viewer-actions"><a href="${escapeHTML(open)}" target="_blank" rel="noopener">${escapeHTML(t('embed.open'))}</a><a href="${escapeHTML(download)}" download data-download>${escapeHTML(t('embed.download'))}</a></p>
<details class="viewer-share" data-share>
<summary>${escapeHTML(t('embed.code.title'))}</summary>
<p>${escapeHTML(t('embed.code.hint'))}</p>
<label class="visually-hidden" for="viewer-code">${escapeHTML(t('embed.code.label'))}</label>
<textarea class="field viewer-code" id="viewer-code" rows="4" readonly spellcheck="false" translate="no">${escapeHTML(snippet(site, entry, src))}</textarea>
<p class="viewer-copy"><button type="button" class="button" data-copy data-copied-label="${escapeHTML(t('embed.code.copied'))}" hidden>${escapeHTML(t('embed.code.copy'))}</button><span data-copy-status role="status"></span></p>
</details>
</footer>
</main>`,
  });
}
module.exports = {
  cueTitle,
  PREFIX,
  VIEWER_CSP,
  SANDBOX,
  embedPath,
  embedFile,
  embedHref,
  embedPage,
  embedChart,
  snippet,
};
