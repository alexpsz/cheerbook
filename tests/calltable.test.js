'use strict'; // All song lines, members and calls in these bracketed call tables are synthetic.
const { cue, suite, integers, checkEach, assert, expectAll, repoText } = require('./helpers.cjs');
const calltable = require('../lib/calltable'),
  { validateChart } = require('../lib/editor'),
  library = require('../spec/mix-library.json');
const MEMBERS = [cue.member('m1', 'ソラ', '#E4007F'), cue.member('m2', 'ウミ', '#00A0E9')];
const parse = (text, options = {}) => calltable.parse(text, { library, members: MEMBERS, ...options });
const codes = result => result.issues.map(issue => issue.code),
  cueOf = (text, options) => parse(text, options).rows[0].cues[0];
suite
  .from(
    'cues are split from the lyric with where they sit on the line',
    () => parse('（せーの）あかい[ハイ！]そら（オイ！）'),
    ({ rows, issues }) => {
      expectAll.deepEqual(issues, []).equal(rows.length, 1).equal(rows[0].lyric, 'あかいそら');
      assert.deepEqual(
        rows[0].cues.map(cue => [cue.raw, cue.place, cue.at, cue.kind, cue.text]),
        [
          ['せーの', 'before', 0, 'call', 'せーの'],
          ['ハイ！', 'within', 3, 'call', 'ハイ！'],
          ['オイ！', 'after', 5, 'call', 'オイ！'],
        ]
      );
    }
  )
  .from(
    'all bracket styles are read, and white space around cues is tidied',
    () => parse('  みどり (ハイ！)  の 〔フッフー！〕かぜ ♪ '),
    ({ rows }) => {
      expectAll.equal(rows[0].lyric, 'みどり の かぜ').deepEqual(
        rows[0].cues.map(cue => [cue.text, cue.at]),
        [
          ['ハイ！', 4],
          ['フッフー！', 6],
        ]
      );
      const joined = parse('\ud83c（声）\udf19（灯）').rows[0];
      assert.deepEqual(
        [joined.lyric, joined.cues.map(cue => cue.at)],
        ['🌙', [1, 1]],
        'Both cues must follow the reconstructed emoji'
      );
    }
  )
  .test('a repeat count after the bracket stays with the cue', () => {
    expectAll.equal(cueOf('きいろ（ハイ！）×4').text, 'ハイ！×4').equal(cueOf('きいろ（ハイ！） x 8').text, 'ハイ！×8');
    assert.equal(parse('きいろ（ハイ！）×4').rows[0].lyric, 'きいろ');
  })
  .from(
    'MIX names and texts from the library become library MIX',
    () => cueOf('（ジャパニーズMIX）'),
    japanese => {
      expectAll.equal(japanese.kind, 'mix').equal(japanese.mixRef, 'tradition:japanese');
      expectAll
        .equal(japanese.text, library.entries.find(entry => entry.id === 'japanese').text)
        .deepEqual(japanese.readings.kana.length, 9);
      assert.equal(
        cueOf('（タイガー! ファイヤー! サイバー! ファイバー! ダイバー! バイバー! ジャージャー!）').mixRef,
        'tradition:standard-double',
        'Ignore punctuation and spacing'
      );
      const bare = parse('【間奏】\nジャパニーズMIX').rows[0];
      expectAll.equal(bare.lyric, '', 'An unbracketed MIX name on its own has no lyric').equal(bare.section, '間奏');
      assert.deepEqual([bare.cues[0].place, bare.cues[0].mixRef], ['alone', 'tradition:japanese']);
      expectAll
        .equal(cueOf('PPPH').mixRef, undefined)
        .equal(cueOf('PPPH').text, library.entries.find(entry => entry.id === 'ppph').text);
    }
  )
  .from(
    'a bare "MIX" is read as the standard MIX and flagged',
    () => parse('（MIX）'),
    result => {
      expectAll
        .equal(result.rows[0].cues[0].mixRef, 'tradition:standard')
        .deepEqual(result.issues, [{ line: 1, code: 'standardMix', cue: 0 }]);
      const plain = calltable.parse('（MIX）');
      assert.deepEqual(
        [plain.rows[0].cues[0].kind, plain.rows[0].cues[0].text],
        ['mix', 'MIX'],
        'Preserve the typed word without a library'
      );
    }
  );
function countNormalizations(t, name) {
  const normalize = String.prototype.normalize;
  let reads = 0;
  t.mock.method(String.prototype, 'normalize', function (...args) {
    if (String(this) === name) reads++;
    return normalize.apply(this, args);
  });
  return () => reads;
}
suite
  .test('repeated previews reuse the spelling of a chant until its identifying fields change', t => {
    const entry = { id: 'edition', name: 'ＡＢ', text: '合成！', kind: 'mix', scope: 'artist' };
    const cue = raw => cueOf('（' + raw + '）', { library: null, entries: [entry] }),
      nameReads = countNormalizations(t, 'ＡＢ');
    assert.equal(cue('ab').text, '合成！');
    const afterFirst = nameReads();
    expectAll.equal(cue('edition').name, 'ＡＢ').equal(nameReads(), afterFirst);
    for (const [field, old, next, query] of [
      ['id', 'edition', 'other', 'other'],
      ['name', 'ab', 'ＣＤ', 'cd'],
      ['text', '合成', '新しい声！', '新しい声'],
    ]) {
      entry[field] = next;
      expectAll.equal(cue(old).kind, 'call', field).equal(cue(query).kind, 'mix', field);
    }
  })
  .test('a bare id remains a lyric and a name or id wins over chant text in the current order', () => {
    const mix = (id, name, text) => ({ id, name, text, kind: 'mix', scope: 'artist' }),
      entries = [mix('tag', 'Ａ', 'B！'), mix('b', 'A', '!!')];
    const preview = () =>
      parse('tag\n（Ａ）（B）（?）', { library: null, entries }).rows.map(
        row => row.lyric || row.cues.map(cue => cue.text)
      );
    assert.deepEqual(preview(), ['tag', ['B！', '!!', '?']]);
    entries.reverse();
    assert.deepEqual(preview(), ['tag', ['!!', '!!', '?']]);
    entries[0].name = 'C';
    assert.deepEqual(preview(), ['tag', ['B！', '!!', '?']]);
  })
  .test('a member name is normalized once per table, preserving label order and exact calls before nicknames', t => {
    const members = [
      { id: 'alpha', name: 'Alphaちゃん' },
      { id: 'b', name: 'Ａｌｐｈａ' },
    ];
    const reads = countNormalizations(t, members[1].name),
      { rows } = parse('alpha：空（alpha）（alphaさん）\n全員：海（alpha）', { members });
    assert.deepEqual(
      rows.map(row => row.singers),
      [['alpha'], ['alpha', 'b']]
    );
    expectAll
      .deepEqual(
        rows.flatMap(row => row.cues.map(cue => cue.members)),
        [['b'], ['alpha'], ['b']]
      )
      .equal(reads(), 1);
  })
  .from(
    'an unknown MIX keeps its text and is flagged',
    () => parse('（ごうせいMIX）'),
    result => {
      expectAll
        .deepEqual([result.rows[0].cues[0].kind, result.rows[0].cues[0].text], ['mix', 'ごうせいMIX'])
        .deepEqual(codes(result), ['unknownMix']);
      assert.equal(
        parse('we dance to the mix').rows[0].lyric,
        'we dance to the mix',
        'A lyric may end in the word mix'
      );
    }
  )
  .from(
    'sing-along markers become echo calls',
    () => cueOf('あかいそら（一緒に）'),
    cue => {
      assert.deepEqual([cue.kind, cue.echo, cue.text], ['call', true, undefined]);
      assert.equal(cueOf('あかいそら［跟唱］').echo, true);
      assert.deepEqual(codes(parse('（一緒に）')), ['echoWithoutLyric', 'noCues']);
    }
  )
  .from(
    'actions become notes; names become member calls; placeholders are flagged',
    () => parse('あかい（ジャンプ）そら'),
    note => {
      expectAll
        .deepEqual([note.rows[0].cues[0].kind, note.rows[0].cues[0].text], ['note', 'ジャンプ'])
        .deepEqual(codes(note), ['note']);
      const member = cueOf('あかいそら（ソラちゃーん！）');
      assert.deepEqual([member.kind, member.members, member.text], ['call', ['m1'], 'ソラちゃーん！']);
      assert.deepEqual(codes(parse('あかいそら（○○ー！）')), ['namePlaceholder']);
      const gachikoi = parse('（ガチ恋口上）');
      assert.match(gachikoi.rows[0].cues[0].text, /\{name\}/, 'Retain the member slot until a singer is chosen');
      assert.deepEqual(codes(gachikoi), ['needsMember']);
    }
  )
  .test('literal braces never read as name slots', () => assert.equal(cueOf('あかい（{ハイ}）').text, '{{ハイ}}'));
suite.test('nested brackets stay inside the cue', () =>
  assert.equal(
    cueOf(
      '（（よっしゃー！いくぞー！）タイガー！ファイヤー！サイバー！ファイバー！ダイバー！バイバー！ジャージャー！）'
    ).mixRef,
    'tradition:standard-yossha'
  )
);
suite
  .from(
    'section labels, comments, timestamps and singer prefixes',
    () =>
      [
        '【イントロ】',
        '［MIX］',
        '[00:12.50] あかいそら（ハイ！）',
        '［サビ］',
        '1:05.2 あおいうみ',
        'ソラ・ウミ：みどりのかぜ',
        '全員：しろいくも',
        'だれか：きいろ',
        '※2番も同じ',
      ].join('\n'),
    text => {
      const { rows } = parse(text);
      expectAll
        .deepEqual(
          rows.map(row => row.line),
          [2, 3, 5, 6, 7, 8, 9]
        )
        .deepEqual([rows[0].section, rows[0].cues[0].kind], ['イントロ', 'mix']);
      expectAll
        .deepEqual([rows[1].time, rows[1].lyric], [12.5, 'あかいそら'])
        .deepEqual([rows[2].section, rows[2].time, rows[2].lyric], ['サビ', 65.2, 'あおいうみ']);
      expectAll
        .deepEqual([rows[3].singers, rows[3].lyric], [['m1', 'm2'], 'みどりのかぜ'])
        .deepEqual(rows[4].singers, ['m1', 'm2']);
      expectAll
        .deepEqual([rows[5].singers, rows[5].lyric], [undefined, 'だれか：きいろ'])
        .equal(rows[6].comment, '2番も同じ');
      assert.equal(
        calltable.parse('ソラ：みどり').rows[0].lyric,
        'ソラ：みどり',
        'A colon in a lyric needs a known member to mark a singer'
      );
    }
  )
  .from(
    'broken tables are reported per line',
    () =>
      parse(['あかい（ハイ！そら', 'あおい）うみ', 'みどり（ ）かぜ', '（' + 'オイ！'.repeat(25) + '）'].join('\r\n')),
    result => {
      assert.deepEqual(result.issues, [
        { line: 1, code: 'unclosedBracket' },
        { line: 2, code: 'unmatchedClose' },
        { line: 3, code: 'emptyCue' },
        { line: 4, code: 'tooLong', cue: 0, limit: 60 },
      ]);
      assert.equal(result.rows[0].lyric, 'あかい（ハイ！そら');
      expectAll.deepEqual(codes(calltable.parse('')), ['noCues']).deepEqual(codes(calltable.parse(null)), ['empty']);
      assert.deepEqual(codes(calltable.parse('\uFEFFただのうた\nもういちど')), ['noCues']);
    }
  );
// MARK: Draft events
const verse = start => cue.line(start, 'あかいそら'),
  lyrics = {
    lines: [
      verse(10),
      cue.line(14, 'あおいうみ'),
      {
        start: 18,
        text: 'みどりのかぜ',
        end: 21,
        words: [
          { start: 18, end: 19, text: 'みどりの' },
          { start: 19.5, end: 21, text: 'かぜ' },
        ],
      },
      verse(30),
      cue.line(34, 'しろいくも'),
    ],
  };
const examples = [
  // Row, cue number, kind, draft times and any missing times supplied provisionally.
  ['【イントロ】MIX', [0, 0, 'mix', 6, 10]], // ends at the first matched line
  ['アカイソラ（ハイ！）', [1, 0, 'call', null, null, 10, 11]], // no match in katakana
  ['あかいそら（ハイ！）', [2, 0, 'call', 13, 14]], // ends at the guessed line end
  ['（せーの）あおいうみ', [3, 0, 'call', 13, 14]], // ends at the next line start
  ['みどりの（ジャンプ）かぜ（一緒に）', [4, 0, 'note', 19, 20], [4, 1, 'call', 18, 20.75]], // word end, then echo
  ['ソラ：みどりのかぜ', [5, -1, 'part', null, null, 20.75, 22.75]], // no repeat, allow two seconds
  ['ジャパニーズMIX', [6, 0, 'mix', 26, 30]],
  ['あかいそら（オイ！）', [7, 0, 'call', 33, 34]], // finds the repeat at 30 s
  ['ないしょのうた（ハイ！）', [8, 0, 'call', null, null, 34, 35]],
];
const TABLE = examples.map(([line]) => line).join('\n'),
  expected = examples.flatMap(([, ...events]) => events);
/** A file of the synthetic song holding `events`, as the reader is given it. */
const chartOf = events => cue.timeline(cue.song(60, '合成の曲', '合成ユニット'), events, { members: MEMBERS });
const draft = (text, options) => calltable.draft(parse(text), options),
  arrange = (text, options) => calltable.arrange(draft(text).items, options);
const finalize = (text, options) => calltable.finalize(arrange(text), options);
const timed = (text, start, end) => ({ placed: true, event: { kind: 'call', text, start, end } });
const pending = (text, kind = 'call') => ({ placed: false, event: { kind, text, start: null, end: null } });
const placedAt = result => result.items.map(({ row, cue, event }) => [row, cue, event.kind, event.start, event.end]);
const placements = (text, options) => placedAt(draft(text, options));
suite
  .from(
    'draft events are placed from timed lyrics',
    () => draft(TABLE, { lyrics }),
    result => {
      assert.deepEqual(
        placedAt(result),
        expected.map(row => row.slice(0, 5))
      );
      assert.deepEqual(result.issues, [
        { line: 2, code: 'lyricNotFound' },
        { line: 6, code: 'lyricNotFound' },
        { line: 9, code: 'lyricNotFound' },
        { line: 0, code: 'timeUnknown', count: 3 },
      ]);
    }
  )
  .from(
    'a guessed line end does not push an interlude MIX onto the next line',
    () => ({ lines: [cue.line(22, 'しろいくも'), verse(30)] }),
    plain => {
      assert.deepEqual(placements('しろいくも\nジャパニーズMIX\nあかいそら', { lyrics: plain }), [
        [1, 0, 'mix', 26, 30],
      ]);
    }
  )
  .test('a lyric line with nothing to place is not reported as missing', () =>
    assert.deepEqual(draft('ないしょのうた\nあかいそら（ハイ！）', { lyrics }).issues, [])
  );
suite
  .test('cues before a far-off placed row follow the previous line instead', () => {
    const result = draft('あかいそら\nジャパニーズMIX\n[09:00.00] （オイ！）', {
      lyrics: { lines: [{ start: 10, end: 13, text: 'あかいそら' }] },
    });
    assert.deepEqual(placedAt(result), [
      [1, 0, 'mix', 13, 17],
      [2, 0, 'call', 540, 541],
    ]);
  })
  .test('every inner cue at a word boundary uses its end without remeasuring the line', () => {
    let reads = 0;
    const words = Array.from({ length: 48 }, (_, i) => ({
      start: 2 + i,
      end: 2.25 + i,
      get text() {
        reads++;
        return 'あ';
      },
    }));
    const lyrics = { offset: 1, lines: [{ start: 2, text: 'あ'.repeat(words.length), words }] };
    const starts = n =>
      draft('あ（声）'.repeat(n) + 'あ'.repeat(words.length - n), { lyrics }).items.map(item => item.event.start);
    assert.deepEqual(starts(1), [1.25]);
    const once = reads;
    assert.equal(once, words.length);
    reads = 0;
    expectAll
      .deepEqual(
        starts(47),
        words.slice(0, -1).map(word => word.end - lyrics.offset)
      )
      .equal(reads, once);
  })
  .from(
    'without lyrics only timestamped rows are placed',
    () => draft('[00:05.00] （MIX）\n[00:20.00] あかいそら（ハイ！）\n（せーの）あおいうみ\nみどり（ハイ！）'),
    result => {
      assert.deepEqual(placedAt(result), [
        [0, 0, 'mix', 5, 9],
        [1, 0, 'call', null, null], // "after" needs the line's end
        [2, 0, 'call', null, null],
        [3, 0, 'call', null, null],
      ]);
      assert.deepEqual(result.issues, [{ line: 0, code: 'timeUnknown', count: 3 }]);
      assert.deepEqual(placements('[00:20.00] （せーの）あかいそら'), [[0, 0, 'call', 19, 20]]);
    }
  )
  .test('lyric offsets, custom lengths and time 0 are respected', () => {
    const shifted = { offset: 2, lines: [cue.line(12, 'あかいそら'), cue.line(16, 'あおいうみ')] };
    const result = draft('（MIX）\n（せーの）あかいそら', {
      lyrics: shifted,
      lengthOf: kind => (kind === 'mix' ? 8 : 0.5),
    });
    assert.deepEqual(placedAt(result), [
      [0, 0, 'mix', 2, 10],
      [1, 0, 'call', 9.5, 10],
    ]);
    const lead = start => draft('（せーの）あかいそら', { lyrics: { lines: [cue.line(start, 'あかいそら')] } });
    expectAll
      .deepEqual(placedAt(lead(0.5)), [[0, 0, 'call', 0, 0.5]])
      .deepEqual(placedAt(lead(0.01)), [[0, 0, 'call', null, null]]);
  })
  .test('fuzzy matching tolerates small differences and keeps order', () =>
    assert.deepEqual(calltable.matchLines(parse('あかい そら!\nあおいうみよ\nしろいくも').rows, lyrics), [0, 1, 4])
  );
suite
  .rows(
    'a matching prefix of the table reads only that prefix of the lyrics',
    () => [1, 12, 300],
    length => {
      const seen = new Set(),
        timed = new Set();
      const lines = Array.from({ length }, (_, i) => ({
        start: i,
        end: i + 1,
        get text() {
          seen.add(i);
          return 'line ' + i;
        },
        get words() {
          timed.add(i);
          return [];
        },
      }));
      const table = parse('line 0（ハイ）');
      expectAll
        .deepEqual(calltable.matchLines(table.rows, { lines }), [0])
        .equal(calltable.draft(table, { lyrics: { lines } }).items[0].placed, true);
      expectAll.deepEqual([...seen], [0]).deepEqual([...timed], [0]);
    }
  )
  .from(
    'placed draft events are valid cheer events',
    () => draft(TABLE + '\n（ソラー！）\n（ガチ恋口上）', { lyrics }),
    ({ items }) => {
      const events = items.filter(item => item.placed).map(item => item.event);
      assert.ok(events.length >= 8);
      assert.deepEqual(
        items.filter(item => item.reason).map(item => [item.reason, item.event.start]),
        [['needsMember', null]]
      );
      assert.deepEqual(validateChart(chartOf(events)).errors, []);
    }
  )
  .test('events the reader would refuse stay unplaced with a reason', () => {
    const long = calltable.draft(parse('[00:05.00] （' + 'オイ！'.repeat(25) + '）\n[00:20.00] （ガチ恋口上）'));
    assert.deepEqual(
      long.items.map(item => [item.reason, item.placed]),
      [
        ['tooLong', false],
        ['needsMember', false],
      ]
    );
    assert.deepEqual(long.issues, [
      { line: 1, code: 'tooLong', cue: 0 },
      { line: 2, code: 'needsMember', cue: 0 },
    ]);
  })
  .from(
    'a timestamp moves word-timed positions with the line',
    () => draft('[01:40.00] みどりの（ハイ）かぜ', { lyrics }).items[0].event,
    ({ start }) => {
      assert.ok(start > 100 && start < 103, String(start));
    }
  )
  .from(
    'cues on a timestamped line follow one another',
    () => ({ lengthOf: kind => (kind === 'mix' ? 4 : 1) }),
    lengths => {
      const result = draft('[00:05.00] （MIX）（ハイ！）\n（オイ！）', lengths);
      assert.deepEqual(placedAt(result), [
        [0, 0, 'mix', 5, 9],
        [0, 1, 'call', 9, 10],
        [1, 0, 'call', 10, 11],
      ]);
      for (const repeats of integers(1, 18)) {
        const calls = placements('[00:05.00] （MIX）×' + repeats + '（ハイ！）\n（オイ！）', lengths),
          at = 5 + 4 * Math.min(16, repeats);
        assert.deepEqual(
          calls.slice(-2),
          [
            [0, 1, 'call', at, at + 1],
            [1, 0, 'call', at + 1, at + 2],
          ],
          'MIX ×' + repeats
        );
      }
    }
  )
  .test('a table that leaves out a verse still finds the later lines', () => {
    const kana = [...'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらり'],
      text = i => (kana[2 * i] + kana[2 * i + 1]).repeat(3);
    const many = { lines: Array.from({ length: 20 }, (_, i) => cue.line(i * 4, text(i))) };
    assert.deepEqual(
      calltable.matchLines(parse([text(0), text(16), text(17)].join('\n')).rows, many),
      [0, 16, 17],
      'Disjoint repeated kana pairs'
    );
  })
  .test('labels that name a cue are cues, not sections', () => {
    checkEach(['[間奏MIX]', '［サビで跳］', '[イントロMIX]'], parse, ({ rows }, text) =>
      expectAll.equal(rows.length, 1, text).equal(rows[0].cues.length, 1, text)
    );
    assert.equal(parse('［サビ2］\nあかい').rows[0].section, 'サビ2');
  })
  .from(
    'a repeat count does not change what the cue is',
    () => cueOf('（MIX）×2'),
    mix => {
      assert.deepEqual([mix.mixRef, mix.repeat], ['tradition:standard', 2]);
      const echo = cueOf('あかい（一緒に）×2');
      assert.deepEqual([echo.echo, echo.text, echo.repeat], [true, undefined, 2]);
      const many = parse('あかい（ハイ）×12345');
      assert.deepEqual([many.rows[0].cues[0].text, many.rows[0].lyric], ['ハイ', 'あかい×12345']);
    }
  )
  .test('odd input does not crash and member names keep their own endings', () => {
    assert.doesNotThrow(() => calltable.parse('あ（ハイ）', null));
    assert.doesNotThrow(() => calltable.draft(calltable.parse('あ（ハイ）'), null));
    assert.doesNotThrow(() =>
      calltable.parse('（ハイ）', { entries: [{ kind: 'mix', text: 'ハイ！', name: 7, id: null }] })
    );
    assert.deepEqual(codes(calltable.parse('x'.repeat(200001))), ['tooLarge']);
    assert.deepEqual(
      calltable.parse('あかい（マリー！）', { members: [{ id: 'm3', name: 'マリー' }] }).rows[0].cues[0].members,
      ['m3']
    );
    expectAll.equal(cueOf('あかい（👏🏻👏🏻）').kind, 'note').equal(cueOf('あかい（❤\uFE0F）').kind, 'note');
    assert.equal(parse('Remix').rows[0].lyric, 'Remix');
    const bad = parse('[00:75] あかい（ハイ）');
    assert.deepEqual([bad.rows[0].time, bad.rows[0].lyric, codes(bad)], [undefined, 'あかい', ['badTime']]);
    const cut = parse('[00:12.]（嗨）');
    assert.deepEqual(
      [cut.rows[0].time, cut.rows[0].cues.map(cue => cue.text), codes(cut)],
      [undefined, ['嗨'], ['badTime']],
      'Truncated fraction'
    );
  })
  .from(
    'arrange gives unplaced events provisional times in table order',
    () => calltable.arrange(draft(TABLE, { lyrics }).items),
    arranged => {
      assert.deepEqual(
        arranged.map(item => [item.row, item.cue, item.event.start, item.event.end, Boolean(item.arranged)]),
        expected.map(([row, cue, , start, end, from, to]) => [row, cue, from ?? start, to ?? end, from !== undefined])
      );
      const times = items => items.map(({ event }) => cue.span(event));
      assert.deepEqual(
        times(arrange('（MIX）\nあかい（ハイ）')),
        [
          [0, 4],
          [4, 5],
        ],
        'Start unplaced cues at zero'
      );
      const squeezed = calltable.arrange([timed('ア', 1, 2), pending('イ'), pending('ウ'), timed('エ', 3, 4)]);
      assert.deepEqual(times(squeezed), [
        [1, 2],
        [2, 2.5],
        [2.5, 3],
        [3, 4],
      ]);
      const end = calltable.arrange(
        [
          // Share the remaining time, keeping rejected items out.
          timed('ア', 58, 59.5),
          pending('イ', 'mix'),
          pending('エ'),
          { ...pending('ウ'), reason: 'tooLong' },
        ],
        { duration: 60 }
      );
      assert.deepEqual(
        end.map(item => [item.event.start, item.event.end, item.placed, item.reason]),
        [
          [58, 59.5, true, undefined],
          [59.5, 59.75, true, undefined],
          [59.75, 60, true, undefined],
          [null, null, false, 'tooLong'],
        ]
      );
      assert.equal(calltable.events(calltable.finalize(end)).length, 3);
      assert.deepEqual(
        arrange('（ハイ）\n（オイ）\n（ソレ）', { duration: 1 }).map(item => [
          item.event.start,
          item.event.end,
          item.reason,
        ]),
        [
          [0, 0.333, undefined],
          [0.333, 0.667, undefined],
          [0.667, 1, undefined],
        ],
        'Divide one second evenly among three calls'
      );
      const full = calltable.arrange([timed('ア', 0, 1), pending('イ')], { duration: 1 });
      assert.deepEqual([full[1].reason, full[1].placed], ['noRoom', false]);
      assert.deepEqual(
        times(arrange('[00:12]晴空（哈）\n[00:12.50]（嗨）')),
        [
          [12, 12.5],
          [12.5, 13.5],
        ],
        'End the row when the next one begins'
      );
      // A singer's part with no lyrics to time it still starts at its row's time.
      assert.deepEqual(
        arrange('[00:12]ソラ：晴空').map(item => [item.event.kind, item.event.start, item.event.end]),
        [['part', 12, 14]]
      );
      assert.deepEqual(
        arrange('[00:12.50]晴空（嗨）\n[00:23.00]海边（哈）').map(item => item.event.start),
        [12.5, 23],
        'Use the row start as a lower bound'
      );
    }
  )
  .from(
    'imported events from a whole table pass the reader',
    () => draft(TABLE + '\n（ソラー！）\nうみ（一緒に）', { lyrics }),
    ({ items }) => {
      const events = calltable.events(
        calltable.finalize(calltable.arrange(items, { duration: 60 }), { songDuration: 60 })
      );
      assert.deepEqual(validateChart(chartOf(events)).errors, []);
    }
  )
  .from(
    'finalize works out the written times: offset, rounding, the song end, moved events',
    () => [timed('ア', 1, 2), timed('イ', 10, 11)],
    items => {
      const at = (list, options) => calltable.events(calltable.finalize(list, options)).map(cue.span);
      assert.deepEqual(at(items, { offset: 2 }), [
        [3, 4],
        [12, 13],
      ]);
      assert.deepEqual(at(items, { offset: -1.5 }), [
        [0, 1],
        [8.5, 9.5],
      ]); // moved to 0, same length
      const moved = calltable.finalize(items, { offset: -10 });
      expectAll
        .deepEqual(
          moved.map(item => item.shifted),
          [true, undefined],
          'Mark a cue moved by a negative offset'
        )
        .deepEqual(moved[1].file, { start: 0, end: 1 });
      expectAll
        .deepEqual(moved[1].played, { start: 10, end: 11 })
        .deepEqual(moved[0].file, { start: 0, end: 1 })
        .deepEqual(moved[0].played, { start: 10, end: 11 });
      const late = finalize('[04:00.00] （せーの）あ\n[00:10.00] （ハイ）', { songDuration: 60 });
      assert.deepEqual(
        late.map(item => [item.reason, item.placed]),
        [
          ['pastEnd', false],
          [undefined, true],
        ],
        'Check song end after rounding'
      );
      const edge = finalize('[01:04]（嗨）', { offset: 0.0006, songDuration: 60.0006 });
      assert.deepEqual([edge[0].reason, edge[0].placed], ['pastEnd', false]);
      const repeats = text => calltable.events(finalize(text)).map(e => [e.kind, e.start, e.end]);
      assert.deepEqual(
        repeats('（MIX）×2'),
        [
          ['mix', 0, 4],
          ['mix', 4, 8],
        ],
        'Create a separate event for each repetition'
      );
      assert.deepEqual(repeats('[00:12]（MIX）×2晴空'), [
        ['mix', 4, 8],
        ['mix', 8, 12],
      ]);
      const rounded = finalize('[00:01]（嗨）', { offset: 0.0005 });
      assert.deepEqual(
        [rounded[0].file.start, rounded[0].shifted],
        [1.001, undefined],
        'Rounding alone leaves the cue in place'
      );
    }
  )
  .rows(
    'each distant repeat takes its first unused line even with earlier matches behind the cursor',
    () => [12, 13, 27],
    gap => {
      const block = [...Array(gap).fill('x'), 'abcabcabc'],
        lyric = 'abcabcabc',
        lines = [...block, ...block, ...block].map(text => ({ text }));
      assert.deepEqual(calltable.matchLines(Array(4).fill({ lyric }), { lines }), [gap, 2 * gap + 1, 3 * gap + 2, -1]);
    }
  )
  .rows(
    'repeated unmatched lines use the same distant search budget as distinct ones',
    () => [49, 50],
    n => {
      const lines = [...Array(12).fill('x'), ...Array(2000).fill('abcdefghijk'), 'target'].map(text => ({ text }));
      const match = suffix =>
        calltable.matchLines(
          Array.from({ length: n + 1 }, (_, i) => ({
            lyric: i === n ? 'target' : 'abcdefghijk'.padEnd(31, 'y') + suffix(i),
          })),
          { lines }
        );
      const repeated = match(() => '');
      assert.deepEqual(
        repeated,
        match(String),
        'With ten shared pairs on 2,000 lines, fifty misses move the last exact hit out of budget'
      );
      assert.equal(repeated.at(-1), n === 49 ? lines.length - 1 : -1);
    }
  )
  .test('a large table against long lyrics stays quick (anchors, far search budget)', () => {
    const kana = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん'; // Synthetic kana; a loose bound that only catches quadratic work coming back.
    let seed = 7;
    const word = n =>
      Array.from({ length: n }, () => kana[(seed = (seed * 1103515245 + 12345) % 2147483648) % kana.length]).join('');
    const lyricsLong = { lines: Array.from({ length: 2000 }, (_, i) => cue.line(i * 2, word(12))) };
    const dense = { lines: Array.from({ length: 2000 }, (_, i) => cue.line(i * 2, 'あいあいあいあいあい' + (i % 7))) },
      started = Date.now();
    calltable.draft(parse(Array.from({ length: 3900 }, () => word(12) + '（ハイ）').join('\n')), {
      lyrics: lyricsLong,
    }); // Every line searches ahead.
    // Lines that share most pairs with every lyric line.
    calltable.draft(
      parse(Array.from({ length: 3900 }, (_, i) => 'あいあいあいうえ' + (i % 5) + '（ハイ）').join('\n')),
      { lyrics: dense }
    );
    const loose = calltable.draft(parse(Array.from({ length: 3900 }, () => '（オイ）').join('\n'))); // Untimed rows use the nearest anchors.
    calltable.finalize(calltable.arrange(loose.items, { duration: 600 }), { songDuration: 600 });
    assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
  })
  .from(
    'the module is pure: only lib modules, no DOM, files or Node API',
    () => repoText('lib/calltable.js'),
    source => {
      assert.deepEqual(
        [...source.matchAll(/\brequire\s*\(\s*(?:'([^']+)'\s*\))?/g)].map(match => match[1]),
        ['./cheer', './suggest']
      );
      assert.doesNotMatch(source, /\b(?:document|window|localStorage|process|Buffer|fetch)\b/);
    }
  );
