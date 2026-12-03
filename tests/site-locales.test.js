'use strict';
// The site in four languages, built from pseudo-translations made here from the Chinese
// catalogs: every CJK character becomes "x", tags and parameters stay. Checks what the build does with a full
// language and with one missing a word, and that the browsing pages show no Chinese of their own in English or Korean.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../tools/build-site');
const T = require('../tools/i18n');
const I = require('../lib/i18n');

const ROOT = path.join(__dirname, '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'snapshot');
const OTHERS = ['ja', 'en', 'ko'];
const CJK = /[　-〿぀-ヿ㐀-鿿가-힯＀-￯]/gu;
const pseudo = text => String(text).replace(CJK, 'x');

/** i18n/<locale>/<namespace>.json for `locale`, made from the Chinese one. */
function pseudoCatalog(zh, locale) {
  const messages = {};
  for (const [key, value] of Object.entries(zh.messages)) {
    let text;
    if (typeof value === 'string') text = pseudo(value);
    else if (Array.isArray(value)) text = value.map(pseudo);
    else text = Object.fromEntries(I.pluralCategories(locale).map(category => [category, pseudo(value[category] ?? value.other)]));
    messages[key] = { text, src: T.sourceHash(value) };
  }
  return { meta: { locale, status: 'machine' }, messages };
}

/** A repository with the fixture library and pseudo-translated catalogs; `drop(locale, namespace, messages)` may remove words. */
function build({ drop = () => {}, extra = () => {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-locales-'));
  // Chinese only: each test adds the languages it is about, so the repository's own translations change nothing here.
  for (const dir of ['spec', 'site', 'lib', 'i18n/zh-Hans']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.cpSync(FIXTURE, root, { recursive: true });
  for (const locale of OTHERS) {
    fs.mkdirSync(path.join(root, 'i18n', locale), { recursive: true });
    for (const file of fs.readdirSync(path.join(ROOT, 'i18n', 'zh-Hans'))) {
      const catalog = pseudoCatalog(JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'zh-Hans', file), 'utf8')), locale);
      drop(locale, file.replace(/\.json$/, ''), catalog.messages);
      extra(locale, file.replace(/\.json$/, ''), catalog.messages);
      fs.writeFileSync(path.join(root, 'i18n', locale, file), JSON.stringify(catalog));
    }
  }
  const out = path.join(root, '_site');
  const result = S.buildSite(root, out);
  return { out, result, read: file => fs.readFileSync(path.join(out, file), 'utf8'), has: file => fs.existsSync(path.join(out, file)) };
}

function pack(read, file, locale) {
  const url = read(file).match(new RegExp('data-pack-' + locale.toLowerCase() + '="([^"]+)"'))?.[1];
  if (!url) return null;
  let value;
  require('node:vm').runInNewContext(read(url.slice(1)), { CBLocale: { register(data) { value = data; } } });
  return value;
}

test('a complete translation is available on each canonical page', () => {
  const { read, has, result } = build();
  assert.equal(result.skipped, undefined);
  for (const file of [...S.PAGES.map(page => page.file), 'authors/合成作者/index.html', 'embed/合成组合/合成之歌/合成作者/index.html']) {
    for (const locale of I.LOCALES) assert.equal(pack(read, file, locale).locale, locale);
    assert.ok(!has('ja/' + file));
  }
  const keys = Object.keys(pack(read, 'index.html', 'ja').messages);
  assert.ok(keys.includes('site.filter.foundCheers') && keys.includes('site.tile.chipLast'));
  assert.deepEqual(keys.filter(key => /^site\.(guide|privacy|home)\./.test(key)), []);
});

test('missing or malformed words disable only affected languages and pages', () => {
  const { read, result } = build({ extra(locale, namespace, messages) {
    if (locale === 'ja' && namespace === 'site') delete messages['site.home.browseHeading'];
    if (locale === 'ko' && namespace === 'site') messages['site.guide.howEditor'].text += ' {oops}';
    if (locale === 'ko' && namespace === 'editor') delete messages['editor.content.defaultNote'].text;
  }});
  for (const [file, locale] of [['index.html','ja'], ['guide/index.html','ko'], ['editor/index.html','ko']]) assert.equal(pack(read,file,locale), null);
  assert.ok(pack(read,'guide/index.html','ja'));
  assert.ok(pack(read,'editor/mix/index.html','ko'));
  assert.ok(result.skipped.some(line => line.includes('oops')));
  assert.throws(() => build({ drop(locale, namespace, messages) {
    if (locale === 'en' && namespace === 'site') delete messages['site.tile.chipLast'];
  }}), /site.tile.chipLast/);
});

test('stale MIX explanations keep their marked original, while fresh translations remain escaped', () => {
  const library = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'spec/mix-library.json'), 'utf8'));
  const first = library.entries.find(entry => entry.note && entry.readingNote);
  const { read } = build({ extra(locale, namespace, messages) {
    if (namespace !== 'mix-library' || locale !== 'en') return;
    messages[`mixLibrary.entry.${first.id}.note`] = {text:'Synthetic <note>',src:T.sourceHash(first.note)};
    messages[`mixLibrary.entry.${first.id}.readingNote`] = {text:'Old translation',src:T.sourceHash('old')};
  }});
  const html = read('mix/index.html');
  assert.ok(html.includes('Synthetic &lt;note&gt;'));
  assert.ok(html.includes(`<span lang="zh-Hans">${S.escapeHTML(first.readingNote)}</span>`));
  assert.ok(!html.includes('Old translation'));
  assert.match(html, /lang="ja" translate="no"/);
});

test('card authors link the address their file gives, and only a web address', () => {
  const site = { t: key => (key === 'common.list.separator' ? '、' : key) };
  assert.equal(S.authorsHTML(site, [{ name: 'A', url: 'javascript:alert(1)' }, { name: 'B', url: 'data:text/html,x' }, { name: 'C', url: 'https://example.com/"><x' }], []),
    '<bdi translate="no">A</bdi>、<bdi translate="no">B</bdi>、<a href="https://example.com/&quot;&gt;&lt;x" rel="noreferrer nofollow ugc"><bdi translate="no">C</bdi></a>');
  assert.equal(S.authorsHTML(site, undefined, ['D<']), '<bdi translate="no">D&lt;</bdi>');
  // Kana marks Japanese only when it is a good part of the text; Hangul marks Korean.
  assert.equal(S.contentLang('いま、月は満ちる'), ' lang="ja"');
  assert.equal(S.contentLang('整块三文鱼上传 · 大好きゼ'), '');
  assert.equal(S.contentLang('응원법'), ' lang="ko"');
  assert.equal(S.contentLang('合成之歌'), '');
  // With a page of its own (tools/build-pages.js), a card's author links there; the page carries the
  // address the file gives. Page links follow the page's language where the author page exists in it.
  assert.equal(S.authorsHTML(site, [{ name: 'E', url: 'https://example.com/e' }], [], new Map([['E', '/authors/e/']])), '<a href="/authors/e/"><bdi translate="no">E</bdi></a>');
  const { read } = build();
  const home = read('index.html');
  const author = '/authors/' + encodeURIComponent('合成作者') + '/';
  assert.ok(home.includes(`<a href="${author}"><bdi translate="no">合成作者</bdi></a>`));
  assert.match(read('authors/合成作者/index.html'), /<a href="https:\/\/example\.com\/author" rel="noreferrer ugc" translate="no">/);
  const song = '/songs/' + encodeURIComponent('合成组合') + '/' + encodeURIComponent('合成之歌') + '/';
  assert.ok(home.includes(`<h3><a href="${song}"><bdi translate="no">合成之歌</bdi></a></h3>`));
});
