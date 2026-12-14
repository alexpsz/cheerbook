'use strict';
// lib/suggest.js against the cases of Liveglow's CheerSuggestTests.swift and the grid, gap and fit
// cases of CheerWordTapsTests.swift, with the same synthetic data: a made-up song at 120 BPM
// (a bar is 2 s): intro 0–16, verses, a repeated chorus, a long interlude and an outro.
const { cue, suite, checkEach, assert, expectAll, within } = require('./helpers.cjs'),
  cheer = require('../lib/cheer'),
  suggest = require('../lib/suggest');
const { validateChart, serialize } = require('../lib/editor'),
  { CheerEditor } = require('../lib/editor-model'),
  library = require('../spec/mix-library.json');
const line = (start, text, sung = 3.5) => ({ start, text, words: [{ start, end: start + sung, text }] }); // One timed word lasting 3.5 seconds.
const song = {
  lines: [
    line(16, 'Verse one'),
    line(20, 'Verse two'),
    line(24, 'Verse three'), // sung to 27.5
    line(36, 'Chorus line'),
    line(40, 'Chorus two'), // gap 27.5–36 leads into the chorus
    line(64, 'Bridge one'),
    line(68, 'Bridge two'), // interlude 43.5–64
    line(80, 'Chorus line'),
    line(84, 'Chorus two'), // gap 71.5–80 leads into the chorus
  ],
};
const grid = suggest.makeGrid(0.5, 0, 'beatMap'),
  tapGrid = suggest.makeGrid(0.5, 0, 'taps'),
  entry = id => suggest.entryById(library, id);
const chart = ({ members = true, duration = 104 } = {}) =>
  cue.timeline(cue.song(duration), [], { members: members ? [cue.member('m1', 'Alpha', '#E4007F')] : [] });
const assertClean = value => assert.deepEqual(validateChart(value), { valid: true, errors: [], warnings: [] });
const ids = run => run.map(mix => mix.id);
// Insert through the editor, as the MIX list in site/editor/app-members.js does: one undo step per MIX, null without room.
function insertMix(editor, mix, position, at, { spans = [] } = {}) {
  return editor.insertMix(mix, position, at, editor.currentMember, { spans });
}
const placedMix = (editor, id, ...timing) => cue.at(editor, insertMix(editor, entry(id), ...timing));
suite
  .from(
    'a grid gives its bar lines and beats',
    () => suggest.makeGrid(0.5, 0.75, 'beatMap'),
    found => {
      expectAll.equal(found.bpm, 120).equal(suggest.barLine(found, 1), 2.75).equal(suggest.nextBeat(found, 1.1), 1.25);
      assert.equal(suggest.nextBeat(found, 1.25), 1.25);
    }
  )
  .test('taps estimate the tempo and the bar line', () => {
    const beat = 60 / 128,
      taps = Array.from({ length: 8 }, (_, i) => 10 + i * beat + (i % 2 === 0 ? 0.01 : -0.01));
    taps.splice(4, 0, taps[3] + 0.08);
    const found = suggest.gridFromTaps(taps);
    assert.ok(found, 'Recover 128 BPM from eight uneven taps with one double tap');
    assert.ok(Math.abs(found.bpm - 128) < 3 && found.source === 'taps');
    assert.ok(Math.abs(found.anchor - 10) < 0.03);
    assert.equal(suggest.gridFromTaps([1, 2, 3]), null);
    assert.equal(suggest.gridFromTaps(Array.from({ length: 8 }, (_, i) => i * 2)), null); // 30 BPM is not a beat.
  })
  .rows(
    'finite word presses with an overflowing gap or median always terminate without a grid',
    () => [1e308, Number.MAX_VALUE],
    bound => {
      for (const middle of [-bound, 0, bound])
        assert.equal(within(1000, suggest.gridFromWordPresses, [-bound, middle, bound]), null);
    }
  )
  .from(
    'a grid typed in by hand: tempo and the first bar line after a late start',
    () => suggest.gridFromBPM(150, 0.469, 104),
    found => {
      assert.ok(found, 'Detect the 150 BPM grid with the first bar 0.469 s into the recording');
      expectAll
        .equal(found.source, 'manual')
        .ok(Math.abs(found.bpm - 150) < 1e-9 && Math.abs(found.beat - 0.4) < 1e-12);
      expectAll.equal(found.anchor, 0.469).ok(Math.abs(suggest.barLine(found, 0) - 0.469) < 1e-9);
      assert.ok(Math.abs(suggest.barLine(found, 1) - 2.069) < 1e-9);
      assert.ok(Math.abs(suggest.nextBeat(found, 0.5) - 0.869) < 1e-9);
      assert.ok(Math.abs(suggest.gridFromBPM(163.5, 0).bpm - 163.5) < 1e-9, 'Preserve fractional tempos');
      assert.ok(suggest.gridFromBPM(suggest.GRID_BPM.min, 104, 104));
      assert.ok(suggest.gridFromBPM(suggest.GRID_BPM.max, 0, 104));
      [
        [39.9, 0],
        [320.1, 0],
        [NaN, 0],
        [Infinity, 0],
        ['120', 0],
        [120, -0.001],
        [120, NaN],
        [120, 104.001],
      ].forEach(([bpm, anchor]) =>
        assert.equal(suggest.gridFromBPM(bpm, anchor, 104), null, `${bpm} BPM at ${anchor}`)
      );
      const manual = suggest.gridFromBPM(120, 0, 104),
        suggested = suggest.suggestions(song, 104, manual, chart(), library);
      assert.ok(
        suggested.length > 0 && suggested.every(item => item.confidence === 'medium'),
        'A typed grid permits at most medium confidence'
      );
    }
  )
  .from(
    'gaps find the intro, the run-ups to the chorus, the interlude and the outro',
    () => suggest.gaps(song, 104, grid),
    found => {
      assert.deepEqual(
        found.map(gap => gap.kind),
        ['intro', 'chorusLead', 'interlude', 'chorusLead', 'outro']
      );
      expectAll
        .deepEqual(
          found.map(gap => gap.bars),
          [8, 4, 10, 4, 8]
        )
        .deepEqual(
          found.map(gap => gap.barStart),
          [0, 28, 44, 72, 88]
        );
      assert.deepEqual(
        found.map(gap => gap.title),
        ['前奏', '副歌前连接段', '间奏', '副歌前连接段', '尾奏']
      );
      const narrower = suggest.gaps({ lines: song.lines.map(({ start, text }) => cue.line(start, text)) }, 104, grid);
      assert.deepEqual(
        narrower.map(gap => gap.kind),
        ['intro', 'chorusLead', 'interlude', 'chorusLead', 'outro'],
        'Cap lines without timing at 8 s'
      );
      assert.deepEqual(
        narrower.map(gap => gap.bars),
        [8, 2, 8, 2, 7]
      );
      assert.equal(
        suggest.gaps({ ...song, offset: 2 }, 104, grid)[0].end,
        14,
        'A +2 s offset plays lyrics two seconds earlier'
      );
    }
  )
  .from(
    'suggestions fit MIX to the gap',
    () => suggest.suggestions(song, 104, grid, chart(), library),
    found => {
      assert.deepEqual(
        found.map(item => (item.candidates[0] ? ids(item.candidates[0]) : [])),
        [['standard', 'japanese'], ['standard'], ['chaos'], ['standard'], ['ainu-wisupe']]
      );
      assert.ok(found.every(item => item.confidence === 'high' && item.confidenceTitle === '把握高'));
      expectAll.equal(found[2].summary, '间奏 · 0:43–1:04 · 10 小节').equal(found[2].id, 'interlude-435');
      const interlude = suggest.suggestionEvents(found[2], 0, grid, 'm1', 0);
      assert.deepEqual(
        interlude.map(event => [event.start, event.end]),
        [[44, 64]],
        'Fit ten bars of 混沌MIX from the interlude bar line'
      );
      assert.equal(interlude[0].mixRef, 'tradition:chaos');
      assert.deepEqual(
        suggest.suggestionEvents(found[0], 0, grid, null, 0.5).map(event => [event.start, event.end]),
        [
          [0.5, 8.5],
          [8.5, 16.5],
        ]
      );
      const long = suggest.candidates(16, 'interlude', true, library);
      assert.deepEqual(ids(long[0]), ['gachikoi'], 'Include ガチ恋口上 when the member can fill its name slot');
      assert.ok(
        !suggest.candidates(16, 'interlude', false, library).some(run => run.some(mix => mix.id === 'gachikoi'))
      );
      const slot = {
        gap: { kind: 'interlude', title: '间奏', start: 0, end: 32, barStart: 0, bars: 16 },
        candidates: long,
        confidence: 'high',
      };
      assert.deepEqual(suggest.suggestionEvents(slot, 0, grid, 'm1', 0)[0].members, ['m1']);
    }
  )
  .test('entries added on 2026-11-30 are only later choices, and a 2-bar interlude gets the double-time MIX', () => {
    assert.deepEqual(
      ids(suggest.candidates(4, 'intro', true, library)[0]),
      ['standard'],
      'Keep the named recommendation first'
    );
    assert.deepEqual(ids(suggest.candidates(8, 'intro', true, library)[0]), ['standard', 'japanese']);
    assert.deepEqual(ids(suggest.candidates(8, 'interlude', true, library)[0]), ['oborozuki']);
    assert.deepEqual(ids(suggest.candidates(8, 'outro', true, library)[0]), ['ainu-wisupe']);
    assert.ok(suggest.candidates(8, 'intro', true, library).some(run => ids(run).join() === 'hiroba,standard'));
    assert.ok(suggest.candidates(8, 'outro', true, library).some(run => ids(run).join() === 'koizora'));
    assert.ok(!suggest.candidates(8, 'outro', false, library).some(run => ids(run).includes('koizora')));
    assert.ok(suggest.candidates(8, 'interlude', true, library).some(run => ids(run).join() === 'cheruga'));
    assert.deepEqual(
      ids(suggest.candidates(12, 'interlude', true, library)[0]),
      ['standard', 'japanese'],
      '銀河口上 has no assigned sections'
    );
    for (const kind of ['interlude', 'intro', 'chorusLead', 'outro']) {
      // A two-bar interlude fits the double-time ジャパニーズMIX first.
      for (const bars of [2, 3])
        assert.deepEqual(
          suggest.candidates(bars, kind, true, library).map(ids),
          [['japanese-double'], ['standard-double']],
          `${kind} ${bars}`
        );
    }
    assert.deepEqual(suggest.candidates(1, 'interlude', true, library), []);
    // The traditional opening, the filler, 銀河口上 and the calls are never offered on their own.
    const offered = new Set(
      ['intro', 'interlude', 'chorusLead', 'outro'].flatMap(kind =>
        [2, 4, 8, 12, 16].flatMap(bars => suggest.candidates(bars, kind, true, library).flatMap(ids))
      )
    );
    const added = [
      'standard-yossha',
      'hiroba',
      'japanese-double',
      'faibo-waipa',
      'koizora',
      'oing',
      'name-call',
      'cheruga',
      'ginga',
      'uryaoi',
      'yettaiga',
      'fuwafuwa',
      'chozetsu-kawaii',
      'oremo',
      'haiseno-oi',
    ];
    assert.deepEqual(
      suggest
        .libraryEntries(library)
        .map(mix => mix.id)
        .filter(id => added.includes(id))
        .sort(),
      [...added].sort()
    ); // All of them load.
    for (const id of [
      'standard-yossha',
      'faibo-waipa',
      'oing',
      'name-call',
      'ginga',
      'uryaoi',
      'yettaiga',
      'fuwafuwa',
      'chozetsu-kawaii',
      'oremo',
      'haiseno-oi',
    ])
      assert.ok(!offered.has(id), id);
  })
  .test('entries added on 2026-12-01 are only later choices, and the ones with no places are never offered', () => {
    assert.deepEqual(
      ids(suggest.candidates(4, 'intro', true, library)[0]),
      ['standard'],
      'New alternatives must preserve the first choice'
    );
    assert.deepEqual(ids(suggest.candidates(4, 'interlude', true, library)[0]), ['ainu']);
    assert.deepEqual(ids(suggest.candidates(4, 'chorusLead', true, library)[0]), ['standard']);
    assert.deepEqual(ids(suggest.candidates(8, 'intro', true, library)[0]), ['standard', 'japanese']);
    assert.deepEqual(ids(suggest.candidates(2, 'interlude', true, library)[0]), ['japanese-double']);
    assert.ok(
      suggest.candidates(4, 'intro', true, library).some(run => ids(run).join() === 'tigerfire'),
      'Include the later タイガーファイヤー発動 option'
    );
    assert.ok(suggest.candidates(6, 'interlude', true, library).some(run => ids(run).join() === 'torahi'));
    assert.deepEqual(
      ids(suggest.candidates(8, 'interlude', true, library)[0]),
      ['oborozuki'],
      'Keep 朧月MIX ahead of the 8-bar variants'
    );
    assert.ok(suggest.candidates(8, 'interlude', true, library).some(run => ids(run).join() === 'ainu-japanese-kahen'));
    assert.ok(
      suggest.candidates(8, 'interlude', false, library).some(run => ids(run).join() === 'japa-sanbai-kahen'),
      'Offer ジャパ3倍可変 without members'
    );
    assert.deepEqual(
      ids(suggest.candidates(10, 'outro', true, library)[0]),
      ['chaos'],
      'Keep German and Italian MIX out of the outro'
    );
    assert.deepEqual(ids(suggest.candidates(24, 'outro', true, library)[0]), ['ainu-wisupe']);
    const added = [
      'tigerfire',
      'torahi',
      'standard-double',
      'haiseno-hai',
      'jaja-hatsudo',
      'kurofuku',
      'german',
      'italian',
      'ainu-japanese-kahen',
      'japa-sanbai-kahen',
    ];
    assert.deepEqual(
      suggest
        .libraryEntries(library)
        .map(mix => mix.id)
        .filter(id => added.includes(id))
        .sort(),
      [...added].sort()
    ); // All of them load.
    const offered = new Set(
      ['intro', 'interlude', 'chorusLead', 'outro'].flatMap(kind =>
        [1, 2, 4, 6, 8, 9, 10, 12, 16, 24].flatMap(bars => suggest.candidates(bars, kind, true, library).flatMap(ids))
      )
    );
    for (const id of ['haiseno-hai', 'jaja-hatsudo', 'kurofuku', 'german', 'italian']) assert.ok(!offered.has(id), id);
  })
  .from(
    'suggestions skip filled gaps and know when they cannot count bars',
    () => chart(),
    filled => {
      filled.events = [cue.mix(0, 15, 'タイガー！', { mixRef: 'tradition:standard' })];
      assert.equal(suggest.suggestions(song, 104, grid, filled, library)[0].gap.kind, 'chorusLead');
      const secondsOnly = suggest.suggestions(song, 104, null, chart(), library);
      assert.deepEqual(
        secondsOnly.map(item => item.confidence),
        Array(5).fill('gapOnly'),
        'Without a grid use seconds and leave gaps unfitted'
      );
      assert.ok(secondsOnly.every(item => item.candidates.length === 0 && item.gap.bars === undefined));
      expectAll
        .equal(secondsOnly[0].summary, '前奏 · 0:00–0:16 · 16 秒')
        .equal(secondsOnly[0].confidenceTitle, '只标空位');
      assert.deepEqual(suggest.suggestionEvents(secondsOnly[0], 0, null, null, 0), []);
      assert.ok(
        suggest.suggestions(song, 104, tapGrid, chart(), library).every(item => item.confidence === 'medium'),
        'Lower confidence for taps'
      );
    }
  )
  .test('overlapping cheers both count toward half a gap, with one timing read per event', () => {
    const lines = Array.from({ length: 24 }, (_, i) => ({ start: 8 + 8 * i, end: 9 + 8 * i, text: 'line ' + i }));
    for (const fraction of [0.5 - Number.EPSILON, 0.5, 0.5 + Number.EPSILON]) {
      let reads = 0;
      const call = {
          kind: 'call',
          get start() {
            reads++;
            return 1;
          },
          end: 1 + 4 * fraction,
        },
        events = [call, { kind: 'part', start: 1, end: 8 }, call];
      const found = suggest.suggestions({ lines }, 210, null, { events, offset: 1 }, library);
      assert.equal(
        found.some(item => item.gap.kind === 'intro'),
        fraction < 0.5
      );
      assert.equal(found.filter(item => item.gap.kind === 'interlude').length, lines.length - 1);
      assert.ok(reads <= events.length, `read two cheers ${reads} times`);
    }
  });
const makeEditor = () => new CheerEditor(chart());
function withEvents(...events) {
  const editor = makeEditor();
  editor.edit(value => {
    value.events = events;
  });
  return editor;
}
function fitEvent(editor, spans, index = 0, grid = null) {
  editor.fitToLyricGap(index, spans, grid);
  return editor.chart.events[index];
}
suite
  .from('a MIX inserts on the next beat, and accepting a suggestion is one step', makeEditor, editor => {
    const index = insertMix(editor, entry('standard'), 10.1, grid);
    expectAll.notEqual(index, null).deepEqual(cue.span(editor.chart.events[index]), [10.5, 18.5]);
    assert.deepEqual(cue.span(placedMix(editor, 'standard', 30.2, null)), [30.2, 38.2]);
    assertClean(editor.chart);
    const suggestion = suggest.suggestions(song, 104, grid, chart(), library)[0];
    editor.apply(suggest.acceptSuggestion(editor.chart, suggestion, 0, grid, editor.currentMember));
    assert.equal(editor.chart.events.length, 4);
    editor.undo();
    assert.equal(editor.chart.events.length, 2);
  })
  .from(
    'the chart functions leave their arguments alone and return new charts',
    () => chart(),
    original => {
      original.events = [cue.mix(10, 12, 'A！B！', { steps: [0, 1] })];
      const before = JSON.stringify(original),
        inserted = suggest.insertMix(original, entry('standard'), 20, grid, 'm1');
      expectAll.equal(inserted.index, 1).notEqual(inserted.chart, original);
      checkEach(
        [
          ['fitToLyricGap', 0, suggest.spans(song), grid],
          ['fitAllMixToLyricGaps', suggest.spans(song), grid],
          ['redistributeSteps', 0, grid],
          ['shift', 0, { end: 1 }],
          ['shift', 5, { end: 1 }],
          ['acceptSuggestion', suggest.suggestions(song, 104, grid, chart(), library)[2], 0, grid, 'm1'],
        ],
        ([operation, ...args]) => suggest[operation](original, ...args),
        (next, [operation, ...args]) => {
          assert.notEqual(next, original);
          const editor = new CheerEditor(original),
            before = editor.chart,
            changed = editor[operation](...args);
          expectAll.deepEqual(editor.chart, next).equal(editor.undo(), changed).equal(editor.chart, before);
        }
      );
      assert.equal(JSON.stringify(original), before);
      const late = suggest.insertMix(original, entry('standard'), 200, null, null);
      expectAll.equal(late.index, null, 'No available room means no insertion index').deepEqual(late.chart, original);
      assert.equal(suggest.insertMix(original, entry('standard'), Number.NaN, null, null).index, null);
    }
  );
suite
  .test('朧月MIX fills an eight-bar interlude', () => {
    // Eight bars fit 朧月MIX. No suggestions without bar counts (アラビア語MIX).
    assert.deepEqual(ids(suggest.candidates(8, 'interlude', true, library)[0]), ['oborozuki']);
    expectAll
      .deepEqual(ids(suggest.candidates(10, 'interlude', true, library)[0]), ['chaos'])
      .ok(!suggest.RUNS.some(run => run.length === 1 && run[0] === 'arabic'));
  })
  .test('words split on exclamation marks', () => {
    assert.deepEqual(cheer.words('（よっしゃー！いくぞー！）タイガー！ファイヤー！'), [
      '（よっしゃー！',
      'いくぞー！）',
      'タイガー！',
      'ファイヤー！',
    ]);
    expectAll
      .deepEqual(cheer.words('パン パパン（ヒュー）× 4'), ['パン パパン（ヒュー）× 4'])
      .deepEqual(cheer.words('虎！火！（飛！除去！）'), ['虎！', '火！', '（飛！', '除去！）']);
    expectAll.deepEqual(cheer.words('Go! Go!'), ['Go!', 'Go!']).deepEqual(cheer.words(''), []);
  })
  .test('steps land on beats or spread evenly', () => {
    // 3 words over 8 beats (4 s at 120 BPM) from 10.1: beats at 10.5, 11.0 …; spread over them.
    assert.deepEqual(
      suggest.autoSteps(3, 10.1, 14.1, grid).map(step => Math.round(step * 100) / 100),
      [0.4, 1.4, 2.9]
    );
    assert.deepEqual(suggest.autoSteps(4, 0, 8, null), [0, 2, 4, 6]);
    assert.deepEqual(
      suggest.autoSteps(5, 0, 1, grid).map(step => Math.round(step * 10) / 10),
      [0, 0.2, 0.4, 0.6, 0.8]
    ); // Too few beats.
    assert.deepEqual(suggest.autoSteps(0, 0, 1, grid), []);
    const withSteps = steps => {
      const value = chart({ members: false, duration: 60 });
      value.song.title = 'S';
      value.song.artist = 'A';
      value.events = [cue.mix(1, 5, 'A！B！', { steps })];
      return validateChart(value).errors;
    };
    expectAll
      .deepEqual(withSteps([0, 2]), [])
      .deepEqual(withSteps([0, 2, 3]), [{ code: 'steps', path: 'events[0].steps' }]);
    expectAll
      .deepEqual(withSteps([2, 1]), [{ code: 'steps', path: 'events[0].steps' }])
      .deepEqual(withSteps([0, 4]), [{ code: 'steps', path: 'events[0].steps' }]);
  })
  .test('effective steps and the active word', () => {
    assert.deepEqual(suggest.effectiveSteps(cue.mix(20, 26, '有明！十六夜！朧月！')), [0, 2, 4]);
    assert.deepEqual(suggest.effectiveSteps(cue.mix(40, 44, 'A！B！', { steps: [0, 3] })), [0, 3]);
    expectAll
      .deepEqual(suggest.effectiveSteps(cue.mix(40, 44, 'A！B！', { steps: [0] })), [0, 2])
      .equal(suggest.activeWord([0, 2, 4], 20, 19.9), null);
    expectAll.equal(suggest.activeWord([0, 2, 4], 20, 21.9999999), 1).equal(suggest.activeWord([0, 2, 4], 20, 30), 2);
  })
  .from(
    'steps survive the file, and absent steps stay absent',
    () =>
      cue.timeline(cue.song(60, 'S', 'A'), [cue.mix(1, 5, 'A！B！', { steps: [0, 2] }), cue.call(6, 7, 'C！')], {
        author: 'Maker',
      }),
    value => {
      const text = serialize(value);
      expectAll.deepEqual(cheer.parse(Buffer.from(text)).chart, value).equal(text.split('"steps"').length, 2);
    }
  );
const songSpans = () => suggest.spans(song);
suite
  .test('batch fitting splits each distinct chant once but times each occurrence separately', t => {
    const chants = ['A！', 'A！B！', 'A！B！C！'],
      starts = [0, 1, 3, 6, 10, 15, 21, 28, 36];
    const events = starts.map((start, i) => cue.mix(start, start + 5, chants[i % chants.length])),
      chart = cue.timeline(cue.song(60), events);
    const expected = suggest.clone(chart);
    for (const i of events.keys()) suggest.eventEdits.fitToLyricGap(expected, i, [], null);
    const split = t.mock.method(cheer, 'wordCount'),
      list = t.mock.method(cheer, 'words');
    assert.deepEqual(suggest.fitAllMixToLyricGaps(chart, [], null), expected);
    assert.deepEqual(split.mock.calls.map(c => c.arguments[0]).sort(), chants.toSorted());
    assert.equal(list.mock.callCount(), 0, 'timing needs the count, never the list');
  })
  .from('batch fitting agrees with individual edits in original start order', songSpans, spans => {
    // Two simultaneous MIX must both stop at the next call. Include moved starts and a final group with no later cue.
    const starts = [
      [64, 36, 61, 65, 65, 22, 21, 39, 10],
      [53, 51, 51],
      [20, 17, 18],
      [49, 50, 50, 50, 50],
    ];
    const overlap = [
      { start: 16, end: 68, estimated: true },
      { start: 17, end: 36 },
      { start: 17, end: 20 },
      { start: 22, end: 41 },
      { start: 51, end: 51.000001 },
      { start: 64.000001, end: 67 },
    ];
    for (const lines of [spans, overlap, overlap.toReversed(), []])
      for (const beat of [null, grid, { beat: -7, anchor: 0.2 }])
        for (const offset of [0, -0.11, 1 / 3])
          for (const group of starts) {
            const events = group.map((start, i) => ({
              kind: i % 3 ? 'mix' : 'call',
              start,
              end: start + 6,
              text: 'A B',
              tapped: i === 6,
            }));
            const value = { events, offset, song: { duration: 105 } },
              expected = suggest.clone(value);
            const order = events
              .map((_, i) => i)
              .filter(i => events[i].kind === 'mix')
              .sort((a, b) => events[a].start - events[b].start);
            for (const i of order) suggest.eventEdits.fitToLyricGap(expected, i, lines, beat);
            assert.deepEqual(suggest.fitAllMixToLyricGaps(value, lines, beat), expected);
          }
    const tied = { song: { duration: 20 }, events: [cue.mix(3, 4, 'A'), cue.mix(3, 4, 'B')] };
    for (const [start, ...earlier] of [
      [6, { start: 0, end: 6 }, { start: 1, end: 2 }],
      [3, { start: 0, end: 6, estimated: true }],
      [3, { start: 3.000001, end: 5, estimated: true }],
      [3.0000015, { start: 1, end: 3.0000015 }],
    ]) {
      const { events } = suggest.fitAllMixToLyricGaps(tied, [...earlier, { start: 9, end: 10 }], null);
      assert.deepEqual(
        events.map(e => [e.start, e.end]),
        [
          [start, 9],
          [start, 9],
        ]
      );
    }
    assert.throws(
      () => suggest.fitAllMixToLyricGaps(tied, new Array(1), grid),
      TypeError,
      'A missing lyric row must not turn into an empty gap'
    );
  })
  .from('an inserted MIX sits in the lyric gap', songSpans, lyricSpans => {
    const editor = makeEditor(),
      a = insertMix(editor, entry('oborozuki'), 44.2, grid, { spans: lyricSpans });
    assert.deepEqual(cue.span(editor.chart.events[a]), [44.5, 64], 'Fit between the next beat and the last bar line');
    assert.equal(editor.chart.events[a].steps.length, 12);
    assertClean(editor.chart);
    assert.deepEqual(
      cue.span(placedMix(editor, 'oborozuki', 21, null, { spans: lyricSpans })),
      [23.5, 24],
      'Wait for the current line to end at 23.5'
    );
    assert.equal(placedMix(editor, 'oborozuki', 90, null).end, 106, 'Preserve eight two-second bars without lyrics');
  })
  .rows(
    'only a later cheer bounds the gap, even with small clock errors',
    () => [
      [0, 3],
      [0.000001, 3],
      [0.000002, 5],
    ],
    ([start, end]) => {
      const events = [
        { kind: 'mix', start: 0, end: 5 },
        { kind: 'call', start, end: 1 },
        { kind: 'mix', start: 3, end: 4 },
      ];
      assert.equal(suggest.fitToLyricGap({ events, song: { duration: 6 } }, 0, [], null).events[0].end, end);
    }
  )
  .from('chained cheers meet without overlapping', songSpans, lyricSpans => {
    const editor = makeEditor(),
      mix = insertMix(editor, entry('oborozuki'), 44, null, { spans: lyricSpans });
    const call = insertMix(editor, entry('ppph'), 56, null, { spans: lyricSpans });
    expectAll
      .equal(editor.chart.events[mix].end, 56, 'The MIX should end as the call starts')
      .deepEqual(cue.span(editor.chart.events[call]), [56, 64]);
    assertClean(editor.chart);
    const other = withEvents(cue.call(50, 52, 'Alpha！'));
    assert.equal(
      placedMix(other, 'oborozuki', 44, null, { spans: lyricSpans }).end,
      50,
      'Stop an inserted MIX at the existing call'
    );
  })
  .from('old events are fitted only when asked', songSpans, lyricSpans => {
    // MIX crosses 64 s. The call and echo belong over the lyrics.
    const editor = withEvents(cue.mix(60, 70, '有明！十六夜！'), cue.call(65, 66, 'Hey!'), cue.echo(81, 83));
    assert.equal(editor.chart.events[0].end, 70); // Untouched until asked.
    editor.fitAllMixToLyricGaps(lyricSpans, grid);
    assert.deepEqual(
      [editor.chart.events[0].start, editor.chart.events[0].end, editor.chart.events[0].steps.length],
      [60, 64, 2]
    );
    expectAll
      .equal(editor.chart.events[1].start, 65)
      .deepEqual(editor.chart.events[2], { start: 81, end: 83, kind: 'call', echo: true });
    editor.undo();
    assert.equal(editor.chart.events[0].end, 70); // One undo step.
    assert.deepEqual(cue.span(fitEvent(editor, lyricSpans, 1)), [67.5, 68], 'A single call waits until 67.5');
  })
  .from(
    'edges shift by seconds or beats',
    () => withEvents(cue.mix(10, 12, 'A！B！', { steps: [0, 1] })),
    editor => {
      editor.shift(0, { end: 0.5 });
      expectAll.equal(editor.chart.events[0].end, 12.5).deepEqual(editor.chart.events[0].steps, [0, 1.25]);
      editor.shift(0, { start: -0.1 });
      assert.ok(Math.abs(editor.chart.events[0].start - 9.9) < 1e-9);
      assertClean(editor.chart);
      editor.shift(0, { start: 10 }); // Would cross the end: refused.
      assert.ok(Math.abs(editor.chart.events[0].start - 9.9) < 1e-9);
    }
  )
  .from('an accepted suggestion fits the gap', makeEditor, editor => {
    const suggestion = suggest.suggestions(song, 104, grid, chart(), library)[2];
    editor.apply(
      suggest.acceptSuggestion(editor.chart, suggestion, 0, grid, editor.currentMember, { spans: suggest.spans(song) })
    );
    assert.equal(editor.chart.events.at(-1).end, 64);
    assertClean(editor.chart);
  })
  .from(
    'respread words finish before the next line',
    () => withEvents(cue.mix(60, 70, 'A！B！C！D！')),
    editor => {
      editor.apply(suggest.redistributeSteps(editor.chart, 0, null, suggest.spans(song)));
      expectAll
        .deepEqual(editor.chart.events[0].steps, [0, 1, 2, 3], 'Finish the words by 64 without moving either edge')
        .equal(editor.chart.events[0].end, 70);
      editor.apply(suggest.redistributeSteps(editor.chart, 0, null));
      assert.deepEqual(editor.chart.events[0].steps, [0, 2.5, 5, 7.5]);
    }
  );
// From CheerWordTapsTests.swift.
const oborozukiAt = (start, end) =>
  new CheerEditor({
    ...chart({ members: false, duration: 240 }),
    events: [cue.mix(start, end, entry('oborozuki').text)],
  });
suite
  .from(
    'the user’s case: an old 朧月MIX fits before the next line',
    () => oborozukiAt(194, 210),
    editor => {
      const lyricSpans = [
        { start: 186, end: 193.5, estimated: false },
        { start: 203, end: 207, estimated: false },
      ];
      assert.deepEqual(cue.span(fitEvent(editor, lyricSpans)), [194, 203]);
      const barred = new CheerEditor(editor.chart);
      barred.edit(value => {
        value.events[0].end = 210;
      });
      assert.equal(
        fitEvent(barred, lyricSpans, 0, tapGrid).end,
        202,
        'With two-second tapped bars stop at the bar before the next line'
      );
      assert.ok(barred.chart.events[0].steps.every(step => (194 + step) % 0.5 === 0));
    }
  )
  .from(
    'a MIX inserted with tapped bars starts on the next beat',
    () => new CheerEditor(chart({ members: false, duration: 240 })),
    editor => assert.equal(placedMix(editor, 'standard', 10.2, tapGrid).start, 10.5)
  )
  .test('guessed line ends do not squeeze the MIX', () => {
    const lyricSpans = suggest.spans({ lines: [cue.line(190, '前のフレーズ'), cue.line(203, '次のフレーズ')] });
    assert.deepEqual(
      lyricSpans.map(span => span.estimated),
      [true, true],
      'Preserve the next explicitly timed line when estimating the first end'
    );
    expectAll
      .equal(lyricSpans[0].end, 198)
      .deepEqual(cue.span(fitEvent(oborozukiAt(194, 210), lyricSpans)), [194, 203]);
  })
  .test('a stretched last word does not swallow the interlude', () => {
    const text = '今夜サプライズを'; // Eight characters 0.3 s apart from 3:10, a quarter second each; the last one "lasts" until 3:23.
    const words = [...text].map((character, i) => {
      const start = 190 + i * 0.3;
      return { start, end: start + (i === 7 ? 203 - (190 + 2.1) : 0.25), text: character };
    });
    const lyrics = {
      lines: [
        { start: 190, text, words },
        {
          start: 203,
          text: '魔法みたい',
          words: [
            { start: 203, end: 203.3, text: '魔' },
            { start: 203.3, end: 203.6, text: '法' },
            { start: 203.6, end: 203.9, text: 'み' },
          ],
        },
      ],
    };
    assert.ok(Math.abs(suggest.lineEnds(lyrics)[0] - 192.9) < 1e-9, 'Allow the last character at 192.1 another 0.8 s');
    const lyricSpans = suggest.spans(lyrics);
    assert.equal(lyricSpans[0].estimated, false);
    assert.ok(
      suggest.gaps(lyrics, 240, null).some(gap => Math.abs(gap.start - 192.9) < 1e-9 && gap.end === 203),
      'Detect the interlude gap'
    );
    assert.deepEqual(cue.span(fitEvent(oborozukiAt(198, 200), lyricSpans)), [198, 203]);
  });
/** 「魔法みたい」 starts at 3:20.2 and the line before "ended" at 3:18.4 in three different ways; none may move the MIX start. */
function fitted(firstLine, mixStart) {
  const lyricSpans = suggest.spans({ lines: [firstLine, cue.line(200.2, '魔法みたい')] }),
    editor = oborozukiAt(mixStart, 210);
  const { start, end } = fitEvent(editor, lyricSpans);
  return { span: lyricSpans[0], start, end };
}
suite
  .test('evenly stretched characters are only a guess', () => {
    const text = '今夜サプライズを君に'; // Ten characters spread evenly from 3:10 to 3:18.4 (0.84 s each): nobody sings a line that slowly.
    const words = [...text].map((character, i) => ({
      start: 190 + i * 0.84,
      end: 190 + i * 0.84 + 0.84,
      text: character,
    }));
    const result = fitted({ start: 190, text, words }, 192);
    assert.ok(result.span.estimated);
    assert.deepEqual([result.start, result.end], [192, 200.2]);
  })
  .test('a stretched last phrase is held at its own speed', () => {
    // Phrase-sized "words"; the last one runs 5.4 s, to 3:18.4.
    const words = [
      { start: 190, end: 191.8, text: '今夜 ' },
      { start: 191.2, end: 193, text: 'サプライズを' },
      { start: 193, end: 198.4, text: '君に！' },
    ];
    const result = fitted({ start: 190, text: '今夜 サプライズを君に！', words }, 197);
    assert.equal(result.span.estimated, false); // Median 0.45 s (0.6, 0.3) × 3 characters × 2.5 gives 3.375 s after 3:13.
    assert.ok(Math.abs(result.span.end - 196.375) < 1e-9);
    assert.deepEqual([result.start, result.end], [197, 200.2]);
  })
  .from(
    'a line’s own length alone is only a guess',
    () => fitted({ start: 190, end: 198.4, text: '今夜 サプライズを君に！' }, 192),
    result => {
      assert.ok(result.span.estimated);
      assert.deepEqual([result.start, result.end], [192, 200.2]);
    }
  )
  .from(
    'word presses alone give a grid',
    () => suggest.gridFromWordPresses(Array.from({ length: 6 }, (_, i) => 10 + i)),
    slow => {
      assert.ok(Math.abs(slow.bpm - 120) < 0.5, 'Two beats per word still give 120 BPM');
      assert.equal(suggest.gridFromWordPresses([1, 2]), null); // Two presses are not enough.
    }
  );
// From CheerShareFlowTests.swift: the built-in MIX library.
suite
  .from(
    'the MIX library is the cross-checked set, and each entry makes a valid event',
    () => suggest.libraryEntries(library),
    entries => {
      const originals = [
        'standard',
        'japanese',
        'ainu',
        'ainu-wisupe',
        'chaos',
        'gachikoi',
        'ppph',
        'encho',
        'oborozuki',
        'spanish',
        'arabic',
      ];
      assert.deepEqual(
        entries.map(mix => mix.id).filter(id => originals.includes(id)),
        originals
      );
      for (const mix of entries) {
        assert.ok(mix.sources.length >= 2 && mix.sources.every(code => Object.hasOwn(library.sources, code)), mix.id);
        const value = chart({ duration: 200 });
        value.events = [
          {
            start: 30,
            end: 40,
            kind: mix.kind,
            text: mix.text,
            members: ['m1'],
            ...(mix.kind === 'mix' ? { mixRef: 'tradition:' + mix.id } : {}),
          },
        ];
        expectAll
          .deepEqual(validateChart(value).errors, [], mix.id)
          .equal(suggest.mixEntry(library, 'tradition:' + mix.id), mix);
        value.events = [suggest.mixEvent(mix, 30, 40, 'm1')]; // As an event made from the library, with its readings, it is valid too.
        assertClean(value);
      }
      assert.ok(suggest.hasNameSlot(entry('gachikoi')) && !suggest.hasNameSlot(entry('standard')));
      expectAll
        .equal(suggest.mixEntry(library, 'custom:standard'), null)
        .equal(suggest.mixEvent(entry('gachikoi'), -1, 30, null).start, 0);
      assert.equal(suggest.mixEvent(entry('gachikoi'), 0, 30, null).members, undefined);
      expectAll
        .equal(suggest.mixEvent(entry('standard'), 0, 30, 'm1').members, undefined)
        .equal(suggest.mixEvent(entry('ppph'), 0, 30, 'm1').mixRef, undefined);
    }
  )
  .test('a library that breaks a header rule gives nothing; a bad entry is left out', () => {
    expectAll
      .deepEqual(suggest.libraryEntries(null), [])
      .deepEqual(suggest.libraryEntries({ ...library, license: 'MIT' }), []);
    const broken = structuredClone(library);
    broken.entries[0].bars = [6, 4];
    broken.entries[1].sources = ['C'];
    broken.entries.push({ ...structuredClone(library.entries[2]) }); // A duplicate id.
    assert.deepEqual(
      suggest.libraryEntries(broken).map(mix => mix.id),
      library.entries.slice(2).map(mix => mix.id)
    );
  })
  .test('clock reads minutes and seconds', () => {
    expectAll.equal(suggest.clock(0), '0:00').equal(suggest.clock(64.9), '1:04').equal(suggest.clock(-3), '0:00');
    assert.equal(suggest.clock(Number.NaN), '0:00');
  })
  .from(
    'per-entry source dates follow the native library reader',
    () => entry('standard'),
    base => {
      const read = (first, duplicate = false) =>
        suggest.libraryEntries({ ...library, entries: [first, ...(duplicate ? [base] : [])] });
      expectAll
        .equal(read({ ...base, retrieved: '2026-10-25' })[0].retrieved, '2026-10-25')
        .deepEqual(read({ ...base, retrieved: 12 }, true), [base]);
      assert.deepEqual(read({ ...base, retrieved: '2026-02-30' }, true), []);
    }
  );
