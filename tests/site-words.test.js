'use strict'; // Check the pluralized search count in the scripts used on the home and MIX pages.
const { suite, checkEach, assert, expectAll, builtSite, textAt, vm } = require('./helpers.cjs'),
  { word: plainWord } = require('../site/app'),
  I = require('../lib/i18n');
const word = (key, params, words) => plainWord(key, params, words, I.format); // Use the page's shared /i18n-lib.js formatter.
const B = require('../lib/browse');
const zh = {
  locale: 'zh-Hans',
  messages: { 'site.filter.foundCheers': { other: '找到 {count} 份应援' }, 'site.filter.none': '没有找到' },
};
const en = {
  locale: 'en',
  messages: {
    'site.filter.foundCheers': { one: 'Found {count} cheer', other: 'Found {count} cheers' },
    'x.brace': '{{name}} is {name}',
  },
};
suite
  .test('the search count is chosen by the plural rules of the page’s language', () => {
    expectAll
      .equal(word('site.filter.foundCheers', { count: 3 }, zh), '找到 3 份应援')
      .equal(word('site.filter.foundCheers', { count: 1 }, en), 'Found 1 cheer');
    expectAll
      .equal(word('site.filter.foundCheers', { count: 2 }, en), 'Found 2 cheers')
      .equal(word('site.filter.none', {}, zh), '没有找到');
  })
  .test('Korean particles in the count work as everywhere else', () => {
    const ko = { locale: 'ko', messages: { 'site.filter.foundCheers': { other: '{count|을} 찾음' } } };
    expectAll
      .equal(word('site.filter.foundCheers', { count: 3 }, ko), '3을 찾음')
      .equal(word('site.filter.foundCheers', { count: 2 }, ko), '2를 찾음');
    assert.equal(
      word('site.filter.foundCheers', { count: 3 }, ko),
      I.format(ko.messages, 'site.filter.foundCheers', { count: 3 }, { locale: 'ko' })
    );
    assert.equal(
      plainWord('site.filter.none', {}, zh, null),
      '没有找到',
      'A plain label must survive an unavailable formatter'
    );
    assert.equal(plainWord('site.filter.foundCheers', { count: 1 }, zh, null), 'site.filter.foundCheers');
  })
  .test('the generated /i18n-lib.js gives a classic script lib/i18n.js', () => {
    const { out } = builtSite(),
      context = vm.createContext({});
    vm.runInContext(textAt(out, 'i18n-lib.js'), context);
    assert.equal(
      vm.runInContext("CB_I18N.format({ a: '{n|이} 있음' }, 'a', { n: 3 }, { locale: 'ko' })", context),
      '3이 있음'
    );
    checkEach(
      ['index.html', 'mix/index.html', '404.html'],
      page => textAt(out, page),
      (html, page) => {
        // After translations, before site/app.js.
        const at = name => html.indexOf(`src="/${name}?v=`);
        assert.ok(
          at('locale-ready.js') > 0 && at('locale-ready.js') < at('i18n-lib.js') && at('i18n-lib.js') < at('app.js'),
          page
        );
      }
    );
    assert.doesNotMatch(textAt(out, 'editor/index.html'), /i18n-lib/);
  })
  .test('braces are literal when doubled, a missing parameter stays as written, a missing word shows its key', () => {
    expectAll
      .equal(word('x.brace', { name: 'A' }, en), '{name} is A')
      .equal(word('x.brace', {}, en), '{name} is {name}');
    expectAll
      .equal(word('site.filter.absent', {}, en), 'site.filter.absent')
      .equal(word('site.filter.none', {}, undefined), 'site.filter.none');
  })
  .test('video labels name the kinds in the page’s language, Chinese by default', () => {
    const video = { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, kind: 'live' };
    expectAll
      .equal(B.videoLabel(video), 'Bilibili P2 · 现场')
      .equal(B.videoLabel(video, { live: 'Live' }), 'Bilibili P2 · Live');
    assert.equal(B.videoLabel(video, {}), 'Bilibili P2', 'Keep the base label for unknown kinds');
    assert.equal(
      B.videoLabel({ platform: 'youtube', id: 'Synth0Video', kind: 'toString' }, { toString: 'x' }),
      'YouTube'
    );
    assert.deepEqual(B.videoLabels([video, video], { live: 'Live' }), ['Bilibili P2 · Live 1', 'Bilibili P2 · Live 2']);
  });
