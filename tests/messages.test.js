'use strict'; // Every issue code the format can report has a sentence, and places read as Liveglow's do.
const { suite, assert, expectAll, repoText } = require('./helpers.cjs'),
  { issueMessage, issueSentence, issuePlace, isWarning, SENTENCE_CODES } = require('../lib/messages');
suite
  .from(
    'every error and warning code in the spec has a sentence',
    () => repoText('spec/README.md'),
    spec => {
      const section = spec.slice(spec.indexOf('## 7.'), spec.indexOf('## 8.')),
        codes = [...section.matchAll(/^\| `([A-Za-z]+)`/gm)].map(match => match[1]);
      assert.ok(codes.length > 40);
      for (const code of codes) assert.ok(SENTENCE_CODES.includes(code), code);
      for (const code of ['lyricOverlap', 'lyricsUnchecked']) assert.ok(SENTENCE_CODES.includes(code), code);
    }
  )
  .test('places are named in words', () => {
    assert.equal(issueMessage({ code: 'textRequired', path: 'events[2].text' }), '第 3 条应援：请填写文字。');
    assert.equal(
      issueMessage({ code: 'memberName', path: 'members[0].name' }),
      '第 1 位成员：请填写成员名字（最多 32 个字）。'
    );
    assert.equal(
      issueMessage({ code: 'url', path: 'credits.authors[1].url' }),
      '第 2 位作者的链接：链接需要以 http:// 或 https:// 开头，并且是有效的网址。'
    );
    assert.equal(issuePlace({ code: 'authorName', path: 'credits.authors[0].name' }), null);
    assert.equal(issuePlace({ code: 'url', path: 'credits.references[1].url' }), '第 2 个参考资料');
    assert.equal(
      issueMessage({ code: 'textTooLong', path: 'events[0].text', detail: 60 }),
      '第 1 条应援：文字太长了，最多 60 个字。'
    );
    expectAll
      .equal(issueMessage({ code: 'songTitle', path: 'song.title' }), '缺少歌名。')
      .equal(isWarning({ code: 'readings' }), true);
    assert.equal(isWarning({ code: 'eventTime' }), false);
    assert.equal(issueMessage({ code: 'duplicateVideo', path: 'videos[1]' }), '第 2 个对时视频：同一个视频写了两次。');
    assert.equal(issueMessage({ code: 'tooManyVideos', path: 'videos' }), '对时视频太多了，最多 4 个。');
    expectAll.equal(isWarning({ code: 'unknownPlatform' }), true).equal(isWarning({ code: 'videoStart' }), false);
  })
  .test('a lyric overlap says how to fix it where it was found', () => {
    assert.match(issueMessage({ code: 'lyricOverlap', path: 'events[28].text' }), /^第 29 条应援：.*跟唱这一句/);
    assert.match(issueMessage({ code: 'lyricOverlap', path: 'events[0].readings' }), /^第 1 条应援：读音/);
    assert.match(issueMessage({ code: 'lyricOverlap', path: 'credits.note' }), /^制作说明/);
    expectAll
      .equal(issueSentence({ code: 'textRequired', path: 'events[2].text' }), '请填写文字。')
      .equal(isWarning({ code: 'lyricOverlap' }), true);
  });
