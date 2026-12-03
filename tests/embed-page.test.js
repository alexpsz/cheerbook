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
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8');
/** _headers as [[address, csp]]. */
const policies = headers => [...('\n' + headers).matchAll(/\n(\/[^\n]*)\n(?: {2}[^\n]*\n)*? {2}Content-Security-Policy: ([^\n]*)\n/g)].map(([, route, csp]) => [route, csp]);

test('an embed page address follows the cheer file path, and nothing else is one', () => {
  assert.equal(E.embedPath('cheers/合成组合/合成曲目/甲.cheer.json'), '/embed/合成组合/合成曲目/甲/');
  assert.equal(E.embedFile('cheers/A/S/f.cheer.json', 'zh-Hans'), 'embed/A/S/f/index.html');
  assert.equal(E.embedFile('cheers/A/S/f.cheer.json', 'ja'), 'ja/embed/A/S/f/index.html');
  assert.equal(E.embedHref('cheers/合成 组合/S/f.cheer.json', 'zh-Hans', 'https://example.com'), 'https://example.com/embed/%E5%90%88%E6%88%90%20%E7%BB%84%E5%90%88/S/f/');
  for (const bad of ['mix/artists/A/x.mix.json', 'cheers/A/f.cheer.json', 'cheers/A/S/f.json']) assert.throws(() => E.embedPath(bad));
});

test('only /embed/* may be framed by other sites; every other page keeps frame-ancestors \'none\'', () => {
  for (const locales of [['zh-Hans'], ['zh-Hans', 'ja', 'en', 'ko']]) {
    const found = policies(S.headersFor(locales));
    const framed = found.filter(([, csp]) => !/frame-ancestors 'none'(;|$)/.test(csp)).map(([route]) => route);
    assert.deepEqual(framed, locales.map(locale => (locale === 'zh-Hans' ? '' : '/' + locale) + '/embed/*'), locales.join());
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
  // Its own script and styles only, versioned; no /locale.js (the embedding site chose the language), no inline code.
  assert.deepEqual(page.match(/<script[^>]*>/g).map(tag => tag.replace(/\?v=[0-9a-f]{10}/, '')), ['<script src="/viewer.js" defer>']);
  assert.match(page, /href="\/viewer\.css\?v=[0-9a-f]{10}"/);
  assert.doesNotMatch(page, /<style|\son[a-z]+=/i);
  assert.doesNotMatch(page.replace(/<textarea[\s\S]*?<\/textarea>/, ''), /\sstyle=/);
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(page, /hreflang|rel="canonical"|class="site"|<form|\/api\/|<input(?![^>]*type="range")/);
  // Times are song times with the file's offset applied (spec/README.md §3.1), names filled in, echo named.
  assert.match(page, /data-kind="call" data-start="10" data-end="11.5">/);
  assert.match(page, /<bdi>成员甲！<\/bdi>/);
  assert.match(page, />跟唱</);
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
  assert.match(read(out, 'index.html'), /<a href="\/embed\/%E5%90%88%E6%88%90%E7%BB%84%E5%90%88\/%E5%90%88%E6%88%90%E6%9B%B2%E7%9B%AE\/%E7%94%B2\/">嵌入<\/a>/);
  assert.match(read(out, '_headers'), /\n\/embed\/\*\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: [^\n]*frame-ancestors \*\n/);
});

test('content-language groups: primary subtag, unlabeled for missing or undetermined, never guessed', () => {
  assert.equal(CL.languageGroup('ja'), 'ja');
  assert.equal(CL.languageGroup('zh-Hant-TW'), 'zh');
  assert.equal(CL.languageGroup('ZH-hans'), 'zh');
  assert.equal(CL.languageGroup('x-Fan-Chant'), 'x-fan-chant');
  assert.equal(CL.languageGroup('mul'), 'mul');
  for (const none of [undefined, null, '', 'und', 'und-Latn', 'ja_JP', ' ', 'ja\n', 42, '1a']) assert.equal(CL.languageGroup(none), CL.UNLABELED, String(none));
  const groups = CL.languageGroups([{ language: 'ko' }, { language: 'ja' }, {}, { language: 'zh-Hans' }, { language: 'ja-JP' }, { language: 'zh-Hant' }, { language: 'und' }]);
  assert.deepEqual(groups, { total: 7, unlabeled: 2, groups: [{ code: 'ja', count: 2 }, { code: 'zh', count: 2 }, { code: 'ko', count: 1 }] });
  assert.deepEqual(CL.languageGroups([{}, {}]).groups, []);
  assert.ok(CL.shownFor('ja', 'all') && CL.shownFor('', '') && CL.shownFor('ja', 'ja'));
  assert.ok(!CL.shownFor('', 'ja') && !CL.shownFor('ja', ''));
  assert.equal(CL.languageName('ja', 'zh-Hans'), '日语');
  assert.equal(CL.languageName('x-fan-chant', 'zh-Hans'), 'x-fan-chant');
});

test('the home page draws the language filter only when a file names its language, and the index carries it', t => {
  // This reader does not know `language` yet (the content-language field adds it); stand in for it.
  const parse = cheer.parse;
  t.after(() => { cheer.parse = parse; });
  cheer.parse = (bytes, options) => {
    const result = parse(bytes, options);
    const written = JSON.parse(Buffer.from(bytes).toString('utf8'));
    if (result.valid && typeof written.language === 'string') result.chart.language = written.language;
    return result;
  };
  const files = {
    'cheers/合成组合/甲之歌/甲.cheer.json': chart({ title: '甲之歌', artist: '合成组合', duration: 100 }, '甲', { language: 'ja' }),
    'cheers/合成组合/乙之歌/乙.cheer.json': chart({ title: '乙之歌', artist: '合成组合', duration: 100 }, '乙', { language: 'zh-Hant' }),
    'cheers/合成组合/丙之歌/丙.cheer.json': chart({ title: '丙之歌', artist: '合成组合', duration: 100 }, '丙'),
  };
  const out = path.join(makeRepo(files), '_site');
  S.buildSite(path.dirname(out), out);
  const home = read(out, 'index.html');
  assert.match(home, /<div class="language-filter" hidden><label for="language-filter">内容语言<\/label><select class="field" id="language-filter"><option value="all">全部语言（3）<\/option><option value="ja">日语（1）<\/option><option value="zh">中文（1）<\/option><option value="">未标注（1）<\/option><\/select><\/div>/);
  assert.match(home, /<script src="\/langfilter\.js\?v=[0-9a-f]{10}" defer>/);
  const tiles = home.match(/<li class="tile"[^>]*>/g);
  assert.equal(tiles.filter(tag => /data-lang="ja"/.test(tag)).length, 1);
  assert.equal(tiles.filter(tag => /data-lang="zh"/.test(tag)).length, 1);
  assert.equal(tiles.filter(tag => !/data-lang=/.test(tag)).length, 1);
  const index = JSON.parse(read(out, 'index.json'));
  assert.deepEqual(index.cheers.map(entry => entry.language ?? null).sort(), ['ja', 'zh-Hant', null].sort());
  assert.match(read(out, 'embed/合成组合/甲之歌/甲/index.html'), /<ol class="viewer-events" data-events lang="ja">/);

  // No file names a language: no filter, no script, the page as before.
  const plain = path.join(makeRepo({ 'cheers/合成组合/丙之歌/丙.cheer.json': files['cheers/合成组合/丙之歌/丙.cheer.json'] }), '_site');
  S.buildSite(path.dirname(plain), plain);
  assert.doesNotMatch(read(plain, 'index.html'), /language-filter|langfilter|data-lang=/);
});
