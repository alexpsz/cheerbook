'use strict'; // lib/messages.js takes a locale and a catalog; Chinese stays the default and the source.
const { suite, checkEach, assert } = require('./helpers.cjs'),
  M = require('../lib/messages');
const issue = { code: 'textTooLong', path: 'events[2].text', detail: 60 };
const en = {
  'messages.issue.textTooLong': { text: 'The text is too long: at most {detail} characters.', src: 'x' },
  'messages.place.event': 'Cheer {n}',
  'messages.place.join': '{place}: {sentence}',
  'messages.issue.lyricOverlap.readings': 'The reading matches the lyrics.',
};
suite
  .test('without a locale, or with Chinese, every sentence is exactly what it was', () => {
    checkEach(
      M.SENTENCE_CODES,
      code => ({ code, path: 'events[0].text', detail: 'x' }),
      sample => assert.equal(M.issueMessage(sample, 'zh-Hans', en), M.issueMessage(sample))
    );
    assert.equal(M.issueMessage(issue), '第 3 条应援：文字太长了，最多 60 个字。');
    assert.deepEqual(
      [issue].map(M.issueMessage),
      ['第 3 条应援：文字太长了，最多 60 个字。'],
      'Ignore the extra index and array arguments supplied by map'
    );
  })
  .test(
    'another language reads its catalog for the sentence, the place and how they join, and falls back to Chinese per word',
    () => {
      assert.equal(M.issueMessage(issue, 'en', en), 'Cheer 3: The text is too long: at most 60 characters.');
      assert.equal(M.issueSentence(issue, 'en', en), 'The text is too long: at most 60 characters.');
      assert.equal(
        M.issueMessage({ code: 'textRequired', path: 'events[0].text' }, 'en', en),
        'Cheer 1: 请填写文字。',
        'Localize the place on fallback'
      );
      // A place the catalog lacks is Chinese, joined the catalog's way.
      assert.equal(
        M.issueMessage({ code: 'textTooLong', path: 'members[1].name', detail: 32 }, 'en', en),
        '第 2 位成员: The text is too long: at most 32 characters.'
      );
      // lyricOverlap has one sentence per place in the file.
      assert.equal(
        M.sentenceKey({ code: 'lyricOverlap', path: 'events[1].readings.kana[0]' }),
        'messages.issue.lyricOverlap.readings'
      );
      assert.equal(M.sentenceKey({ code: 'lyricOverlap', path: 'credits.note' }), 'messages.issue.lyricOverlap.note');
      assert.equal(M.sentenceKey({ code: 'lyricOverlap', path: 'events[1].text' }), 'messages.issue.lyricOverlap.text');
      assert.equal(
        M.issueSentence({ code: 'lyricOverlap', path: 'events[1].readings.kana[0]' }, 'en', en),
        'The reading matches the lyrics.'
      );
      assert.deepEqual(M.placeOf({ code: 'url', path: 'credits.authors[0].url' }), { kind: 'authorURL', n: 1 });
      assert.deepEqual(M.PLACE_KINDS, ['event', 'member', 'source', 'reference', 'video', 'authorURL']);
    }
  )
  .rows(
    'unknown issue codes stay literal, including names inherited by plain objects',
    () => ['unrecognized', ...Object.getOwnPropertyNames(Object.prototype)],
    code => assert.equal(M.issueMessage({ code, path: 'events[7]' }), `第 8 条应援：问题：${code}`)
  );
