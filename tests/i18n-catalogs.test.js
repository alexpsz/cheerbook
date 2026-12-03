'use strict';
// One Chinese source in i18n/zh-Hans; every other language in step with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const C = require('../tools/i18n');

const ROOT = path.join(__dirname, '..');
const meta = locale => ({ locale, status: locale === 'zh-Hans' ? 'reviewed' : 'machine' });
const file = (locale, messages) => ({ meta: meta(locale), messages });
const translated = (zh, text) => ({ text, src: C.sourceHash(zh) });

test('the repository’s catalogs are aligned, and every key is used and every used key defined', () => {
  const { problems } = C.checkCatalogs(C.loadCatalogs(ROOT), { used: C.usedKeys(ROOT) });
  assert.deepEqual(problems, []);
});

test('the check names missing, extra, stale, empty and malformed translations', () => {
  const zh = { 'site.a': '找到 {count} 份', 'site.b': '看<link>指南</link>', 'site.c': { other: '{count} 条' }, 'site.content.tips': ['一', '二'] };
  const catalogs = {
    'zh-Hans': { site: file('zh-Hans', zh) },
    en: { site: file('en', {
      'site.a': translated(zh['site.a'], 'Found {n}'),
      'site.b': translated('旧的', 'See the guide'),
      'site.c': translated(zh['site.c'], { other: '{count} items' }),
      'site.content.tips': translated(zh['site.content.tips'], []),
      'site.extra': translated('x', 'x'),
    }) },
    ja: { site: { meta: { locale: 'ja', status: 'done' }, messages: { 'site.a': '見つかった', 'site.b': translated(zh['site.b'], ''), 'site.c': translated(zh['site.c'], { other: '{count|을} 件' }), 'site.content.tips': translated(zh['site.content.tips'], ['ケチャ']) } } },
    ko: {},
  };
  const { problems } = C.checkCatalogs(catalogs);
  const expect = [
    'i18n/en/site.json：site.a 的占位与中文不同（中文 count，这里 n）',
    'i18n/en/site.json：site.b 的中文原文已改，译文需要更新',
    'i18n/en/site.json：site.b 的标签与中文不同',
    'i18n/en/site.json：site.c 复数类别应为 one/other，现为 other',
    'i18n/en/site.json：site.content.tips 列表须是非空文字',
    'i18n/en/site.json：site.extra 在中文里没有',
    'i18n/ja/site.json：meta.status 应为 machine / partial / reviewed',
    'i18n/ja/site.json：site.a 须写成 { text, src }',
    'i18n/ja/site.json：site.b 是空串',
    'i18n/ja/site.json：site.b 的标签与中文不同',
    'i18n/ja/site.json：site.c 只有韩文可以用助词标记',
    'i18n/ko/site.json：缺少这个文件',
  ];
  for (const line of expect) assert.ok(problems.includes(line), line + '\n' + problems.join('\n'));
  assert.equal(problems.length, expect.length, problems.join('\n'));
});

test('Korean may use particle markers; keys keep their file’s prefix; Chinese has no particles or empty strings', () => {
  const zh = { 'editor.pick': '选了 {name}' };
  const ok = C.checkCatalogs({ 'zh-Hans': { editor: file('zh-Hans', zh) }, ko: { editor: file('ko', { 'editor.pick': translated(zh['editor.pick'], '{name|을} 골랐어요') }) } });
  assert.deepEqual(ok.problems, []);
  const bad = C.checkCatalogs({ 'zh-Hans': { editor: file('zh-Hans', { 'site.wrong': 'x', 'editor.empty': ' ', 'editor.josa': '{a|을}', 'editor.list': ['x'] }) } });
  assert.deepEqual(bad.problems, [
    'i18n/zh-Hans/editor.json：键 site.wrong 须以 editor. 开头，只用字母、数字、点、- 与 _',
    'i18n/zh-Hans/editor.json：editor.empty 是空串',
    'i18n/zh-Hans/editor.json：editor.josa 只有韩文可以用助词标记',
    'i18n/zh-Hans/editor.json：editor.list 只有 .content. 下的键可以是列表',
  ]);
});

test('keys used but not defined, and defined but unused (outside the registered dynamic prefixes), are problems', () => {
  const catalogs = { 'zh-Hans': { messages: file('zh-Hans', { 'messages.used': 'a', 'messages.idle': 'b', 'messages.issue.tooLong': 'c' }) } };
  const { problems } = C.checkCatalogs(catalogs, { used: new Set(['messages.used', 'messages.ghost']) });
  assert.deepEqual(problems, ['代码用了没有定义的词条 messages.ghost', '词条 messages.idle 没有被使用（动态拼出的前缀请登记在 tools/i18n.js DYNAMIC_PREFIXES）']);
});

test('stale mix-library translations only warn: the maintainer merges new MIX by hand', () => {
  const zh = { 'mixLibrary.entry.standard.note': '说明' };
  const { problems, warnings } = C.checkCatalogs({ 'zh-Hans': { 'mix-library': file('zh-Hans', zh) }, ja: { 'mix-library': file('ja', { 'mixLibrary.entry.standard.note': { text: '説明', src: '00000000' } }) } });
  assert.deepEqual(problems, []);
  assert.equal(warnings.length, 1);
});

test('page templates take escaped words; run-time bundles hold only their namespaces', () => {
  const t = key => ({ 'editor.a': '<分享> & "投稿"' })[key];
  assert.equal(C.renderTemplate('<b title="{{t:editor.a}}">{{t:editor.a}}</b>{name}', t), '<b title="&lt;分享&gt; &amp; &quot;投稿&quot;">&lt;分享&gt; &amp; &quot;投稿&quot;</b>{name}');
  const catalogs = { 'zh-Hans': { common: file('zh-Hans', { 'common.x': '一' }), editor: file('zh-Hans', { 'editor.y': '二' }), site: file('zh-Hans', { 'site.z': '三' }) } };
  const script = C.bundleScript(catalogs, 'editor', 'zh-Hans');
  const context = {};
  require('node:vm').runInNewContext(script, context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.CB_MESSAGES)), { locale: 'zh-Hans', messages: { 'common.x': '一', 'editor.y': '二' } });
  assert.ok(Object.isFrozen(context.CB_MESSAGES));
});

test('a translation’s tags must open and close in order: reversed or crossed tags are refused, reordered ones are fine', () => {
  const zh = { 'site.two': '看<link>指南</link>和<b>说明</b>', 'site.one': '看<link>指南</link>' };
  const check = (one, two) => C.checkCatalogs({
    'zh-Hans': { site: file('zh-Hans', zh) },
    en: { site: file('en', { 'site.one': translated(zh['site.one'], one), 'site.two': translated(zh['site.two'], two) }) },
  }).problems;
  // The same tags in another order, each closed: a translation may need that.
  assert.deepEqual(check('See the <link>guide</link>', 'Read <b>the notes</b> and <link>the guide</link>'), []);
  assert.deepEqual(check('See </link>the guide<link>', 'See <link>the guide <b>and</link> notes</b>'), [
    'i18n/en/site.json：site.one 的标签与中文不同',
    'i18n/en/site.json：site.two 的标签与中文不同',
  ]);
  // A Chinese text whose tags do not pair up is text, not markup: its faithful translation is not refused.
  const literal = { 'site.br': '第一行</b>' };
  assert.deepEqual(C.checkCatalogs({
    'zh-Hans': { site: file('zh-Hans', literal) },
    en: { site: file('en', { 'site.br': translated(literal['site.br'], 'First line</b>') }) },
  }).problems, []);
});
