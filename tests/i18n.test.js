'use strict';
const { suite, checkEach, assert, expectAll, textAt } = require('./helpers.cjs'),
  I = require('../lib/i18n');
suite
  .test('format fills named parameters, keeps literal braces, and leaves or rejects a missing one', () => {
    const catalog = { found: '找到 {count} 份应援', hint: '口号（{{name}} 代表成员名字）', two: '{a} 和 {b}，再 {a}' };
    expectAll
      .equal(I.format(catalog, 'found', { count: 3 }), '找到 3 份应援')
      .equal(I.format(catalog, 'hint'), '口号（{name} 代表成员名字）');
    expectAll
      .equal(I.format(catalog, 'two', { a: 'A', b: 'B' }), 'A 和 B，再 A')
      .equal(I.format(catalog, 'found'), '找到 {count} 份应援');
    assert.throws(() => I.format(catalog, 'found', {}, { strict: true }), /缺少参数 count/);
    expectAll.deepEqual(I.placeholders(catalog.two), ['a', 'b']).deepEqual(I.placeholders(catalog.hint), []);
  })
  .from(
    'a missing key throws when strict, otherwise falls back to Chinese once with a warning, or to the key',
    () => ({ hello: '你好，{name}' }),
    zh => {
      assert.throws(() => I.format({}, 'hello', {}, { strict: true }), /词条缺少 hello/);
      assert.equal(I.format({}, 'hello'), 'hello');
      const warnings = [],
        t = I.translator({
          locale: 'ja',
          messages: { other: 'x' },
          fallback: zh,
          warn: message => warnings.push(message),
        });
      expectAll.equal(t('hello', { name: 'A' }), '你好，A').equal(t('hello', { name: 'B' }), '你好，B');
      expectAll.equal(warnings.length, 1).match(warnings[0], /ja 缺少词条 hello/);
      assert.equal(
        I.format({ hello: '' }, 'hello', { name: 'C' }, { fallback: zh }),
        '你好，C',
        'Empty translations need a visible fallback'
      );
      assert.throws(() => I.translator({ strict: true })('nope'), /词条缺少 nope/);
    }
  )
  .test('translations stored as { text, src } read as their text; content lists stay lists', () => {
    assert.equal(I.format({ k: { text: 'Hi {n}', src: 'abcdef12' } }, 'k', { n: 1 }), 'Hi 1');
    const t = I.translator({ messages: { 'content.quickNotes': ['ケチャ', '举灯'] } });
    expectAll.deepEqual(t.list('content.quickNotes'), ['ケチャ', '举灯']).deepEqual(t.list('content.missing'), []);
    assert.throws(() => I.translator({ strict: true, messages: { a: 'x' } }).list('a'), /不是列表/);
  })
  .from(
    'plural forms follow Intl.PluralRules for each language',
    () => ({ found: { one: '{count} chart found', other: '{count} charts found' } }),
    en => {
      assert.equal(I.format(en, 'found', { count: 1 }, { locale: 'en' }), '1 chart found');
      assert.equal(I.format(en, 'found', { count: 2 }, { locale: 'en' }), '2 charts found');
      assert.equal(I.format(en, 'found', { count: 0 }, { locale: 'en' }), '0 charts found');
      assert.equal(
        I.format({ found: { other: '找到 {count} 份' } }, 'found', { count: 1 }, { locale: 'zh-Hans' }),
        '找到 1 份'
      );
      expectAll.deepEqual(I.pluralCategories('en'), ['one', 'other']).deepEqual(I.pluralCategories('ja'), ['other']);
      expectAll
        .deepEqual(I.pluralCategories('ko'), ['other'])
        .deepEqual(I.pluralCategories('zh-Hans'), ['other'])
        .ok(I.isPlural(en.found));
      assert.ok(!I.isPlural({ one: 'x' }));
      assert.ok(!I.isPlural({ other: 'x', lots: 'y' }));
    }
  )
  .test(
    'Korean particles follow the last sound: syllables, Sino-Korean numbers, and a fallback for other scripts',
    () => {
      const ko = { pick: '{name|을} 골랐어요', who: '{name|가} 불러요', to: '{place|로} 가요', and: '{a|와} 함께' };
      expectAll
        .equal(I.format(ko, 'pick', { name: '노래' }), '노래를 골랐어요')
        .equal(I.format(ko, 'pick', { name: '응원' }), '응원을 골랐어요');
      expectAll
        .equal(I.format(ko, 'who', { name: '레논' }), '레논이 불러요')
        .equal(I.format(ko, 'who', { name: '하나' }), '하나가 불러요');
      expectAll
        .equal(I.format(ko, 'to', { place: '서울' }), '서울로 가요', 'Choose 로 after a vowel or ㄹ')
        .equal(I.format(ko, 'to', { place: '부산' }), '부산으로 가요');
      expectAll
        .equal(I.format(ko, 'to', { place: '바다' }), '바다로 가요')
        .equal(I.format(ko, 'and', { a: '팬' }), '팬과 함께');
      expectAll
        .equal(I.josa(1, '을'), '1을', 'Read final sounds as 1 일, 2 이, 3 삼 and 10 십')
        .equal(I.josa(2, '을'), '2를');
      expectAll.equal(I.josa(3, '이'), '3이').equal(I.josa(10, '가'), '10이').equal(I.josa(7, '으로'), '7로');
      expectAll
        .equal(I.josa(6, '로'), '6으로')
        .equal(I.josa('レノン', '을'), 'レノン을(를)', 'Show both forms for scripts with an unknown final sound');
      expectAll
        .equal(I.josa('MIX', '이'), 'MIX이(가)')
        .equal(I.josa('Lennon', '으로'), 'Lennon으로(로)')
        .deepEqual(I.particles(ko.pick + ko.to), ['을', '로']);
    }
  )
  .from(
    'rich reads only the caller’s tags; parameters and other markup stay text',
    () => '先看<link>投稿指南</link>，再填 {name}。<b>粗</b><script>x</script>',
    template => {
      assert.deepEqual(I.rich(template, ['link'], { name: '<link>坏</link>' }), [
        { text: '先看' },
        { tag: 'link', children: [{ text: '投稿指南' }] },
        { text: '，再填 <link>坏</link>。<b>粗</b><script>x</script>' },
      ]);
      const html = I.richHTML(
        template,
        { link: inner => `<a href="/guide/">${inner}</a>` },
        { name: '<img src=x onerror=1>' }
      );
      assert.equal(
        html,
        '先看<a href="/guide/">投稿指南</a>，再填 &lt;img src=x onerror=1&gt;。&lt;b&gt;粗&lt;/b&gt;&lt;script&gt;x&lt;/script&gt;'
      );
      assert.deepEqual(
        I.rich('a<link>b', ['link']),
        [{ text: 'a<link>b' }],
        'Treat unmatched and crossed tags as literal text'
      );
      assert.deepEqual(I.rich('a</link>b', ['link']), [{ text: 'a</link>b' }]);
      assert.deepEqual(I.rich('<link><link>x</link></link>', ['link']), [
        { tag: 'link', children: [{ text: '<link>x' }] },
        { text: '</link>' },
      ]);
      assert.deepEqual(I.rich('<b><i>x</b></i>', ['b', 'i']), [
        { text: '<b>' },
        { tag: 'i', children: [{ text: 'x</b>' }] },
      ]);
      assert.deepEqual(I.rich('{{x}}', []), [{ text: '{x}' }]);
      // An unclosed outer tag must not turn the number of children into a call's argument limit.
      checkEach(
        [0, 1, 75000],
        count => I.rich('<b>' + '<i>x</i>y'.repeat(count), ['b', 'i']),
        (parts, count) => expectAll.equal(parts.length, 2 * count + 1).deepEqual(parts[0], { text: '<b>' })
      );
    }
  )
  .test('the module is pure: it requires nothing and holds no catalog', () => {
    assert.doesNotMatch(textAt(require.resolve('../lib/i18n')), /require\(/);
    assert.deepEqual(I.LOCALES, ['zh-Hans', 'ja', 'en', 'ko']);
  })
  .test('page addresses: Chinese at the root, all four share one address', () => {
    expectAll.equal(I.localePath('zh-Hans', '/editor/'), '/editor/').equal(I.localePath('ja', '/editor/'), '/editor/');
    expectAll
      .equal(I.localePath('en', '/'), '/')
      .equal(I.localePath('ko', '/editor/mix/?type=artist'), '/editor/mix/?type=artist');
    for (const bad of ['editor/', '//example.com/', 'https://example.com/'])
      assert.throws(() => I.localePath('ja', bad), /不是站内地址/);
  })
  .test('page addresses are always on this site: no other host goes in or comes out', () => {
    // The browser reads a backslash as a slash and drops tabs and newlines, so each of these is another site.
    for (const bad of ['/\\example.com/', '\\\\example.com/', '/\t/example.com/', '/\n/example.com/', '/editor/\u0000'])
      for (const locale of I.LOCALES)
        assert.throws(() => I.localePath(locale, bad), /不是站内地址/, JSON.stringify(bad));
    assert.equal(I.localePath('ja', '/editor/a\\b'), '/editor/a\\b');
  })
  .from(
    't.rich reads the tags of the chosen form before filling parameters',
    () => ({
      'editor.x': '打开 <link>{name}</link>',
      'editor.n': { one: '<b>{count}</b> line', other: '<b>{count}</b> lines' },
    }),
    messages => {
      const t = I.translator({ locale: 'en', messages });
      assert.deepEqual(t.rich('editor.x', ['link'], { name: '<link>x</link>' }), [
        { text: '打开 ' },
        { tag: 'link', children: [{ text: '<link>x</link>' }] },
      ]);
      assert.deepEqual(t.rich('editor.n', ['b'], { count: 1 }), [
        { tag: 'b', children: [{ text: '1' }] },
        { text: ' line' },
      ]);
      assert.equal(
        t.richHTML('editor.n', { b: inner => `<strong>${inner}</strong>` }, { count: 2 }),
        '<strong>2</strong> lines'
      );
      assert.equal(
        t.richHTML('editor.x', { link: inner => `<a>${inner}</a>` }, { name: '<i>&' }),
        '打开 <a>&lt;i&gt;&amp;</a>'
      );
    }
  )
  .from(
    't.rich falls back to Chinese, or the key, and throws when strict',
    () => ({ 'editor.x': '<b>中</b>' }),
    fallback => {
      const t = I.translator({ locale: 'ja', messages: {}, fallback });
      assert.deepEqual(t.rich('editor.x', ['b']), [{ tag: 'b', children: [{ text: '中' }] }]);
      expectAll
        .deepEqual(t.rich('editor.none', ['b']), [{ text: 'editor.none' }])
        .equal(t.richHTML('editor.none'), 'editor.none');
      const strict = I.translator({ messages: { 'editor.p': '{a}' }, strict: true });
      assert.throws(() => strict.rich('editor.none'), /词条缺少/);
      assert.throws(() => strict.richHTML('editor.p', {}, {}), /缺少参数/);
    }
  );
