'use strict';
// The words of the home and MIX pages' own scripts: the search count is one plural message per page,
// chosen by the count in the page's language, never a number glued to a unit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { word: plainWord } = require('../site/app');
const I = require('../lib/i18n');
// As on the page: the shared formatter (/i18n-lib.js) is there.
const word = (key, params, words) => plainWord(key, params, words, I.format);
const B = require('../lib/browse');

const zh = { locale: 'zh-Hans', messages: { 'site.filter.foundCheers': { other: '找到 {count} 份应援' }, 'site.filter.none': '没有找到' } };
const en = { locale: 'en', messages: { 'site.filter.foundCheers': { one: 'Found {count} cheer', other: 'Found {count} cheers' }, 'x.brace': '{{name}} is {name}' } };

test('the search count is chosen by the plural rules of the page’s language', () => {
  assert.equal(word('site.filter.foundCheers', { count: 3 }, zh), '找到 3 份应援');
  assert.equal(word('site.filter.foundCheers', { count: 1 }, en), 'Found 1 cheer');
  assert.equal(word('site.filter.foundCheers', { count: 2 }, en), 'Found 2 cheers');
  assert.equal(word('site.filter.none', {}, zh), '没有找到');
});

test('Korean particles in the count work as everywhere else', () => {
  const ko = { locale: 'ko', messages: { 'site.filter.foundCheers': { other: '{count|을} 찾음' } } };
  assert.equal(word('site.filter.foundCheers', { count: 3 }, ko), '3을 찾음');
  assert.equal(word('site.filter.foundCheers', { count: 2 }, ko), '2를 찾음');
  assert.equal(word('site.filter.foundCheers', { count: 3 }, ko), I.format(ko.messages, 'site.filter.foundCheers', { count: 3 }, { locale: 'ko' }));
  // Without the formatter (its script failed to load) a plain word still shows, never a broken template.
  assert.equal(plainWord('site.filter.none', {}, zh, null), '没有找到');
  assert.equal(plainWord('site.filter.foundCheers', { count: 1 }, zh, null), 'site.filter.foundCheers');
});

test('the generated /i18n-lib.js gives a classic script lib/i18n.js', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
  const S = require('../tools/build-site');
  const ROOT = path.join(__dirname, '..');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-i18nlib-'));
  for (const dir of ['spec', 'site', 'lib']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.cpSync(path.join(ROOT, 'i18n'), path.join(root, 'i18n'), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  const out = path.join(root, '_site');
  S.buildSite(root, out);
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(out, 'i18n-lib.js'), 'utf8'), context);
  assert.equal(vm.runInContext("CB_I18N.format({ a: '{n|이} 있음' }, 'a', { n: 3 }, { locale: 'ko' })", context), '3이 있음');
  // Before site/app.js, after the words it formats; only on pages that run app.js.
  for (const page of ['index.html', 'mix/index.html', '404.html']) {
    const html = fs.readFileSync(path.join(out, page), 'utf8');
    const at = name => html.indexOf(`src="/${name}?v=`);
    assert.ok(at('locale-ready.js') > 0 && at('locale-ready.js') < at('i18n-lib.js') && at('i18n-lib.js') < at('app.js'), page);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(out, 'editor/index.html'), 'utf8'), /i18n-lib/);
});

test('braces are literal when doubled, a missing parameter stays as written, a missing word shows its key', () => {
  assert.equal(word('x.brace', { name: 'A' }, en), '{name} is A');
  assert.equal(word('x.brace', {}, en), '{name} is {name}');
  assert.equal(word('site.filter.absent', {}, en), 'site.filter.absent');
  assert.equal(word('site.filter.none', {}, undefined), 'site.filter.none');
});

test('video labels name the kinds in the page’s language, Chinese by default', () => {
  const video = { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, kind: 'live' };
  assert.equal(B.videoLabel(video), 'Bilibili P2 · 现场');
  assert.equal(B.videoLabel(video, { live: 'Live' }), 'Bilibili P2 · Live');
  // A kind the names leave out, or one the format does not define, adds nothing.
  assert.equal(B.videoLabel(video, {}), 'Bilibili P2');
  assert.equal(B.videoLabel({ platform: 'youtube', id: 'Synth0Video', kind: 'toString' }, { toString: 'x' }), 'YouTube');
  assert.deepEqual(B.videoLabels([video, video], { live: 'Live' }), ['Bilibili P2 · Live 1', 'Bilibili P2 · Live 2']);
});
