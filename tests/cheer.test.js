'use strict'; // Format samples (spec/README.md §12) and song matching (§8).
const {
    suite,
    integers,
    score,
    checkEach,
    assert,
    expectAll,
    within,
    readSample,
    SAMPLES,
    filesAt,
  } = require('./helpers.cjs'),
  cheer = require('../lib/cheer');
const expected = JSON.parse(readSample('expected.json', 'utf8')),
  matchCases = JSON.parse(readSample('match-cases.json', 'utf8'));
/** Errors and warnings compare as sets (§12). */
const asSet = issues =>
  [...new Set((issues || []).map(found => JSON.stringify([found.code, found.path, found.detail ?? null])))].sort();
suite.test('every sample on disk is listed in expected.json, and every listed sample exists', () => {
  const onDisk = ['valid', 'invalid'].flatMap(group => filesAt(SAMPLES, group).map(name => group + '/' + name)).sort();
  assert.deepEqual(expected.samples.map(sample => sample.file).sort(), onDisk);
});
for (const sample of expected.samples)
  suite.from(
    `reads ${sample.file} as expected`,
    () => cheer.parse(readSample(sample.file)),
    result => {
      assert.equal(result.valid, sample.valid, JSON.stringify(result.errors || result.warnings));
      if (!sample.valid) {
        assert.deepEqual(asSet(result.errors), asSet(sample.errors));
        return;
      }
      expectAll.deepEqual(asSet(result.warnings), asSet(sample.warnings)).equal(result.sharing, sample.sharing);
      assert.deepEqual(
        result.chart.events.map(event => event.start),
        sample.eventStarts
      );
      if (sample.isrc !== undefined) assert.equal(result.chart.song.isrc, sample.isrc);
      assert.equal(
        result.chart.language,
        sample.language,
        'Only samples with an explicit language should have one after reading'
      );
    }
  );
for (const [i, testCase] of matchCases.cases.entries())
  suite.test(`match case ${i + 1}: ${testCase.description}`, () =>
    assert.equal(cheer.matchSong(testCase.file, testCase.playing), testCase.expected)
  );
suite
  .test('words split after each exclamation mark and keep closing brackets with the word before', () => {
    expectAll
      .deepEqual(cheer.words('タイガー！ファイヤー！'), ['タイガー！', 'ファイヤー！'])
      .deepEqual(cheer.words('（合成！）甲！'), ['（合成！）', '甲！']);
    expectAll
      .deepEqual(cheer.words('甲！ ）'), ['甲！）'])
      .deepEqual(cheer.words('no marks here'), ['no marks here'])
      .deepEqual(cheer.words('  '), []);
  })
  .test('lengths count code points and trims use the format’s white-space set', () => {
    expectAll
      .equal(cheer.length('e\u0301'), 2)
      .equal(cheer.length('😀'), 1)
      .equal(cheer.trimmed('\u200B\u0085 a \uFEFF'), 'a');
    assert.equal(cheer.isBlank('\u3000\u200B'), true);
  });
const minimal = readSample('valid/minimal.cheer.json', 'utf8'),
  withSong = song => Buffer.from(minimal.replace('"title": "合成曲目"', `"title": ${song}`));
suite
  .test('text the Swift parser refuses is not JSON here either', () => {
    assert.deepEqual(cheer.parse(withSong('"\\uD800"')).errors, [{ code: 'notJSON', path: '' }]);
    expectAll
      .deepEqual(cheer.parse(withSong('"a\\uDC00b"')).errors, [{ code: 'notJSON', path: '' }])
      .equal(cheer.parse(withSong('"\\uD83D\\uDE00"')).valid, true);
    assert.deepEqual(cheer.parse(Buffer.from(minimal.replace('"duration": 180', '"duration": 1e400'))).errors, [
      { code: 'notJSON', path: '' },
    ]);
  })
  .from(
    'many over-depth siblings report depth once, in order, without rescanning earlier issues',
    () => Array(24000).fill({ LRC: 0 }),
    a => {
      let tail = Array(128000).fill(0);
      for (let depth = 1; depth < 8; depth++) tail = [tail];
      const { errors } = within(
        2000,
        cheer.parse,
        Buffer.from(JSON.stringify({ format: cheer.FORMAT, version: 1, a, tail, words: 0 }))
      );
      assert.deepEqual(errors, [
        ...a.map((_, i) => ({ code: 'lyricField', path: `a[${i}].LRC`, detail: 'LRC' })),
        { code: 'tooDeep', path: '' },
        { code: 'lyricField', path: 'words', detail: 'words' },
      ]);
    }
  )
  .test('names fold width, Latin diacritics and case, but keep kana voicing and compatibility digits', () => {
    const song = (title, duration = 200) => ({ title, artist: '合成组合', duration });
    expectAll
      .equal(cheer.matchSong(song('ガッコウ'), song('カッコウ')), null)
      .equal(cheer.matchSong(song('パン'), song('ハン')), null);
    assert.equal(cheer.matchSong(song('\uFF76\uFF9E\uFF6F\uFF7A\uFF73'), song('ガッコウ')), 'metadata');
    assert.equal(cheer.matchSong(song('\uFF23\uFF41\uFF46é'), song('cafe')), 'metadata');
    expectAll
      .equal(cheer.matchSong(song('Straße'), song('STRASSE')), 'metadata')
      .equal(cheer.matchSong(song('①'), song('1')), null);
  })
  .rows(
    'metadata drops complete tags and scans an unfinished tail only once',
    () => [1, 5, 200000],
    count => {
      const text = 'A<skip>Ｂ' + '<'.repeat(count) + 'Keep';
      expectAll.equal(within(2000, cheer.normalizedName, text), 'abkeep').equal(cheer.normalizedName(text + '>'), 'ab');
    }
  )
  .test('splitting words stays linear on a long run of closing brackets', () => {
    const started = process.hrtime.bigint();
    assert.deepEqual(
      cheer.words('a！' + '）'.repeat(200000) + '！').map(word => [...word].length),
      [200002, 1]
    );
    assert.ok(Number(process.hrtime.bigint() - started) / 1e9 < 2);
  })
  .test('dates before the Gregorian reform follow the Julian calendar, as the Swift reader does', () => {
    expectAll.equal(cheer.isDay('1582-10-10'), false).equal(cheer.isDay('1582-10-15'), true);
    expectAll
      .equal(cheer.isDay('1500-02-29'), true)
      .equal(cheer.isDay('1900-02-29'), false)
      .equal(cheer.isDay('2024-02-29'), true);
  });
suite
  .test('language tags: well-formed BCP 47 only, read in the conventional case', () => {
    // §3.1. Valid BCP 47 tags use conventional casing.
    const wellFormed = [
      'ja',
      'ko',
      'en',
      'zh-Hans',
      'zh-Hant-TW',
      'es-419',
      'sr-Latn-RS',
      'zh-yue-HK',
      'de-CH-1996',
      'sl-rozaj-biske',
      'en-a-bbb-x-a-ccc',
      'en-a-foo-b-bar',
      'en-x-a-a',
      'x-a-a',
      'x-aaaaa-aaaaa',
      'en-a-12345-12345',
      'de-1901-1996',
      'x-synth',
      'X-Fan-Chant',
      'und',
      'zxx',
      'abcdefgh',
      'ja-Latn-JP-hepburn-u-ca-japanese',
    ];
    for (const tag of wellFormed) assert.ok(cheer.isLanguageTag(tag), tag);
    const malformed = [
      '',
      ' ja',
      'ja ',
      'ja_JP',
      'j',
      'japanese1',
      'abcdefghi',
      'ja-',
      '-ja',
      'ja--JP',
      'en-x',
      'en-a',
      'en-a-b',
      'ja-JP-x-abcdefghi',
      'de-1901-1901',
      'de-1901-DE',
      'sl-rozaj-ROZAJ',
      'en-a-foo-a-bar',
      'en-a-foo-A-bar',
      'i-klingon',
      'en-GB-oed',
      '日本語',
      'ｊａ',
      'ja\n',
      'zh-Hans-' + 'abcde-'.repeat(10) + 'abcde',
      1,
      null,
    ];
    for (const tag of malformed) assert.ok(!cheer.isLanguageTag(tag), JSON.stringify(tag));
    for (const [tag, normal] of [
      ['JA', 'ja'],
      ['zh-hans', 'zh-Hans'],
      ['ZH-HANT-tw', 'zh-Hant-TW'],
      ['es-419', 'es-419'],
      ['SR-latn-rs', 'sr-Latn-RS'],
      ['ABCD', 'abcd'],
      ['en-US-x-Synth-AB', 'en-US-x-synth-ab'],
      ['en-a-Latn-US', 'en-a-latn-us'],
      ['X-AB-Abcd', 'x-ab-abcd'],
      ['de-CH-1996', 'de-CH-1996'],
      ['sl-ROZAJ', 'sl-rozaj'],
    ])
      assert.equal(cheer.normalizedLanguage(tag), normal, tag);
  })
  .test('a file without language, or with language null, reads without one; the field is optional', () => {
    const file = language =>
      Buffer.from(
        JSON.stringify({
          ...score({ title: '合成曲目', artist: '合成组合', duration: 180 }, '合成作者', { events: [] }),
          ...(language === undefined ? {} : { language }),
        })
      );
    checkEach(
      [undefined, null],
      value => cheer.parse(file(value)),
      result => expectAll.equal(result.valid, true).ok(!Object.hasOwn(result.chart, 'language'))
    );
    assert.equal(cheer.parse(file('ko')).chart.language, 'ko');
    // Keep unrecognized language values readable because v1 allowed them as extension data.
    checkEach(
      ['ko_KR', 7, ['ja'], { tag: 'ja' }, true, 'i-klingon', 'de-1901-1901'],
      bad => cheer.parse(file(bad)),
      (result, bad) => {
        expectAll
          .equal(result.valid, true, JSON.stringify(bad))
          .deepEqual(result.warnings, [{ code: 'language', path: 'language' }]);
        assert.ok(!Object.hasOwn(result.chart, 'language'));
        assert.deepEqual(result.chart.unknownFields, { language: bad });
      }
    );
  })
  .test('unknown top-level fields are handed over as written; known and absent ones are not', () => {
    const text =
      '{"format":"liveglow-cheer","version":1,"song":{"title":"合成曲目","artist":"合成组合","duration":180},"events":[],' +
      '"credits":{"authors":[{"name":"合成作者"}],"permission":"original"},"language":"ja","x-tool":{"a":[1,null,"b"]},"zz":null,"__proto__":{"p":1}}';
    const { chart } = cheer.parse(Buffer.from(text));
    expectAll.equal(chart.language, 'ja').deepEqual(Object.keys(chart.unknownFields), ['x-tool', 'zz', '__proto__']);
    expectAll.deepEqual(chart.unknownFields['x-tool'], { a: [1, null, 'b'] }).equal(chart.unknownFields.zz, null);
    assert.equal(Object.getPrototypeOf(chart.unknownFields), Object.prototype);
    assert.ok(!Object.hasOwn(cheer.parse(readSample('valid/minimal.cheer.json')).chart, 'unknownFields'));
  })
  .rows(
    'a repeated decoded key points to the first affected array item, even in a nested extension',
    () => integers(0, 16),
    n => {
      const rows = '{"x":0},'.repeat(n) + '{"x":0,"\\u0078":1}',
        text = '{"items":[' + rows + '],"x":0,"x":1}';
      expectAll
        .deepEqual(cheer.scanText(text).duplicate, { key: 'x', path: 'items[' + n + '].x' })
        .deepEqual(cheer.scanText('[' + text + ',1e400]'), { notJSON: true });
    }
  )
  .rows(
    'numbers are checked even when a later field would overwrite one or an earlier field already repeated',
    () => [1, 2, 307, 308, 309, 310, 600],
    digits => {
      const n = '9'.repeat(digits),
        exponent = '1e' + digits;
      for (const literal of [
        n,
        '-' + n,
        '0.' + n,
        n + 'E-' + digits,
        exponent,
        '-1.7E+' + digits,
        '1.8e' + digits,
        n + 'e-' + n,
      ]) {
        const text = '{"a":"' + literal + '","a":0,"b":[' + literal + '],"b":1}',
          result = cheer.scanText(text);
        assert.deepEqual(
          result,
          Number.isFinite(Number(literal)) ? { notJSON: false, duplicate: { key: 'a', path: 'a' } } : { notJSON: true },
          literal
        );
      }
    }
  );
suite.rows(
  'counting a chant agrees with splitting and never drops a mark or invents a word for closing brackets',
  () => ['', 'A', '！', '!', 'A!！', '（合成！', '）', '） )', '）甲', '🟦！', '\u0085\u200B\uFEFF'],
  prefix => {
    for (const end of ['', ' ', '！', '!', ')', '））', ' ）A', ' ）！', ') ）', '\u200B)\u0085', '\u3000！ ）']) {
      const text = prefix + end,
        parts = text.split(/[!！]/),
        tail = cheer.trimmed(parts.pop());
      const count = parts.length + Number(tail !== '' && (!parts.length || !/^[）)]+$/.test(tail)));
      const words = cheer.words(text);
      expectAll.equal(cheer.wordCount(text), count, text).equal(words.length, count, text);
      if (count > parts.length) assert.equal(words.at(-1), tail, text);
    }
  }
);
