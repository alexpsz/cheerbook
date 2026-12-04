'use strict';
// CheerBook's side of the links to the MyPick sites (tools/mypick.js), and the song page address
// index.json gives each file, on throw-away libraries of made-up songs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const M = require('../tools/mypick');
const G = require('../lib/groups');
const { buildIndex } = require('../lib/library');
const { buildSite, SITE_CSP, HOME_CSP, SUBMISSION_CSP, EDITOR_CSP, EMBED_CSP, VIEWER_CSP } = require('../tools/build-site');

const ROOT = path.join(__dirname, '..');
const JOY = 'https://mypick-nearly-equal-joy.kozueginko.com';

function makeRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-mypick-'));
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), JSON.stringify(content, null, 2) + '\n');
  }
  return root;
}
const chart = song => ({
  format: 'liveglow-cheer', version: 1, song,
  events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }],
  credits: { authors: [{ name: '合成作者' }], permission: 'original' },
});
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8').replace(/ data-cb="\d+"/g, '');
const mypickLinks = html => [...html.matchAll(/<a [^>]*href="(https:\/\/mypick[^"]*)"[^>]*>/g)];

test('the MyPick addresses are one https origin per built-in group, listed in the groups’ own order', () => {
  const list = M.siteList();
  // The three sites that exist; a group without one is simply not listed.
  assert.deepEqual(Object.keys(M.SITES).sort(), ['equal-love', 'nearly-equal-joy', 'not-equal-me']);
  const linked = G.GROUPS.filter(group => Object.hasOwn(M.SITES, group.id));
  assert.deepEqual(list.map(site => site.id), linked.map(group => group.id));
  assert.deepEqual(list.map(site => site.name), linked.map(group => group.name));
  assert.deepEqual(M.siteList({ 'not-equal-me': 'https://one.example.com' }).map(site => site.id), ['not-equal-me']);
  for (const site of list) {
    assert.match(site.url, /^https:\/\/[a-z0-9.-]+\.kozueginko\.com\/$/, site.id);
    assert.equal(new URL(site.url).pathname, '/');
  }
  assert.equal(new Set(list.map(site => site.url)).size, list.length);
  // lib/groups.js goes to the native player byte for byte: the addresses are not in it.
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'lib/groups.js'), 'utf8'), /https?:\/\/mypick|kozueginko\.com\/songs/);
  // A group without a site is simply not listed.
  assert.deepEqual(M.siteList({ 'nearly-equal-joy': JOY }), [{ id: 'nearly-equal-joy', name: '≒JOY', url: JOY + '/' }]);
});

test('the address file is refused when it names an unknown group or anything but a bare https origin', () => {
  assert.deepEqual({ ...M.checkedSites({ 'equal-love': 'https://example.com' }) }, { 'equal-love': 'https://example.com' });
  for (const bad of [
    null, [], 'https://example.com',
    { 'no-such-group': 'https://example.com' },
    { 'equal-love': 'http://example.com' },
    { 'equal-love': 'https://example.com/' },
    { 'equal-love': 'https://example.com/songs' },
    { 'equal-love': 'https://example.com?x=1' },
    { 'equal-love': 'javascript:alert(1)' },
    { 'equal-love': 7 },
  ]) assert.throws(() => M.checkedSites(bad), /tools\/mypick-sites\.json/, JSON.stringify(bad));
});

test('a song links to its group’s MyPick catalogue searched for the title, and only when the artist is that group', () => {
  assert.equal(M.songSearchURL('nearly-equal-joy', '合成 曲目'), JOY + '/songs/?q=%E5%90%88%E6%88%90+%E6%9B%B2%E7%9B%AE');
  // Every way lib/groups.js knows the group by leads to the same site.
  for (const artist of ['≒JOY', 'ニアジョイ', ' Nearly-Equal-Joy ']) assert.equal(M.songSearchURL(artist, '合成曲目'), JOY + '/songs/?q=%E5%90%88%E6%88%90%E6%9B%B2%E7%9B%AE', artist);
  assert.match(M.songSearchURL('=LOVE', '合成曲目'), /^https:\/\/mypick\.kozueginko\.com\/songs\/\?q=/);
  // The title is one query value whatever it holds.
  const url = new URL(M.songSearchURL('≠ME', ' a&b=c #d?e/%41 '));
  assert.equal(url.origin + url.pathname, 'https://mypick-not-equal-me.kozueginko.com/songs/');
  assert.deepEqual([...url.searchParams], [['q', 'a&b=c #d?e/%41']]);
  assert.equal(url.hash, '');
  // Not one of the groups, a joint or solo credit, nothing to search for, or a group without a site: no link, no guess.
  for (const [artist, title] of [['合成组合', '合成曲目'], ['=LOVE、≠ME', '合成曲目'], ['合成成员(≒JOY)', '合成曲目'], ['', '合成曲目'], [null, '合成曲目'], ['≒JOY', ''], ['≒JOY', '  '], ['≒JOY', null]]) {
    assert.equal(M.songSearchURL(artist, title), null, JSON.stringify([artist, title]));
  }
  assert.equal(M.songSearchURL('≒JOY', '合成曲目', { 'equal-love': 'https://example.com' }), null);
});

test('a built site links to MyPick from the home page’s help and from a group’s song page, and from nowhere else', () => {
  const root = makeRepo({
    'cheers/nearly-equal-joy/合成 曲目/甲.cheer.json': chart({ title: '合成 曲目', artist: 'nearly-equal-joy', duration: 120 }),
    'cheers/合成组合/别的歌/甲.cheer.json': chart({ title: '别的歌', artist: '合成组合', duration: 90 }),
  });
  const out = path.join(root, '_site');
  buildSite(root, out);

  // Home page: in "About and help" only, one link per site, each to the site's front page, in a new tab that
  // gets neither this page nor its address; named MyPick + the group, and said to be unofficial.
  const home = read(out, 'index.html');
  const help = home.match(/<details class="home-help">[\s\S]*?<\/details>/)[0];
  assert.deepEqual(mypickLinks(home).map(link => link[1]), M.siteList().map(site => site.url));
  assert.deepEqual(mypickLinks(help).map(link => link[1]), M.siteList().map(site => site.url));
  for (const [tag] of mypickLinks(help)) assert.match(tag, / target="_blank" rel="noopener noreferrer"/);
  assert.match(help, /<nav class="help-sister" aria-label="MyPick"><a [^>]*>MyPick ＝LOVE<\/a><a [^>]*>MyPick ≠ME<\/a><a [^>]*>MyPick ≒JOY<\/a><\/nav>/);
  assert.match(help, /<p>MyPick is an unofficial fan site by the same maintainer, with song info for these groups\.<\/p>/);

  // The song page of a group's song: one link under the title, to that group's catalogue searched for the title.
  const songFile = path.join('songs/nearly-equal-joy', fs.readdirSync(path.join(out, 'songs/nearly-equal-joy'))[0], 'index.html');
  const song = read(out, songFile);
  const expected = JOY + '/songs/?q=%E5%90%88%E6%88%90+%E6%9B%B2%E7%9B%AE';
  assert.deepEqual(mypickLinks(song).map(link => link[1]), [expected]);
  assert.match(song, new RegExp(`<div class="hero"><h1>[^]*?</h1><p class="byline">[^]*?</p><p class="related"><a href="${expected.replace(/[.?+]/g, '\\$&')}" target="_blank" rel="noopener noreferrer">See this song&#39;s info on MyPick</a><span class="meta">Unofficial fan site</span></p></div>`));

  // Another artist's song page, the author page, the fixed pages and the embed pages have none; nor do the cards.
  const others = ['songs/合成组合/别的歌/index.html', 'authors/合成作者/index.html', 'mix/index.html', 'privacy/index.html', 'guide/index.html', 'takedown/index.html', 'editor/index.html', '404.html',
    'embed/nearly-equal-joy/合成 曲目/甲/index.html'];
  for (const file of others) assert.deepEqual(mypickLinks(read(out, file)), [], file);
  for (const tile of home.match(/<li class="tile"[\s\S]*?<\/li>/g)) assert.doesNotMatch(tile, /mypick/i);

  // Links only: no page may load anything from MyPick, and no policy names it.
  const headers = read(out, '_headers');
  assert.doesNotMatch(headers, /mypick/i);
  for (const csp of [SITE_CSP, HOME_CSP, SUBMISSION_CSP, EDITOR_CSP, EMBED_CSP, VIEWER_CSP]) assert.doesNotMatch(csp, /kozueginko/);
  for (const file of ['index.html', songFile]) {
    assert.doesNotMatch(read(out, file), /<(?:script|link|img|iframe|source|video|audio)\b[^>]*mypick/i, file);
  }
});

test('the title searched for on MyPick is the title the page shows, without direction controls', () => {
  // A title may carry a direction control; the heading drops it, and so must the search, or MyPick finds nothing.
  const root = makeRepo({ 'cheers/equal-love/合成曲目/甲.cheer.json': chart({ title: '合成‮曲目', artist: 'equal-love', duration: 120 }) });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const song = read(out, path.join('songs/equal-love', fs.readdirSync(path.join(out, 'songs/equal-love'))[0], 'index.html'));
  assert.match(song, /<h1><bdi[^>]*>合成曲目<\/bdi><\/h1>/);
  assert.deepEqual(mypickLinks(song).map(link => new URL(link[1]).searchParams.get('q')), ['合成曲目']);
});

test('the four languages each have the MyPick words, and none calls the sites official', () => {
  const words = locale => ({ ...require(`../i18n/${locale}/site.json`).messages, ...require(`../i18n/${locale}/pages.json`).messages });
  const text = value => (typeof value === 'string' ? value : value.text);
  for (const locale of ['zh-Hans', 'ja', 'en', 'ko']) {
    for (const key of ['site.home.mypick', 'pages.song.mypick']) assert.ok(text(words(locale)[key]).includes('MyPick'), `${locale} ${key}`);
  }
  // Unofficial, in each language's own word.
  const unofficial = { 'zh-Hans': '非官方', ja: '非公式', en: /unofficial/i, ko: '비공식' };
  for (const [locale, word] of Object.entries(unofficial)) {
    for (const key of ['site.home.mypick', 'pages.song.mypickNote']) assert.match(text(words(locale)[key]), new RegExp(word), `${locale} ${key}`);
  }
  // And "official" appears nowhere in them except inside that word.
  const official = { 'zh-Hans': /(?<!非)官方/, ja: /(?<!非)公式/, en: /(?<!un)official/i, ko: /(?<!비)공식/ };
  for (const [locale, word] of Object.entries(official)) {
    for (const key of ['site.home.mypick', 'pages.song.mypick', 'pages.song.mypickNote']) assert.doesNotMatch(text(words(locale)[key]), word, `${locale} ${key}`);
  }
});

test('index.json gives each cheer the address of its song page, hashed ending and all; the version stays 1', () => {
  // The index itself: a file with a known page gets it, others have no such field.
  const index = buildIndex([{ path: 'cheers/a/b/c.cheer.json' }, { path: 'cheers/a/d/e.cheer.json' }], [], new Map([['cheers/a/b/c.cheer.json', '/songs/a/b/'], ['cheers/a/d/e.cheer.json', null]]));
  assert.equal(index.version, 1);
  assert.equal(index.cheers[0].songPage, '/songs/a/b/');
  assert.ok(!Object.hasOwn(index.cheers[1], 'songPage'));
  assert.ok(buildIndex([{ path: 'cheers/a/b/c.cheer.json' }]).cheers.every(entry => !Object.hasOwn(entry, 'songPage')));

  const files = {
    'cheers/合成组合/合成之歌/甲.cheer.json': chart({ title: '合成之歌', artist: '合成组合', duration: 120 }),
    'cheers/合成组合/合成之歌/乙.cheer.json': chart({ title: '合成之歌', artist: '合成组合', duration: 121 }),
    'cheers/合成组合/合成 之歌/甲.cheer.json': chart({ title: '合成 之歌', artist: '合成组合', duration: 90 }),
    'cheers/Synthetic Unit/Lantern/甲.cheer.json': chart({ title: 'Lantern', artist: 'Synthetic Unit', duration: 60 }),
  };
  const root = makeRepo(files);
  const out = path.join(root, '_site');
  buildSite(root, out);
  const built = JSON.parse(read(out, 'index.json'));
  assert.equal(built.format, 'cheerbook-index');
  assert.equal(built.version, 1);
  const pages = Object.fromEntries(built.cheers.map(entry => [entry.path, entry.songPage]));
  assert.deepEqual(Object.keys(pages).sort(), Object.keys(files).sort());
  // A plain title's page is the title itself; two files of one song share it.
  assert.equal(pages['cheers/合成组合/合成之歌/甲.cheer.json'], '/songs/' + encodeURIComponent('合成组合') + '/' + encodeURIComponent('合成之歌') + '/');
  assert.equal(pages['cheers/合成组合/合成之歌/乙.cheer.json'], pages['cheers/合成组合/合成之歌/甲.cheer.json']);
  // A title with a space, or a name with capitals, ends in a hash: it cannot be made from the title.
  assert.match(decodeURIComponent(pages['cheers/合成组合/合成 之歌/甲.cheer.json']), /^\/songs\/合成组合\/合成-之歌-[0-9a-f]{8}\/$/);
  assert.match(decodeURIComponent(pages['cheers/Synthetic Unit/Lantern/甲.cheer.json']), /^\/songs\/synthetic-unit-[0-9a-f]{8}\/lantern\/$/);
  // Each address is a page of the built site, the one in the sitemap and on the home card.
  const sitemap = read(out, 'sitemap.xml'), home = read(out, 'index.html');
  for (const [file, page] of Object.entries(pages)) {
    assert.match(page, /^\/songs\/[^/?#]+\/[^/?#]+\/$/, file);
    assert.ok(fs.existsSync(path.join(out, decodeURIComponent(page).slice(1), 'index.html')), file);
    assert.ok(sitemap.includes(`https://cheerbook.kozueginko.com${page}</loc>`), file);
    assert.ok(home.includes(`<h3><a href="${page}">`), file);
  }
});
