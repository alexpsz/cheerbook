'use strict'; // Use invented lines for LRC, plain text, §10 lyric checks and LRCLIB.
const { cue, suite, pairs, assert, expectAll, within } = require('./helpers.cjs');
const {
  parseLRC,
  parsePlain,
  lyricIssues,
  lrclibGetURL,
  lrclibSearchURL,
  lrclibCandidates,
  durationFromLyrics,
  pickLRCLIB,
  fromLRCLIB,
  lrclibTitleVariants,
  lrclibArtistVariants,
  matchLRCLIB,
  lrclibQueries,
  retryAfter,
  lookupLRCLIB,
  LRCLIB_PAUSE,
  LRCLIB_MAX_REQUESTS,
  LRCLIB_MAX_WAIT,
  overlappingLines,
  indexLyrics,
  songLyricsKey,
  rememberSongLyrics,
  songLyrics,
  SONG_LYRICS_KEEP,
  restoredLyricsOwned,
} = require('../lib/lyrics');
const BOM = String.fromCodePoint(0xfeff);
const plainObject = value => JSON.parse(JSON.stringify(value));
const lrc = (...rows) => parseLRC(rows.join('\n'));
suite
  .from(
    'parseLRC reads every stamp form and keeps lines sorted',
    () =>
      lrc(
        '[00:05:50]five and a half',
        '[00:01]one',
        '[00:02.5]two and a half',
        '[00:03.25]three and a quarter',
        '[00:04.125]four and an eighth',
        '[1:02.00]sixty-two',
        '[100:00.00]six thousand'
      ),
    ({ lines, warnings }) => {
      assert.deepEqual(warnings, []);
      assert.deepEqual(
        lines.map(line => [line.start, line.text]),
        [
          [1, 'one'],
          [2.5, 'two and a half'],
          [3.25, 'three and a quarter'],
          [4.125, 'four and an eighth'],
          [5.5, 'five and a half'],
          [62, 'sixty-two'],
          [6000, 'six thousand'],
        ]
      );
      assert.ok(lines.every(line => line.end === undefined && line.words === undefined));
    }
  )
  .test('parseLRC repeats a line for each of its stamps, keeping file order for equal starts', () => {
    const { lines } = parseLRC(
      '[00:30.00][00:10.00]Paper lanterns rise\n[00:10.00]Second voice at ten\n[00:20.00]Harbor of glass'
    );
    assert.deepEqual(
      lines.map(line => [line.start, line.text]),
      [
        [10, 'Paper lanterns rise'],
        [10, 'Second voice at ten'],
        [20, 'Harbor of glass'],
        [30, 'Paper lanterns rise'],
      ]
    );
  })
  .test('parseLRC applies [offset] with the LRC sign and clamps at zero', () => {
    const starts = input => parseLRC(input).lines.map(line => line.start);
    assert.deepEqual(starts('[offset:+500]\n[00:00.20]first\n[00:10.00]second'), [0, 9.5]);
    expectAll
      .deepEqual(starts('[00:10.00]second\n[offset:-250]'), [10.25])
      .deepEqual(starts('[offset:1200]\n[00:10.00]x'), [8.8]);
  })
  .from(
    'parseLRC reads metadata and reports what it does not understand',
    () =>
      lrc(
        '[ti:Synthetic Anthem]',
        '[AR: Fixture Unit ]',
        '[al:Test Album]',
        '[by:Fixture Maker]',
        '[length: 03:25.50]',
        '[re:Some Editor]',
        '[ve:1.0]',
        '[offset:soon]',
        'a line without a stamp',
        '[00:1x.00]broken stamp',
        '[Chorus]',
        '[00:12.00]Lanterns over water'
      ),
    result => {
      assert.deepEqual(result.meta, {
        ti: 'Synthetic Anthem',
        ar: 'Fixture Unit',
        al: 'Test Album',
        by: 'Fixture Maker',
        length: 205.5,
      });
      assert.deepEqual(result.warnings, [
        { line: 6, code: 'unknownTag', detail: 're' },
        { line: 7, code: 'unknownTag', detail: 've' },
        { line: 8, code: 'badOffset' },
        { line: 9, code: 'untimedLine' },
        { line: 10, code: 'badTime' },
        { line: 11, code: 'untimedLine' },
      ]);
      assert.deepEqual(result.lines, [{ start: 12, text: 'Lanterns over water' }]);
      expectAll
        .equal(parseLRC('[length:245]').meta.length, 245)
        .deepEqual(parseLRC('[length:long]').warnings, [{ line: 1, code: 'badLength' }]);
    }
  )
  .test('parseLRC lets a blank timed line end the line before it', () => {
    const { lines } = parseLRC(
      '[00:01.00]Morning tide\n[00:04.00]\n[00:06.00]Evening tide\n[00:09.00]Night tide\n[00:12.50]  '
    );
    assert.deepEqual(plainObject(lines), [
      { start: 1, end: 4, text: 'Morning tide' },
      { start: 6, text: 'Evening tide' },
      { start: 9, end: 12.5, text: 'Night tide' },
    ]);
  });
const span = (start, end, text) => ({ start, end, text }),
  line = (start, end, text, ...words) => ({ start, end, text, words });
suite
  .from(
    'parseLRC reads enhanced word timing',
    () =>
      lrc(
        '[00:10.00]<00:10.00>Lan<00:10.40>tern <00:10.80>light<00:11.60>',
        '[00:12.00]Over <00:12.50>the <00:13.00>bay',
        '[00:15.00]<00:15.00>Quiet<00:15.50> <00:15.70>hum',
        '[00:17.00]'
      ),
    ({ lines }) => {
      assert.deepEqual(plainObject(lines), [
        line(10, 11.6, 'Lantern light', span(10, 10.4, 'Lan'), span(10.4, 10.8, 'tern '), span(10.8, 11.6, 'light')),
        line(12, 15, 'Over the bay', span(12, 12.5, 'Over '), span(12.5, 13, 'the '), span(13, 15, 'bay')), // Prefix at line start. Last word to next line.
        line(15, 17, 'Quiet hum', span(15, 15.5, 'Quiet '), span(15.7, 17, 'hum')), // Word ends at a stamp before space or the blank at 17 s.
      ]);
      for (const line of lines) assert.equal(line.words.map(word => word.text).join(''), line.text);
    }
  )
  .test('parseLRC shifts word times for repeated stamps and leaves the last word open at the end', () => {
    const { lines } = parseLRC('[00:10.00][00:40.00]<00:10.00>Echo <00:10.50>again\n[offset:+100]');
    assert.deepEqual(plainObject(lines), [
      line(9.9, 39.9, 'Echo again', span(9.9, 10.4, 'Echo '), span(10.4, 39.9, 'again')),
      { start: 39.9, text: 'Echo again', words: [span(39.9, 40.4, 'Echo '), { start: 40.4, text: 'again' }] },
    ]);
  })
  .from(
    'parseLRC accepts CRLF, CR and a leading BOM',
    () => parseLRC(BOM + '[ti:Synthetic]\r\n[00:01.00]one\r\n[00:02.00]two\r[00:03.00]three\r\n'),
    crlf => {
      expectAll
        .deepEqual(crlf.meta, { ti: 'Synthetic' })
        .deepEqual(
          crlf.lines.map(line => line.text),
          ['one', 'two', 'three']
        )
        .deepEqual(crlf.warnings, []);
    }
  )
  .test('parseLRC never throws on odd text, only on a non-string', () => {
    for (const text of [
      '',
      '[',
      ']]]',
      '[00:01.00',
      '[]',
      '[:]',
      '<00:01.00>',
      '[00:01.00]<00:01.00>',
      '[00:01.00]<bad>text<00:0x>',
      '[00:01.00][ti:x]text',
      '[99999999999:59.999]far',
      '[00:01.00]' + '<00:01.00>'.repeat(3) + 'a',
    ])
      assert.doesNotThrow(() => parseLRC(text), text);
    assert.deepEqual(
      parseLRC('[00:01.00]<bad>text<00:0x>').lines.map(line => line.text),
      ['<bad>text<00:0x>']
    );
    expectAll
      .deepEqual(
        parseLRC('[00:01.00][ti:x]text').lines.map(line => line.text),
        ['[ti:x]text']
      )
      .deepEqual(parseLRC('[00:01.00]<00:01.00>').lines, []);
    assert.throws(() => parseLRC(null), TypeError);
    assert.throws(() => parsePlain(42), TypeError);
  })
  .test('parsePlain keeps the text, one stanza break per run of blank lines', () => {
    const result = parsePlain(BOM + '\r\n  Paper lanterns rise \r\nHarbor of glass\r\n\r\n\r\nSecond verse\n\n');
    assert.deepEqual(result, {
      lines: [{ text: 'Paper lanterns rise' }, { text: 'Harbor of glass' }, { text: '' }, { text: 'Second verse' }],
      meta: {},
      warnings: [],
    });
    assert.deepEqual(parsePlain('').lines, []);
  });
const chart = (events, note) =>
  cue.timeline(cue.song(200), events, {
    members: [cue.member('a', 'Alpha', '#E4007F'), cue.member('b', 'Beta', '#00A0E9')],
    author: 'Fixture Maker',
    note,
  });
// Ported from CheerChartTests.cheerLyricsGuardFlagsCopiedLinesNotShortShouts.
suite.from(
  'lyricIssues flags copied lines, not short shouts',
  () =>
    chart(
      [
        cue.call(1, 2, 'Hi! Hi!'),
        cue.call(3, 4, '成的歌词'),
        cue.call(5, 6, '歌词'),
        cue.note(7, 8, 'SYNTHETIC CHORUS!'),
        cue.mix(9, 10, '{name} chorus', { members: ['a'] }),
        cue.echo(11, 12),
      ],
      'from: we sing a synthetic'
    ),
  sample => {
    assert.deepEqual(lyricIssues(sample, ['合成的歌词第一行', 'We sing a synthetic chorus tonight', 'Hi']), [
      { code: 'lyricOverlap', path: 'events[1].text' },
      { code: 'lyricOverlap', path: 'events[3].text' },
      { code: 'lyricOverlap', path: 'credits.note' },
    ]);
    assert.deepEqual(
      lyricIssues(sample, []),
      [{ code: 'lyricsUnchecked', path: '' }],
      'Missing lyrics leave text unchecked'
    );
  }
);
// Ported from CheerReadingsTests.cheerReadingsAreCheckedForLyricsToo.
suite.from(
  'lyricIssues checks readings too',
  () => cue.call(2, 6, 'Go！', { readings: { kana: ['きみのなまえをよぶよ'] } }),
  event => {
    assert.deepEqual(
      lyricIssues(chart([event]), ['きみのなまえをよぶよ']).map(found => found.path),
      ['events[0].readings']
    );
    const romaji = cue.call(2, 6, 'Go！', { readings: { kana: [''], romaji: ['Kimi no', 'namae'] } });
    assert.deepEqual(
      lyricIssues(chart([romaji]), ['kimi no namae wo yobu']).map(found => found.path),
      ['events[0].readings']
    );
  }
);
// Ported from CheerEditorTests (sharing, import preview, unchecked lyrics) and CheerShareFlowTests.
suite
  .from(
    'lyricIssues follows the share and import cases of Liveglow',
    () => chart([cue.call(6, 7, '合成的歌词第一行')]),
    copied => {
      assert.deepEqual(lyricIssues(copied, ['合成的歌词第一行']), [{ code: 'lyricOverlap', path: 'events[0].text' }]);
      const hey = chart([cue.part(10, 20, ['a']), cue.call(12, 13, 'Hey!')]);
      assert.deepEqual(lyricIssues(hey, ['合成的歌词第一行']), []);
      assert.deepEqual(
        lyricIssues(hey, []),
        [{ code: 'lyricsUnchecked', path: '' }],
        'Short or absent lyrics cannot establish a clean result'
      );
      assert.deepEqual(lyricIssues(hey, ['', '  ']), [{ code: 'lyricsUnchecked', path: '' }]);
      assert.deepEqual(lyricIssues(hey, ['x']), [{ code: 'lyricsUnchecked', path: '' }]);
      const partsOnly = chart([cue.part(1, 5, ['a']), cue.echo(6, 7)]);
      assert.deepEqual(lyricIssues(partsOnly, []), [], 'Parts and sing-alongs without text need no overlap check');
      assert.deepEqual(
        lyricIssues(chart([], 'tapped by ear'), []),
        [{ code: 'lyricsUnchecked', path: '' }],
        'A note alone counts as text'
      );
    }
  )
  .test('lyricIssues weighs CJK as two, folds case and width, and drops name slots and tags', () => {
    const lines = ['<b>Lantern</b> 星の海を渡る', 'drifting synthetic harbor'];
    const issues = texts => lyricIssues(chart(texts.map((text, i) => cue.call(i, i + 1, text))), lines);
    assert.deepEqual(issues(['星の海を']), [{ code: 'lyricOverlap', path: 'events[0].text' }]); // 4 × 2 = 8
    assert.deepEqual(issues(['星の海']), []); // 6
    assert.deepEqual(issues(['n星の海']), []); // "n" is not next to 星 in the line
    assert.deepEqual(issues(['tern星の海']), [{ code: 'lyricOverlap', path: 'events[0].text' }]); // tags dropped, space removed: 4 + 6
    assert.deepEqual(issues(['ＳＹＮＴＨＥＴＩＣ']), [{ code: 'lyricOverlap', path: 'events[0].text' }]);
    expectAll
      .deepEqual(issues(['Drift-ing!']), [{ code: 'lyricOverlap', path: 'events[0].text' }])
      .deepEqual(issues(['drift']), []);
    const slotted = chart([cue.mix(0, 1, '{name:a} harbor', { members: ['a'] })]);
    assert.deepEqual(
      lyricIssues(slotted, ['Alpha harbor lights']),
      [],
      'Dropping the name slot leaves only the six letters of harbor'
    );
    const split = chart([cue.mix(0, 1, 'drif{name:a}ting', { members: ['a'] })]);
    assert.deepEqual(
      lyricIssues(split, lines),
      [{ code: 'lyricOverlap', path: 'events[0].text' }],
      'Normalize across a removed slot'
    );
    const parsed = parseLRC('[00:01.00]drifting synthetic harbor').lines,
      later = chart([cue.note(9, 10, 'ok'), cue.call(1, 2, 'synthetic harbor')]);
    assert.deepEqual(
      lyricIssues(later, parsed),
      [{ code: 'lyricOverlap', path: 'events[1].text' }],
      'Use original event indices'
    );
  })
  .test('lyricIssues tolerates a half-built chart', () => {
    expectAll.deepEqual(lyricIssues({}, ['drifting synthetic harbor']), []).deepEqual(lyricIssues(null, null), []);
    const odd = {
      events: [null, { text: null }, { text: 'drifting', readings: { kana: null, romaji: [7] } }],
      credits: { note: null },
    };
    assert.deepEqual(lyricIssues(odd, ['drifting synthetic harbor']), [
      { code: 'lyricOverlap', path: 'events[2].text' },
    ]);
  })
  .test('lrclibGetURL and lrclibSearchURL build encoded addresses', () => {
    assert.equal(
      lrclibGetURL(cue.song(199.6, ' Synthetic Anthem ', 'Fixture & Unit')),
      'https://lrclib.net/api/get?track_name=Synthetic%20Anthem&artist_name=Fixture%20%26%20Unit&duration=200'
    );
    assert.equal(
      lrclibGetURL({ title: '星の海', artist: 'ユニット', album: 'A/B?', duration: 180 }),
      'https://lrclib.net/api/get?track_name=%E6%98%9F%E3%81%AE%E6%B5%B7&artist_name=%E3%83%A6%E3%83%8B%E3%83%83%E3%83%88&album_name=A%2FB%3F&duration=180'
    );
    expectAll
      .equal(lrclibGetURL({ title: 'x', artist: ' ', duration: 180 }), null)
      .equal(lrclibGetURL({ title: 'x', artist: 'y' }), null);
    expectAll.equal(lrclibGetURL({ title: 'x', artist: 'y', duration: 0.4 }), null).equal(lrclibGetURL(), null);
    assert.equal(
      lrclibSearchURL({ title: 'Synthetic Anthem', artist: 'Fixture Unit' }),
      'https://lrclib.net/api/search?track_name=Synthetic%20Anthem&artist_name=Fixture%20Unit'
    );
    assert.equal(
      lrclibSearchURL({ title: 'Synthetic Anthem' }),
      'https://lrclib.net/api/search?track_name=Synthetic%20Anthem'
    );
    assert.equal(lrclibSearchURL({ title: '' }), null);
  });
const record = fields => ({
  trackName: 'Synthetic Anthem',
  artistName: 'Fixture Unit',
  albumName: 'Test Album',
  duration: 200,
  instrumental: false,
  plainLyrics: 'Paper lanterns rise',
  syncedLyrics: '[00:01.00]Paper lanterns rise',
  ...fields,
});
suite
  .from(
    'lrclibCandidates filters and groups records before taking twenty',
    () => record({ syncedLyrics: ' ', albumName: null, duration: 0 }),
    plain => {
      const timed = record({ plainLyrics: null }),
        another = record({ trackName: 'Synthetic Reprise' });
      const invalid = [
        null,
        false,
        'text',
        [],
        {},
        record({ artistName: ' ' }),
        record({ trackName: 7 }),
        record({ instrumental: true, plainLyrics: '', syncedLyrics: null }),
      ];
      const choices = lrclibCandidates([plain, ...invalid, timed, another]);
      assert.deepEqual(choices, [
        {
          record: timed,
          title: timed.trackName,
          artist: timed.artistName,
          album: timed.albumName,
          duration: 200,
          synced: true,
        },
        {
          record: another,
          title: another.trackName,
          artist: another.artistName,
          album: another.albumName,
          duration: 200,
          synced: true,
        },
        { record: plain, title: plain.trackName, artist: plain.artistName, album: '', duration: null, synced: false },
      ]);
      assert.equal(choices[0].record, timed);
      for (const value of [null, undefined, 'text', 2, {}]) assert.deepEqual(lrclibCandidates(value), []);
      for (const duration of [-1, NaN, Infinity, '200'])
        assert.equal(lrclibCandidates([record({ duration })])[0].duration, null);
      const manyPlain = Array.from({ length: 21 }, (_, i) => record({ trackName: 'Plain ' + i, syncedLyrics: null }));
      const manyTimed = manyPlain.map(({ trackName }) => record({ trackName: 'Timed ' + trackName }));
      assert.deepEqual(
        lrclibCandidates([...manyPlain, timed]).map(c => c.record),
        [timed, ...manyPlain.slice(0, 19)]
      );
      assert.deepEqual(
        lrclibCandidates([...manyPlain, ...manyTimed]).map(c => c.record),
        manyTimed.slice(0, 20)
      );
    }
  )
  .test('durationFromLyrics prefers length and caps the final timed line estimate', () => {
    const inferred = duration => ({ duration, source: 'lastLine' });
    assert.deepEqual(durationFromLyrics(parseLRC('[length:7200]\n[00:01]甲')), { duration: 7200, source: 'length' });
    assert.deepEqual(durationFromLyrics(parseLRC('[length:0.001]')), { duration: 0.001, source: 'length' });
    assert.deepEqual(durationFromLyrics(parseLRC('[00:55]乙\n[00:22]甲\n[01:00.125]')), inferred(70.125));
    assert.deepEqual(durationFromLyrics(parseLRC('[120:00]甲')), inferred(7200));
    for (const length of [undefined, 0, -1, 7200.001, Infinity, NaN, '30']) {
      const lines = [{ start: 1, end: 100 }, { start: 5.1256, end: Infinity }, { text: '无时间' }];
      assert.deepEqual(durationFromLyrics({ lines, meta: { length } }), inferred(15.126));
    }
    [
      null,
      undefined,
      'text',
      [],
      {},
      { lines: [] },
      { meta: { length: 2 } },
      { lines: [], meta: [] },
      { lines: [null, { start: '3' }], meta: {} },
      parsePlain('无时间'),
    ].forEach(other => assert.equal(durationFromLyrics(other), null));
  })
  .from(
    'pickLRCLIB takes the same song by normalized names and duration',
    () => [cue.song(200), record({ artistName: 'Other Unit' })],
    ([song, wrongArtist]) => {
      const tooLong = record({ duration: 203.5 }),
        plainOnly = record({ duration: 201, syncedLyrics: null });
      const synced = record({ trackName: 'ＳＹＮＴＨＥＴＩＣ ANTHEM', artistName: 'fixture-unit', duration: 202.5 }),
        closer = record({ duration: 199 });
      expectAll
        .equal(pickLRCLIB([wrongArtist, tooLong, plainOnly, synced], song), synced)
        .equal(pickLRCLIB([wrongArtist, synced, closer], song), closer);
      assert.equal(
        pickLRCLIB([plainOnly, record({ instrumental: true, plainLyrics: null, syncedLyrics: null })], song),
        plainOnly
      );
      assert.equal(pickLRCLIB([wrongArtist, tooLong], song), null);
      const long = { ...song, duration: 400 };
      assert.ok(pickLRCLIB([record({ duration: 405.9 })], long), 'For long songs 1.5% exceeds three seconds');
      assert.equal(pickLRCLIB([record({ duration: 406.1 })], long), null);
      assert.equal(pickLRCLIB([record({})], { ...song, duration: 0 }), null, 'No comparison text means no match');
      assert.equal(pickLRCLIB([record({})], { ...song, artist: '!!' }), null);
      expectAll
        .equal(pickLRCLIB([record({ duration: null }), null, 'x', record({ trackName: 7 })], song), null)
        .equal(pickLRCLIB({ error: 'busy' }, song), null);
    }
  )
  .test('fromLRCLIB reads the fields the editor uses', () => {
    assert.deepEqual(fromLRCLIB(record({})), {
      synced: '[00:01.00]Paper lanterns rise',
      plain: 'Paper lanterns rise',
      instrumental: false,
      duration: 200,
      title: 'Synthetic Anthem',
      artist: 'Fixture Unit',
      album: 'Test Album',
    });
    assert.deepEqual(fromLRCLIB(record({ instrumental: true, plainLyrics: null, syncedLyrics: '  ', albumName: '' })), {
      synced: null,
      plain: null,
      instrumental: true,
      duration: 200,
      title: 'Synthetic Anthem',
      artist: 'Fixture Unit',
      album: null,
    });
    const empty = {
      synced: null,
      plain: null,
      instrumental: false,
      duration: null,
      title: null,
      artist: null,
      album: null,
    };
    for (const odd of [null, undefined, 'text', [], { duration: -1, instrumental: 'yes' }])
      assert.deepEqual(fromLRCLIB(odd), empty);
    assert.deepEqual(parseLRC(fromLRCLIB(record({})).synced).lines, [{ start: 1, text: 'Paper lanterns rise' }]);
  });
suite
  .rows(
    'removing a long series of version notes keeps the title and the original spelling', // Invented song and group names for alternate spellings.
    () => [' (Live)', ' ~夜~', ' [A[B]] 〜昼〜'],
    suffix => {
      const title = 'Lantern' + suffix.repeat(20000);
      assert.deepEqual(within(2000, lrclibTitleVariants, title), [title, 'Lantern']);
    }
  )
  .test('lrclibTitleVariants: as typed, NFKC, without version notes, without quotes', () => {
    assert.deepEqual(lrclibTitleVariants(' Paper Lantern！ '), ['Paper Lantern！', 'Paper Lantern!']);
    assert.deepEqual(lrclibTitleVariants('Paper Lantern (Short ver.)'), [
      'Paper Lantern (Short ver.)',
      'Paper Lantern',
    ]);
    assert.deepEqual(lrclibTitleVariants('紙灯籠（Full Size）[Live]'), [
      '紙灯籠（Full Size）[Live]',
      '紙灯籠(Full Size)[Live]',
      '紙灯籠',
    ]);
    assert.deepEqual(lrclibTitleVariants('紙灯籠〜夜の部〜'), ['紙灯籠〜夜の部〜', '紙灯籠']);
    assert.deepEqual(lrclibTitleVariants('Paper Lantern - From Studio Session'), [
      'Paper Lantern - From Studio Session',
      'Paper Lantern',
    ]);
    assert.deepEqual(lrclibTitleVariants('「紙灯籠の歌」'), ['「紙灯籠の歌」', '紙灯籠の歌']);
    assert.deepEqual(
      lrclibTitleVariants('Paper - Lantern'),
      ['Paper - Lantern'],
      'Preserve a dash that does not introduce a version'
    );
    expectAll
      .deepEqual(lrclibTitleVariants('(Untitled)'), ['(Untitled)'])
      .deepEqual(lrclibTitleVariants('Lantern (a (b) c)'), ['Lantern (a (b) c)', 'Lantern']);
    for (const blank of ['', '  ', null, undefined, 7]) assert.deepEqual(lrclibTitleVariants(blank), []);
  })
  .test('lrclibArtistVariants: width, reading in brackets, symbols spelled out', () => {
    expectAll
      .deepEqual(lrclibArtistVariants('=PETAL'), ['=PETAL', 'Equal PETAL'])
      .deepEqual(lrclibArtistVariants('＝PETAL'), ['＝PETAL', '=PETAL', 'Equal PETAL']);
    expectAll
      .deepEqual(lrclibArtistVariants('≠ORBIT'), ['≠ORBIT', 'Not Equal ORBIT'])
      .deepEqual(lrclibArtistVariants('≒DRIFT'), ['≒DRIFT', 'Nearly Equal DRIFT']);
    assert.deepEqual(lrclibArtistVariants('=PETAL (イコールペタル)'), [
      '=PETAL (イコールペタル)',
      '=PETAL',
      'Equal PETAL',
    ]);
    expectAll
      .deepEqual(lrclibArtistVariants('Fixture Unit'), ['Fixture Unit'])
      .deepEqual(lrclibArtistVariants(' '), []);
  });
const noDuration = { title: '紙灯籠', artist: '≒DRIFT' },
  song = { ...noDuration, duration: 240 };
const recording = fields =>
  record({ trackName: song.title, artistName: song.artist, duration: song.duration, ...fields });
suite
  .from(
    'matchLRCLIB accepts other spellings of the same song and keeps covers apart',
    () => recording({ artistName: 'nearly-equal-drift', duration: 241 }),
    spelled => {
      const words = recording({
        trackName: '紙灯籠 (Short ver.)',
        artistName: 'Nearly Equal DRIFT',
        duration: 239,
        syncedLyrics: null,
      });
      const joint = recording({ artistName: '≠ORBIT, ≒DRIFT' }),
        reading = recording({ artistName: '≒DRIFT (ニアリーイコールドリフト)', duration: 242 });
      const cover = recording({ artistName: 'Other Unit' }),
        live = recording({ trackName: '紙灯籠 (Live)', duration: 300 });
      const karaoke = recording({ trackName: '紙灯籠 (Instrumental)' }),
        other = recording({ trackName: '別の歌' });
      const result = matchLRCLIB([karaoke, other, live, cover, words, spelled, joint, reading], song);
      expectAll.equal(result.best, joint).deepEqual(result.matches, [joint, spelled, reading]);
      assert.deepEqual(result.near, [cover, words], 'Offer a loose version match for confirmation');
      assert.equal(
        matchLRCLIB([karaoke], { ...song, title: '紙灯籠 (Instrumental)' }).best,
        karaoke,
        'Honor explicit instrumental requests'
      );
      const plainLive = recording({ duration: 300 });
      assert.deepEqual(
        matchLRCLIB([plainLive, other], noDuration).matches,
        [plainLive],
        'Ignore length when duration is unknown'
      );
      const part = cue.song(200, 'Lantern (Part 2)'); // Parts identify different songs. Embedded "ver" and "live" are not annotations.
      assert.deepEqual(matchLRCLIB([record({ trackName: 'Lantern (Part 1)' })], part).matches, []);
      expectAll
        .deepEqual(lrclibTitleVariants('Lantern - Forever'), ['Lantern - Forever'])
        .deepEqual(lrclibTitleVariants('Lantern - Delivery'), ['Lantern - Delivery']);
      const lantern = fields => record({ trackName: 'Lantern', duration: 200, ...fields }); // Split multi-artist records only, never the query.
      ['Fixture & Unit', 'Unit feat. Fixture', 'Fixture and the Band', 'Fixture x Unit'].forEach(artist =>
        assert.deepEqual(
          matchLRCLIB([lantern({ artistName: 'Fixture' })], { title: 'Lantern', artist, duration: 200 }).matches,
          [],
          artist
        )
      );
      assert.equal(
        matchLRCLIB([lantern({ artistName: 'Other & Fixture' })], cue.song(200, 'Lantern', 'Fixture')).best.artistName,
        'Other & Fixture'
      );
      for (const odd of [null, 'x', {}])
        assert.deepEqual(matchLRCLIB(odd, song), { best: null, matches: [], near: [] });
      assert.deepEqual(matchLRCLIB([spelled], { ...song, title: ' ' }), { best: null, matches: [], near: [] });
    }
  )
  .test('lrclibQueries: exact lookup, search with artist, title spellings, spelled-out artist', () => {
    const urls = lrclibQueries(cue.song(240.4, '紙灯籠！ (Short ver.)', '≒DRIFT')).map(
      step => `${step.kind} ${decodeURIComponent(step.url)}`
    );
    assert.deepEqual(urls, [
      'get https://lrclib.net/api/get?track_name=紙灯籠！ (Short ver.)&artist_name=≒DRIFT&duration=240',
      'search https://lrclib.net/api/search?track_name=紙灯籠！ (Short ver.)&artist_name=≒DRIFT',
      'search https://lrclib.net/api/search?track_name=紙灯籠！ (Short ver.)',
      'get https://lrclib.net/api/get?track_name=紙灯籠!&artist_name=Nearly Equal DRIFT&duration=240',
      'search https://lrclib.net/api/search?track_name=紙灯籠!',
    ]);
    // Without a duration: searches only. Without a title: nothing.
    assert.deepEqual(
      lrclibQueries({ title: '紙灯籠', artist: 'Fixture Unit' }).map(step => step.kind),
      ['search', 'search']
    );
    assert.deepEqual(lrclibQueries(cue.song(200, '', 'x')), []);
    // Only the title, artist and duration are sent; LRCLIB folds width, so the NFKC spelling is not searched twice.
    for (const step of lrclibQueries(cue.song(200, 'ＡＢＣ', 'x')))
      assert.match(
        step.url,
        /^https:\/\/lrclib\.net\/api\/(get|search)\?track_name=[^&]+(&artist_name=[^&]+)?(&duration=\d+)?$/
      );
    assert.equal(lrclibQueries(cue.song(200, 'ＡＢＣ', 'x')).length, 3);
  })
  .test('retryAfter reads seconds or an HTTP date', () => {
    expectAll.equal(retryAfter('3'), 3).equal(retryAfter(' 1.5 '), 1.5);
    assert.equal(retryAfter('Wed, 02 Dec 2026 00:00:10 GMT', Date.parse('Wed, 02 Dec 2026 00:00:00 GMT')), 10);
    assert.equal(retryAfter('Wed, 02 Dec 2026 00:00:00 GMT', Date.parse('Wed, 02 Dec 2026 00:01:00 GMT')), 0);
    for (const odd of [null, '', 'soon', 5]) assert.equal(retryAfter(odd), null);
  });
/** Run a lookup with the given sequence of replies for each URL prefix; keep its requests and pauses. */
async function lookup(routes, { query = song, ...options } = {}) {
  const calls = [],
    sleeps = [],
    fetch = async (url, init) => {
      const address = decodeURIComponent(url);
      calls.push({ url: address, init });
      const key = Object.keys(routes).find(prefix => address.startsWith(prefix)),
        queue = key ? routes[key] : [],
        next = queue.length > 1 ? queue.shift() : queue[0];
      const reply = typeof next === 'function' ? next(init) : next;
      if (reply instanceof Error) throw reply;
      const { status = 200, body = [], headers = {} } = reply || { status: 404, body: { name: 'TrackNotFound' } };
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: name => headers[name] ?? null },
        json: async () => body,
      };
    };
  const sleep = async ms => {
    sleeps.push(ms);
  };
  return { result: await lookupLRCLIB(query, { fetch, sleep, random: () => 0.5, ...options }), calls, sleeps };
}
const GET = 'https://lrclib.net/api/get?',
  SEARCH = 'https://lrclib.net/api/search?';
const byTitle = SEARCH + 'track_name=紙灯籠',
  byArtist = byTitle + '&artist_name',
  missing = { status: 404, body: {} };
const searchAfter = async (exact, ...records) =>
  (await lookup({ [GET]: [{ body: exact }], [SEARCH]: [{ body: records }] })).result;
suite
  .from(
    'lookupLRCLIB stops at the first synced match and sends the client header',
    () => recording(),
    async hit => {
      const run = await lookup({ [GET]: [{ body: hit }] }, { options: { credentials: 'omit' } });
      expectAll
        .deepEqual(run.result, { outcome: 'found', record: hit, candidates: [], requests: 1 })
        .equal(run.calls.length, 1);
      expectAll
        .deepEqual(run.calls[0].init.headers, { 'Lrclib-Client': 'CheerBook-editor/1' })
        .equal(run.calls[0].init.credentials, 'omit')
        .deepEqual(run.sleeps, []);
    }
  )
  .from(
    'a malformed search row leaves the other recordings available',
    () => ({ title: 'Synthetic Lantern', artist: 'Synthetic Group' }),
    async query => {
      const hit = record({ id: 42, trackName: query.title, artistName: query.artist });
      for (const invalid of [null, false, 0, '', []])
        for (const rows of [
          [invalid, hit],
          [hit, invalid],
        ]) {
          const { result } = await lookup({ [SEARCH]: [{ body: rows }] }, { query });
          assert.deepEqual(
            result.candidates.map(choice => choice.record),
            [hit]
          );
        }
    }
  )
  .from(
    'lookupLRCLIB tries the spellings in order, pausing between requests',
    () => recording({ artistName: 'Nearly Equal DRIFT', duration: 241 }),
    async spelled => {
      const run = await lookup({
        [GET]: [missing],
        [byArtist]: [{ body: [] }],
        [byTitle]: [{ body: [record({ artistName: 'Other' }), spelled] }],
      });
      expectAll.equal(run.result.outcome, 'found').equal(run.result.record, spelled);
      expectAll
        .deepEqual(
          run.calls.map(c => c.url.split('?')[0].split('/').pop()),
          ['get', 'search', 'search']
        )
        .deepEqual(run.sleeps, [LRCLIB_PAUSE, LRCLIB_PAUSE]);
    }
  )
  .from(
    'lookupLRCLIB keeps a plain match but goes on for a synced one',
    () => recording({ syncedLyrics: null }),
    async plain => {
      const result = await searchAfter(plain);
      expectAll.equal(result.outcome, 'found').equal(result.record, plain).equal(result.requests, 4);
    }
  )
  .from(
    'lookupLRCLIB offers same-title records when no artist spelling matches',
    () => recording({ artistName: 'ニアリーイコールドリフト' }),
    async cover => {
      const run = await lookup({ [GET]: [missing], [SEARCH]: [{ body: [cover] }] });
      expectAll
        .equal(run.result.outcome, 'candidates')
        .deepEqual(
          run.result.candidates.map(c => c.record),
          [cover]
        )
        .equal(run.result.record, null);
    }
  )
  .test(
    'lookupLRCLIB lists a record once when several requests return it (by its LRCLIB id, else the object itself)',
    async () => {
      // Each reply is parsed anew, so the same LRCLIB record arrives as a new object from every search.
      const cover = () => recording({ id: 7, artistName: 'ニアリーイコールドリフト' }),
        other = () => recording({ id: 8, artistName: 'Other Unit', duration: 241 });
      let run = await lookup({ [GET]: [missing], [SEARCH]: [() => ({ body: [cover(), other()] })] });
      assert.ok(run.calls.filter(c => c.url.startsWith(SEARCH)).length >= 2, 'more than one search answered');
      expectAll.equal(run.result.outcome, 'candidates').deepEqual(
        run.result.candidates.map(c => c.record.id),
        [7, 8]
      );
      run = await lookup({ [SEARCH]: [() => ({ body: [cover(), other()] })] }, { query: noDuration });
      assert.deepEqual(
        run.result.candidates.map(c => c.record.id),
        [7, 8],
        'Include loose and other artist matches without a duration'
      );
      const bare = recording({ artistName: 'Other Unit', duration: 241 });
      run = await lookup({ [GET]: [missing], [SEARCH]: [{ body: [bare, { ...bare }] }] });
      assert.equal(
        run.result.candidates.length,
        2,
        'Two distinct objects with identical content and no ID must both survive'
      );
    }
  )
  .from(
    'splitting search replies anywhere preserves the first occurrence of each recording',
    () => recording({ artistName: 'Other Unit' }),
    async bare => {
      const variants = [bare, { ...bare }, { ...bare, id: 0 }, { ...bare, id: 0 }, { ...bare, id: '0' }];
      for (const a of variants)
        for (const b of variants)
          for (const c of variants) {
            const rows = [a, b, c],
              first = rows.map(row =>
                rows.findIndex(other => row === other || (row.id != null && row.id === other.id))
              );
            const expected = first.filter((position, index) => position === index);
            for (const split of [0, 1, 2, 3]) {
              const { result } = await lookup(
                { [SEARCH]: [rows.slice(0, split), rows.slice(split)].map(body => ({ body })) },
                { query: noDuration }
              );
              assert.deepEqual(
                result.candidates.map(choice => rows.indexOf(choice.record)),
                expected
              );
            }
          }
    }
  )
  .test(
    'lookupLRCLIB without a duration lists the same song first, then the old search, then other artists',
    async () => {
      const loose = record({ trackName: 'Another Song', artistName: '≒DRIFT' });
      const same = recording({ artistName: 'nearly-equal-drift', duration: 250 }),
        other = recording({ artistName: 'Other Unit', duration: 210 });
      const run = await lookup(
        { [byArtist]: [{ body: [loose] }], [SEARCH]: [{ body: [other, same] }] },
        { query: noDuration }
      );
      expectAll.equal(run.result.outcome, 'candidates').deepEqual(
        run.result.candidates.map(c => c.record),
        [same, loose, other]
      );
      assert.ok(run.calls.every(c => !c.url.startsWith(GET)));
    }
  )
  .test('lookupLRCLIB stops at the request cap', async () => {
    const run = await lookup(
      { [GET]: [missing], [SEARCH]: [{ body: [] }] },
      { query: cue.song(240, '紙灯籠 (Short ver.)', '≒DRIFT (ニアリー)'), maxRequests: 3 }
    );
    expectAll.equal(run.result.outcome, 'none').equal(run.result.requests, 3).equal(run.calls.length, 3);
    const steps = lrclibQueries(cue.song(240, '「紙灯籠！」 (Short ver.)', '＝DRIFT (イコール)')); // The default cap holds for the longest plan.
    assert.ok(steps.length <= LRCLIB_MAX_REQUESTS, `${steps.length} steps`);
  })
  .from(
    'lookupLRCLIB waits out a 429 once, with jitter, and gives up on a long wait or a second refusal',
    () => recording(),
    async hit => {
      const limited = { status: 429, headers: { 'Retry-After': '2' }, body: { name: 'RateLimitExceeded' } };
      let run = await lookup({ [GET]: [limited, { body: hit }] });
      expectAll.equal(run.result.outcome, 'found').equal(run.result.requests, 2).deepEqual(run.sleeps, [2300]);
      run = await lookup({ [GET]: [limited, limited] });
      expectAll.equal(run.result.outcome, 'busy').equal(run.calls.length, 2);
      run = await lookup({ [GET]: [{ status: 429, headers: { 'Retry-After': '60' } }] });
      expectAll.equal(run.result.outcome, 'busy').equal(run.calls.length, 1).deepEqual(run.sleeps, []);
      run = await lookup({ [GET]: [{ status: 503 }, { body: hit }] });
      expectAll
        .equal(run.result.outcome, 'found', 'Recover after a 503 without Retry-After')
        .deepEqual(run.sleeps, [1150]);
    }
  )
  .rows(
    'a retry respects the server minimum and the local maximum even after jitter',
    () => pairs([429, 503], [2, LRCLIB_MAX_WAIT]),
    async ([status, maxWait]) => {
      for (const seconds of [maxWait - 0.1, maxWait]) {
        const limited = { status, headers: { 'Retry-After': String(seconds) } },
          run = await lookup({ [GET]: [limited, { body: recording() }] }, { maxWait });
        expectAll.deepEqual(run.sleeps, [maxWait * 1000]).equal(run.result.outcome, 'found');
      }
    }
  )
  .test('lookupLRCLIB: a rejected exact reply, a plain-only gap rule, Retry-After 0, abort while waiting', async () => {
    assert.equal(
      (await searchAfter(recording({ trackName: '別の歌' }))).outcome,
      'none',
      'Reject a different song from the direct lookup'
    );
    const far = recording({ duration: 242.5, syncedLyrics: null }),
      close = recording({ artistName: 'Nearly Equal DRIFT', duration: 240.2, syncedLyrics: null });
    assert.equal(
      (await searchAfter(far, close)).record,
      close,
      'Prefer the closer duration among untimed matches in either order'
    );
    let run = await lookup({ [GET]: [{ status: 429, headers: { 'Retry-After': '0' } }, { body: recording() }] });
    expectAll
      .equal(run.result.outcome, 'found', 'Retry successfully with a zero Retry-After')
      .deepEqual(run.sleeps, [Math.ceil(LRCLIB_PAUSE * 1.15)]);
    const controller = new AbortController();
    run = await lookup(
      { [GET]: [missing], [SEARCH]: [{ body: [] }] },
      {
        signal: controller.signal,
        sleep: async () => {
          controller.abort();
        },
      }
    );
    expectAll
      .equal(run.result.outcome, 'aborted', 'Abort during the pause between requests')
      .equal(run.calls.length, 1);
    run = await lookup({
      [GET]: [{ body: recording({ plainLyrics: null, syncedLyrics: null }) }],
      [SEARCH]: [new TypeError('x')],
    });
    assert.equal(
      run.result.outcome,
      'offline',
      'A network failure and missing plain lyrics cannot establish an instrumental'
    );
  })
  .test('lookupLRCLIB without a duration keeps this song first even when only its plain lyrics exist', async () => {
    const plain = record({ trackName: '紙灯籠', artistName: '≒DRIFT', syncedLyrics: null }),
      other = record({ trackName: '紙灯籠', artistName: 'Other Unit' });
    const run = await lookup(
      { [byArtist]: [{ body: [] }], [SEARCH]: [{ body: [other, plain] }] },
      { query: noDuration }
    );
    assert.deepEqual(
      run.result.candidates.map(c => c.record),
      [plain, other]
    );
  })
  .from(
    'lookupLRCLIB stops when aborted and reports a failed network',
    () => new AbortController(),
    async controller => {
      let run = await lookup(
        {
          [GET]: [
            () => {
              controller.abort();
              return missing;
            },
          ],
          [SEARCH]: [{ body: [] }],
        },
        { signal: controller.signal }
      );
      expectAll
        .equal(run.result.outcome, 'aborted')
        .equal(run.calls.length, 1)
        .equal(run.calls[0].init.signal, controller.signal);
      run = await lookup({ [GET]: [new TypeError('Failed to fetch')] });
      expectAll.equal(run.result.outcome, 'offline').equal(run.calls.length, 1);
      const cover = recording({ artistName: 'Other Unit' });
      run = await lookup({ [GET]: [missing], [byArtist]: [{ body: [cover] }], [SEARCH]: [new TypeError('x')] });
      assert.equal(run.result.outcome, 'candidates', 'Keep matches found before the network failed');
      const quiet = recording({ instrumental: true, plainLyrics: null, syncedLyrics: null }),
        result = await searchAfter(quiet);
      expectAll
        .equal(result.outcome, 'instrumental', 'Use the instrumental flag when there is no better match')
        .equal(result.record, quiet);
    }
  )
  .from(
    'overlappingLines names every lyric line a text repeats',
    () => ['青い海を渡る合成', '星空ミライショウ!', '白い雲が流れる合成', 'ミライショウ!'],
    lines => {
      expectAll
        .deepEqual(overlappingLines('ミライショウ！', lines), [1, 3])
        .deepEqual(overlappingLines('オー！ハイ！', lines), []);
      expectAll
        .deepEqual(overlappingLines('备注里抄了白い雲が流れ', lines, { literal: false }), [2])
        .deepEqual(overlappingLines(undefined, lines), []);
      assert.deepEqual(overlappingLines('ミライショウ！', [{ text: '星空ミライショウ!' }]), [0]);
    }
  )
  .rows(
    'an indexed lyric keeps source order, Unicode weights and the text as loaded',
    () => [
      ['a', 8],
      ['か', 4],
      ['𠮷', 4],
      ['a𠮷', 3],
    ],
    ([unit, threshold]) => {
      const enough = unit.repeat(threshold),
        short = unit.repeat(threshold - 1);
      const lines = [enough.repeat(2), short, { text: enough }],
        index = indexLyrics(lines);
      lines[0] = '';
      expectAll
        .deepEqual(overlappingLines(enough, index), [0, 2])
        .deepEqual(overlappingLines(enough, lines), [2])
        .deepEqual(overlappingLines(short, index), []);
    }
  );
suite
  .test('lyrics are kept per song: matched by artist and title, newest first, at most 20', () => {
    const key = songLyricsKey({ title: '合成 の 歌', artist: 'Test Group' });
    expectAll
      .equal(key, songLyricsKey({ title: '合成の歌', artist: 'test group' }))
      .notEqual(key, songLyricsKey({ title: '別の歌', artist: 'Test Group' }));
    expectAll.equal(songLyricsKey({ title: '合成の歌', artist: '' }), null).equal(songLyricsKey(null), null);
    let store = rememberSongLyrics(null, key, '[00:01.00]合成一行', 1);
    expectAll.equal(songLyrics(store, key), '[00:01.00]合成一行').equal(songLyrics(store, 'other'), '');
    assert.equal(
      songLyrics(rememberSongLyrics(store, key, '  ', 2), key),
      '',
      'Clearing lyrics must remove the saved copy'
    );
    assert.deepEqual(
      rememberSongLyrics(store, null, 'x', 3),
      store,
      'A missing song key must leave the store unchanged'
    );
    for (let i = 0; i < 25; i++) store = rememberSongLyrics(store, 'song' + i, 'text' + i, 10 + i);
    expectAll
      .equal(Object.keys(store).length, SONG_LYRICS_KEEP)
      .equal(songLyrics(store, key), '')
      .equal(songLyrics(store, 'song24'), 'text24');
    assert.equal(
      songLyrics({ a: { text: 5, at: 1 }, b: 'x', c: { text: 'ok', at: 1 } }, 'c'),
      'ok',
      'Discard malformed records'
    );
    expectAll.equal(songLyrics({ a: { text: 5, at: 1 } }, 'a'), '').equal(songLyrics([], 'a'), '');
  })
  .test('lyrics restored from a draft are the chart’s when the draft says so, or the LRC’s tags name its song', () => {
    const song = { title: '合成の歌', artist: 'Test Group' };
    assert.equal(restoredLyricsOwned({ lyricsOwned: true }, null, song), true);
    assert.equal(restoredLyricsOwned({ lyricsOwned: false }, { ti: '合成の歌', ar: 'Test Group' }, song), false);
    assert.equal(
      restoredLyricsOwned({}, { ti: '合成 の 歌', ar: 'test group' }, song),
      true,
      'Only count tags naming this song in old drafts'
    );
    assert.equal(restoredLyricsOwned({}, { ti: '別の歌', ar: 'Test Group' }, song), false);
    expectAll.equal(restoredLyricsOwned({}, {}, song), false).equal(restoredLyricsOwned({}, undefined, song), false);
  });
