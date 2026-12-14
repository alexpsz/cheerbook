'use strict'; // lib/subtitles.js: the ASS, SRT and timestamp exports of a cheer chart. Synthetic data only.
const {
    cue,
    suite,
    pairs,
    checkEach,
    assert,
    expectAll,
    ROOT,
    repoText,
    scriptsAt,
    editorFiles,
  } = require('./helpers.cjs'),
  S = require('../lib/subtitles');
const { flat } = require('./fixtures/source.cjs');
const { convertASS } = require('../lib/karaoke'),
  { parseLRC } = require('../lib/lyrics'),
  cheer = require('../lib/cheer'),
  E = require('../lib/editor');
const MEMBERS = [cue.member('a', '成员甲', '#E7BD19'), cue.member('b', '成员乙', '#1D9ADD')];
const chart = (events, extra = {}) => ({
  song: cue.song(7200, '合成曲目', '合成组合'),
  offset: 0,
  members: MEMBERS,
  events,
  credits: { authors: [{ name: '合成作者' }], permission: 'original', sources: [{ kind: 'self' }] },
  ...extra,
});
/** The Dialogue lines of an ASS export, each `{ start, end, style, name, text }`. */
const dialogues = ass =>
  ass
    .split('\r\n')
    .filter(line => line.startsWith('Dialogue: '))
    .map(line => {
      const cells = line.slice(10).split(',');
      return { start: cells[1], end: cells[2], style: cells[3], name: cells[4], text: cells.slice(9).join(',') };
    });
/** The cues of an SRT export, each `{ index, start, end, text }`. */ const srtCues = srt =>
  srt
    .split('\r\n\r\n')
    .filter(Boolean)
    .map(block => {
      const [index, times, ...text] = block.replace(/\r\n$/, '').split('\r\n'),
        [start, end] = times.split(' --> ');
      return { index: Number(index), start, end, text: text.join('\n') };
    });
const kSum = text => [...text.matchAll(/\\k(\d+)/g)].reduce((total, match) => total + Number(match[1]), 0);
suite
  .test('时间换算只有一处：歌曲时间 = 应援时间 − offset，视频时间再加上歌曲在视频里的起点', () => {
    expectAll.equal(S.position({ offset: 0 }, 10), 10).equal(S.position({ offset: 0.25 }, 10), 9.75);
    expectAll
      .equal(S.position({ offset: 0.25 }, 10, 12.5), 22.25)
      .equal(S.position({ offset: -1 }, 10, -3), 8)
      .equal(S.position({}, 10, null), 10);
    const file = { offset: 0.4 },
      start = 7.5,
      video = 30;
    assert.equal(S.position(file, video - start + file.offset, start), video, '按规格 §3.6 将应援时间换算回视频位置');
  })
  .from(
    'ASS：逐词 \\k 按 steps 点亮，开头晚起的词前有空拍，时长加起来正好是整条',
    () => S.toASS(chart([cue.mix(1, 3, '甲！乙！丙！', { steps: [0.2, 0.9, 1.5] })])),
    ass => {
      assert.ok(ass.startsWith('\uFEFF[Script Info]\r\n'));
      assert.ok(!/[^\r]\n/.test(ass), '每行以 CR LF 结尾');
      const [line] = dialogues(ass);
      assert.deepEqual([line.start, line.end, line.style], ['0:00:01.00', '0:00:03.00', 'Mix']);
      expectAll.equal(line.text, String.raw`{\k20}{\k70}甲！{\k60}乙！{\k50}丙！`).equal(kSum(line.text), 200);
    }
  )
  .from(
    'ASS：没有 steps 的事件在时长内均分；零碎的时间四舍五入后不漂移',
    () => [
      cue.call(10, 11, 'Hey! Hey! Hey!'),
      cue.call(5.893972727, 8.533112871, '甲！乙！丙！丁！戊！己！庚！', {
        steps: [0, 0.3331, 0.6662, 0.9993, 1.3324, 1.6655, 1.9986],
      }),
    ],
    events => {
      const [odd, even] = dialogues(S.toASS(chart(events)));
      assert.equal(even.text, String.raw`{\k33}Hey!{\k34} Hey!{\k33} Hey!`);
      expectAll.deepEqual([odd.start, odd.end], ['0:00:05.89', '0:00:08.53']).equal(kSum(odd.text), 853 - 589);
    }
  )
  .from(
    'ASS 能被本仓库的 ASS 导入读回同样的词与时间',
    () => S.toASS(chart([cue.mix(1, 3, '甲！乙！丙！', { steps: [0.2, 0.9, 1.5] }), cue.call(4, 5, 'Hey! Hey!')])),
    ass => {
      assert.deepEqual(
        parseLRC(convertASS(ass, '').text).lines.map(line =>
          line.words.map(word => [word.start, word.end, word.text.trim()])
        ),
        [
          [
            [1.2, 1.9, '甲！'],
            [1.9, 2.5, '乙！'],
            [2.5, 3, '丙！'],
          ],
          [
            [4, 4.5, 'Hey!'],
            [4.5, 5, 'Hey!'],
          ],
        ]
      );
    }
  )
  .from(
    '重叠的事件各成一条，按开始、结束、原顺序排',
    () => [cue.note(2, 6, '举灯'), cue.mix(1, 5, '甲！乙！'), cue.call(2, 4, '丙！')],
    events => {
      assert.deepEqual(
        dialogues(S.toASS(chart(events))).map(line => [line.start, line.end, line.style]),
        [
          ['0:00:01.00', '0:00:05.00', 'Mix'],
          ['0:00:02.00', '0:00:04.00', 'Call'],
          ['0:00:02.00', '0:00:06.00', 'Note'],
        ]
      );
      assert.deepEqual(
        srtCues(S.toSRT(chart(events))).map(cue => [cue.index, cue.start, cue.end, cue.text]),
        [
          [1, '00:00:01,000', '00:00:05,000', '甲！乙！'],
          [2, '00:00:02,000', '00:00:04,000', '丙！'],
          [3, '00:00:02,000', '00:00:06,000', '举灯'],
        ]
      );
      assert.equal(S.toTimestamps(chart(events)), '0:01 甲！乙！\n0:02 丙！\n0:02 举灯\n');
    }
  )
  .from(
    '成员色：只有一位成员的事件用他的颜色点亮；没有成员、多位成员或颜色不能用时用默认色',
    () => [...MEMBERS, cue.member('c', '成员丙', 'red'), { id: 'd', name: '成员丁' }],
    members => {
      const events = [
        cue.call(1, 2, '{name}！', { members: ['a'] }),
        cue.call(3, 4, '{name}！', { members: ['a', 'b'] }),
        cue.call(5, 6, '丙！', { members: ['c'] }),
        cue.call(7, 8, '丁！', { members: ['d'] }),
        cue.call(9, 10, '无！'),
        cue.note(11, 12, '换色', { members: ['b'] }),
      ];
      assert.deepEqual(
        dialogues(S.toASS(chart(events, { members }))).map(line => [line.name, line.text]),
        [
          ['成员甲', String.raw`{\1c&H19BDE7&\k100}成员甲！`],
          ['成员甲・成员乙', String.raw`{\k100}成员甲・成员乙！`],
          ['成员丙', String.raw`{\k100}丙！`],
          ['成员丁', String.raw`{\k100}丁！`],
          ['', String.raw`{\k100}无！`],
          ['成员乙', String.raw`{\1c&HDD9A1D&}换色`],
        ]
      );
    }
  )
  .from(
    '成员色太暗时提亮到在黑色描边上看得清，不改文件里的颜色',
    () => [cue.member('n', '成员戊', '#014A8F')],
    members => {
      const [line] = dialogues(S.toASS(chart([cue.call(1, 2, '戊！', { members: ['n'] })], { members })));
      expectAll.notEqual(/\\1c&H([0-9A-F]{6})&/.exec(line.text)[1], '8F4A01').equal(members[0].color, '#014A8F');
    }
  )
  .from(
    '超过一小时：三种格式都写出小时',
    () => [cue.call(3725.5, 3727, '甲！'), cue.call(12, 13, '乙！')],
    events => {
      assert.deepEqual(
        dialogues(S.toASS(chart(events))).map(line => [line.start, line.end]),
        [
          ['0:00:12.00', '0:00:13.00'],
          ['1:02:05.50', '1:02:07.00'],
        ]
      );
      assert.deepEqual(
        srtCues(S.toSRT(chart(events))).map(cue => [cue.start, cue.end]),
        [
          ['00:00:12,000', '00:00:13,000'],
          ['01:02:05,500', '01:02:07,000'],
        ]
      );
      assert.equal(S.toTimestamps(chart(events)), '0:12 乙！\n1:02:05 甲！\n');
      assert.equal(
        dialogues(S.toASS(chart(events), { songStart: 3600 }))[0].start,
        '1:00:12.00',
        '歌曲在视频一小时处开始'
      );
      assert.equal(srtCues(S.toSRT(chart(events), { songStart: 86400 }))[0].start, '24:00:12,000');
      assert.deepEqual(
        [S.assClock(359999), S.srtClock(3599999), S.stampClock(3599.99), S.stampClock(59.999999)],
        ['0:59:59.99', '00:59:59,999', '59:59', '1:00']
      );
    }
  )
  .from(
    '文字里的换行与特殊字符：不会变成 ASS 或 SRT 的命令，也不会把一条切成两条',
    () => String.raw`{{\an8}}上\N行` + '\r\n\n<i>下</i> --> \\h行\u2028尾\t巴\u0007',
    text => {
      const events = [cue.note(1, 2, text)],
        [line] = dialogues(S.toASS(chart(events)));
      expectAll
        .equal(line.text, String.raw`｛＼an8｝上＼N行\N<i>下</i> --> ＼h行\N尾 巴`)
        .ok(!/[{}]/.test(line.text), 'ASS 文字里没有花括号');
      const srt = S.toSRT(chart(events));
      assert.deepEqual(srtCues(srt), [
        {
          index: 1,
          start: '00:00:01,000',
          end: '00:00:02,000',
          text: '｛＼an8｝上＼N行\n＜i＞下＜/i＞ --＞ ＼h行\n尾 巴',
        },
      ]);
      assert.ok(
        !/[{}<>\\]/.test(srtCues(srt)[0].text),
        'SRT 文字里没有花括号、尖括号和反斜杠（有的播放器把 \\N 当换行）'
      );
      assert.equal(srt.split('\r\n\r\n').filter(Boolean).length, 1, '空行不会提前结束这一条');
      assert.equal(S.toTimestamps(chart(events)), String.raw`0:01 {\an8}上\N行 <i>下</i> --> \h行 尾 巴` + '\n');
      const [word] = dialogues(S.toASS(chart([cue.call(1, 2, 'a\\Nb{{c}}！d\ne！')])));
      assert.equal(word.text, String.raw`{\k50}a＼Nb｛c｝！{\k50}d\Ne！`, '逐词字幕也要转义反斜杠、花括号和换行');
    }
  )
  .from(
    'ASS 的 Name 栏、标题与注释各占一行、不带逗号或换行',
    () => [cue.member('a', '甲,乙\n丙', '#E7BD19')],
    members => {
      const ass = S.toASS(
        chart([cue.call(1, 2, '{name}！', { members: ['a'] })], { members, song: cue.song(60, '曲\n目', '组,合') }),
        { comment: '第一行\r\n\n第二行\nDialogue: 0,0:00:00.00,0:00:09.00,Mix,,0,0,0,,假的' }
      );
      assert.deepEqual(ass.split('\r\n').slice(1, 5), [
        '; 第一行',
        '; 第二行',
        '; Dialogue: 0,0:00:00.00,0:00:09.00,Mix,,0,0,0,,假的',
        'Title: 曲 目 - 组,合',
      ]);
      const lines = dialogues(ass);
      expectAll
        .equal(lines.length, 1)
        .equal(lines[0].name, '甲，乙 丙')
        .equal(lines[0].text, String.raw`{\1c&H19BDE7&\k100}甲,乙 丙！`);
    }
  )
  .from(
    '{name} 这类占位填上成员名；{{ }} 是花括号本身',
    () => [
      cue.mix(1, 3, '{name}！{name:b}！{{ok}}！', { members: ['a', 'b'], steps: [0, 0.5, 1] }),
      cue.note(4, 5, '给{name:a}举灯'),
    ],
    events => {
      const [mix, note] = dialogues(S.toASS(chart(events)));
      assert.equal(mix.text, String.raw`{\k50}成员甲・成员乙！{\k50}成员乙！{\k100}｛ok｝！`);
      assert.equal(note.text, '给成员甲举灯');
      const srt = S.toSRT(chart(events));
      assert.deepEqual(
        srtCues(srt).map(cue => cue.text),
        ['成员甲・成员乙！成员乙！｛ok｝！', '给成员甲举灯']
      );
      assert.equal(S.toTimestamps(chart(events)), '0:01 成员甲・成员乙！成员乙！{ok}！\n0:04 给成员甲举灯\n');
      for (const out of [S.toASS(chart(events)), srt, S.toTimestamps(chart(events))])
        assert.ok(!out.includes('{name'), '占位都已填上');
    }
  )
  .from(
    '词之间原文有空白就留一个空格，没有就不加',
    () => [cue.call(1, 2, 'Hey!  Hey!'), cue.call(3, 4, '甲！乙！'), cue.call(5, 6, '（合成！ ）甲！')],
    events => {
      assert.deepEqual(
        dialogues(S.toASS(chart(events))).map(line => line.text),
        [String.raw`{\k50}Hey!{\k50} Hey!`, String.raw`{\k50}甲！{\k50}乙！`, String.raw`{\k50}（合成！）{\k50}甲！`]
      );
      assert.deepEqual(cheer.words('（合成！ ）甲！'), ['（合成！）', '甲！']);
    }
  )
  .from(
    '跟唱只写标签，没有文字；没给标签时写 ♪',
    () => [cue.echo(1, 3), { start: 4, end: 5, kind: 'call', echo: true, members: ['a'] }],
    events => {
      const lines = dialogues(S.toASS(chart(events), { echoLabel: '跟唱' }));
      assert.deepEqual(
        lines.map(line => [line.style, line.text]),
        [
          ['Call', '跟唱'],
          ['Call', String.raw`{\1c&H19BDE7&}跟唱`],
        ]
      );
      assert.deepEqual(
        srtCues(S.toSRT(chart(events), { echoLabel: '跟唱' })).map(cue => cue.text),
        ['跟唱', '跟唱']
      );
      expectAll
        .equal(S.toTimestamps(chart(events), { echoLabel: '跟唱' }), '0:01 跟唱\n0:04 跟唱\n')
        .equal(S.toTimestamps(chart(events.slice(0, 1))), '0:01 ♪\n');
    }
  )
  .from(
    '演唱段落默认不导出；要了才有，ASS 里每个名字用自己的颜色，时间点列表里始终没有',
    () => [cue.part(1, 5, ['a', 'b']), cue.call(2, 3, '甲！'), cue.part(6, 7, ['ghost'])],
    events => {
      assert.deepEqual(
        dialogues(S.toASS(chart(events))).map(line => line.style),
        ['Call']
      );
      assert.deepEqual(
        dialogues(S.toASS(chart(events), { parts: true })).map(line => [line.style, line.name, line.text]),
        [
          ['Part', '成员甲・成员乙', String.raw`{\1c&H19BDE7&}成员甲・{\1c&HDD9A1D&}成员乙`],
          ['Call', '', String.raw`{\k100}甲！`],
        ]
      );
      assert.deepEqual(
        srtCues(S.toSRT(chart(events), { parts: true })).map(cue => cue.text),
        ['♪ 成员甲・成员乙', '甲！']
      );
      assert.equal(S.toTimestamps(chart(events), { parts: true }), '0:02 甲！\n');
    }
  )
  .from(
    '视频时间：整条时间轴挪到视频上；开头之前的不导出并计数，跨过 0 秒的从 0 开始',
    () => [cue.call(0.5, 1.5, '早！'), cue.mix(2, 4, '甲！乙！', { steps: [0, 1] }), cue.call(10, 11, '丙！')],
    events => {
      const file = chart(events, { offset: 0.5 });
      assert.deepEqual(
        S.cues(file).cues.map(cue => [cue.start, cue.end]),
        [
          [0, 1],
          [1.5, 3.5],
          [9.5, 10.5],
        ],
        '歌曲时间须减去文件偏移'
      );
      const moved = S.cues(file, { songStart: -3 });
      assert.equal(moved.skipped, 1, '起点为负三秒时视频从歌曲第三秒开始');
      assert.deepEqual(
        moved.cues.map(cue => [cue.start, cue.end, cue.words.map(word => word.start)]),
        [
          [0, 0.5, [0, 0]],
          [6.5, 7.5, [6.5]],
        ]
      );
      const [first] = dialogues(S.toASS(file, { songStart: -3 }));
      assert.deepEqual(
        [first.start, first.end, first.text],
        ['0:00:00.00', '0:00:00.50', String.raw`{\k0}甲！{\k50}乙！`]
      );
      assert.deepEqual(
        srtCues(S.toSRT(file, { songStart: 12.25 })).map(cue => cue.start),
        ['00:00:12,250', '00:00:13,750', '00:00:21,750']
      );
      assert.equal(S.toTimestamps(file, { songStart: 12.25 }), '0:12 早！\n0:13 甲！乙！\n0:21 丙！\n');
    }
  )
  .test('视频时间：歌曲开始之前的不导出，和歌曲时间删掉的是同一批', () => {
    // 偏移 2 秒，前两条早于或跨过零点。视频未到 start 时歌曲没开始（§3.6）。
    const file = chart(
      [cue.call(0.5, 1.5, '早！'), cue.mix(0.5, 3, '甲！乙！', { steps: [0, 2] }), cue.call(5, 6, '丙！')],
      { offset: 2 }
    );
    const song = S.cues(file),
      video = S.cues(file, { songStart: 10 });
    assert.equal(song.skipped, 1);
    assert.deepEqual(
      song.cues.map(cue => [cue.start, cue.end, cue.words.map(word => word.start)]),
      [
        [0, 1, [0, 0.5]],
        [3, 4, [3]],
      ]
    );
    assert.equal(video.skipped, 1, '每条记录都应推迟十秒，前十秒不应出现应援');
    assert.deepEqual(
      video.cues.map(cue => [cue.start, cue.end, cue.words.map(word => word.start)]),
      [
        [10, 11, [10, 10.5]],
        [13, 14, [13]],
      ]
    );
    assert.equal(S.toTimestamps(file, { songStart: 10 }), '0:10 甲！乙！\n0:13 丙！\n');
  });
suite
  .from(
    '许可的显示名只认自己列出的三个：别的字符串查不到，不会查出对象自带的东西',
    () => require('../lib/paths'),
    ({ LICENSE_NAMES, licenseName }) => {
      assert.deepEqual(Object.keys(LICENSE_NAMES), ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0']);
      for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'MIT'])
        assert.equal(LICENSE_NAMES[name], undefined, name);
      assert.ok(Object.isFrozen(LICENSE_NAMES));
      assert.deepEqual(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'MIT', 'constructor'].map(licenseName), [
        'CC0',
        'CC BY 4.0',
        'CC BY-SA 4.0',
        'MIT',
        'constructor',
      ]); // 只查 licenseName，其他值原样显示。
      [
        'site/editor/mix.js',
        'site/editor/subtitle-export.js',
        'tools/build-pages.js',
        'tools/build-site.js',
        'tools/embed-page.js',
      ].forEach(file => assert.ok(!/LICENSE_NAMES/.test(repoText(file)), file + ' 不自带许可名表，也不自己查表'));
    }
  )
  .from(
    '时间点列表：同一秒里紧挨着重复的一行只写一次；什么都没有时是空串',
    () => [cue.call(1.1, 1.4, '嘿！'), cue.call(1.5, 1.9, '嘿！'), cue.call(2.1, 2.4, '嘿！')],
    events => {
      expectAll
        .equal(S.toTimestamps(chart(events)), '0:01 嘿！\n0:02 嘿！\n')
        .equal(S.toTimestamps(chart([])), '')
        .equal(S.toSRT(chart([])), '');
      assert.deepEqual(dialogues(S.toASS(chart([]))), []);
    }
  )
  .from(
    '不认识的种类、缺文字或缺时间的事件不导出，也不报错',
    () => [
      { start: 1, end: 2, kind: 'wave', text: '挥手' },
      { start: 1, end: 2, kind: 'call' },
      cue.call('x', 2, '甲！'),
      cue.call(3, 4, '{name}！', { members: ['ghost'] }),
      cue.call(5, 6, '乙！'),
    ],
    events => {
      assert.deepEqual(
        S.cues(chart(events)).cues.map(cue => cue.text),
        ['！', '乙！']
      );
      assert.deepEqual(S.cues({ song: {}, events: [cue.note(1, 2, ' \n ')] }), { cues: [], skipped: 0 });
    }
  )
  .from(
    '导出只来自应援事件：谱面对象上别的内容（哪怕是歌词）不会进任何一种输出',
    () => '合成参考歌词这段只在本地校对',
    lyric => {
      const file = chart([cue.echo(1, 3), cue.call(4, 5, '甲！')]);
      Object.assign(file, { lyrics: { lines: [{ start: 1, end: 3, text: lyric }] }, lyricsText: '[00:01.00]' + lyric }); // 导出忽略挂在对象上的歌词。
      file.credits.note = lyric;
      [
        S.toASS(file, { echoLabel: '跟唱', parts: true }),
        S.toSRT(file, { echoLabel: '跟唱', parts: true }),
        S.toTimestamps(file, { echoLabel: '跟唱' }),
      ].forEach(out => assert.ok(!out.includes(lyric) && !out.includes('歌词'), '输出里没有歌词'));
    }
  )
  .test('署名：按授权与许可给出该怎么署名；没投稿、也没写许可的不声称任何许可', () => {
    const credits = (permission, extra = {}) =>
      chart([], {
        credits: {
          authors: [{ name: '合成作者' }, { name: ' 第二\n作者 ' }],
          permission,
          sources: [{ kind: 'self' }],
          ...extra,
        },
      });
    const authors = ['合成作者', '第二 作者'];
    // 自己做的、没写许可：社区库里的（published）按库的规则是 CC BY 4.0；本机的草稿没有授出过许可。
    assert.deepEqual(S.credit(credits('original'), { published: true }), {
      authors,
      license: 'CC-BY-4.0',
      kind: 'attribution',
    });
    assert.deepEqual(S.credit(credits('original')), { authors, license: null, kind: 'own' });
    assert.deepEqual(S.credit(E.newChart(cue.song(60, '合成之歌', '合成组合'), '合成作者')), {
      authors: ['合成作者'],
      license: null,
      kind: 'own',
    });
    for (const published of [false, true]) {
      // 文件自己写了许可：不管投没投稿都照写。
      assert.deepEqual(S.credit(credits('original', { license: 'CC-BY-SA-4.0' }), { published }), {
        authors,
        license: 'CC-BY-SA-4.0',
        kind: 'attribution',
      });
      assert.deepEqual(S.credit(credits('original', { license: 'CC0-1.0' }), { published }), {
        authors,
        license: 'CC0-1.0',
        kind: 'free',
      });
      assert.deepEqual(
        S.credit(credits('open-license', { license: 'CC-BY-4.0', sources: [{ kind: 'video' }] }), { published }).kind,
        'attribution'
      );
      assert.deepEqual(S.credit(credits('consented', { sources: [{ kind: 'call-sheet' }] }), { published }), {
        authors,
        license: null,
        kind: 'consented',
      });
      // 只在本机使用的文件（规格 §9）：没有可以公开使用的许可。
      for (const permission of ['public-only', 'official', 'unknown'])
        assert.deepEqual(S.credit(credits(permission), { published }).kind, 'restricted');
      assert.deepEqual(S.credit(credits('original', { sources: [{ kind: 'video' }] }), { published }), {
        authors,
        license: null,
        kind: 'restricted',
      });
    }
    assert.deepEqual(
      S.credit(credits('original', { license: ' ' })),
      { authors, license: null, kind: 'own' },
      '空许可视同未填写'
    );
    assert.deepEqual(S.credit({ credits: { authors: [], permission: 'original' } }).authors, []);
  })
  .from(
    '许可的缺省只有 paths.licenseOf 一处：社区库里的应援，导出说的许可和它一致',
    () => require('../lib/paths'),
    ({ licenseOf }) => {
      const rule = /permission\s*===\s*'original'\s*\?\s*(?:\w+\.)?DEFAULT_LICENSE/;
      assert.deepEqual(
        scriptsAt(ROOT, 'lib').filter(name => rule.test(repoText('lib', name))),
        ['paths.js'],
        '社区库、MIX 库与导出应共用默认许可判断'
      );
      assert.equal(require('../lib/mixes').licenseOf, licenseOf);
      for (const credits of [
        { authors: [{ name: '合成作者' }], permission: 'original', sources: [{ kind: 'self' }] },
        { authors: [{ name: '合成作者' }], permission: 'original', sources: [{ kind: 'self' }], license: 'CC0-1.0' },
        {
          authors: [{ name: '合成作者' }],
          permission: 'open-license',
          sources: [{ kind: 'video' }],
          license: 'CC-BY-SA-4.0',
        },
        { authors: [{ name: '合成作者' }], permission: 'consented', sources: [{ kind: 'call-sheet' }] },
      ])
        assert.equal(S.credit({ credits }, { published: true }).license, licenseOf(credits));
    }
  )
  .from(
    '署名那一行：作者、写明的许可、CheerBook 与链接；没有许可就不写许可，没有作者就没有这一行',
    () => '应援时间轴：合成作者',
    by => {
      assert.equal(
        S.creditLine(
          { authors: ['合成作者'], license: 'CC-BY-4.0', kind: 'attribution' },
          { by, link: 'https://example.com/s/abc/' }
        ),
        '应援时间轴：合成作者 · CC BY 4.0 · CheerBook https://example.com/s/abc/'
      );
      assert.equal(
        S.creditLine({ authors: ['合成作者'], license: null, kind: 'own' }, { by }),
        '应援时间轴：合成作者 · CheerBook'
      );
      assert.equal(
        S.creditLine({ authors: ['合成作者'], license: 'constructor', kind: 'attribution' }, { by }),
        '应援时间轴：合成作者 · constructor · CheerBook'
      );
      assert.equal(S.creditLine({ authors: [], license: 'CC-BY-4.0', kind: 'attribution' }, { by }), '');
      const draft = chart([cue.call(1, 2, '甲！')]),
        line = S.creditLine(S.credit(draft), { by });
      assert.equal(
        S.toASS(draft, { comment: line }).split('\r\n')[1],
        '; 应援时间轴：合成作者 · CheerBook',
        '本机草稿的 ASS 文件头不应带许可'
      );
    }
  )
  .from(
    '规格里的完整样例三种格式都能导出，条数与事件一致',
    () => require('../spec/samples/valid/full-fields.cheer.json'),
    sample => {
      const wanted = sample.events.filter(event => S.CUE_KINDS.includes(event.kind)).length;
      const parts = sample.events.filter(event => event.kind === 'part').length;
      assert.ok(wanted > 0);
      expectAll
        .equal(dialogues(S.toASS(sample)).length, wanted)
        .equal(dialogues(S.toASS(sample, { parts: true })).length, wanted + parts);
      assert.equal(srtCues(S.toSRT(sample)).length, wanted);
      checkEach(
        dialogues(S.toASS(sample, { parts: true })),
        line => Math.round(cheerClock(line.end) - cheerClock(line.start)),
        (length, line) => {
          if (/\\k/.test(line.text)) assert.equal(kSum(line.text), length, line.text);
        }
      );
    }
  );
/** "0:01:02.50" as centiseconds. */
function cheerClock(text) {
  const [h, m, s] = text.split(':');
  return Math.round((Number(h) * 3600 + Number(m) * 60 + Number(s)) * 100);
}
// 按语句读编辑器的接线 app-wire.js：不论一行写完还是被 prettier 折成几行，接线都读得出来。
suite
  .from(
    '对话框拿不到歌词：编辑器只在 app-wire.js 交出谱面、视频起点、链接与文件名，对话框模块里也不读歌词',
    () => flat(repoText('site/editor/app-wire.js')),
    app => {
      assert.deepEqual(app.match(/\bimport [^;]*subtitle-export[^;]*;/g), [
        "import { setupSubtitleExport } from '/editor/subtitle-export.js';",
      ]);
      assert.equal(app.split('setupSubtitleExport(').length - 1, 1, 'app-wire.js 里只有一处接线');
      const others = editorFiles(ROOT, 'site').filter(
        name => name !== 'app-wire.js' && /subtitle-export/.test(repoText('site/editor', name))
      );
      assert.deepEqual(others, [], '别的编辑器脚本不接这个对话框');
      const open = app.indexOf('setupSubtitleExport({') + 'setupSubtitleExport('.length;
      let close = open;
      for (let level = 0; close === open || level > 0; close++) {
        // 从对象的左花括号数到与它配对的右花括号。
        if ('([{'.includes(app[close])) level++;
        if (')]}'.includes(app[close])) level--;
      }
      assert.equal(app.slice(close, close + 2), ');', '这个对象是唯一的参数，别的东西交不进对话框');
      const handed = app.slice(open + 1, close - 1);
      const keys = []; // 逗号只在最外层才分隔一项。
      let depth = 0,
        item = '';
      for (const c of handed + ',') {
        if ('([{'.includes(c)) depth++;
        if (')]}'.includes(c)) depth--;
        if (c === ',' && depth === 0) {
          keys.push(item.trim().split(':')[0]);
          item = '';
        } else item += c;
      }
      assert.deepEqual(keys.sort(), [
        '$',
        'chart',
        'describeStart',
        'fileName',
        'lib',
        'returnFocus',
        'shareLink',
        'songStart',
        't',
      ]);
      assert.ok(!/lyric/i.test(handed), '接线里没有歌词');
      assert.match(
        handed,
        /fileName: extension => fileName\(chart\(\)\.song\)\.replace\(/,
        '只替换编辑器文件名的扩展名'
      );
      // 注释以外，对话框模块和导出模块都不出现 lyric 这个词。
      const code = file =>
        repoText(file)
          .replace(/\/\*[^]*?\*\//g, '')
          .replace(/^\s*\/\/.*$/gm, '');
      for (const file of ['site/editor/subtitle-export.js', 'lib/subtitles.js'])
        assert.ok(!/lyric/i.test(code(file)), file + ' 不读歌词');
      const dialog = code('site/editor/subtitle-export.js'); // 文件名和“关掉后焦点回到哪”都不在对话框模块里另写一份。
      assert.ok(
        !/folderName|more-button|addEventListener\('close'/.test(dialog),
        '对话框模块不自己拼文件名、不自己管焦点返回'
      );
    }
  )
  .from(
    'ASS 的文件头与样式：渲染器认的那几行都在，样式每行的栏数和 Format 一样，每条 Dialogue 用的样式都有',
    () => [cue.mix(1, 2, '甲！'), cue.call(2, 3, '乙！'), cue.note(3, 4, '举灯'), cue.part(4, 5, ['a'])],
    events => {
      const ass = S.toASS(chart(events), { parts: true }).replace(/^﻿/, '').split('\r\n');
      const section = name => {
        const from = ass.indexOf(name);
        return ass.slice(from + 1, ass.indexOf('', from));
      };
      assert.equal(ass[0], '[Script Info]');
      for (const line of [
        'ScriptType: v4.00+',
        'WrapStyle: 0',
        'ScaledBorderAndShadow: yes',
        'PlayResX: 1920',
        'PlayResY: 1080',
      ])
        assert.ok(section('[Script Info]').includes(line), line);
      const [format, ...styles] = section('[V4+ Styles]'),
        columns = format.replace(/^Format: /, '').split(', ');
      assert.deepEqual(columns, [
        'Name',
        'Fontname',
        'Fontsize',
        'PrimaryColour',
        'SecondaryColour',
        'OutlineColour',
        'BackColour',
        'Bold',
        'Italic',
        'Underline',
        'StrikeOut',
        'ScaleX',
        'ScaleY',
        'Spacing',
        'Angle',
        'BorderStyle',
        'Outline',
        'Shadow',
        'Alignment',
        'MarginL',
        'MarginR',
        'MarginV',
        'Encoding',
      ]);
      const rows = styles.map(line => {
        assert.match(line, /^Style: /);
        return line.replace(/^Style: /, '').split(',');
      });
      for (const row of rows) assert.equal(row.length, columns.length, row[0]);
      const style = Object.fromEntries(
        rows.map(row => [row[0], Object.fromEntries(columns.map((name, index) => [name, row[index]]))])
      );
      assert.deepEqual(Object.keys(style), ['Mix', 'Call', 'Note', 'Part']);
      ['Mix', 'Call'].forEach(name =>
        // 已喊用黄 #FFD84D（ASS 按蓝绿红排列），未喊用白，黑色描边。
        assert.deepEqual(
          [
            style[name].PrimaryColour,
            style[name].SecondaryColour,
            style[name].OutlineColour,
            style[name].Alignment,
            style[name].Bold,
            style[name].Fontsize,
          ],
          ['&H004DD8FF', '&H00FFFFFF', '&H00000000', '2', '-1', '64']
        )
      );
      assert.deepEqual(
        [style.Note.Alignment, style.Note.PrimaryColour, style.Part.Alignment],
        ['8', '&H00FFFFFF', '7']
      );
      const [eventFormat, ...lines] = section('[Events]');
      assert.equal(eventFormat, 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
      assert.deepEqual(
        lines.map(line => line.split(',')[3]),
        ['Mix', 'Call', 'Note', 'Part']
      );
      for (const line of lines) assert.ok(Object.hasOwn(style, line.split(',')[3]));
    }
  )
  .test('换行、成员色与名字连接各用仓库里原有的那一处', () => {
    // 换行：规格 §2 的七种，CR LF 算一次；和 hasNewline 认的是同一批。
    assert.deepEqual(cheer.splitLines('一\r\n二\n三\r四\u000B五\u000C六\u0085七 八 九'), [
      '一',
      '二',
      '三',
      '四',
      '五',
      '六',
      '七',
      '八',
      '九',
    ]);
    assert.deepEqual(cheer.splitLines('没有换行'), ['没有换行']);
    for (let code = 0; code < 0x3000; code++) {
      const c = String.fromCharCode(code);
      assert.equal(cheer.splitLines('a' + c + 'b').length === 2, cheer.hasNewline(c), code.toString(16));
    }
    assert.deepEqual(['#E7BD19', '#e7bd19', '#E7BD1', 'E7BD19', '#GGGGGG'].map(cheer.isMemberColor), [
      true,
      true,
      false,
      false,
      false,
    ]);
    assert.equal(cheer.NAME_JOIN, '・');
    assert.equal(E.fillSlots('{name}！', ['a', 'b'], MEMBERS), '成员甲・成员乙！');
    const [part] = S.cues(chart([cue.part(1, 2, ['a', 'b'])]), { parts: true }).cues;
    assert.equal(part.text, '成员甲' + cheer.NAME_JOIN + '成员乙');
  })
  .from(
    '右括号被并到前一个词时，别的词之间的空格照样留着',
    () => dialogues(S.toASS(chart([cue.call(0, 3, 'Hey! ）Yo! Hey!')]))),
    ([line]) => {
      assert.equal(line.text, String.raw`{\k100}Hey!）{\k100}Yo!{\k100} Hey!`);
      const [two] = dialogues(S.toASS(chart([cue.call(0, 2, 'A! ）） B!')])));
      assert.equal(two.text, String.raw`{\k100}A!））{\k100} B!`);
      // 文字以空白开头：第一个词前不多出空格。
      const [first] = dialogues(S.toASS(chart([cue.call(0, 2, '  甲！ 乙！')])));
      assert.equal(first.text, String.raw`{\k100}甲！{\k100} 乙！`);
    }
  )
  .rows(
    '重复词后右括号前的空白不挪到词前',
    () => pairs(['', ' ', '\u200b', '\u3000'], ['）', ')', '）)']),
    ([gap, close]) => {
      const text = '先！' + gap + '甲！ ' + close + '甲！' + close,
        [cue] = S.cues(chart([{ kind: 'call', start: 0, end: 3, text }])).cues;
      assert.deepEqual(
        cue.words.map(word => word.space),
        [false, !!gap, false],
        text
      );
    }
  )
  .from(
    '演唱段落里没有可用颜色的成员回到默认色，不沿用前一位的颜色',
    () => [cue.member('a', '成员甲', '#E7BD19'), cue.member('n', '成员丙', 'red')],
    members => {
      const [line] = dialogues(S.toASS(chart([cue.part(1, 2, ['a', 'n'])], { members }), { parts: true }));
      assert.equal(line.text, String.raw`{\1c&H19BDE7&}成员甲・{\r}成员丙`);
    }
  );
