'use strict';
// The read-only embed pages and the home page's content-language filter, on throw-away libraries.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../tools/build-site');
const E = require('../tools/embed-page');
const CL = require('../lib/contentlang');
const cheer = require('../lib/cheer');
const editor = require('../lib/editor');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function makeRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-embed-'));
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), JSON.stringify(content, null, 2) + '\n');
  }
  return root;
}
function chart(song, author, extra = {}) {
  return {
    format: 'liveglow-cheer', version: 1, song,
    events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }],
    credits: { authors: [{ name: author }], permission: 'original' },
    ...extra,
  };
}
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8').replace(/ data-cb="\d+"/g, '');
/** _headers as [[address, csp]]. */
const policies = headers => [...('\n' + headers).matchAll(/\n(\/[^\n]*)\n(?: {2}[^\n]*\n)*? {2}Content-Security-Policy: ([^\n]*)\n/g)].map(([, route, csp]) => [route, csp]);

test('an embed page address follows the cheer file path, and nothing else is one', () => {
  assert.equal(E.embedPath('cheers/合成组合/合成曲目/甲.cheer.json'), '/embed/合成组合/合成曲目/甲/');
  assert.equal(E.embedFile('cheers/A/S/f.cheer.json', 'zh-Hans'), 'embed/A/S/f/index.html');
  assert.equal(E.embedFile('cheers/A/S/f.cheer.json', 'ja'), 'embed/A/S/f/index.html');
  assert.equal(E.embedHref('cheers/合成 组合/S/f.cheer.json', 'zh-Hans', 'https://example.com'), 'https://example.com/embed/%E5%90%88%E6%88%90%20%E7%BB%84%E5%90%88/S/f/');
  for (const bad of ['mix/artists/A/x.mix.json', 'cheers/A/f.cheer.json', 'cheers/A/S/f.json']) assert.throws(() => E.embedPath(bad));
});

test('only /embed/* may be framed by other sites; every other page keeps frame-ancestors \'none\'', () => {
  for (const locales of [['zh-Hans'], ['zh-Hans', 'ja', 'en', 'ko']]) {
    const found = policies(S.headersFor(locales));
    const framed = found.filter(([, csp]) => !/frame-ancestors 'none'(;|$)/.test(csp)).map(([route]) => route);
    assert.deepEqual(framed, ['/embed/*'], locales.join());
    for (const [route, csp] of found) if (framed.includes(route)) assert.equal(csp, E.VIEWER_CSP, route);
  }
  // The embed policy is the site's own, with frame-ancestors opened and nothing else of another site.
  const csp = Object.fromEntries(E.VIEWER_CSP.split(';').map(part => part.trim().split(' ')).map(([name, ...values]) => [name, values]));
  assert.deepEqual(csp['frame-ancestors'], ['*']);
  for (const [name, values] of Object.entries(csp)) if (name !== 'frame-ancestors') assert.ok(values.every(value => value === "'self'" || value === "'none'"), name);
  assert.equal(csp['connect-src'], undefined);
  assert.equal(csp['frame-src'], undefined);
});

test('a built site has a read-only embed page per cheer file: escaped, offset applied, no site chrome, never listed', () => {
  const root = makeRepo({
    'cheers/合成组合/合成曲目/甲.cheer.json': chart({ title: '合成曲目', artist: '合成组合', duration: 180 }, '甲', {
      offset: 0.5,
      members: [{ id: 'a', name: '成员甲', color: '#E05A47' }],
      events: [
        { start: 10.5, end: 12, kind: 'call', text: '{name}！', members: ['a'] },
        { start: 20, end: 21, kind: 'call', echo: true },
        { start: 30, end: 40, kind: 'part', members: ['a'] },
        { start: 50, end: 55, kind: 'mix', text: 'タイガー ファイヤー', name: '<b>开场</b>' },
      ],
    }),
    'cheers/X&lt;/Y/甲.cheer.json': chart({ title: 'Y', artist: 'X&lt;', duration: 60 }, '<img src=x onerror=alert(1)>'),
  });
  const out = path.join(root, '_site');
  S.buildSite(root, out);
  const page = read(out, 'embed/合成组合/合成曲目/甲/index.html');
  // Its own scripts and styles only, versioned (/locale.js shows the visitor's language in place); no inline code.
  assert.deepEqual([...page.matchAll(/<script[^>]* src="([^"?]+)/g)].map(match => match[1]), ['/locale.js','/locale-ready.js','/viewer.js']);
  assert.match(page, /href="\/viewer\.css\?v=[0-9a-f]{10}"/);
  assert.doesNotMatch(page, /<style|\son[a-z]+=/i);
  assert.doesNotMatch(page.replace(/<textarea[\s\S]*?<\/textarea>/, ''), /\sstyle=/);
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(page, /hreflang|rel="canonical"|class="site"|<form|\/api\/|<input(?![^>]*type="range")/);
  // Times are song times with the file's offset applied (spec/README.md §3.1), names filled in, echo named.
  assert.match(page, /data-kind="call" data-start="10" data-end="11.5" data-title="名前コール" data-title-lang="ja">/);
  // (`{name}！` is a text of the built-in MIX library, so the countdown uses that entry's name, which is Japanese.)
  // The countdown names a MIX by its `name` (spec/README.md §4.3, lib/editor.js eventTitle); the row shows its text.
  assert.match(page, /data-start="49.5" data-end="54.5" data-title="&lt;b&gt;开场&lt;\/b&gt;">/);
  // Downloads are marked so a framed page can hide them (the snippet's sandbox has no allow-downloads).
  assert.match(page, /<a href="\/cheers\/[^"]+" download data-download>/);
  assert.match(page, /<bdi>成员甲！<\/bdi>/);
  assert.match(page, />Sing-along</);
  assert.match(page, /data-color="#E05A47"/);
  assert.match(page, /<bdi>&lt;b&gt;开场&lt;\/b&gt;<\/bdi>/);
  // The snippet: an absolute, encoded address on the site, sandboxed.
  const code = page.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)[1];
  assert.ok(code.startsWith('&lt;iframe src=&quot;' + S.SITE_ORIGIN + '/embed/%E5%90%88%E6%88%90%E7%BB%84%E5%90%88/'), code);
  assert.match(code, new RegExp(`sandbox=&quot;${E.SANDBOX}&quot;`));
  // Open in the editor in a new tab; download the file.
  assert.match(page, /<a href="\/editor\/\?cheer=%2Fcheers%2F[^"]+" target="_blank" rel="noopener">/);
  // A contributor's markup stays text.
  const other = read(out, 'embed/X&lt;/Y/甲/index.html');
  assert.doesNotMatch(other, /<img src=x/);
  assert.match(other, /&lt;img src=x onerror=alert\(1\)&gt;/);
  // Never in the sitemap; the home card links to it.
  assert.doesNotMatch(read(out, 'sitemap.xml'), /embed/);
  assert.match(read(out, 'index.html'), /<a href="\/embed\/%E5%90%88%E6%88%90%E7%BB%84%E5%90%88\/%E5%90%88%E6%88%90%E6%9B%B2%E7%9B%AE\/%E7%94%B2\/">Embed<\/a>/);
  assert.match(read(out, '_headers'), /\n\/embed\/\*\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: [^\n]*frame-ancestors \*\n/);
});

test('content-language groups: primary subtag, unlabeled for missing or undetermined, never guessed', () => {
  assert.equal(CL.languageGroup('ja'), 'ja');
  assert.equal(CL.languageGroup('zh-Hant-TW'), 'zh');
  assert.equal(CL.languageGroup('ZH-hans'), 'zh');
  assert.equal(CL.languageGroup('x-Fan-Chant'), 'x-fan-chant');
  assert.equal(CL.languageGroup('mul'), 'mul');
  // Only what the content-language reader accepts (lib/cheer.js isLanguageTag) forms a group.
  for (const none of [undefined, null, '', 'und', 'und-Latn', 'ja_JP', ' ', 'ja\n', 42, '1a', 'en-a', 'en-123456789', 'x', 'i-klingon']) assert.equal(CL.languageGroup(none), CL.UNLABELED, String(none));
  const groups = CL.languageGroups([{ language: 'ko' }, { language: 'ja' }, {}, { language: 'zh-Hans' }, { language: 'ja-JP' }, { language: 'zh-Hant' }, { language: 'und' }]);
  assert.deepEqual(groups, { total: 7, unlabeled: 2, groups: [{ code: 'ja', count: 2 }, { code: 'zh', count: 2 }, { code: 'ko', count: 1 }] });
  assert.deepEqual(CL.languageGroups([{}, {}]).groups, []);
  // "Every language" is `*`, which no tag can be: a file tagged `all` is its own group.
  assert.equal(CL.ALL, '*');
  assert.equal(cheer.isLanguageTag(CL.ALL), false);
  assert.equal(CL.languageGroup('all'), 'all');
  assert.ok(CL.shownFor('ja', CL.ALL) && CL.shownFor('', '') && CL.shownFor('ja', 'ja'));
  assert.ok(!CL.shownFor('', 'ja') && !CL.shownFor('ja', '') && !CL.shownFor('ja', 'all'));
  assert.equal(CL.languageName('ja', 'zh-Hans'), '日语');
  assert.equal(CL.languageName('x-fan-chant', 'zh-Hans'), 'x-fan-chant');
});

test('a file’s language goes through the real reader: index, home filter, embed page, and a save from the editor', () => {
  const files = {
    'cheers/合成组合/甲之歌/甲.cheer.json': chart({ title: '甲之歌', artist: '合成组合', duration: 100 }, '甲', { language: 'ja' }),
    'cheers/合成组合/乙之歌/乙.cheer.json': chart({ title: '乙之歌', artist: '合成组合', duration: 100 }, '乙', { language: 'zh-Hant' }),
    'cheers/合成组合/丙之歌/丙.cheer.json': chart({ title: '丙之歌', artist: '合成组合', duration: 100 }, '丙'),
  };
  const out = path.join(makeRepo(files), '_site');
  S.buildSite(path.dirname(out), out);
  const home = read(out, 'index.html');
  assert.match(home, /<div class="language-filter" hidden><label for="language-filter">Content language<\/label><select class="field" id="language-filter"><option value="\*">All languages \(3\)<\/option><option value="ja">Japanese \(1\)<\/option><option value="zh">Chinese \(1\)<\/option><option value="">Not labeled \(1\)<\/option><\/select><\/div>/);
  assert.match(home, /<script src="\/langfilter\.js\?v=[0-9a-f]{10}" defer>/);
  const tiles = home.match(/<li class="tile"[^>]*>/g);
  assert.equal(tiles.filter(tag => /data-lang="ja"/.test(tag)).length, 1);
  assert.equal(tiles.filter(tag => /data-lang="zh"/.test(tag)).length, 1);
  assert.equal(tiles.filter(tag => !/data-lang=/.test(tag)).length, 1);
  const index = JSON.parse(read(out, 'index.json'));
  assert.deepEqual(index.cheers.map(entry => entry.language ?? null).sort(), ['ja', 'zh-Hant', null].sort());
  assert.match(read(out, 'embed/合成组合/甲之歌/甲/index.html'), /<span class="viewer-text" translate="no" lang="ja"><bdi>举灯<\/bdi><\/span>/);
  // From the embed page into the editor: the link names the published file; reading it and saving it again
  // (the editor's local save) keeps the tag as written.
  const embed = read(out, 'embed/合成组合/乙之歌/乙/index.html');
  assert.match(embed, /<span class="viewer-text" translate="no" lang="zh-Hant"><bdi>举灯<\/bdi><\/span>/);
  const opened = decodeURIComponent(embed.match(/<a href="\/editor\/\?cheer=([^"]+)" target="_blank"/)[1]);
  assert.equal(opened, '/' + encodeURI('cheers/合成组合/乙之歌/乙.cheer.json'));
  const published = fs.readFileSync(path.join(out, decodeURI(opened.slice(1))));
  const parsed = cheer.parse(published);
  assert.equal(parsed.chart.language, 'zh-Hant');
  const saved = editor.localSave(parsed.chart);
  assert.deepEqual(saved.errors, []);
  assert.equal(JSON.parse(saved.text).language, 'zh-Hant');

  // No file names a language: no filter, no script, the page as before.
  const plain = path.join(makeRepo({ 'cheers/合成组合/丙之歌/丙.cheer.json': files['cheers/合成组合/丙之歌/丙.cheer.json'] }), '_site');
  S.buildSite(path.dirname(plain), plain);
  assert.doesNotMatch(read(plain, 'index.html'), /language-filter|langfilter|data-lang=/);
});

test('the cheer side in the file’s language, else each line in its script’s (lib/contentlang.js textLang); the title and artist always by their script', () => {
  const words = { t: require('./../tools/i18n').buildTranslator(require('./../tools/i18n').loadCatalogs(ROOT), 'zh-Hans'), locale: 'zh-Hans' };
  const page = file => E.embedPage(words, { path: 'cheers/A/S/f.cheer.json', song: file.song, authors: ['合成さくら'], permission: 'original', license: 'CC-BY-4.0' }, Buffer.from(JSON.stringify(file)), 'https://example.com');
  const song = { title: 'S', artist: 'A', duration: 30 };
  const events = [{ start: 1, end: 2, kind: 'note', text: '举灯' }, { start: 3, end: 4, kind: 'mix', text: 'タイガー！ファイヤー！', name: '合成ミックス' }];
  // No language named: a Japanese line is Japanese, a Chinese one is not tagged (the page's language holds).
  const guessed = page(chart(song, '甲', { events }));
  assert.match(guessed, /<li class="viewer-event" data-kind="note" [^>]*data-title="[^"]*举灯"[^>]*>/);
  assert.doesNotMatch(guessed, /data-kind="note" [^>]*data-title-lang/);
  assert.match(guessed, /<span class="viewer-text" translate="no"><bdi>举灯<\/bdi><\/span>/);
  assert.match(guessed, /data-title="合成ミックス" data-title-lang="ja"/);
  assert.match(guessed, /<span class="viewer-name" translate="no" lang="ja"><bdi>合成ミックス<\/bdi><\/span>/);
  assert.match(guessed, /<span class="viewer-text" translate="no" lang="ja"><bdi>タイガー！ファイヤー！<\/bdi><\/span>/);
  // The line above the list takes its language from what it shows (site/viewer.js), so it has none of its own.
  assert.match(guessed, /<span class="viewer-cue-text" data-cue-text translate="no"><\/span>/);
  assert.match(guessed, /<ol class="viewer-events" data-events>/);
  // A language named speaks for every cheer, whatever its script; not for the song: its title, artist and the
  // authors go by their script.
  const named = page(chart({ title: 'スイートな合成曲', artist: '합성그룹', duration: 30 }, '甲', { events, language: 'zh-Hans' }));
  assert.match(named, /<span class="viewer-text" translate="no" lang="zh-Hans"><bdi>タイガー！ファイヤー！<\/bdi><\/span>/);
  assert.match(named, /<span class="viewer-text" translate="no" lang="zh-Hans"><bdi>举灯<\/bdi><\/span>/);
  assert.match(named, /<h1 translate="no"><bdi lang="ja">スイートな合成曲<\/bdi><\/h1>/);
  assert.match(named, /<span translate="no"><bdi lang="ko">합성그룹<\/bdi><\/span>/);
  assert.match(named, /<bdi lang="ja">合成さくら<\/bdi>/);
});

test('times are whole seconds rounded down, and rows a negative offset puts past the end cannot be jumped to', () => {
  const words = { t: require('./../tools/i18n').buildTranslator(require('./../tools/i18n').loadCatalogs(ROOT), 'zh-Hans'), locale: 'zh-Hans' };
  const file = chart({ title: 'S', artist: 'A', duration: 201.5 }, '甲', {
    offset: -5,
    events: [{ start: 5.6, end: 6, kind: 'note', text: '举灯' }, { start: 196.9, end: 198, kind: 'note', text: '最后' }],
  });
  const page = E.embedPage(words, { path: 'cheers/A/S/f.cheer.json', song: file.song, authors: ['甲'], permission: 'original', license: 'CC-BY-4.0' }, Buffer.from(JSON.stringify(file)), 'https://example.com');
  assert.match(page, /data-duration="201.5"/);
  assert.match(page, /<span data-clock>0:00<\/span> \/ 3:21</);
  // 5.6 + 5 = 10.6 s is written 0:10, as the clock shows it when chosen.
  assert.match(page, /data-start="10.6"[^>]*>\n<button type="button" class="viewer-at" aria-label="跳到 0:10">0:10<\/button>/);
  // 196.9 + 5 = 201.9 s: past the 201.5 s song. Listed, not reachable.
  assert.match(page, /data-start="201.9"[^>]*data-unreachable>\n<button type="button" class="viewer-at" aria-label="跳到 3:21" disabled>/);
});

test('the embed page shows a built-in group by its name, as the home and song pages do, never by its folder id', () => {
  const words = { t: require('./../tools/i18n').buildTranslator(require('./../tools/i18n').loadCatalogs(ROOT), 'zh-Hans'), locale: 'zh-Hans' };
  const page = artist => {
    const file = chart({ title: '合成曲目', artist, duration: 60 }, '甲');
    return E.embedPage(words, { path: 'cheers/x/y/f.cheer.json', song: file.song, authors: ['甲'], permission: 'original', license: 'CC-BY-4.0' }, Buffer.from(JSON.stringify(file)), 'https://example.com');
  };
  const group = page('nearly-equal-joy');
  assert.match(group, /<p class="viewer-byline"><span translate="no"><bdi>≒JOY<\/bdi><\/span> · /);
  assert.match(group, /<title>合成曲目 · ≒JOY 的应援 · CheerBook 应援本<\/title>/);
  // The snippet's title (what a screen reader calls the frame) names the group the same way.
  assert.match(group, /title=&quot;合成曲目（≒JOY）的应援 · CheerBook&quot;/);
  // The id is nowhere a reader sees it: not in the title, the byline or the snippet.
  assert.doesNotMatch(group, /nearly-equal-joy/);
  // An artist that is not a built-in group is shown as the file writes it.
  const other = page('合成组合');
  assert.match(other, /<p class="viewer-byline"><span translate="no"><bdi>合成组合<\/bdi><\/span> · /);
  assert.match(other, /<title>合成曲目 · 合成组合 的应援 · CheerBook 应援本<\/title>/);
});

test('a home card links to the embed page in the home page’s own language', () => {
  const { t, rich } = S.pageWords(require('../tools/i18n').loadCatalogs(ROOT), 'zh-Hans');
  const entry = { path: 'cheers/A/S/f.cheer.json', song: { title: 'S', artist: 'A', duration: 60 }, authors: ['甲'], permission: 'original', license: 'CC-BY-4.0', events: 1 };
  const site = locale => ({ t, rich, locale, to: target => target });
  assert.match(S.tileHTML({ ...site('ja'), embedLocale: 'ja' }, entry), /<a href="\/embed\/A\/S\/f\/">嵌入<\/a>/);
  // A language without the embed pages links to the Chinese one.
  assert.match(S.tileHTML({ ...site('ja'), embedLocale: 'zh-Hans' }, entry), /<a href="\/embed\/A\/S\/f\/">嵌入<\/a>/);
  assert.match(S.tileHTML(site('zh-Hans'), entry), /<a href="\/embed\/A\/S\/f\/">嵌入<\/a>/);
});

// --- site/viewer.js in a small stand-in DOM -------------------------------------------------------

class FakeElement {
  constructor(attributes = {}, children = {}) {
    this.attributes = new Map(Object.entries(attributes));
    this.dataset = {};
    for (const [name, value] of Object.entries(attributes)) if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (m, c) => c.toUpperCase())] = value;
    this.children = children;
    this.hidden = 'hidden' in attributes;
    this.textContent = '';
    this.value = '';
    this.style = {};
    this.listeners = {};
    this.classList = { set: new Set(), toggle(name, on) { if (on) this.set.add(name); else this.set.delete(name); } };
    this.offsetTop = 0; this.offsetHeight = 10; this.scrollTop = 0; this.clientHeight = 100;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  fire(type, event = {}) { for (const listener of this.listeners[type] || []) listener({ target: this, ...event }); }
  querySelector(selector) { return [].concat(this.children[selector] || [])[0] || null; }
  querySelectorAll(selector) { return [].concat(this.children[selector] || []); }
  closest(selector) { return this.children.self === selector ? this : this.parent && this.parent.closest(selector); }
  contains(other) { for (let node = other; node; node = node.parent) if (node === this) return true; return false; }
  scrollTo() {}
  focus() {} select() {}
}

/** A page with `rows` ({ start, end, kind, title, text, unreachable, titleLang, textLang }) in a `duration` song; `framed` or not. */
function viewerPage(rows, duration, framed = false) {
  const elements = rows.map(row => {
    const attributes = { 'data-start': String(row.start), 'data-end': String(row.end), 'data-kind': row.kind, 'data-title': row.title };
    if (row.unreachable) attributes['data-unreachable'] = '';
    if (row.titleLang) attributes['data-title-lang'] = row.titleLang;
    const text = new FakeElement(row.textLang ? { lang: row.textLang } : {});
    text.textContent = row.text;
    const at = new FakeElement({}, { self: '.viewer-at' });
    const element = new FakeElement(attributes, { '.viewer-text': row.text ? text : [] });
    text.parent = element; at.parent = element; element.at = at;
    return element;
  });
  const list = new FakeElement({}, { '.viewer-event': elements });
  for (const element of elements) element.parent = list;
  const byKey = {
    '.viewer-main': new FakeElement({ 'data-duration': String(duration) }),
    '[data-player]': new FakeElement({ hidden: '' }),
    '[data-play]': new FakeElement({ 'data-play-label': 'play', 'data-pause-label': 'pause' }),
    '[data-seek]': new FakeElement(),
    '[data-clock]': new FakeElement(),
    '[data-cue]': new FakeElement({ hidden: '' }),
    '[data-cue-label]': new FakeElement({ 'data-now-label': 'now', 'data-next-label': 'next' }),
    '[data-cue-text]': new FakeElement(),
    '[data-events]': list,
    '[data-share]': new FakeElement(),
    '[data-download]': new FakeElement(),
  };
  const frames = new Map();
  let nextFrame = 1, now = 0;
  const document = {
    documentElement: new FakeElement(),
    listeners: {},
    querySelector: selector => byKey[selector] || null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); },
  };
  const top = {};
  const window = framed ? { top, self: {} } : { top, self: top };
  const context = {
    document, window, navigator: {},
    matchMedia: () => ({ matches: true }),
    performance: { now: () => now },
    requestAnimationFrame: callback => { const id = nextFrame++; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => frames.delete(id),
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'site/viewer.js'), 'utf8'), context);
  return {
    el: byKey, rows: elements, frames, document,
    /** Runs the pending frames at `ms`, as a browser would. */
    advance(ms) { now = ms; const pending = [...frames]; frames.clear(); for (const [, callback] of pending) callback(now); },
  };
}

test('viewer: one frame is pending while playing, through hiding and showing the page, and none after pause', () => {
  const page = viewerPage([{ start: 1, end: 2, kind: 'call', title: 'Call：A', text: 'A!' }], 60);
  assert.equal(page.el['[data-player]'].hidden, false);
  page.el['[data-play]'].fire('click');
  assert.equal(page.frames.size, 1);
  for (let i = 0; i < 3; i++) {
    // A hidden tab or frame: the browser keeps the pending callback and runs it on return.
    for (const listener of page.document.listeners.visibilitychange || []) listener();
    assert.equal(page.frames.size, 1);
  }
  page.advance(1500);
  assert.equal(page.frames.size, 1);
  assert.equal(page.el['[data-clock]'].textContent, '0:01');
  assert.equal(page.el['[data-cue-label]'].textContent, 'now');
  assert.equal(page.el['[data-cue-text]'].textContent, 'A!');
  page.el['[data-play]'].fire('click');
  assert.equal(page.frames.size, 0);
  assert.equal(page.el['[data-play]'].getAttribute('aria-pressed'), 'false');
});

test('viewer: "next" names the line by its title; rows past the end are never next and never jumped to', () => {
  const page = viewerPage([
    { start: 5, end: 6, kind: 'mix', title: '开场', text: 'タイガー！ファイヤー！' },
    { start: 64, end: 65, kind: 'call', title: 'Call：Z', text: 'Z!', unreachable: true },
  ], 60);
  assert.equal(page.el['[data-cue-label]'].textContent, 'next');
  assert.equal(page.el['[data-cue-text]'].textContent, '开场');
  page.el['[data-seek]'].value = '30';
  page.el['[data-seek]'].fire('input');
  assert.equal(page.el['[data-cue-label]'].textContent, '');
  assert.equal(page.el['[data-cue-text]'].textContent, '');
  page.el['[data-events]'].fire('click', { target: page.rows[1].at });
  assert.equal(page.el['[data-clock]'].textContent, '0:30');
  page.el['[data-events]'].fire('click', { target: page.rows[0].at });
  assert.equal(page.el['[data-clock]'].textContent, '0:05');
  assert.equal(page.el['[data-cue-text]'].textContent, 'タイガー！ファイヤー！');
  // The seek bar cannot leave the song either.
  page.el['[data-seek]'].value = '999';
  page.el['[data-seek]'].fire('input');
  assert.equal(page.el['[data-clock]'].textContent, '1:00');
});

test('viewer: the line above the list takes the language of what it shows, and drops it for a line that has none', () => {
  const page = viewerPage([
    { start: 5, end: 6, kind: 'mix', title: '合成ミックス', titleLang: 'ja', text: 'タイガー！ファイヤー！', textLang: 'ko' },
    { start: 10, end: 11, kind: 'note', title: '提示：举灯', text: '举灯' },
  ], 60);
  const at = time => { page.el['[data-seek]'].value = String(time); page.el['[data-seek]'].fire('input'); };
  const shown = () => [page.el['[data-cue-text]'].textContent, page.el['[data-cue-text]'].getAttribute('lang')];
  assert.deepEqual(shown(), ['合成ミックス', 'ja']);
  at(5);
  assert.deepEqual(shown(), ['タイガー！ファイヤー！', 'ko']);
  at(7);
  assert.deepEqual(shown(), ['提示：举灯', null]);
  at(10);
  assert.deepEqual(shown(), ['举灯', null]);
});

test('viewer: inside a frame the embed code and the download link are hidden; on its own they stay', () => {
  const framed = viewerPage([], 60, true);
  assert.equal(framed.el['[data-share]'].hidden, true);
  assert.equal(framed.el['[data-download]'].hidden, true);
  const alone = viewerPage([], 60, false);
  assert.equal(alone.el['[data-share]'].hidden, false);
  assert.equal(alone.el['[data-download]'].hidden, false);
});

test('cue titles follow lib/editor.js eventTitle, with the system words from the page’s own catalog', () => {
  const T = require('../tools/i18n');
  const zh = T.buildTranslator(T.loadCatalogs(ROOT), 'zh-Hans');
  const library = require('../spec/mix-library.json');
  const chartFor = { members: [{ id: 'a', name: '甲', color: '#000000' }] };
  const events = [
    { kind: 'call', echo: true }, { kind: 'note', text: '举灯举灯举灯举灯举灯' }, { kind: 'note', text: '跳' }, { kind: 'call', text: '{name}！', members: ['a'] },
    { kind: 'mix', text: 'タイガー ファイヤー サイバー ファイバー' }, { kind: 'mix', text: 'ア イ ウ エ' }, { kind: 'call', text: 'x', name: ' 名称 ' }, { kind: 'part', members: ['a'] },
  ];
  // In Chinese the page's words are the editor's, so the titles are the same.
  for (const event of events) assert.equal(E.cueTitle(zh, event, chartFor, library), editor.eventTitle(event, chartFor, library), JSON.stringify(event));
  // Another language's words replace them: no Chinese label in a Japanese page.
  const ja = (key, params) => ({ 'embed.kind.echo': 'コール返し', 'embed.kind.note': 'ヒント', 'embed.kind.part': 'パート', 'embed.cueTitle': `${params?.label}: ${params?.text}` })[key];
  assert.equal(E.cueTitle(ja, events[0], chartFor, library), 'コール返し');
  assert.equal(E.cueTitle(ja, events[1], chartFor, library), 'ヒント: 举灯举灯举灯举灯…');
  assert.equal(E.cueTitle(ja, events[7], chartFor, library), 'パート');
});

test('viewer: a row starting at the song’s end is never "now", whether the clock runs out or is dragged there', () => {
  const rows = [{ start: 50, end: 55, kind: 'call', title: 'Call：A', text: 'A!' }, { start: 60, end: 61, kind: 'call', title: 'Call：Z', text: 'Z!', unreachable: true }];
  const played = viewerPage(rows, 60);
  played.el['[data-seek]'].value = '59';
  played.el['[data-seek]'].fire('input');
  played.el['[data-play]'].fire('click');
  played.advance(0);
  played.advance(5000);
  assert.equal(played.el['[data-clock]'].textContent, '1:00');
  assert.equal(played.frames.size, 0);
  assert.equal(played.el['[data-play]'].getAttribute('aria-pressed'), 'false');
  assert.equal(played.el['[data-cue-label]'].textContent, '');
  assert.equal(played.el['[data-cue-text]'].textContent, '');
  assert.equal(played.rows[1].hasAttribute('aria-current'), false);
  const dragged = viewerPage(rows, 60);
  dragged.el['[data-seek]'].value = '60';
  dragged.el['[data-seek]'].fire('input');
  assert.equal(dragged.el['[data-cue-label]'].textContent, '');
  assert.equal(dragged.el['[data-cue-text]'].textContent, '');
});
