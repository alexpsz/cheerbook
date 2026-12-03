'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../lib/i18n');

test('format fills named parameters, keeps literal braces, and leaves or rejects a missing one', () => {
  const catalog = { found: '找到 {count} 份应援', hint: '口号（{{name}} 代表成员名字）', two: '{a} 和 {b}，再 {a}' };
  assert.equal(I.format(catalog, 'found', { count: 3 }), '找到 3 份应援');
  assert.equal(I.format(catalog, 'hint'), '口号（{name} 代表成员名字）');
  assert.equal(I.format(catalog, 'two', { a: 'A', b: 'B' }), 'A 和 B，再 A');
  assert.equal(I.format(catalog, 'found'), '找到 {count} 份应援');
  assert.throws(() => I.format(catalog, 'found', {}, { strict: true }), /缺少参数 count/);
  assert.deepEqual(I.placeholders(catalog.two), ['a', 'b']);
  assert.deepEqual(I.placeholders(catalog.hint), []);
});

test('a missing key throws when strict, otherwise falls back to Chinese once with a warning, or to the key', () => {
  const zh = { hello: '你好，{name}' };
  assert.throws(() => I.format({}, 'hello', {}, { strict: true }), /词条缺少 hello/);
  assert.equal(I.format({}, 'hello'), 'hello');
  const warnings = [];
  const t = I.translator({ locale: 'ja', messages: { other: 'x' }, fallback: zh, warn: message => warnings.push(message) });
  assert.equal(t('hello', { name: 'A' }), '你好，A');
  assert.equal(t('hello', { name: 'B' }), '你好，B');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /ja 缺少词条 hello/);
  // An empty translation counts as missing, never as a blank on the page.
  assert.equal(I.format({ hello: '' }, 'hello', { name: 'C' }, { fallback: zh }), '你好，C');
  assert.throws(() => I.translator({ strict: true })('nope'), /词条缺少 nope/);
});

test('translations stored as { text, src } read as their text; content lists stay lists', () => {
  assert.equal(I.format({ k: { text: 'Hi {n}', src: 'abcdef12' } }, 'k', { n: 1 }), 'Hi 1');
  const t = I.translator({ messages: { 'content.quickNotes': ['ケチャ', '举灯'] } });
  assert.deepEqual(t.list('content.quickNotes'), ['ケチャ', '举灯']);
  assert.deepEqual(t.list('content.missing'), []);
  assert.throws(() => I.translator({ strict: true, messages: { a: 'x' } }).list('a'), /不是列表/);
});

test('plural forms follow Intl.PluralRules for each language', () => {
  const en = { found: { one: '{count} chart found', other: '{count} charts found' } };
  assert.equal(I.format(en, 'found', { count: 1 }, { locale: 'en' }), '1 chart found');
  assert.equal(I.format(en, 'found', { count: 2 }, { locale: 'en' }), '2 charts found');
  assert.equal(I.format(en, 'found', { count: 0 }, { locale: 'en' }), '0 charts found');
  const zh = { found: { other: '找到 {count} 份' } };
  assert.equal(I.format(zh, 'found', { count: 1 }, { locale: 'zh-Hans' }), '找到 1 份');
  assert.deepEqual(I.pluralCategories('en'), ['one', 'other']);
  assert.deepEqual(I.pluralCategories('ja'), ['other']);
  assert.deepEqual(I.pluralCategories('ko'), ['other']);
  assert.deepEqual(I.pluralCategories('zh-Hans'), ['other']);
  assert.ok(I.isPlural(en.found));
  assert.ok(!I.isPlural({ one: 'x' }));
  assert.ok(!I.isPlural({ other: 'x', lots: 'y' }));
});

test('Korean particles follow the last sound: syllables, Sino-Korean numbers, and a fallback for other scripts', () => {
  const ko = { pick: '{name|을} 골랐어요', who: '{name|가} 불러요', to: '{place|로} 가요', and: '{a|와} 함께' };
  assert.equal(I.format(ko, 'pick', { name: '노래' }), '노래를 골랐어요');
  assert.equal(I.format(ko, 'pick', { name: '응원' }), '응원을 골랐어요');
  assert.equal(I.format(ko, 'who', { name: '레논' }), '레논이 불러요');
  assert.equal(I.format(ko, 'who', { name: '하나' }), '하나가 불러요');
  // 으로/로: 로 after a vowel and after ㄹ.
  assert.equal(I.format(ko, 'to', { place: '서울' }), '서울로 가요');
  assert.equal(I.format(ko, 'to', { place: '부산' }), '부산으로 가요');
  assert.equal(I.format(ko, 'to', { place: '바다' }), '바다로 가요');
  assert.equal(I.format(ko, 'and', { a: '팬' }), '팬과 함께');
  // Numbers as read: 1 일 (ㄹ), 2 이, 3 삼, 10 십.
  assert.equal(I.josa(1, '을'), '1을');
  assert.equal(I.josa(2, '을'), '2를');
  assert.equal(I.josa(3, '이'), '3이');
  assert.equal(I.josa(10, '가'), '10이');
  assert.equal(I.josa(7, '으로'), '7로');
  assert.equal(I.josa(6, '로'), '6으로');
  // Kana, Latin and other scripts: both forms, the way Korean software writes it.
  assert.equal(I.josa('レノン', '을'), 'レノン을(를)');
  assert.equal(I.josa('MIX', '이'), 'MIX이(가)');
  assert.equal(I.josa('Lennon', '으로'), 'Lennon으로(로)');
  assert.deepEqual(I.particles(ko.pick + ko.to), ['을', '로']);
});

test('rich reads only the caller’s tags; parameters and other markup stay text', () => {
  const template = '先看<link>投稿指南</link>，再填 {name}。<b>粗</b><script>x</script>';
  assert.deepEqual(I.rich(template, ['link'], { name: '<link>坏</link>' }), [
    { text: '先看' }, { tag: 'link', children: [{ text: '投稿指南' }] }, { text: '，再填 <link>坏</link>。<b>粗</b><script>x</script>' },
  ]);
  const html = I.richHTML(template, { link: inner => `<a href="/guide/">${inner}</a>` }, { name: '<img src=x onerror=1>' });
  assert.equal(html, '先看<a href="/guide/">投稿指南</a>，再填 &lt;img src=x onerror=1&gt;。&lt;b&gt;粗&lt;/b&gt;&lt;script&gt;x&lt;/script&gt;');
  // Unbalanced or out-of-turn tags are text, not structure.
  assert.deepEqual(I.rich('a<link>b', ['link']), [{ text: 'a<link>b' }]);
  assert.deepEqual(I.rich('a</link>b', ['link']), [{ text: 'a</link>b' }]);
  assert.deepEqual(I.rich('<link><link>x</link></link>', ['link']), [{ tag: 'link', children: [{ text: '<link>x' }] }, { text: '</link>' }]);
  assert.deepEqual(I.rich('<b><i>x</b></i>', ['b', 'i']), [{ text: '<b>' }, { tag: 'i', children: [{ text: 'x</b>' }] }]);
  assert.deepEqual(I.rich('{{x}}', []), [{ text: '{x}' }]);
});

test('the module is pure: it requires nothing and holds no catalog', () => {
  const source = require('node:fs').readFileSync(require.resolve('../lib/i18n'), 'utf8');
  assert.doesNotMatch(source, /require\(/);
  assert.deepEqual(I.LOCALES, ['zh-Hans', 'ja', 'en', 'ko']);
});

test('page addresses: Chinese at the root, the others under their prefix, and back', () => {
  assert.equal(I.localePath('zh-Hans', '/editor/'), '/editor/');
  assert.equal(I.localePath('ja', '/editor/'), '/ja/editor/');
  assert.equal(I.localePath('en', '/'), '/en/');
  assert.equal(I.localePath('ko', '/editor/mix/?type=artist'), '/ko/editor/mix/?type=artist');
  for (const bad of ['editor/', '//example.com/', 'https://example.com/']) assert.throws(() => I.localePath('ja', bad), /不是站内地址/);
  assert.deepEqual(I.pathLocale('/en/mix/'), { locale: 'en', rest: '/mix/' });
  assert.deepEqual(I.pathLocale('/ja/'), { locale: 'ja', rest: '/' });
  assert.deepEqual(I.pathLocale('/editor/'), { locale: 'zh-Hans', rest: '/editor/' });
  assert.deepEqual(I.pathLocale('/japan/'), { locale: 'zh-Hans', rest: '/japan/' });
  // '/ja' without its slash is the Japanese home page, as /locale.js reads it.
  assert.deepEqual(I.pathLocale('/ja'), { locale: 'ja', rest: '/' });
});

test('page addresses are always on this site: no other host goes in or comes out', () => {
  // The browser reads a backslash as a slash and drops tabs and newlines, so each of these is another site.
  for (const bad of ['/\\example.com/', '\\\\example.com/', '/\t/example.com/', '/\n/example.com/', '/editor/\u0000']) {
    for (const locale of I.LOCALES) assert.throws(() => I.localePath(locale, bad), /不是站内地址/, JSON.stringify(bad));
  }
  assert.equal(I.localePath('ja', '/editor/a\\b'), '/ja/editor/a\\b');
  assert.deepEqual(I.pathLocale('/ja//example.com/x'), { locale: 'ja', rest: '/example.com/x' });
  assert.deepEqual(I.pathLocale('/ja/\\example.com/x'), { locale: 'ja', rest: '/example.com/x' });
  assert.deepEqual(I.pathLocale('//example.com/x'), { locale: 'zh-Hans', rest: '/example.com/x' });
  assert.deepEqual(I.pathLocale('/\\example.com/x'), { locale: 'zh-Hans', rest: '/example.com/x' });
  assert.deepEqual(I.pathLocale('/\t/example.com/'), { locale: 'zh-Hans', rest: '/example.com/' });
  assert.deepEqual(I.pathLocale('https://example.com/'), { locale: 'zh-Hans', rest: '/https://example.com/' });
  // Whatever comes in, `rest` resolves on this site and is a path localePath accepts.
  for (const input of ['/ja//a', '/ko/\\\\a', '\\\\a', '', 'a', '/en', '/en/\t//a', '//', '/\\/']) {
    const { rest } = I.pathLocale(input);
    assert.equal(new URL(rest, 'https://cheerbook.example/').origin, 'https://cheerbook.example', JSON.stringify(input));
    for (const locale of I.LOCALES) assert.doesNotThrow(() => I.localePath(locale, rest), JSON.stringify(input));
  }
});

test('t.rich reads the tags of the chosen form before filling parameters', () => {
  const messages = {
    'editor.x': '打开 <link>{name}</link>',
    'editor.n': { one: '<b>{count}</b> line', other: '<b>{count}</b> lines' },
  };
  const t = I.translator({ locale: 'en', messages });
  assert.deepEqual(t.rich('editor.x', ['link'], { name: '<link>x</link>' }),
    [{ text: '打开 ' }, { tag: 'link', children: [{ text: '<link>x</link>' }] }]);
  assert.deepEqual(t.rich('editor.n', ['b'], { count: 1 }), [{ tag: 'b', children: [{ text: '1' }] }, { text: ' line' }]);
  assert.equal(t.richHTML('editor.n', { b: inner => `<strong>${inner}</strong>` }, { count: 2 }), '<strong>2</strong> lines');
  assert.equal(t.richHTML('editor.x', { link: inner => `<a>${inner}</a>` }, { name: '<i>&' }), '打开 <a>&lt;i&gt;&amp;</a>');
});

test('t.rich falls back to Chinese, or the key, and throws when strict', () => {
  const fallback = { 'editor.x': '<b>中</b>' };
  const t = I.translator({ locale: 'ja', messages: {}, fallback });
  assert.deepEqual(t.rich('editor.x', ['b']), [{ tag: 'b', children: [{ text: '中' }] }]);
  assert.deepEqual(t.rich('editor.none', ['b']), [{ text: 'editor.none' }]);
  assert.equal(t.richHTML('editor.none'), 'editor.none');
  const strict = I.translator({ messages: { 'editor.p': '{a}' }, strict: true });
  assert.throws(() => strict.rich('editor.none'), /词条缺少/);
  assert.throws(() => strict.richHTML('editor.p', {}, {}), /缺少参数/);
});
