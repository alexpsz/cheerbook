'use strict'; // Meta refresh avoids inline scripts and redirect quotas. Keep a titled link for clients without redirects.
const I = require('../lib/i18n'),
  P = require('./build-pages');
const { shareId } = require('../lib/library'),
  { originalSearch } = require('../lib/browse'),
  { artistName } = require('../lib/groups');
const { escapeHTML, plain, nameHTML: userText, barePage } = require('./html'); // Tag by script and disable translation (lib/contentlang.js).
const PREFIX = '/s/';
/** The address of a cheer file's share page: cheers/A/S/F.cheer.json → /s/0123abcd/. */ const sharePath = file =>
  PREFIX + shareId(file) + '/';
/** The file a share page is written to, relative to the site root. */ const shareFile = file =>
  sharePath(file).slice(1) + 'index.html';
/** Abort on a collision so a shared link can never lead to the wrong file. */ function shareIds(entries) {
  const taken = new Map(),
    ids = new Map();
  for (const entry of entries) {
    const id = shareId(entry.path);
    if (taken.has(id) && taken.get(id) !== entry.path)
      throw new Error(
        `两份应援的短链接编号相同（/s/${id}/）：${JSON.stringify(taken.get(id))} 与 ${JSON.stringify(entry.path)}。请给其中一份换个文件名。`
      );
    taken.set(id, entry.path);
    ids.set(entry.path, id);
  }
  return ids;
}
/** Render the share page, with a song page link when available. */ function sharePage(
  site,
  entry,
  { origin, songPath = null }
) {
  const { t, locale } = site,
    pathname = sharePath(entry.path),
    target = I.localePath(locale, '/editor/') + originalSearch(entry.path);
  const title = `${plain(entry.song.title)} · ${plain(artistName(entry.song.artist))}`;
  const description = t('pages.share.description'),
    canonical = origin + I.localePath(locale, songPath || pathname);
  return barePage({
    locale,
    head: `<meta http-equiv="refresh" content="0; url=${escapeHTML(target)}">
<title>${escapeHTML(title)}</title>
<meta name="description" content="${escapeHTML(description)}">
<link rel="canonical" href="${escapeHTML(canonical)}">
${P.socialTags({ t, locale, origin, pathname, title, description, escapeHTML })}<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n`,
    body: `<main id="main"><div class="wrap">
<h1>${userText(entry.song.title)}</h1>
<p class="byline">${userText(artistName(entry.song.artist))}</p>
<p class="actions"><a class="button primary" href="${escapeHTML(target)}">${escapeHTML(t('pages.share.open'))}</a></p>
</div></main>`,
  });
}
module.exports = { PREFIX, sharePath, shareFile, shareIds, sharePage };
