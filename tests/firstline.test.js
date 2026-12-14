'use strict'; // Check video start against the position when the first sung line was marked.
const { cue, suite, test, assert, expectAll } = require('./helpers.cjs'),
  VD = require('../lib/video.js'),
  L = require('../lib/lyrics.js');
let createTransport;
test.before(async () => {
  ({ createTransport } = await require('./fixtures/editor-module.cjs')('timesource'));
});
const lrc = lines => L.parseLRC(lines.join('\n'));
suite
  .test('标准算例：首句 6.28 秒、视频 8.28 秒开唱，起点 +2.00 秒', () => {
    const lyrics = lrc([
        '[ti:合成之歌]',
        '[ar:示例组合]',
        '[00:06.28]<00:06.28>合<00:06.60>成<00:07.00>的<00:07.40>第一句',
        '[00:11.00]第二句',
      ]),
      first = VD.firstSungLine(lyrics);
    expectAll
      .equal(first.start, 6.28)
      .equal(first.index, 0)
      .equal(VD.startFromPress({ videoPosition: 8.28, lineStart: first.start }), 2);
  })
  .test('其他偏移：视频起点在后、视频从歌曲中途开始（负偏移）、零偏移', () => {
    assert.equal(
      VD.startFromPress({ videoPosition: 43.45, lineStart: 12.05 }),
      31.4,
      'Subtract the first lyric time from the video position'
    );
    assert.equal(
      VD.startFromPress({ videoPosition: 6.75, lineStart: 12.05 }),
      -5.3,
      'A video missing the opening needs a negative start'
    );
    assert.equal(VD.startFromPress({ videoPosition: 0, lineStart: 4.2 }), -4.2, 'Accept video that begins mid-line');
    assert.equal(VD.startFromPress({ videoPosition: 6.28, lineStart: 6.28 }), 0);
    assert.ok(Object.is(VD.startFromPress({ videoPosition: 6.28, lineStart: 6.28 }), 0), '不是 −0');
  })
  .test('播放中点按：反应时间只扣一次，并按播放速度换成视频秒数', () => {
    assert.equal(
      VD.startFromPress({ videoPosition: 8.46, lineStart: 6.28, lag: 0.18 }),
      2,
      'Subtract 180 ms of reaction time'
    );
    assert.equal(
      VD.startFromPress({ videoPosition: 8.37, lineStart: 6.28, lag: 0.18, rate: 0.5 }),
      2,
      'Half speed means only 90 ms passed'
    );
    assert.equal(
      VD.startFromPress({ videoPosition: 8.28, lineStart: 6.28, lag: 0 }),
      2,
      'Paused presses require no compensation'
    );
    assert.equal(VD.startFromPress({ videoPosition: 8.28, lineStart: 6.28, lag: -1 }), 2, 'Ignore nonpositive lag');
    assert.equal(VD.startFromPress({ videoPosition: 8.28, lineStart: 6.28, lag: NaN }), 2);
  })
  .test('舍入只在相减之后做一次：先到毫秒去掉浮点误差，再到十分之一秒，正负对称', () => {
    assert.equal(
      VD.startFromPress({ videoPosition: 8.33, lineStart: 6.28 }),
      2.1,
      'Round 8.33 − 6.28 away from zero at 2.05'
    );
    expectAll
      .equal(VD.startFromPress({ videoPosition: 8.32, lineStart: 6.28 }), 2)
      .equal(VD.startFromPress({ videoPosition: 4.23, lineStart: 6.28 }), -2.1);
    assert.equal(VD.startFromPress({ videoPosition: 4.24, lineStart: 6.28 }), -2);
    // A press 0.04 s either side of 8.28 still gives 2.0: rounding absorbs it instead of piling up.
    for (const at of [8.24, 8.25, 8.31, 8.32])
      assert.equal(VD.startFromPress({ videoPosition: at, lineStart: 6.28 }), 2, String(at));
    assert.equal(VD.startFromPress({ videoPosition: 12.34 }), 12.3, 'Setting the start uses the song’s zero point');
    assert.equal(VD.startFromPress({ videoPosition: 12.36, lag: 0.2 }), 12.2);
  })
  .test('起点超出格式范围或输入不是数时不给值', () => {
    expectAll
      .equal(VD.startFromPress({ videoPosition: 0, lineStart: 7300 }), null)
      .equal(VD.startFromPress({ videoPosition: NaN, lineStart: 6.28 }), null);
    assert.equal(VD.startFromPress({ videoPosition: 8.28, lineStart: undefined }), 8.3);
    expectAll.equal(VD.startFromPress({ videoPosition: 8.28, lineStart: null }), null).equal(VD.startFromPress(), null);
  })
  .from(
    '首句跳过元数据、空白、器乐标记、标题行与没有时间的行',
    () =>
      lrc([
        '[ti:合成之歌]',
        '[ar:示例组合]',
        '[00:00.00]合成之歌 - 示例组合',
        '[00:00.50]作词：某某',
        '[00:00.80]作曲 : 某某',
        '[00:01.00]Arranged by Someone',
        '[00:01.20]',
        '[00:01.50]   ',
        '[00:02.00]♪～',
        '[00:02.50]（前奏）',
        '[00:03.00][Instrumental]',
        '[00:03.20]・・・',
        '[00:04.75]真正的第一句',
        '[00:09.00]第二句',
      ]),
    lyrics => {
      const first = VD.firstSungLine(lyrics);
      assert.deepEqual({ start: first.start, text: first.text }, { start: 4.75, text: '真正的第一句' });
      const mixed = {
        lines: [
          { text: '没有时间' },
          cue.line(-0.5, '负的时间'),
          cue.line(NaN, '坏时间'),
          cue.line(7.1, '有时间的一句'),
        ],
        meta: {},
      };
      expectAll
        .equal(VD.firstSungLine(mixed).start, 7.1, 'Skip untimed lines and negative times after applying offset')
        .equal(VD.firstSungLine(mixed).index, 3);
    }
  )
  .test('有逐字时间时取第一个有文字的字的起点', () => {
    const lyrics = {
      lines: [
        {
          start: 5.9,
          text: '合成 第一句',
          words: [cue.line(5.9, ' '), cue.line(6.28, '合成'), cue.line(6.9, '第一句')],
        },
      ],
      meta: {},
    };
    assert.equal(VD.firstSungLine(lyrics).start, 6.28);
    assert.equal(
      VD.firstSungLine({ lines: [{ start: 3.5, text: '一句', words: [{ text: '一句' }] }], meta: {} }).start,
      3.5
    );
  })
  .from(
    '标题只在同时含歌名与艺人时才当标题行；只是唱到歌名的一句照常算',
    () => ({ ti: '月光', ar: '示例组合' }),
    meta => {
      expectAll
        .equal(VD.isSungText('月光 - 示例组合', meta), false)
        .equal(VD.isSungText('月光', meta), true)
        .equal(VD.isSungText('月光', {}), true);
      expectAll
        .equal(VD.isSungText('Music is my life', {}), true, '以 Music 开头但不是署名的歌词')
        .equal(VD.isSungText('music', {}), false);
      assert.equal(VD.isSungText('Music: 某某', {}), false);
    }
  )
  .test('平台常见的署名与声明行不当首句；形似署名的真唱行照常算', () => {
    for (const text of [
      '混音师：某某',
      '录音师：某某',
      '母带：某某',
      'Guitar：Someone',
      'Bass: Someone',
      'Programming：Someone',
      'TME享有本翻译作品的著作权',
      'Music by Someone',
    ])
      assert.equal(VD.isSungText(text, {}), false, text);
    for (const text of ['Music by the sea 合成的一句', '合成的歌词，一直唱下去', 'ねえ、聞いて', '月光'])
      assert.equal(VD.isSungText(text, { ti: '月', ar: '光' }), true, text);
    assert.equal(
      VD.firstSungLine(lrc(['[00:00.00]混音师：某某', '[00:00.40]母带：某某', '[00:05.10]合成的第一句'])).start,
      5.1
    );
  })
  .test('找不到首句时返回 null，不按零秒算', () => {
    expectAll.equal(VD.firstSungLine(null), null).equal(VD.firstSungLine({ lines: [], meta: {} }), null);
    assert.equal(VD.firstSungLine(L.parsePlain('第一句\n第二句')), null, 'Plain lyrics have no timestamps');
    assert.equal(
      VD.firstSungLine(lrc(['[00:00.00]作词：某某', '[00:01.00]（间奏）', '[00:02.00]♪'])),
      null,
      'Ignore credits and instrumental marks'
    );
  })
  .from(
    '对齐只改视频起点：歌曲时间整体平移，应援与歌词时间不变',
    () => [
      { start: 6.28, end: 7 },
      { start: 30.5, end: 32 },
    ],
    cheers => {
      const lyrics = lrc(['[00:06.28]第一句', '[00:30.50]后面一句']),
        before = JSON.stringify({ cheers, lyrics });
      const player = {
        at: 0,
        paused: true,
        position() {
          return this.at;
        },
        duration() {
          return 300;
        },
        play() {},
        pause() {},
        seek(to) {
          this.at = to;
        },
        setRate() {},
      };
      const transport = createTransport(
        { addEventListener() {}, paused: true },
        { now: () => 0, schedule: () => 0, cancel: () => {} }
      );
      transport.useVideo(player, 0);
      player.at = 8.28;
      transport.setVideoOffset(
        VD.startFromPress({ videoPosition: transport.videoPosition(), lineStart: VD.firstSungLine(lyrics).start })
      );
      expectAll
        .equal(transport.videoOffset, 2)
        .ok(
          Math.abs(transport.position() - 6.28) < 1e-9,
          'The chosen line must play at the pressed position after alignment'
        );
      player.at = 32.5;
      assert.ok(Math.abs(transport.position() - 30.5) < 1e-9);
      assert.equal(JSON.stringify({ cheers, lyrics }), before);
      transport.useVideo(player, 2); // A start already kept (+2.00) is used as it is: loading it again needs no press.
      assert.equal(VD.loadedSongStart({ mode: 'youtube', link: cue.youtube('abcdefghijk') }, transport.videoOffset), 2);
    }
  )
  .test('日文、韩文不带分隔符的署名行不算演唱，以这些字开头的歌词照常算', () => {
    [
      '作詞 合成太郎',
      '作詞　合成太郎',
      '作詞・作曲 合成',
      '作詞作曲 合成',
      '（作曲 合成）',
      '작사 홍길동',
      '작사/작곡 홍길동',
      '작사·작곡 홍길동',
      '편곡 By 홍길동',
      '작곡 : 홍길동',
      '작사／홍길동',
    ].forEach(line => assert.equal(VD.isSungText(line, {}), false, line));
    for (const line of [
      '作詞したい夜に',
      '作曲家になりたい',
      '작사가의 꿈',
      '작곡하는 밤이야',
      '曲がり角で',
      '词 不达意',
      '노래/사랑',
    ])
      assert.equal(VD.isSungText(line, {}), true, line);
    assert.equal(VD.isSungText('作詞 ' + 'あ'.repeat(60), {}), true, 'A long lyric may begin with a credit label');
  })
  .test('一个署名词加空格开头的短句照常算演唱；明确的署名形式仍跳过', () => {
    for (const line of [
      '작곡 수업은 끝났어',
      '작곡 해볼까',
      '작곡 시작해',
      '作詞 あなたへ',
      '作曲　夢を描く',
      '编曲 我们的故事',
    ])
      assert.equal(VD.isSungText(line, {}), true, line);
    for (const line of [
      '作曲 Saku',
      '作词 某某',
      '编曲 ヒャダイン',
      '（作曲 合成）',
      '作詞・作曲 合成',
      '편곡 by 홍길동',
      '작사 홍길동',
    ])
      assert.equal(VD.isSungText(line, {}), false, line);
    const lyrics = { lines: [cue.line(3, '작곡 수업은 끝났어'), cue.line(8, '다음 줄')], meta: {} };
    assert.equal(VD.firstSungLine(lyrics).start, 3, 'Align to the first Korean line at 3 s');
  });
for (const credit of ['[作曲 合成]', '［작곡 합성］'])
  suite.from(
    `对齐首句跳过第 3 秒的方括号署名 ${credit}`,
    () => VD.firstSungLine(lrc([`[00:03.00]${credit}`, '[00:08.00]合成首句'])),
    first => {
      expectAll.equal(first.start, 8).equal(VD.startFromPress({ videoPosition: 13, lineStart: first.start }), 5);
    }
  );
