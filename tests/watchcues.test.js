'use strict'; // Watching: the cheers along the bottom, under each lyric line, or both. Synthetic data only.
const { suite, checkEach, assert, expectAll } = require('./helpers.cjs'),
  E = require('../lib/editor.js'),
  V = require('../lib/lyricsview.js');
suite
  .test('cue display: the band alone by default; both off falls back to the default', () => {
    expectAll
      .deepEqual(V.cueDisplay(undefined), { band: true, below: false })
      .deepEqual(V.cueDisplay(null), { band: true, below: false });
    expectAll
      .deepEqual(V.cueDisplay('junk'), { band: true, below: false })
      .deepEqual(V.cueDisplay({}), { band: true, below: false });
    assert.deepEqual(V.cueDisplay({ below: true }), { band: true, below: true });
    assert.deepEqual(V.cueDisplay({ band: false, below: true }), { band: false, below: true });
    assert.deepEqual(V.cueDisplay({ band: false, below: false }), { band: true, below: false });
    assert.deepEqual(V.cueDisplay({ band: false }), { band: true, below: false });
    assert.deepEqual(
      V.cueDisplay({ below: 'yes' }),
      { band: true, below: false },
      'Only literal true enables the lines'
    );
    assert.notEqual(V.cueDisplay({}), V.CUE_DISPLAY_DEFAULT);
  })
  .test('saved MIX preferences always leave a visible script and ignore other fields', () => {
    const values = [undefined, false, true, 'true'];
    for (const original of values)
      for (const kana of values)
        for (const romaji of values) {
          const expected = {
            original: original !== false || (kana !== true && romaji !== true),
            kana: kana === true,
            romaji: romaji === true,
          };
          assert.deepEqual(V.mixDisplay({ original, kana, romaji, extra: true }), expected);
        }
  });
const chart = {
  song: { title: '合成曲', duration: 100 },
  offset: 0,
  members: [
    { id: 'a', name: '合成甲', color: '#E4007F' },
    { id: 'b', name: '合成乙', color: '#00A0E9' },
  ],
  events: [],
};
suite
  .from(
    'watch cues: MIX, calls and notes in time order with their text filled in; who sings is left out',
    () => [
      { index: 0, event: { kind: 'call', start: 12, end: 13, text: '{name}！', members: ['b'] } },
      { index: 1, event: { kind: 'part', start: 10, end: 14, members: ['a'] } },
      { index: 2, event: { kind: 'mix', start: 10.5, end: 12, text: 'いち！にー！' } },
      { index: 3, event: { kind: 'note', start: 13, end: 14, text: '合成提示' } },
    ],
    items => {
      const cues = E.watchCues(items, chart);
      expectAll
        .deepEqual(
          cues.map(cue => cue.index),
          [2, 0, 3]
        )
        .deepEqual(
          cues.map(cue => cue.label),
          ['MIX', 'Call', '提示']
        );
      expectAll
        .deepEqual(
          cues.map(cue => cue.text),
          ['いち！にー！', '合成乙！', '合成提示']
        )
        .deepEqual(cues[1].members, ['b'])
        .deepEqual(cues[0].members, []);
    }
  )
  .from(
    'watch cues: a 跟唱 is named without text; a cheer without text is skipped; nothing in, nothing out',
    () =>
      E.watchCues(
        [
          { index: 0, event: { kind: 'call', start: 5, end: 6, echo: true } },
          { index: 1, event: { kind: 'mix', start: 6, end: 7, text: '' } },
        ],
        chart
      ),
    cues => {
      assert.deepEqual(cues, [{ index: 0, kind: 'call', label: '跟唱', text: '', members: [] }]);
      assert.deepEqual(E.watchCues([], chart), []);
    }
  )
  .test(
    'rows drawn while watching: lines always; a stretch nobody sings only with cheers shown under lines and one to show',
    () => {
      expectAll
        .equal(V.shownWhileWatching('line', 0, false), true)
        .equal(V.shownWhileWatching('event', 0, false), true);
      expectAll
        .equal(V.shownWhileWatching('gap', 2, false), false)
        .equal(V.shownWhileWatching('gap', 0, true), false)
        .equal(V.shownWhileWatching('gap', 1, true), true);
    }
  )
  .from(
    'following with the stretch rows shown: the list is placed by the stretch itself, not the line before',
    () => ['line', 'line', 'gap', 'line'],
    kinds => {
      const hidden = i => V.shownWhileWatching(kinds[i], kinds[i] === 'gap' ? 1 : 0, false),
        shown = i => V.shownWhileWatching(kinds[i], kinds[i] === 'gap' ? 1 : 0, true);
      expectAll
        .equal(V.anchorRow(2, hidden), 1, 'Anchor a hidden MIX gap to the preceding line')
        .equal(V.anchorRow(2, shown), 2);
    }
  );
const inkAt = (cue, time) => V.cueInks(V.cueFill([...cue.text], cue), time); // Verify timed word highlighting in the watch list.
suite
  .test('watch cues carry the words and times the band marks, so both light the same word at the same time', () => {
    const event = { kind: 'mix', start: 20, end: 24, text: 'あか！しろ！きい！みど！' },
      [cue] = E.watchCues([{ index: 0, event }], chart);
    const band = E.bandItems({ ...chart, events: [event] }, 22.5).current[0];
    assert.deepEqual(cue.words, ['あか！', 'しろ！', 'きい！', 'みど！']);
    expectAll
      .deepEqual([cue.words, cue.steps, cue.start, cue.end], [band.words, band.steps, band.start, band.end])
      .deepEqual(cue.steps, [20, 21, 22, 23]);
    assert.deepEqual(
      E.watchCues([{ index: 0, event: { ...event, steps: [0, 0.5, 3, 3.5] } }], chart)[0].steps,
      [20, 20.5, 23, 23.5]
    );
    assert.deepEqual(
      [19.99, 20, 23.99, 24].map(time => E.activeAt([cue], time).length),
      [0, 1, 1, 0],
      'Highlight the interval [start, end)'
    );
  })
  .test('a cheer lights word by word: each word whole at its start, the words before it stay lit', () => {
    const [cue] = E.watchCues(
      [{ index: 0, event: { kind: 'mix', start: 20, end: 24, text: 'あか！しろ！きい！みど！' } }],
      chart
    );
    expectAll.deepEqual(inkAt(cue, 19), Array(12).fill(0)).deepEqual(inkAt(cue, 20), [1, 1, 1, ...Array(9).fill(0)]);
    expectAll
      .deepEqual(inkAt(cue, 22), [...Array(9).fill(1), 0, 0, 0])
      .deepEqual(inkAt(cue, 22.99), [...Array(9).fill(1), 0, 0, 0]);
    assert.deepEqual(inkAt(cue, 23.99), Array(12).fill(1));
  })
  .from(
    'the list and the band light the same words at every moment, Japanese without spaces included',
    () => [
      { kind: 'call', start: 11, end: 13, text: 'ウッ！オイ！ウッ！オイ！' },
      { kind: 'call', start: 14.5, end: 16.5, text: 'ア、ア、アーコノア！' },
      { kind: 'call', start: 21, end: 23, text: "Let's go！（跳）", steps: [0, 1.2] },
    ],
    events => {
      checkEach(
        events,
        event => E.watchCues([{ index: 0, event }], chart),
        ([cue], event) => {
          const fill = V.cueFill([...cue.text], cue);
          for (let time = event.start; time < event.end; time += 0.01) {
            const { activeWord } = E.bandItems({ ...chart, events: [event] }, time).current[0],
              inks = V.cueInks(fill, time);
            const lit = fill.words.filter(word => word.to > word.from && inks[word.from] === 1).length;
            assert.equal(lit, activeWord + 1, `${cue.text} at ${time.toFixed(2)}`);
            for (const word of fill.words)
              assert.equal(new Set(inks.slice(word.from, word.to)).size <= 1, true, 'a word is never half lit');
          }
        }
      );
      const [uoi] = E.watchCues([{ index: 0, event: events[0] }], chart);
      assert.deepEqual(
        uoi.words,
        ['ウッ！', 'オイ！', 'ウッ！', 'オイ！'],
        'Split all four words immediately after ！'
      );
      expectAll
        .deepEqual(inkAt(uoi, 11.2), [1, 1, 1, ...Array(9).fill(0)])
        .deepEqual(inkAt(uoi, 11.5), [...Array(6).fill(1), ...Array(6).fill(0)]);
      assert.deepEqual(inkAt(uoi, 12.6), Array(12).fill(1));
      const [one] = E.watchCues([{ index: 0, event: events[1] }], chart);
      expectAll
        .deepEqual(one.words, ['ア、ア、アーコノア！'], 'Keep a chant with no internal ！ as one word')
        .deepEqual(inkAt(one, 14.49), Array(10).fill(0));
      assert.deepEqual(inkAt(one, 14.6), Array(10).fill(1));
      const [go] = E.watchCues([{ index: 0, event: events[2] }], chart);
      assert.deepEqual(
        go.words,
        ["Let's go！", '（跳）'],
        'Split a bracketed action after the final ！ into its own word'
      );
      expectAll
        .deepEqual(inkAt(go, 22.19), [...Array(9).fill(1), 0, 0, 0])
        .deepEqual(inkAt(go, 22.2), Array(12).fill(1));
    }
  )
  .test('timed words become character ranges: each to its own end, else the next word, else the end given', () => {
    assert.deepEqual(
      V.wordRanges(
        [
          { start: 1, end: 2, count: 2 },
          { start: 3, count: 1 },
          { start: 5, count: 3 },
        ],
        9
      ),
      [
        { start: 1, end: 2, from: 0, to: 2 },
        { start: 3, end: 5, from: 2, to: 3 },
        { start: 5, end: 9, from: 3, to: 6 },
      ]
    );
    assert.deepEqual(V.wordRanges([], 9), []);
  })
  .test('a cheer with its own word times follows them; spaces light with the word after them', () => {
    const [cue] = E.watchCues(
      [{ index: 0, event: { kind: 'call', start: 10, end: 14, text: 'おー！ はい！', steps: [0, 3] } }],
      chart
    );
    assert.deepEqual(V.cueWordRanges([...cue.text], cue), [
      { start: 10, end: 13, from: 0, to: 3 },
      { start: 13, end: 14, from: 3, to: 7 },
    ]);
    expectAll
      .deepEqual(inkAt(cue, 11.5), [1, 1, 1, 0, 0, 0, 0])
      .deepEqual(inkAt(cue, 12.99), [1, 1, 1, 0, 0, 0, 0])
      .deepEqual(inkAt(cue, 13), [1, 1, 1, 1, 1, 1, 1]);
  })
  .test(
    'names filled into a cheer are found as the band writes them; a text that does not hold its words fills as one',
    () => {
      const [named] = E.watchCues(
        [{ index: 0, event: { kind: 'call', start: 30, end: 32, text: 'せーの！{name}！', members: ['b'] } }],
        chart
      );
      assert.equal(named.text, 'せーの！合成乙！');
      assert.deepEqual(V.cueWordRanges([...named.text], named), [
        { start: 30, end: 31, from: 0, to: 4 },
        { start: 31, end: 32, from: 4, to: 8 },
      ]);
      const whole = [{ start: 5, end: 9, from: 0, to: 4 }];
      assert.deepEqual(
        V.cueWordRanges([...'あいうえ'], { start: 5, end: 9, words: ['あい', 'かき'], steps: [5, 7] }),
        whole
      );
      assert.deepEqual(
        V.cueWordRanges([...'あいうえ'], { start: 5, end: 9, words: ['あい', 'うえ'], steps: [5] }),
        whole
      );
      assert.deepEqual(V.cueWordRanges([...'あいうえ'], { start: 5, end: 9 }), whole);
      const [unnamed] = E.watchCues(
        [{ index: 0, event: { kind: 'call', start: 30, end: 34, text: 'はい！{name}' } }],
        chart
      );
      assert.deepEqual(
        [unnamed.text, unnamed.words, unnamed.steps],
        ['はい！', ['はい！', ''], [30, 32]],
        'Empty names leave other timings intact'
      );
      assert.deepEqual(V.cueWordRanges([...unnamed.text], unnamed), [
        { start: 30, end: 32, from: 0, to: 3 },
        { start: 32, end: 34, from: 3, to: 3 },
      ]);
      const flag = '\u{1F1EF}\u{1F1F5}'; // A word never ends inside a character drawn as one (a flag is two code points).
      assert.deepEqual(
        V.cueWordRanges([flag, '！'], { start: 0, end: 2, words: ['\u{1F1EF}', '\u{1F1F5}！'], steps: [0, 1] }),
        [{ start: 0, end: 2, from: 0, to: 2 }]
      );
    }
  );
