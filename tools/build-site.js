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
const E = require('./embed-page');
const CL = require('../lib/contentlang');

const REPO = 'https://github.com/alexpsz/cheerbook';
// The site's own address, for canonical links, hreflang and the sitemap (lib/handoff.js and worker/index.js name the same).
const SITE_ORIGIN = 'https://cheerbook.kozueginko.com';
const LIVEGLOW = 'https://github.com/alexpsz/liveglow';
const MARKER = '.cheerbook-site';
const PERMISSIONS = { original: '个人版本', 'open-license': '开放许可', consented: '作者同意转载' };
const LICENSE_NAMES = { 'CC0-1.0': 'CC0', 'CC-BY-4.0': 'CC BY 4.0', 'CC-BY-SA-4.0': 'CC BY-SA 4.0' };

const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Text contributors wrote: bidirectional controls removed (they could make one name look like
// another), escaped, and isolated with <bdi> so it cannot reorder the text around it.
const BIDI_CONTROLS = /[\u{061C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
const userText = value => `<bdi>${escapeHTML(String(value).replace(BIDI_CONTROLS, ''))}</bdi>`;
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
// - `locale` sets <html lang> and the language of every link to another page (lib/i18n.js localePath).
// - `pathname` (the page's Chinese address) gives its canonical link, and hreflang when the site has
//   several languages; `indexable: false` (404) gives neither, and /locale.js never moves it.
// - `bundle`: the page's words for its scripts, /i18n/<bundle>.<locale>.js, run before them.
// - `head`: more links before the stylesheets. `blocking`: classic scripts that must run before anything
//   is drawn, first in <head>, ahead of the stylesheets; /locale.js is always the first.
function layout({ t, locale = I.SOURCE_LOCALE, locales = [locale], pathname = null, indexable = true, bundle = null, title, description, current, body, scripts = [{ src: '/app.js' }], styles = [], wide = false, viewportFit = false, page = '', footerNote = '', head = '', blocking = [] }) {
  const to = target => I.localePath(locale, target);
  const listed = indexable && pathname !== null;
  blocking = [{ src: '/locale.js', data: { locale, locales: (listed ? locales : [locale]).join(' ') } }, ...blocking];
  head = (listed ? alternateLinks(pathname, locale, locales) : '') + head;
  if (bundle && scripts.length) scripts = [{ src: `/i18n/${bundle}.${locale}.js` }, ...scripts];
  const nav = [[to('/'), t('common.nav.browse'), 'home'], [to('/editor/'), t('common.nav.make'), 'editor'], [to('/mix/'), t('common.nav.mix'), 'mix'], [REPO + '/blob/main/CONTRIBUTING.md', t('common.nav.contribute'), ''], [REPO, t('common.nav.github'), '']];
  const sheets = ['/components.css', ...(current === 'home' ? ['/home.css'] : styles)];
  const footerLinks = [[to('/privacy/'), t('common.footer.privacy')], [REPO + '/blob/main/docs/takedown.md', t('common.footer.takedown')], [REPO, t('common.footer.source')], [LIVEGLOW, t('common.footer.liveglow')]]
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
const VIDEO_TERMS = `<a href="https://www.youtube.com/t/terms" rel="noreferrer">YouTube 服务条款</a>`;
/** The first character a reader sees in a title, for the placeholder where a cover would be. */
function firstGlyph(text) {
  const value = plainUserText(text).trim();
  for (const { segment } of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(value)) return segment;
  return '♪';
}
function licenseLabel(entry) {
  if (entry.license) return LICENSE_NAMES[entry.license] || entry.license;
  return '按原作者同意的条件（见投稿说明）';
}

// Native disclosures expose their expanded state and keyboard behaviour without page script.
function mixSources(label, links, date = '') {
  if (!links.length) return '';
  const items = links.map(link => `<li>${link}</li>`).join('');
  return `<details class="sources"><summary>${label}</summary><ul>${items}</ul>${date ? `<p>（${escapeHTML(date)} 读取）</p>` : ''}</details>`;
}

function referenceLinks(items, collapsible = false) {
  if (!Array.isArray(items)) return '';
  const links = [];
  for (const reference of items) {
    if (reference.url) {
      const label = reference.title || reference.url;
      links.push(`<a href="${escapeHTML(reference.url)}" rel="noreferrer">${userText(label)}</a>`);
    } else if (reference.title) links.push(userText(reference.title));
  }
  if (collapsible) return mixSources('参考资料', links);
  return links.length ? `<span class="meta">参考资料：${links.join('、')}</span>` : '';
}

// One card per cheer file, in path order (artist folder, then song folder, then file), so no-video cheers
// stay where they always were. A card with videos plays one with a click (site/browse.js); without the
// script it is a plain link to the editor, which then asks before loading a video.
function tileHTML(entry, t, locale = I.SOURCE_LOCALE) {
  const videos = entry.videos || [];
  const title = plainUserText(entry.song.title);
  const plain = `/editor/?cheer=${encodeURIComponent(href(entry.path))}`;
  const search = plainUserText([entry.song.artist, entry.song.title, ...entry.authors].join(' '));
  const first = videos[0];
  const labels = B.videoLabels(videos);
  // Keep the same printed sleeve across searches and builds; separate editions may have different tints.
  const edition = crypto.createHash('sha256').update(title + '\0' + entry.path).digest().readUInt32BE(0);
  const palette = edition % 2 ? 'blue' : 'rose';
  const coverLabel = first ? `${title}，播放 ${labels[0]}` : `${title}，打开应援（无视频）`;
  const cover = `<a class="cover" href="${plain}"${first ? ' data-video="0"' : ''} aria-label="${escapeHTML(coverLabel)}">
<span class="poster" data-palette="${palette}" aria-hidden="true"><span class="initial">${escapeHTML(firstGlyph(title))}</span></span>
<span class="chip badge${first ? ' play' : ''}"${first ? ' data-chip' : ''}>${first ? escapeHTML(labels[0]) : '无视频'}</span></a>`;
  // With one video the list starts hidden: the page shows it when the cover plays the listener's own choice.
  const others = videos.length
    ? `<p class="also"${videos.length === 1 ? ' hidden' : ''}>其他视频：${videos.map((video, i) => `<a href="${plain}" data-video="${i}" aria-label="${escapeHTML(`${title}，播放 ${labels[i]}`)}"${i === 0 ? ' hidden' : ''}>${escapeHTML(labels[i])}</a>`).join('<span class="sep">、</span>')}</p>`
    : '';
  // Each fact stays on one line ("CC BY 4.0" never breaks); the line breaks between them.
  const facts = [PERMISSIONS[entry.permission] || entry.permission, clock(entry.song.duration), `${entry.events} 处标记`, licenseLabel(entry)]
    .map(fact => `<span class="fact">${escapeHTML(fact)}</span>`).join(' · ');
  const language = CL.languageGroup(entry.language);
  return `<li class="tile" data-search="${escapeHTML(search)}"${language ? ` data-lang="${escapeHTML(language)}"` : ''} ${videos.length ? ` data-key="${escapeHTML(B.recordKey(entry.path, entry.song) ?? '')}"` : ''}${videos.length ? ` data-videos="${escapeHTML(JSON.stringify(videos))}"` : ''}>
${cover}
<div class="tile-body">
<div class="tile-heading"><h3>${userText(entry.song.title)}</h3>
<p class="byline">${userText(entry.song.artist)} · ${userText(entry.authors.join('、'))}</p></div>
<p class="meta">${facts}</p>
<details class="more"><summary aria-label="${escapeHTML(`${title}，更多`)}" title="更多"><span class="visually-hidden">更多</span></summary>
${others}
${entry.note ? `<p class="meta">说明：${userText(entry.note)}</p>` : ''}${videos.length ? '<p class="meta">视频由投稿者提供，未经核对。</p>' : ''}${referenceLinks(entry.references)}
<p class="actions">${videos.length ? `<a href="${plain}">只看应援</a>` : ''}<a href="liveglow://cheer/import?path=${encodeURIComponent(entry.path).replace(/'/g, '%27')}">在映场中打开</a><a href="${href(entry.path)}" download>下载</a><a href="${escapeHTML(E.embedHref(entry.path, locale))}">${escapeHTML(t('embed.share'))}</a><a href="${REPO}/blob/main/${entry.path.split('/').map(encodeURIComponent).join('/')}">GitHub</a></p>
</details>
</div>
</li>`;
}

// The content-language filter, drawn only when some file names its language (lib/contentlang.js);
// files without one are listed under "unlabeled", never guessed. /langfilter.js shows and runs it.
function languageFilter({ t, locale }, entries) {
  const { total, unlabeled, groups } = CL.languageGroups(entries);
  if (!groups.length) return '';
  const options = [`<option value="${CL.ALL}">${escapeHTML(t('site.filter.all', { count: total }))}</option>`,
    ...groups.map(({ code, count }) => `<option value="${escapeHTML(code)}">${escapeHTML(t('site.filter.option', { language: CL.languageName(code, locale), count }))}</option>`),
    ...(unlabeled ? [`<option value="">${escapeHTML(t('site.filter.unlabeled', { count: unlabeled }))}</option>`] : [])];
  return `<div class="language-filter" hidden><label for="language-filter">${escapeHTML(t('site.filter.label'))}</label><select class="field" id="language-filter">${options.join('')}</select></div>`;
}

function homePage(site, entries, library, mixRecords) {
  const { t } = site;
  const songCount = new Set(entries.map(entry => entry.path.split('/').slice(1, 3).join('/').toLowerCase())).size;
  const listed = [...entries].sort((a, b) => byCodePoint(a.path, b.path));
  const withVideos = listed.some(entry => entry.videos && entry.videos.length);
  const browse = entries.length === 0
    ? `<div class="group empty"><p>还没有投稿。第一份应援可以由你来做。</p><p><a href="${REPO}/blob/main/CONTRIBUTING.md">阅读投稿指南</a></p></div>`
    : `<div class="browse-bar"><div class="filter" hidden><label for="filter">搜索</label><input class="field" id="filter" type="search" placeholder="艺人、歌名或作者" autocomplete="off" data-unit="份应援"><span id="filter-status" role="status" aria-live="polite"></span></div>
${languageFilter(site, entries)}
${withVideos ? `<button type="button" class="switch" id="covers" role="switch" aria-checked="${B.coversOn(null)}" hidden><span class="knob" aria-hidden="true"></span>视频封面</button>` : ''}</div>
<ul class="tiles">
${listed.map(entry => tileHTML(entry, t, site.locale)).join('\n')}
</ul>
${withVideos ? `<dialog class="dialog" id="covers-dialog" aria-labelledby="covers-dialog-title" aria-describedby="covers-dialog-text">
<h2 id="covers-dialog-title">显示视频封面？</h2>
<p id="covers-dialog-text">封面将从 YouTube 加载，YouTube 能看到你的网络地址。</p>
<div class="dialog-actions"><button type="button" class="button" id="covers-cancel" autofocus>取消</button><button type="button" class="button primary" id="covers-confirm">显示封面</button></div>
</dialog>` : ''}`;
  const body = `<div class="hero">
<div class="hero-copy"><h1><span>偶像歌曲的应援本，</span><span>大家一起写。</span></h1>
<p>什么时候喊 MIX、喊 call，哪位成员在唱，什么时候举灯——CheerBook 把这些按秒记在 <code>.cheer.json</code> 文件里。社区通过 Pull Request 收录，大家都可以按各文件的许可下载使用。文件只有时间轴，不含歌词。</p>
</div>
<p class="cta"><a class="button primary" href="/editor/">在网页上制作应援</a><span class="meta">选一首本地歌曲边听边点，没有音频也能按歌词做；音频不会上传。</span></p>
</div>
<section class="catalog" aria-labelledby="browse"><div class="catalog-heading"><h2 id="browse">浏览应援</h2>
<ul class="stats" aria-label="收录情况">
<li><strong>${entries.length}</strong><span>份应援</span></li>
<li><strong>${songCount}</strong><span>首歌</span></li>
<li><strong>${library.entries.length}</strong><span>条通用 MIX</span></li>
<li><strong>${mixRecords.length}</strong><span>条艺人专属 MIX</span></li>
</ul></div>
${browse}
</section>
<section aria-labelledby="use"><h2 id="use">怎样使用</h2>
<div class="guide group">
<div class="group-row"><h3>在网页上</h3><ol class="steps"><li>打开<a href="/editor/">制作应援</a>，选择本地音频；没有音频就填上时长或在线查歌词。</li><li>加载歌词，按住成员按钮或数字键边听边点，或从通用 MIX 一点插入。</li><li>保存到本机，或直接投稿到 CheerBook。</li></ol></div>
<div class="group-row"><h3>在映场中</h3><ol class="steps"><li>点应援文件旁的“在映场中打开”，在支持社区应援的版本中预览并确认导入。</li><li>使用较早版本时，可以下载文件，在<a href="${LIVEGLOW}">映场</a>“正在播放”侧栏的“应援”标签点“导入…”。</li><li>播放到匹配的录音时，MIX 与 call 会跟着歌词出现。</li></ol></div>
<div class="group-row"><h3>投稿</h3><p>可以发布自己整理的应援版本，参考视频可选填。文件只收录应援内容，不含歌曲唱词。在<a href="/editor/">制作页</a>选择免账号投稿，送出后可凭链接查看进度。也可以按<a href="${REPO}/blob/main/CONTRIBUTING.md">投稿指南</a>自行在 GitHub 提交。</p></div>
<div class="group-row"><h3>MIX</h3><p><a href="/mix/">MIX 页</a>收录通用 MIX 与各位艺人的专属 MIX。你可以<a href="/editor/mix/?type=proposal">提议通用 MIX</a>，审核后并入内置库；也可以<a href="/editor/mix/?type=artist">投稿艺人专属 MIX</a>，制作这位艺人的歌时就能一点插入。</p></div>
<div class="group-row"><h3>给开发者</h3><p>格式说明见 <a href="${REPO}/blob/main/spec/README.md">spec/README.md</a>；机器可读的 <a href="/index.json">index.json</a>、<a href="/spec/cheer.schema.json">JSON Schema</a>、<a href="/spec/mix-library.json">MIX 库</a>与<a href="/mix/artists.json">艺人专属 MIX</a>都可以直接获取。</p></div>
</div>
</section>`;
  return layout({ ...site, pathname: '/', bundle: 'site', title: 'CheerBook 应援本 · 偶像歌曲应援时间轴', description: '偶像歌曲应援 / MIX 时间轴的社区库：支持免账号投稿、按许可下载，文件不含歌词。', current: 'home', body, page: 'home-page',
    footerNote: withVideos ? `<p class="meta browse-note">视频由投稿者提供，点封面直接加载。YouTube 视频适用${VIDEO_TERMS}，详见<a href="/privacy/">隐私说明</a>。</p>` : '',
    scripts: [{ src: '/app.js' }, ...(CL.languageGroups(entries).groups.length ? [{ src: '/langfilter.js' }] : []), { src: '/browse.js', module: true }] });
}

function artistMixSection(mixRecords) {
  if (!mixRecords.length) {
    return `<div class="group empty"><p>还没有艺人专属 MIX。某个组合自己的口号、某首歌固定的 call，都可以投稿。</p></div>`;
  }
  // Grouped by folder, which already folds case and spacing, as on the home page.
  const artists = new Map();
  for (const record of [...mixRecords].sort((a, b) => byCodePoint(a.path, b.path))) {
    const folder = record.path.split('/')[2].toLowerCase();
    const artist = artists.get(folder) || { name: record.artist, items: [] };
    artist.items.push(record);
    artists.set(folder, artist);
  }
  return `<div class="filter" hidden><label for="filter">搜索</label><input class="field" id="filter" type="search" placeholder="艺人、歌名、名称或作者" autocomplete="off" data-unit="条 MIX"><span id="filter-status" role="status" aria-live="polite"></span></div>
${[...artists.values()].map(artist => `<div class="artist" data-artist><h3>${userText(artist.name)}</h3><ul class="mix-grid">
${artist.items.map(record => {
    const search = plainUserText([record.artist, record.name, record.text, ...(record.songs || []), ...record.authors].join(' '));
    const file = record.path.split('/').map(encodeURIComponent).join('/');
    return `<li class="group mix-card" data-search="${escapeHTML(search)}"><header class="mix-head"><h4>${userText(record.name)}</h4><span class="badge">${record.kind === 'call' ? 'CALL' : 'MIX'}</span></header>
<p class="chant">${userText(record.text)}</p>
<p class="meta">${record.songs ? `只用于：${record.songs.map(userText).join('、')}` : '用于这位艺人的所有歌'} · ${userText(record.authors.join('、'))} · ${escapeHTML(PERMISSIONS[record.permission] || record.permission)} · ${escapeHTML(licenseLabel(record))}</p>
${referenceLinks(record.references, true)}
<p class="actions"><a href="/editor/mix/?mix=${encodeURIComponent(href(record.path))}">在网页中编辑</a><a href="${href(record.path)}" download>下载</a><a href="${REPO}/blob/main/${file}">GitHub</a></p></li>`;
  }).join('\n')}
</ul></div>`).join('\n')}`;
}

function mixPage(site, library, mixRecords) {
  const { t } = site;
  const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
  // Entry ids get a prefix so they can never clash with the page's own ids.
  // Name, kind and length on one line; the chant and its romaji; then the quieter facts.
  const items = library.entries.map(entry => `<article class="group mix-card" id="mix-${escapeHTML(entry.id)}">
<header class="mix-head"><h3 lang="ja">${escapeHTML(entry.name)}</h3><span class="badge">${entry.kind === 'call' ? 'CALL' : 'MIX'}</span><span class="bars">约 ${entry.bars[0] === entry.bars[1] ? entry.bars[0] : `${entry.bars[0]}–${entry.bars[1]}`} 小节</span></header>
<p class="chant" lang="ja">${escapeHTML(entry.text)}</p>
<p class="romaji" lang="ja-Latn">${escapeHTML(entry.romaji)}</p>
<dl class="facts">
${entry.positions.length ? `<dt>常见位置</dt><dd>${entry.positions.map(position => escapeHTML(POSITIONS[position] || position)).join('、')}</dd>` : ''}
${entry.note ? `<dt>说明</dt><dd>${escapeHTML(entry.note)}</dd>` : ''}
${entry.readingNote ? `<dt>读音</dt><dd>${escapeHTML(entry.readingNote)}</dd>` : ''}
</dl>
${mixSources('核对来源', entry.sources.map(code => `<a href="${escapeHTML(library.sources[code])}">${escapeHTML(host(library.sources[code]))}</a>`), entry.retrieved || library.retrieved)}
</article>`).join('\n');
  // Each kind keeps its own way in beside its own heading, so the page has no row of equal buttons.
  const body = `<div class="hero">
<h1>MIX</h1>
<p>偶像现场的 MIX 与 call。<code>{name}</code> 处填入成员名字。</p>
<nav class="jump" aria-label="跳到"><a href="#builtin">通用 MIX <span>${library.entries.length}</span></a><a href="#artists">艺人专属 MIX <span>${mixRecords.length}</span></a></nav>
</div>
<section aria-labelledby="builtin"><div class="section-head"><div><h2 id="builtin">通用 MIX</h2>
<p class="meta">在多个相互独立的公开来源中核对为通用的口号，按“${escapeHTML(library.credit)}”署名，以 CC0 公开，映场内置同一份库。提议一律人工审核。机器可读：<a href="/spec/mix-library.json">mix-library.json</a></p></div>
<a class="button" href="/editor/mix/?type=proposal">提议通用 MIX</a></div>
<div class="mix-grid">
${items}
</div>
</section>
<section aria-labelledby="artists"><div class="section-head"><div><h2 id="artists">艺人专属 MIX</h2>
<p class="meta">用于某个组合或某首歌，制作这位艺人的歌时编辑器会提供并推荐。可以投稿自己整理的版本，新增的通过检查后自动收录。机器可读：<a href="/mix/artists.json">artists.json</a></p></div>
<a class="button" href="/editor/mix/?type=artist">投稿艺人专属 MIX</a></div>
${artistMixSection(mixRecords)}
</section>`;
  return layout({ ...site, pathname: '/mix/', bundle: 'site', title: 'MIX · CheerBook 应援本', description: '偶像现场通用的 MIX 与 call（CC0），以及社区投稿的艺人专属 MIX：日文原文、罗马音、常见位置与来源。', current: 'mix', body, page: 'p-mix', styles: ['/mix-library.css'] });
}

function notFoundPage(site) {
  const { t } = site;
  const body = `<div class="hero"><h1>${escapeHTML(t('site.notFound.title'))}</h1><p>${escapeHTML(t('site.notFound.text'))}</p><p class="actions"><a class="button primary" href="/">${escapeHTML(t('site.notFound.home'))}</a><a class="button" href="/mix/">${escapeHTML(t('site.notFound.mix'))}</a></p></div>`;
  return layout({ ...site, pathname: '/404.html', indexable: false, bundle: 'site', title: `${t('site.notFound.title')} · ${t('common.brand')}`, description: t('site.notFound.description'), current: '', body, page: 'p-404', styles: ['/information.css'] });
}

// What the site keeps, and which other services it reaches and when. Loading a YouTube video
// uses YouTube API Services, whose terms ask for this page: that the site says so, links YouTube's
// terms and Google's privacy policy, and tells what it does with user information (nothing).
function privacyPage(site) {
  const body = `<div class="hero"><h1>隐私说明</h1><p>CheerBook 不设访问统计，不放广告，没有账号系统。下面写明网站保存什么，以及什么时候会连接别的服务。</p></div>
<section aria-labelledby="privacy-local"><h2 id="privacy-local">留在你浏览器里的</h2>
<ul>
<li>你选择的音频只在浏览器里播放和分析节拍，不会上传。</li>
<li>你加载的歌词只用来对时间和显示，不会上传，也不会写进应援文件。</li>
<li>草稿、显示设置，以及你贴过的视频链接和对时位置，保存在这个浏览器的本地存储里。想清掉，在浏览器里清除本站的数据即可。只有你点了“附带到这份应援”，视频的平台、编号和歌曲起点才会写进应援文件。</li>
<li>首页“视频封面”开关打开时，这个选择记在本地存储里；关掉即删除。在首页点带视频的卡片时，要加载哪支视频会在这个标签页的会话存储里留存片刻，制作页读到后立即删除。</li>
<li>从映场带到制作页的草稿放在网址的“#”之后，浏览器不会把这部分内容发送给本站服务器；页面读取后会立即从地址栏清除，但浏览器的浏览历史仍可能记下完整网址（开启历史同步时也会随之同步）。草稿过大时，映场会改为复制到剪贴板，由你手动粘贴进来，网页不会主动读取剪贴板。</li>
</ul></section>
<section aria-labelledby="privacy-third"><h2 id="privacy-third">会连接的其他服务</h2>
<p>和访问任何网站一样，被连接的一方能看到你的网络地址。下面每一项都只在你做了对应的操作之后才会连接。</p>
<ul>
<li><strong>LRCLIB</strong>（lrclib.net，公开的歌词库）：点“在线查找”时，发送歌名、艺人，以及已知的歌曲时长。免账号投稿时，服务端也会用歌曲信息向它查询，核对文件里没有歌词原文。</li>
<li><strong>Cloudflare Turnstile</strong>：打开“免账号投稿”时加载，用来确认不是自动程序；投稿接口按来源网络地址限流。</li>
<li><strong>YouTube</strong>：在制作页贴了 YouTube 链接并点“加载视频”之后，才会加载 YouTube 的播放器。这一功能通过 YouTube API 服务（YouTube IFrame Player API）实现：使用它即表示你同意受 <a href="https://www.youtube.com/t/terms">YouTube 服务条款</a>约束；YouTube 如何处理你的信息，见 <a href="http://www.google.com/policies/privacy">Google 隐私权政策</a>。CheerBook 只从播放器读取播放位置、时长和播放状态，用来让应援跟着视频走；不读取、不收集、不保存你的 YouTube 账号信息或观看记录，也不会把你的应援内容发给 YouTube。YouTube 的播放器可能在你的设备上存取 Cookie 或类似技术。</li>
<li><strong>哔哩哔哩</strong>：在制作页贴了 Bilibili 链接并点“加载视频”之后，才会加载哔哩哔哩的外链播放器。通常 CheerBook 读不到它的播放信息；如果你自行安装了本站的 Bilibili 自动跟随脚本，页面会通过该脚本在你的浏览器里读取播放器的进度、时长和播放状态，用来让应援跟着视频走，这些数据不离开你的浏览器。CheerBook 不向哔哩哔哩发送应援内容。</li>
<li><strong>视频封面</strong>（首页“浏览应援”）：默认关闭，首页不连接任何视频网站。你打开“视频封面”开关并确认后，页面才从 YouTube 的图片服务器（i.ytimg.com）加载带 YouTube 视频的应援的封面图；YouTube 能看到你的网络地址、浏览器信息和所请求的封面，但看不到你在本站的其他操作。Bilibili 视频不显示封面。这个选择只记在这个浏览器里；再点一次开关即可关闭，关闭后不再加载封面。</li>
</ul>
<p>打开一份附带视频的应援时也一样：页面只显示是哪个网站的什么视频，不为封面、标题或时长去连接视频网站；点“加载视频”之后才连接，点原站链接则在新页面打开那个网站。在首页点带视频的卡片，视同你点了那支视频的“加载视频”：进入制作页后直接连接那个视频网站。这只对你在本站首页的那次点击有效，不写进网址；别人发给你的链接、复制或刷新的网址，打开后仍要你点“加载视频”。</p>
<p>网站由 Cloudflare 托管，托管方会像任何网站的服务器一样处理访问请求。</p></section>
<section aria-labelledby="privacy-public"><h2 id="privacy-public">投稿后公开的</h2>
<p>投稿的应援文件、你填的昵称和自愿填写的公开联系方式，会出现在公开的文件和 GitHub 投稿记录里，可长期查看。你写进应援文件的视频（平台、视频编号与歌曲在视频里的起点）也是文件的一部分，同样公开。需要撤下时见<a href="${REPO}/blob/main/docs/takedown.md">下架请求</a>。</p></section>
<section aria-labelledby="privacy-contact"><h2 id="privacy-contact">有问题</h2>
<p>可以在 <a href="${REPO}/issues">GitHub</a> 上提出。</p></section>`;
  return layout({ ...site, pathname: '/privacy/', page: 'p-doc', styles: ['/information.css'], title: '隐私说明 · CheerBook 应援本', description: 'CheerBook 保存什么，什么时候会连接 LRCLIB、Cloudflare Turnstile、YouTube 与哔哩哔哩，以及首页的视频封面开关。', current: '', body, scripts: [] });
}

function editorPage(site, markup) {
  return layout({ ...site, pathname: '/editor/', bundle: 'editor',
    title: '制作应援 · CheerBook 应援本', current: 'editor', body: T.renderTemplate(markup, site.t), wide: true, viewportFit: true,
    description: '在浏览器里边听本地歌曲边打应援：歌词卷轴、应援棒打点、通用 MIX、节拍分析与智能推荐，即时检查格式；音频不会上传。',
    scripts: [{ src: '/editor/app.js', module: true }], styles: ['/editor/editor.css'],
  });
}

// The MIX form lives under /editor/ for the editor's policy: it reads this site's MIX library and
// the artist MIX being edited.
function mixFormPage(site, markup) {
  return layout({ ...site, pathname: '/editor/mix/', bundle: 'mix-form',
    title: '制作 MIX · CheerBook 应援本', current: 'mix', body: T.renderTemplate(markup, site.t), page: 'p-mixform',
    description: '提议一条通用 MIX，或投稿某位艺人的专属 MIX：填写口号、读音与小节数，即时检查，一键打开 GitHub 投稿。',
    scripts: [{ src: '/editor/mix.js', module: true }], styles: ['/editor/mix.css'],
  });
}

/** The site's own scripts and styles, wherever a page or a script names one in quotes: `"/editor/app.js"` → `"/editor/app.js?v=…"`. */
const ASSET_PATH = /\/(?:(?:editor|submit)\/[A-Za-z0-9._-]+|i18n\/[a-z-]+\.[A-Za-z-]+|tokens|components|home|information|mix-library|app|browse|browse-lib|locale|viewer|langfilter)\.(?:js|css)/.source;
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
const VIDEO_SCRIPTS = ['https://www.youtube.com'];
const VIDEO_FRAMES = ['https://www.youtube.com', 'https://player.bilibili.com', 'https://www.bilibili.com'];
const SUBMISSION_CSP = EDITOR_CSP.replace("script-src 'self';", `script-src 'self' https://challenges.cloudflare.com ${VIDEO_SCRIPTS.join(' ')}; frame-src https://challenges.cloudflare.com ${VIDEO_FRAMES.join(' ')};`);
// The embedded submission page runs the challenge and posts to this site, and nothing else.
const EMBED_CSP = "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Every page's policy. The home page alone may also show cover images from YouTube's image host
// (lib/browse.js COVER_ORIGINS), which its script asks for only after the visitor turns covers on.
const SITE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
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
// The pages whose policy is not SITE_CSP, each in every language the site is built in, named
// one by one: no `/ja/*` pattern, whose overlap with `!` removals is easy to get wrong. `/submit/` is
// Liveglow's and exists in Chinese only.
const PAGE_POLICIES = [['/', HOME_CSP], ['/editor/mix/', EDITOR_CSP], ['/editor/', SUBMISSION_CSP]];
const SINGLE_LANGUAGE_POLICIES = [['/submit/', EMBED_CSP]];
// Cloudflare Pages reads at most 100 rules from _headers, and ignores a line over 2,000 characters
// (developers.cloudflare.com/pages/configuration/headers/). A rule is one URL block with all its header
// lines: Wrangler's parser (workers-sdk, packages/workers-shared/utils/configuration/parseHeaders.ts,
// MAX_HEADER_RULES) counts a rule per URL line and drops every block past the hundredth. Past 90 blocks
// the build stops, with room to spare; a line too long to be read stops it too.
const MAX_HEADER_RULES = 90;
const MAX_HEADER_LINE = 2000;

/** `_headers` for a site built in `locales` (Chinese first). */
function headersFor(locales = [I.SOURCE_LOCALE], pages = PAGE_POLICIES) {
  const rules = [];
  const page = (pathname, csp) => {
    for (const address of [pathname, pathname + 'index.html']) rules.push(`${address}\n  ! Content-Security-Policy\n  Content-Security-Policy: ${csp}\n`);
  };
  for (const locale of locales) {
    for (const [pathname, csp] of pages) page(I.localePath(locale, pathname), csp);
    if (locale === I.SOURCE_LOCALE) for (const [pathname, csp] of SINGLE_LANGUAGE_POLICIES) page(pathname, csp);
    // The read-only embed pages, the only ones other sites may frame (tools/embed-page.js).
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
/** sitemap.xml: every listed page in every language, each with its other languages (xhtml:link) when there are any. */
function sitemap(pathnames, locales) {
  const urls = [];
  for (const pathname of pathnames) {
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

/** Writes the site into `output`, which must be missing, empty or an earlier build of this tool. */
const USER_SCRIPT = 'extras/bilibili-sync.user.js';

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
  // The words of the pages. Chinese only for now; a missing word stops the build.
  const catalogs = T.loadCatalogs(root);
  for (const file of T.catalogFiles(root)) regularFile(root, file);
  const catalogLocales = I.LOCALES.filter(locale => Object.hasOwn(catalogs, locale));
  if (catalogLocales[0] !== I.SOURCE_LOCALE) throw new Error('缺少 i18n/zh-Hans，网站没有生成。');
  // The languages this build writes pages in, and the only ones it names: /locale.js, hreflang, the menu,
  // _headers and the sitemap. A catalog alone never adds a language: naming one without its pages would
  // send a visitor who chose it to a missing page from every page. For now this build writes Chinese only;
  // later it writes each page in every language listed here.
  const locales = [I.SOURCE_LOCALE];
  const site = { t: T.buildTranslator(catalogs, I.SOURCE_LOCALE), locale: I.SOURCE_LOCALE, locales };
  // The words each page's scripts read, one classic script per bundle and language.
  const wordFiles = Object.keys(T.BUNDLES).flatMap(name => catalogLocales.map(locale => [`i18n/${name}.${locale}.js`, T.bundleScript(catalogs, name, locale)]));
  // Browsers keep this site's scripts and styles for hours (the host adds that to static files) but
  // fetch a page afresh every time. Right after an update a returning visitor would get the new page
  // with the old scripts, and buttons that do nothing. So every address a page or a script uses for
  // them carries this build's version: new pages ask for new files, and the files of one build are
  // only ever used together.
  const bundle = bundleLib(read, fs.readdirSync(path.join(root, 'lib')));
  const editorFiles = fs.readdirSync(path.join(root, 'site', 'editor')).sort();
  const hash = crypto.createHash('sha256').update(bundle);
  // The home page's script gets only the two modules it uses, not the editor's whole bundle.
  const browseBundle = bundleLib(read, ['browse.js', 'video.js']);
  hash.update('\0browse-lib.js\0').update(browseBundle);
  for (const [file, text] of wordFiles) hash.update('\0' + file + '\0').update(text);
  const sharedAssets = ['tokens.css', 'components.css', 'home.css', 'information.css', 'mix-library.css', 'app.js', 'browse.js', 'locale.js', 'viewer.css', 'viewer.js', 'langfilter.js'];
  for (const file of [...sharedAssets, ...editorFiles.map(name => 'editor/' + name), 'submit/embed.js', 'submit/embed.css']) hash.update('\0' + file + '\0').update(read('site/' + file));
  const version = hash.digest('hex').slice(0, 10);
  const stamped = file => file.endsWith('.html') || file === 'browse.js' || (/^(?:editor|submit)\/[^/]+\.js$/.test(file) && file !== 'editor/lib.js');
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(output, file)), { recursive: true });
    fs.writeFileSync(path.join(output, file), stamped(file) ? stampAssets(content.toString('utf8'), version) : content);
  };
  write(MARKER, 'Generated by tools/build-site.js; the whole folder is replaced on every build.\n');
  write('404.html', notFoundPage(site));
  write('privacy/index.html', privacyPage(site));
  write('editor/index.html', editorPage(site, read('site/editor/page.html').toString('utf8')));
  if (fs.existsSync(path.join(root, 'site', 'editor', 'mix.html'))) write('editor/mix/index.html', mixFormPage(site, read('site/editor/mix.html').toString('utf8')));
  for (const [file, text] of wordFiles) write(file, text);
  write('editor/lib.js', bundle);
  write('browse-lib.js', browseBundle);
  const pages = new Set(['page.html', 'mix.html']);
  for (const entry of fs.readdirSync(path.join(root, 'site', 'editor'), { withFileTypes: true })) {
    if (!pages.has(entry.name)) write('editor/' + entry.name, read('site/editor/' + entry.name));
  }
  // The user script a visitor may install for "Bilibili 自动跟随", as it is in the
  // repository and at a fixed address (no version in it), so script managers can check for updates.
  write(USER_SCRIPT, read('site/' + USER_SCRIPT));
  write('submit/index.html', submitPage());
  for (const file of ['embed.js', 'embed.css']) write('submit/' + file, read('site/submit/' + file));
  write('_headers', headersFor(locales));
  write('sitemap.xml', sitemap(['/', '/mix/', '/editor/', '/editor/mix/', '/privacy/'], locales));
  write('index.json', JSON.stringify(buildIndex(entries, mixRecords), null, 2) + '\n');
  const publishFile = record => {
    const bytes = read(record.path);
    write(record.path, bytes);
    return JSON.parse(bytes.toString('utf8'));
  };
  const listedEntries = entries.map(entry => {
    const file = publishFile(entry);
    return { ...entry, references: file.credits?.references, videos: B.cardVideos(file.videos) };
  });
  const artistMixes = mixRecords.map(record => ({ path: record.path, ...publishFile(record) }));
  const listedMixes = mixRecords.map((record, i) => ({ ...record, references: artistMixes[i].credits?.references }));
  write('index.html', homePage(site, listedEntries, library, mixRecords));
  // An embed page for every published cheer file, in every language the site is built in.
  for (const locale of locales) {
    const words = { t: locale === site.locale ? site.t : T.buildTranslator(catalogs, locale), locale };
    for (const entry of entries) write(E.embedFile(entry.path, locale), E.embedPage(words, entry, read(entry.path), SITE_ORIGIN, library));
  }
  write('mix/index.html', mixPage(site, library, listedMixes));
  write('mix/artists.json', JSON.stringify({
    format: 'cheerbook-artist-mixes', version: 1,
    description: 'Every artist MIX in CheerBook (mix/artists/), each file\'s content plus its path, for the web editor. Generated by tools/build-site.js.',
    mixes: artistMixes,
  }, null, 2) + '\n');
  for (const file of ['cheer.schema.json', 'mix-library.json']) write('spec/' + file, read('spec/' + file));
  for (const file of [...sharedAssets, 'favicon.svg']) write(file, read('site/' + file));
  return { entries: entries.length, mixes: mixRecords.length };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const rootFlag = args.indexOf('--root');
  const root = path.resolve(rootFlag >= 0 ? args[rootFlag + 1] : path.join(__dirname, '..'));
  const positional = args.filter((arg, i) => arg !== '--root' && args[i - 1] !== '--root');
  const output = path.resolve(positional[0] || path.join(root, '_site'));
  try {
    const { entries, mixes } = buildSite(root, output);
    console.log(`网站已生成：${output}（${entries} 份应援，${mixes} 条艺人专属 MIX）。`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildSite, tileHTML, bundleLib, escapeHTML, href, clock, layout, headersFor, alternateLinks, sitemap, EDITOR_CSP, EMBED_CSP, VIEWER_CSP: E.VIEWER_CSP, SITE_CSP, HOME_CSP, SUBMISSION_CSP, HEADERS, MAX_HEADER_RULES, MAX_HEADER_LINE, SITE_ORIGIN, USER_SCRIPT, ASSET_PATH };
