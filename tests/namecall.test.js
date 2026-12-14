'use strict';
const { cue, suite, assert, expectAll, repoText, vm } = require('./helpers.cjs');
const cheer = require('../lib/cheer'),
  suggest = require('../lib/suggest'),
  { validateChart } = require('../lib/editor'),
  { CheerEditor } = require('../lib/editor-model');
const {
  NAMES,
  TIMES,
  BARS,
  LINE_LEAD,
  moras,
  shout,
  callText,
  patternOf,
  singer,
  remembered,
  retarget,
  retargetChange,
  afterLine,
  nameCall,
  place,
} = require('../lib/namecall');
const chart = (events = [], offset = 0) => ({
  song: cue.song(60, '合成曲目', '合成组合'),
  offset,
  events,
  members: [cue.member('a', 'レノン', '#111111'), cue.member('b', 'アオイ', '#222222')],
  credits: { authors: [{ name: '合成作者' }], permission: 'original' },
});
const grid = suggest.makeGrid(0.375, 0.25, 'manual'); // 1.5 seconds per bar.
const once = { member: 'a', pattern: 'once', position: 3.1 },
  four = { member: 'a', pattern: 'four', position: 5.25 };
const part = (start, end, ...members) => ({ kind: 'part', start, end, members });
const call = (start, pattern, text, ...members) => ({
  kind: 'call',
  start,
  end: start + 2,
  name: NAMES[pattern],
  text,
  members,
});
suite.from(
  'the four native editing modules load in order and place a name call offline',
  () => require('../tools/build-site'),
  ({ bundleLib }) => {
    const names = ['cheer', 'suggest', 'namecall', 'groups'];
    const inOrder = (name, load) => id => {
      // Trace even dynamic imports through the real site loader.
      assert.ok(
        names.slice(0, names.indexOf(name)).some(dep => id === './' + dep),
        name + '.js needs ' + id + ' before it can load'
      );
      return load(id);
    };
    const read = file => `'use strict';\nrequire = inOrder('${file.slice(4, -3)}', require);\n${repoText(file)}`,
      bundle = bundleLib(
        read,
        names.map(name => name + '.js')
      );
    const { namecall } = vm.runInNewContext(bundle.replace(/^export default lib;$/m, 'lib;'), { inOrder }),
      result = namecall.place(chart(), once);
    assert.equal(result.chart.events[result.index].text, 'レノンー！');
  }
);
function inserted(source, options) {
  // Check the entire output after each insertion.
  const original = structuredClone(source),
    result = place(source, options);
  expectAll.deepEqual(source, original).equal(result.reason, null);
  expectAll
    .equal(result.index, original.events.length)
    .deepEqual(result.chart.events.slice(0, result.index), original.events);
  const editor = new CheerEditor(source);
  expectAll
    .equal(editor.appendEvents([nameCall(editor.chart, options).event]), result.index)
    .deepEqual(editor.chart, result.chart)
    .ok(editor.undo());
  assert.deepEqual(editor.chart, original);
  const file = { format: cheer.FORMAT, version: cheer.VERSION, ...result.chart },
    read = cheer.parse(Buffer.from(JSON.stringify(file)));
  expectAll.equal(read.valid, true, JSON.stringify(read.errors)).deepEqual(read.warnings, []);
  return { event: result.chart.events[result.index], chart: result.chart };
}
function rejected(source, options, reason) {
  const original = structuredClone(source);
  expectAll
    .deepEqual(place(source, options), { chart: original, index: null, reason })
    .deepEqual(nameCall(source, options), { reason })
    .deepEqual(source, original);
}
suite
  .test('moras join small vowels and glides, and count every other code point separately', () => {
    expectAll
      .deepEqual(moras('レノン'), ['レ', 'ノ', 'ン'])
      .deepEqual(moras('リョウコ'), ['リョ', 'ウ', 'コ'])
      .deepEqual(moras('ティッシュー'), ['ティ', 'ッ', 'シュ', 'ー']);
    expectAll
      .deepEqual(moras('ゃきゃんっ'), ['ゃ', 'きゃ', 'ん', 'っ'])
      .deepEqual(moras('𠮷あ'), ['𠮷', 'あ'])
      .deepEqual(moras(''), []);
  })
  .rows(
    'shout lengthens the final kana or first kana mora using the chart blank set',
    () => [
      ['レノン', 'レノンー', 'レーノン'],
      ['ユウカ', 'ユウカー', 'ユーウカ'],
      ['リョウコ', 'リョウコー', 'リョーウコ'],
      ['マリー', 'マリー', 'マーリー'],
      ['ミーコ', 'ミーコー', 'ミーコ'],
      ['怜音', '怜音', '怜音'],
      ['Renon', 'Renon', 'Renon'],
      ['れのん', 'れのんー', 'れーのん'],
      ['リョ', 'リョー', 'リョー'],
      ['あ', 'あー', 'あー'],
      ['\u200b レノン\u0085', 'レノンー', 'レーノン'],
      ['', '', ''],
    ],
    ([name, single, repeated]) => {
      expectAll.equal(shout(name, 'once'), single).equal(shout(name, 'four'), repeated);
    }
  )
  .test('callText repeats punctuated shouts and keeps existing exclamation marks', () => {
    assert.deepEqual(TIMES, { once: 1, four: 4 });
    assert.deepEqual(BARS, { once: 2, four: 8 });
    expectAll
      .equal(callText('レノンー', 'once'), 'レノンー！')
      .equal(callText('レーノン', 'four'), 'レーノン！レーノン！レーノン！レーノン！');
    expectAll.equal(callText('レノン！', 'once'), 'レノン！').equal(callText('レノン!', 'four'), 'レノン!'.repeat(4));
  })
  .test('patternOf recognizes only calls with the exact pattern name', () => {
    assert.deepEqual(NAMES, { once: '名前', four: '名前4連' });
    expectAll
      .equal(patternOf({ kind: 'call', name: '名前' }), 'once')
      .equal(patternOf({ kind: 'call', name: '名前4連' }), 'four');
    expectAll
      .equal(patternOf({ kind: 'mix', name: '名前' }), null)
      .equal(patternOf({ kind: 'call', name: ' 名前' }), null)
      .equal(patternOf(null), null);
  })
  .from(
    'singer ranks parts by overlap, then earlier start',
    () => chart([part(5, 10, 'missing', 'b'), part(2, 7, 'a'), call(3, 'once', 'ア！', 'a')]),
    source => {
      expectAll
        .equal(singer(source, 5, 10), 'b')
        .equal(singer(source, 4, 8), 'a')
        .equal(singer(chart([part(5, 10, 'missing')]), 5, 10), null);
    }
  )
  .from(
    'a line nobody is marked on has no singer, unless a lookback is asked for',
    () => chart([part(1, 12, 'b'), part(8, 10, 'a'), part(17, 20, 'a')]),
    source => {
      expectAll
        .equal(singer(source, 12, 14), null, 'A part ending at the boundary belongs to the preceding line')
        .equal(singer(source, 12, 14, { within: 0 }), null);
      expectAll
        .equal(singer(source, 12, 14, { within: 4 }), 'b')
        .equal(singer(source, 16, 17, { within: 4 }), 'b')
        .equal(singer(source, 16, 17, { within: 3 }), null);
    }
  )
  .test('half-width and decomposed kana keep their sound marks and small kana with the mora', () => {
    expectAll.deepEqual(moras('ｶﾞｸ'), ['ｶﾞ', 'ｸ']).deepEqual(moras('ｼｮｳｺ'), ['ｼｮ', 'ｳ', 'ｺ']);
    expectAll.equal(shout('ｶﾞｸ', 'four'), 'ｶﾞｰｸ').equal(shout('ｼｮｳｺ', 'four'), 'ｼｮｰｳｺ');
    expectAll.equal(shout('ﾚﾉﾝ', 'once'), 'ﾚﾉﾝｰ').equal(shout('ﾏﾘｰ', 'once'), 'ﾏﾘｰ').equal(shout('ﾐｰｺ', 'four'), 'ﾐｰｺ');
    expectAll
      .equal(shout('カ\u3099ク', 'four'), 'ガーク', 'Compose ガ before lengthening the full mora')
      .equal(shout(undefined, 'once'), '');
  })
  .test('events a stored draft could hold in any shape are passed over, not thrown on', () => {
    const broken = chart([
      null,
      { kind: 'part', start: 0, end: 9, members: 'a' },
      { kind: 'part', members: ['a'] },
      { kind: 'call', name: NAMES.once, start: 1, end: 2, text: 7, members: ['a'] },
      { kind: 'call', name: NAMES.once, start: 3, end: 4, members: 'a' },
    ]);
    expectAll
      .equal(singer(broken, 0, 9), null)
      .equal(remembered(broken, 'a', 'once'), null)
      .equal(retarget(broken, 3, 'a', 'b'), null);
    assert.equal(place(broken, once).reason, null);
  })
  .test('a name call written with a name slot, or a sing-along, is not remembered as a spelling', () => {
    const slot = chart([call(1, 'once', '{name}ー！', 'a'), { ...call(2, 'once', undefined, 'a'), echo: true }]);
    delete slot.events[1].text;
    expectAll.equal(remembered(slot, 'a', 'once'), null).equal(inserted(slot, once).event.text, 'レノンー！');
  })
  .from(
    'retarget rewrites a name call handed to one other member and nothing else',
    () =>
      chart([
        call(1, 'once', 'アユミーン！', 'a'),
        call(5, 'four', 'レーノン！レーノン！レーノン！レーノン！', 'a'),
        call(9, 'once', 'あおちゃんー！', 'b'),
        call(12, 'once', 'せーの！ハイ！', 'a'),
        call(14, 'once', '{name}ー！', 'a'),
        { ...call(16, 'once', undefined, 'a'), echo: true },
        { kind: 'call', start: 18, end: 19, text: 'レノンー！', members: ['a'] },
      ]),
    source => {
      delete source.events[5].text;
      assert.equal(
        retarget(source, 0, 'a', 'b'),
        'あおちゃんー！',
        'Recover the new member’s own spelling on retarget'
      );
      expectAll
        .equal(retarget(source, 1, 'a', 'b'), 'アーオイ！アーオイ！アーオイ！アーオイ！')
        .equal(retarget(source, 2, 'b', 'a'), 'アユミーン！');
      assert.equal(retarget(source, 0, 'a', 'a'), null, 'Ignore a retarget to the same, missing or unknown member');
      expectAll.equal(retarget(source, 0, null, 'b'), null).equal(retarget(source, 0, 'a', 'missing'), null);
      // A call that only happens to be named "名前", one with a slot, a sing-along, a call without the name, an index out of range.
      for (const index of [3, 4, 5, 6, 99]) assert.equal(retarget(source, index, 'a', 'b'), null, String(index));
      const long = chart([call(1, 'four', 'レーノン！レーノン！レーノン！レーノン！', 'a')]);
      long.members[1].name = 'ア'.repeat(20);
      assert.equal(retarget(long, 0, 'a', 'b'), null);
    }
  )
  .test('once ends at the earliest later line whatever order the spans come in', () => {
    const { event } = inserted(chart(), {
      ...once,
      grid,
      spans: [
        { start: 40, end: 42 },
        { start: 4.5, end: 6 },
        { start: 1, end: 3 },
      ],
    });
    assert.equal(event.end, 4.5);
  })
  .from(
    'remembered selects the latest call for exactly this member and pattern',
    () =>
      chart([
        call(8, 'four', 'アユミーン！アユミーン！', 'a'),
        call(1, 'four', 'レーノン！', 'a'),
        call(30, 'four', 'せーの！ハイ！', 'a'),
        call(20, 'four', 'アオイ!', 'b'),
        call(18, 'once', 'ユウカ！', 'a'),
        call(19, 'four', 'リョウコ！', 'a', 'b'),
      ]),
    source => {
      expectAll
        .equal(remembered(source, 'a', 'four'), 'アユミーン')
        .equal(remembered(source, 'b', 'four'), 'アオイ')
        .equal(remembered(source, 'b', 'once'), null);
    }
  )
  .from(
    'once starts on the next beat, lasts two bars and fits to the next lyric start',
    () => chart([part(0, 10, 'a')]),
    source => {
      const options = { ...once, grid },
        { event } = inserted(source, options);
      assert.deepEqual(event, {
        start: 3.25,
        end: 6.25,
        kind: 'call',
        members: ['a'],
        name: '名前',
        text: 'レノンー！',
        steps: [0],
      });
      assert.equal(
        inserted(source, {
          ...options,
          spans: [
            { start: 3.2500005, end: 4 },
            { start: 4.5, end: 6 },
          ],
        }).event.end,
        4.5
      );
      assert.equal(inserted(source, { ...options, spans: [{ start: 3.27, end: 4 }] }).event.end, 6.25);
    }
  )
  .from(
    'without a grid, once lasts four seconds and four spreads shouts over sixteen',
    () => inserted(chart(), { ...once, position: -1 }).event,
    single => {
      assert.deepEqual([single.start, single.end, single.steps], [0, 4, [0]]);
      const repeated = inserted(chart(), four).event;
      assert.deepEqual([repeated.start, repeated.end, repeated.steps], [5.25, 21.25, [0, 4, 8, 12]]);
    }
  )
  .from(
    'four spans eight bars over singing, with a shout on each odd-numbered bar',
    () => ({ ...four, grid, spans: [{ start: 6, end: 12 }] }),
    options => {
      const { event } = inserted(chart([], 0.625), options);
      assert.deepEqual(event, {
        start: 4.75 + 0.625,
        end: 16.75 + 0.625,
        kind: 'call',
        members: ['a'],
        name: '名前4連',
        text: 'レーノン！'.repeat(4),
        steps: [0, 3, 6, 9],
      });
      expectAll
        .equal(inserted(chart(), { ...options, position: 5.5 }).event.start, 4.75)
        .equal(inserted(chart(), { ...options, position: 5.51 }).event.start, 6.25);
      assert.equal(
        inserted(chart(), { ...options, grid: suggest.makeGrid(0.375, 4.75, 'manual'), position: -3 }).event.start,
        0.25
      );
    }
  )
  .from(
    'place clips to song end and reports insufficient room, nonnumeric positions or missing members',
    () => chart([], 1.25),
    source => {
      const { event } = inserted(source, { ...once, position: 63 });
      assert.deepEqual([event.start, event.end], [64.25, 65]);
      rejected(source, { ...once, position: 63.72 }, 'room');
      for (const position of [NaN, Infinity, '3']) rejected(source, { ...once, position }, 'room');
      rejected(source, { ...once, member: 'unknown' }, 'member');
    }
  )
  .from(
    'place uses a remembered spelling unless the maker supplies an override',
    () => chart([call(1, 'once', 'アユミーン！', 'a')]),
    source => {
      expectAll
        .equal(inserted(source, once).event.text, 'アユミーン！')
        .equal(inserted(source, { ...once, shout: 'リョウコ!' }).event.text, 'リョウコ!');
    }
  )
  .test('negative offset clips file start to zero and recomputes steps on the playback grid', () => {
    const { event } = inserted(chart([], -1), { ...four, grid, position: 0 });
    assert.deepEqual([event.start, event.end, event.steps], [0, 11.25, [0, 2.625, 5.625, 8.25]]);
    rejected(chart([], -3.97), { ...once, position: 0 }, 'room');
  })
  .test('embedded exclamations get one step per actual word, and such a call is not taken for a spelling', () => {
    const result = inserted(chart(), { ...four, shout: 'レ!ノン！' });
    expectAll
      .equal(result.event.text, 'レ!ノン！'.repeat(4))
      .deepEqual(result.event.steps, [0, 2, 4, 6, 8, 10, 12, 14]);
    assert.equal(remembered(result.chart, 'a', 'four'), null);
  })
  .from(
    'literal braces in names and overrides survive recall and reinsertion',
    () => chart(),
    source => {
      source.members[0].name = '{name}レノン';
      const first = inserted(source, once);
      expectAll
        .equal(first.event.text, '{{name}}レノンー！')
        .deepEqual(cheer.parseSlots(first.event.text), [{ literal: '{name}レノンー！' }]);
      expectAll
        .equal(remembered(first.chart, 'a', 'once'), '{name}レノンー')
        .equal(inserted(first.chart, once).event.text, first.event.text);
      const override = inserted(source, { ...once, shout: '{{ア}}' });
      expectAll
        .equal(remembered(override.chart, 'a', 'once'), '{{ア}}')
        .equal(inserted(override.chart, once).event.text, '{{{{ア}}}}！');
    }
  )
  .from(
    'the 60-code-point limit includes brace escaping, punctuation and repetitions',
    () => ({ ...four, shout: '𠮷'.repeat(12) + '{' }),
    options => {
      assert.equal(cheer.length(inserted(chart(), options).event.text), 60);
      rejected(chart(), { ...options, shout: '𠮷'.repeat(13) + '{' }, 'long');
    }
  )
  .from(
    'place can fill the last event slot and then reports full',
    () => inserted(chart(Array.from({ length: 1999 }, () => part(0, 1, 'a'))), once),
    last => {
      assert.equal(last.chart.events.length, 2000);
      rejected(last.chart, once, 'full');
    }
  )
  .test('a name call handed to another member keeps its word times only when the words still match', () => {
    const source = chart([
      call(1, 'once', 'アユミーン！', 'a'),
      call(5, 'four', 'レーノン！レーノン！レーノン！レーノン！', 'a'),
    ]);
    source.events[0].steps = [0];
    Object.assign(source.events[1], { steps: [0, 2, 4, 6], tapped: true });
    assert.deepEqual(
      retargetChange(source, 1, 'a', 'b'),
      { text: 'アーオイ！アーオイ！アーオイ！アーオイ！', readings: undefined },
      'Keep times for equal word counts'
    );
    const bang = chart([call(1, 'once', 'アユミーン！', 'a')]); // A name with "!" in it splits into more words: the times go, with the tapped mark.
    Object.assign(bang.events[0], { steps: [0], tapped: true });
    bang.members[1].name = 'ミ!ア';
    const change = retargetChange(bang, 0, 'a', 'b');
    assert.ok(change && cheer.words(change.text).length !== 1, JSON.stringify(change));
    assert.ok('steps' in change && change.steps === undefined && 'tapped' in change && change.tapped === undefined);
    const event = { ...bang.events[0], ...change }; // Applied as the editor does (undefined removes a field), the chart passes the reader.
    for (const key of Object.keys(event)) if (event[key] === undefined) delete event[key];
    const fixed = { ...bang, events: [event] };
    assert.equal(validateChart(fixed).valid, true, JSON.stringify(validateChart(fixed).errors));
    assert.equal(
      validateChart({ ...bang, events: [{ ...bang.events[0], text: change.text }] }).valid,
      false,
      'The old timing must be invalid'
    );
    // Without steps nothing is said about them; nothing to change gives null.
    assert.deepEqual(Object.keys(retargetChange(chart([call(1, 'once', 'アユミーン！', 'a')]), 0, 'a', 'b')), [
      'text',
      'readings',
    ]);
    assert.equal(retargetChange(source, 0, 'a', 'a'), null);
  });
// The next line already owns a call in its 0.3 s lead-in. Keep the preceding call earlier.
const backToBack = [
  { start: 29.7, end: 35.5 },
  { start: 35.5, end: 41.5 },
  { start: 41.5, end: 46.9 },
  { start: 46.9, end: 52 },
];
const onLine = (event, line) =>
  event.start >= line.start - LINE_LEAD && event.start < backToBack[backToBack.indexOf(line) + 1].start - LINE_LEAD;
suite
  .test('with lines back to back, once goes over the end of the line asked for and ends as the next begins', () => {
    const plain = inserted(chart([], 0), { ...once, position: 35.5, lineStart: 29.7, spans: backToBack });
    assert.deepEqual(
      [plain.event.start, plain.event.end],
      [31.5, 35.5],
      'Without a grid fit two two-second bars before the next line'
    );
    assert.ok(onLine(plain.event, backToBack[0]));
    assert.equal(place(chart(), { ...once, position: 35.5, lineStart: 29.7, spans: backToBack }).fit, 'tail');
    // With a grid (1.5 s bars): ends on the last beat at or before the next line, starts on a beat, three seconds long.
    const timed = inserted(chart(), { ...once, position: 41.5, lineStart: 35.5, spans: backToBack, grid });
    assert.ok(timed.event.end <= 41.5 + 1e-9 && timed.event.end > 41.5 - 0.375, String(timed.event.end));
    assert.ok(
      Math.abs((timed.event.start - 0.25) / 0.375 - Math.round((timed.event.start - 0.25) / 0.375)) < 1e-6,
      'on a beat'
    );
    assert.ok(Math.abs(timed.event.end - timed.event.start - 3) < 1e-9, 'two bars kept');
    assert.ok(onLine(timed.event, backToBack[1]));
    const clipped = inserted(chart(), {
      ...once,
      position: 11,
      lineStart: 10,
      spans: [
        { start: 10, end: 11 },
        { start: 11, end: 14 },
      ],
    });
    assert.deepEqual([clipped.event.start, clipped.event.end], [10, 11], 'Fit the call inside the short line');
  })
  .from(
    'with room after the line, once still goes after it; the last line has room to the song end',
    () => [
      { start: 10, end: 13 },
      { start: 20, end: 24 },
    ],
    rest => {
      const after = place(chart(), { ...once, position: 13, lineStart: 10, spans: rest });
      expectAll.equal(after.fit, 'after').deepEqual([after.chart.events[0].start, after.chart.events[0].end], [13, 17]);
      const onBeat = inserted(chart(), { ...once, position: 13, lineStart: 10, spans: rest, grid }).event;
      assert.deepEqual([onBeat.start, onBeat.end], [13, 16]);
      const last = place(chart(), { ...once, position: 24, lineStart: 20, spans: rest });
      expectAll.equal(last.fit, 'after').deepEqual([last.chart.events[0].start, last.chart.events[0].end], [24, 28]);
      const near = place(chart(), { ...once, position: 19.8, lineStart: 10, spans: rest });
      expectAll
        .equal(near.fit, 'tail', 'Use the tail when the gap is shorter than the next line’s lead')
        .equal(near.chart.events[0].end, 20);
    }
  )
  .test('afterLine: nothing that cannot fit, and the old placing without a line start', () => {
    assert.equal(afterLine({ lineStart: 5, lineEnd: 5, spans: [{ start: 5.01, end: 6 }], length: 1 }), null);
    assert.equal(afterLine({ lineStart: NaN, lineEnd: 5, spans: [], length: 1 }), null);
    assert.deepEqual(
      afterLine({
        lineStart: 1,
        lineEnd: 3,
        spans: [
          { start: 1, end: 3 },
          { start: 3, end: 6 },
        ],
        length: 1,
      }),
      { start: 2, end: 3, fit: 'tail' }
    );
    const old = place(chart(), { ...once, position: 35.5, spans: backToBack });
    expectAll
      .equal(old.chart.events[0].start, 35.5, 'Without lineStart the call must still begin after the current position')
      .equal(old.fit, null);
  })
  .test('four never starts in the line before the one asked for', () => {
    const lines = [
      { start: 6, end: 9.9 },
      { start: 9.9, end: 14 },
    ]; // 0.25 + 1.5k. At 9.9, 9.25 belongs to the prior line and 10.75 is taken.
    const event = inserted(chart(), { ...four, position: 9.9, lineStart: 9.9, spans: lines, grid }).event;
    assert.ok(event.start >= 9.9, String(event.start));
    assert.equal(event.start, 10.75);
    assert.equal(
      inserted(chart(), { ...four, position: 9.9, lineStart: 9.9, spans: lines }).event.start,
      9.9,
      'Start on the line without a grid'
    );
  })
  .test('a four-call without a grid stays within the lyric row and the song', () => {
    const opts = { ...four, position: 9, lineStart: 9, lineEnd: 15, spans: [{ start: 9 }, { start: 12 }] };
    expectAll
      .equal(inserted(chart(), opts).event.end, 12)
      .equal(inserted(chart(), { ...opts, spans: [] }).event.end, 15);
    expectAll
      .equal(place(chart(), { ...opts, lineEnd: 9.01 }).index, null)
      .equal(inserted(chart(), { ...opts, lineEnd: 9 }).event.end, 12);
    assert.equal(inserted(chart(), { ...opts, position: 1.11, lineStart: 1.11, lineEnd: 1.16 }).event.end, 1.16);
    const last = chart();
    last.song.duration = 11;
    assert.equal(inserted(last, opts).event.end, 11);
  });
