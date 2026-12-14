'use strict'; // File language controls typography independently of the page language.
const { suite, assert, expectAll, ROOT, repoText } = require('./helpers.cjs'),
  { scriptFiles } = require('../tools/files-in'),
  CL = require('../lib/contentlang');
suite
  .test('a text is tagged with the file’s own language when it names one, else its script’s, else not at all', () => {
    assert.equal(CL.textLang('举灯', 'ja'), 'ja', 'Preserve the language declared by the file under §3.1.1');
    expectAll
      .equal(CL.textLang('ハイ！', 'zh-Hant-TW'), 'zh-Hant-TW')
      .equal(CL.textLang('ハイ！', 'ZH-hant'), 'zh-Hant');
    // None, `und`, or a value the reader does not accept: the script decides.
    for (const none of [undefined, null, '', 'und', 'ja_JP', 42])
      assert.equal(CL.textLang('ノンフィクション', none), 'ja', String(none));
    expectAll.equal(CL.textLang('응원법'), 'ko').equal(CL.textLang('いま、月は満ちる'), 'ja');
    assert.equal(
      CL.textLang('整块三文鱼上传 · 大好きゼ'),
      '',
      'Require at least half as many kana as Han characters for Japanese'
    );
    expectAll
      .equal(CL.textLang('合成之歌'), '')
      .equal(CL.textLang('举灯！举灯！'), '')
      .equal(CL.textLang('Oi! Oi! Go!'), '');
    expectAll
      .equal(CL.textLang('合成・甲'), '', 'Middle dots and length marks alone cannot establish Japanese text')
      .equal(CL.textLang('甲・乙'), '');
    assert.equal(CL.textLang(undefined), '');
  })
  .test(
    'the pages and the tools take the language of a text from lib/contentlang.js, none guesses it from the script itself',
    () => {
      const script = /\\p\{Script=(?:Hiragana|Katakana|Hangul)\}|\\u3040|\\uac00/; // Script checks in pages or tools would duplicate the rule.
      // tools/check-cjk.js finds CJK text to count it, not to tag it.
      const found = scriptFiles(ROOT, 'site', 'tools').filter(
        file => file !== 'tools/check-cjk.js' && script.test(repoText(file))
      );
      assert.deepEqual(
        found,
        [],
        '这些文件自己按文字判断语言。请改用 lib/contentlang.js 的 textLang(text, declared)：\n' + found.join('\n')
      );
    }
  );
