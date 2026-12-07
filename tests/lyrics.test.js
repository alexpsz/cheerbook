'use strict';
// Lyrics for the web editor (lib/lyrics.js): LRC and plain text, the §10 content-layer lyric check
// ported from Liveglow's CheerLyricsGuard tests, and the LRCLIB helpers. Every line of "lyrics"
// here is invented for the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const lyrics = require('../lib/lyrics');

const BOM = String.fromCodePoint(0xFEFF);
const plainObject = value => JSON.parse(JSON.stringify(value));

test('parseLRC reads every stamp form and keeps lines sorted', () => {
  const { lines, warnings } = lyrics.parseLRC([
    '[00:05:50]five and a half',
    '[00:01]one',
    '[00:02.5]two and a half',
    '[00:03.25]three and a quarter',
    '[00:04.125]four and an eighth',
    '[1:02.00]sixty-two',
    '[100:00.00]six thousand',
  ].join('\n'));
  assert.deepEqual(warnings, []);
  assert.deepEqual(lines.map(line => [line.start, line.text]), [
    [1, 'one'], [2.5, 'two and a half'], [3.25, 'three and a quarter'], [4.125, 'four and an eighth'],
    [5.5, 'five and a half'], [62, 'sixty-two'], [6000, 'six thousand'],
  ]);
  assert.ok(lines.every(line => line.end === undefined && line.words === undefined));
});

test('parseLRC repeats a line for each of its stamps, keeping file order for equal starts', () => {
  const { lines } = lyrics.parseLRC('[00:30.00][00:10.00]Paper lanterns rise\n[00:10.00]Second voice at ten\n[00:20.00]Harbor of glass');
  assert.deepEqual(lines.map(line => [line.start, line.text]), [
    [10, 'Paper lanterns rise'], [10, 'Second voice at ten'], [20, 'Harbor of glass'], [30, 'Paper lanterns rise'],
  ]);
});

test('parseLRC applies [offset] with the LRC sign and clamps at zero', () => {
  const earlier = lyrics.parseLRC('[offset:+500]\n[00:00.20]first\n[00:10.00]second').lines;
  assert.deepEqual(earlier.map(line => line.start), [0, 9.5]);
  const later = lyrics.parseLRC('[00:10.00]second\n[offset:-250]').lines;
  assert.deepEqual(later.map(line => line.start), [10.25]);
  const plainNumber = lyrics.parseLRC('[offset:1200]\n[00:10.00]x').lines;
  assert.deepEqual(plainNumber.map(line => line.start), [8.8]);
});

test('parseLRC reads metadata and reports what it does not understand', () => {
  const result = lyrics.parseLRC([
    '[ti:Synthetic Anthem]', '[AR: Fixture Unit ]', '[al:Test Album]', '[by:Fixture Maker]', '[length: 03:25.50]',
    '[re:Some Editor]', '[ve:1.0]', '[offset:soon]',
    'a line without a stamp',
    '[00:1x.00]broken stamp',
    '[Chorus]',
    '[00:12.00]Lanterns over water',
  ].join('\n'));
  assert.deepEqual(result.meta, { ti: 'Synthetic Anthem', ar: 'Fixture Unit', al: 'Test Album', by: 'Fixture Maker', length: 205.5 });
  assert.deepEqual(result.warnings, [
    { line: 6, code: 'unknownTag', detail: 're' },
    { line: 7, code: 'unknownTag', detail: 've' },
    { line: 8, code: 'badOffset' },
    { line: 9, code: 'untimedLine' },
    { line: 10, code: 'badTime' },
    { line: 11, code: 'untimedLine' },
  ]);
  assert.deepEqual(result.lines, [{ start: 12, text: 'Lanterns over water' }]);
  assert.equal(lyrics.parseLRC('[length:245]').meta.length, 245);
  assert.deepEqual(lyrics.parseLRC('[length:long]').warnings, [{ line: 1, code: 'badLength' }]);
});

test('parseLRC lets a blank timed line end the line before it', () => {
  const { lines } = lyrics.parseLRC('[00:01.00]Morning tide\n[00:04.00]\n[00:06.00]Evening tide\n[00:09.00]Night tide\n[00:12.50]  ');
  assert.deepEqual(plainObject(lines), [
    { start: 1, end: 4, text: 'Morning tide' },
    { start: 6, text: 'Evening tide' },
    { start: 9, end: 12.5, text: 'Night tide' },
  ]);
});

test('parseLRC reads enhanced word timing', () => {
  const { lines } = lyrics.parseLRC([
    '[00:10.00]<00:10.00>Lan<00:10.40>tern <00:10.80>light<00:11.60>',
    '[00:12.00]Over <00:12.50>the <00:13.00>bay',
    '[00:15.00]<00:15.00>Quiet<00:15.50> <00:15.70>hum',
    '[00:17.00]',
  ].join('\n'));
  assert.deepEqual(plainObject(lines), [
    { start: 10, end: 11.6, text: 'Lantern light', words: [
      { start: 10, end: 10.4, text: 'Lan' }, { start: 10.4, end: 10.8, text: 'tern ' }, { start: 10.8, end: 11.6, text: 'light' },
    ] },
    // The segment before the first word stamp starts with the line; the last word ends at the next line.
    { start: 12, end: 15, text: 'Over the bay', words: [
      { start: 12, end: 12.5, text: 'Over ' }, { start: 12.5, end: 13, text: 'the ' }, { start: 13, end: 15, text: 'bay' },
    ] },
    // A stamp before a space ends the word; the blank line at 17 s ends the last one.
    { start: 15, end: 17, text: 'Quiet hum', words: [
      { start: 15, end: 15.5, text: 'Quiet ' }, { start: 15.7, end: 17, text: 'hum' },
    ] },
  ]);
  for (const line of lines) assert.equal(line.words.map(word => word.text).join(''), line.text);
});

test('parseLRC shifts word times for repeated stamps and leaves the last word open at the end', () => {
  const { lines } = lyrics.parseLRC('[00:10.00][00:40.00]<00:10.00>Echo <00:10.50>again\n[offset:+100]');
  assert.deepEqual(plainObject(lines), [
    { start: 9.9, end: 39.9, text: 'Echo again', words: [{ start: 9.9, end: 10.4, text: 'Echo ' }, { start: 10.4, end: 39.9, text: 'again' }] },
    { start: 39.9, text: 'Echo again', words: [{ start: 39.9, end: 40.4, text: 'Echo ' }, { start: 40.4, text: 'again' }] },
  ]);
});

test('parseLRC accepts CRLF, CR and a leading BOM', () => {
  const crlf = lyrics.parseLRC(BOM + '[ti:Synthetic]\r\n[00:01.00]one\r\n[00:02.00]two\r[00:03.00]three\r\n');
  assert.deepEqual(crlf.meta, { ti: 'Synthetic' });
  assert.deepEqual(crlf.lines.map(line => line.text), ['one', 'two', 'three']);
  assert.deepEqual(crlf.warnings, []);
});

test('parseLRC never throws on odd text, only on a non-string', () => {
  const odd = ['', '[', ']]]', '[00:01.00', '[]', '[:]', '<00:01.00>', '[00:01.00]<00:01.00>', '[00:01.00]<bad>text<00:0x>',
    '[00:01.00][ti:x]text', '[99999999999:59.999]far', '[00:01.00]' + '<00:01.00>'.repeat(3) + 'a'];
  for (const text of odd) assert.doesNotThrow(() => lyrics.parseLRC(text), text);
  assert.deepEqual(lyrics.parseLRC('[00:01.00]<bad>text<00:0x>').lines.map(line => line.text), ['<bad>text<00:0x>']);
  assert.deepEqual(lyrics.parseLRC('[00:01.00][ti:x]text').lines.map(line => line.text), ['[ti:x]text']);
  assert.deepEqual(lyrics.parseLRC('[00:01.00]<00:01.00>').lines, []);
  assert.throws(() => lyrics.parseLRC(null), TypeError);
  assert.throws(() => lyrics.parsePlain(42), TypeError);
});

test('parsePlain keeps the text, one stanza break per run of blank lines', () => {
  const result = lyrics.parsePlain(BOM + '\r\n  Paper lanterns rise \r\nHarbor of glass\r\n\r\n\r\nSecond verse\n\n');
  assert.deepEqual(result, { lines: [{ text: 'Paper lanterns rise' }, { text: 'Harbor of glass' }, { text: '' }, { text: 'Second verse' }], meta: {}, warnings: [] });
  assert.deepEqual(lyrics.parsePlain('').lines, []);
});

// The chart Liveglow's CheerChartTests builds: members a (Alpha) and b (Beta).
function chart(events, note) {
  return {
    song: { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 200 },
    offset: 0,
    members: [{ id: 'a', name: 'Alpha', color: '#E4007F' }, { id: 'b', name: 'Beta', color: '#00A0E9' }],
    events,
    credits: { authors: [{ name: 'Fixture Maker' }], sources: [], permission: 'original', ...(note === undefined ? {} : { note }) },
  };
}

// Ported from CheerChartTests.cheerLyricsGuardFlagsCopiedLinesNotShortShouts.
test('lyricIssues flags copied lines, not short shouts', () => {
  const lines = ['合成的歌词第一行', 'We sing a synthetic chorus tonight', 'Hi'];
  const sample = chart([
    { start: 1, end: 2, kind: 'call', text: 'Hi! Hi!' },
    { start: 3, end: 4, kind: 'call', text: '成的歌词' },
    { start: 5, end: 6, kind: 'call', text: '歌词' },
    { start: 7, end: 8, kind: 'note', text: 'SYNTHETIC CHORUS!' },
    { start: 9, end: 10, kind: 'mix', text: '{name} chorus', members: ['a'] },
    { start: 11, end: 12, kind: 'call', echo: true },
  ], 'from: we sing a synthetic');
  assert.deepEqual(lyrics.lyricIssues(sample, lines), [
    { code: 'lyricOverlap', path: 'events[1].text' }, { code: 'lyricOverlap', path: 'events[3].text' }, { code: 'lyricOverlap', path: 'credits.note' },
  ]);
  // Liveglow's overlaps() finds nothing without lyrics; its cannotCheck() then makes it "unchecked".
  assert.deepEqual(lyrics.lyricIssues(sample, []), [{ code: 'lyricsUnchecked', path: '' }]);
});

// Ported from CheerReadingsTests.cheerReadingsAreCheckedForLyricsToo.
test('lyricIssues checks readings too', () => {
  const event = { start: 2, end: 6, kind: 'call', text: 'Go！', readings: { kana: ['きみのなまえをよぶよ'] } };
  assert.deepEqual(lyrics.lyricIssues(chart([event]), ['きみのなまえをよぶよ']).map(found => found.path), ['events[0].readings']);
  const romaji = { start: 2, end: 6, kind: 'call', text: 'Go！', readings: { kana: [''], romaji: ['Kimi no', 'namae'] } };
  assert.deepEqual(lyrics.lyricIssues(chart([romaji]), ['kimi no namae wo yobu']).map(found => found.path), ['events[0].readings']);
});

// Ported from CheerEditorTests (sharing, import preview, unchecked lyrics) and CheerShareFlowTests.
test('lyricIssues follows the share and import cases of Liveglow', () => {
  const copied = chart([{ start: 6, end: 7, kind: 'call', text: '合成的歌词第一行' }]);
  assert.deepEqual(lyrics.lyricIssues(copied, ['合成的歌词第一行']), [{ code: 'lyricOverlap', path: 'events[0].text' }]);
  const hey = chart([{ start: 10, end: 20, kind: 'part', members: ['a'] }, { start: 12, end: 13, kind: 'call', text: 'Hey!' }]);
  assert.deepEqual(lyrics.lyricIssues(hey, ['合成的歌词第一行']), []);
  // No lyrics, or none long enough to compare, is not a pass.
  assert.deepEqual(lyrics.lyricIssues(hey, []), [{ code: 'lyricsUnchecked', path: '' }]);
  assert.deepEqual(lyrics.lyricIssues(hey, ['', '  ']), [{ code: 'lyricsUnchecked', path: '' }]);
  assert.deepEqual(lyrics.lyricIssues(hey, ['x']), [{ code: 'lyricsUnchecked', path: '' }]);
  // Parts and sing-along calls carry no text, so there is nothing to check.
  const partsOnly = chart([{ start: 1, end: 5, kind: 'part', members: ['a'] }, { start: 6, end: 7, kind: 'call', echo: true }]);
  assert.deepEqual(lyrics.lyricIssues(partsOnly, []), []);
  // The note alone is text.
  assert.deepEqual(lyrics.lyricIssues(chart([], 'tapped by ear'), []), [{ code: 'lyricsUnchecked', path: '' }]);
});

test('lyricIssues weighs CJK as two, folds case and width, and drops name slots and tags', () => {
  const lines = ['<b>Lantern</b> 星の海を渡る', 'drifting synthetic harbor'];
  const issues = texts => lyrics.lyricIssues(chart(texts.map((text, i) => ({ start: i, end: i + 1, kind: 'call', text }))), lines);
  assert.deepEqual(issues(['星の海を']), [{ code: 'lyricOverlap', path: 'events[0].text' }]);   // 4 × 2 = 8
  assert.deepEqual(issues(['星の海']), []);                                                    // 6
  assert.deepEqual(issues(['n星の海']), []);                                                   // "n" is not next to 星 in the line
  assert.deepEqual(issues(['tern星の海']), [{ code: 'lyricOverlap', path: 'events[0].text' }]); // tags dropped, space removed: 4 + 6
  assert.deepEqual(issues(['ＳＹＮＴＨＥＴＩＣ']), [{ code: 'lyricOverlap', path: 'events[0].text' }]);
  assert.deepEqual(issues(['Drift-ing!']), [{ code: 'lyricOverlap', path: 'events[0].text' }]);
  assert.deepEqual(issues(['drift']), []);
  // Slots are removed, not filled: "{name:a} harbor" is "harbor" (6), never "Alpha harbor".
  const slotted = chart([{ start: 0, end: 1, kind: 'mix', text: '{name:a} harbor', members: ['a'] }]);
  assert.deepEqual(lyrics.lyricIssues(slotted, ['Alpha harbor lights']), []);
  // The pieces around a slot are joined by a space, which normalizing removes.
  const split = chart([{ start: 0, end: 1, kind: 'mix', text: 'drif{name:a}ting', members: ['a'] }]);
  assert.deepEqual(lyrics.lyricIssues(split, lines), [{ code: 'lyricOverlap', path: 'events[0].text' }]);
  // Lines may be parsed lyric lines; the event index is the chart's own order.
  const parsed = lyrics.parseLRC('[00:01.00]drifting synthetic harbor').lines;
  const later = chart([{ start: 9, end: 10, kind: 'note', text: 'ok' }, { start: 1, end: 2, kind: 'call', text: 'synthetic harbor' }]);
  assert.deepEqual(lyrics.lyricIssues(later, parsed), [{ code: 'lyricOverlap', path: 'events[1].text' }]);
});

test('lyricIssues tolerates a half-built chart', () => {
  assert.deepEqual(lyrics.lyricIssues({}, ['drifting synthetic harbor']), []);
  assert.deepEqual(lyrics.lyricIssues(null, null), []);
  const odd = { events: [null, { text: null }, { text: 'drifting', readings: { kana: null, romaji: [7] } }], credits: { note: null } };
  assert.deepEqual(lyrics.lyricIssues(odd, ['drifting synthetic harbor']), [{ code: 'lyricOverlap', path: 'events[2].text' }]);
});

test('lrclibGetURL and lrclibSearchURL build encoded addresses', () => {
  assert.equal(lyrics.lrclibGetURL({ title: ' Synthetic Anthem ', artist: 'Fixture & Unit', duration: 199.6 }),
    'https://lrclib.net/api/get?track_name=Synthetic%20Anthem&artist_name=Fixture%20%26%20Unit&duration=200');
  assert.equal(lyrics.lrclibGetURL({ title: '星の海', artist: 'ユニット', album: 'A/B?', duration: 180 }),
    'https://lrclib.net/api/get?track_name=%E6%98%9F%E3%81%AE%E6%B5%B7&artist_name=%E3%83%A6%E3%83%8B%E3%83%83%E3%83%88&album_name=A%2FB%3F&duration=180');
  assert.equal(lyrics.lrclibGetURL({ title: 'x', artist: ' ', duration: 180 }), null);
  assert.equal(lyrics.lrclibGetURL({ title: 'x', artist: 'y' }), null);
  assert.equal(lyrics.lrclibGetURL({ title: 'x', artist: 'y', duration: 0.4 }), null);
  assert.equal(lyrics.lrclibGetURL(), null);
  assert.equal(lyrics.lrclibSearchURL({ title: 'Synthetic Anthem', artist: 'Fixture Unit' }),
    'https://lrclib.net/api/search?track_name=Synthetic%20Anthem&artist_name=Fixture%20Unit');
  assert.equal(lyrics.lrclibSearchURL({ title: 'Synthetic Anthem' }), 'https://lrclib.net/api/search?track_name=Synthetic%20Anthem');
  assert.equal(lyrics.lrclibSearchURL({ title: '' }), null);
});

const record = (fields) => ({
  trackName: 'Synthetic Anthem', artistName: 'Fixture Unit', albumName: 'Test Album', duration: 200, instrumental: false,
  plainLyrics: 'Paper lanterns rise', syncedLyrics: '[00:01.00]Paper lanterns rise', ...fields,
});

test('lrclibCandidates filters and groups records before taking twenty', () => {
  const plain = record({ syncedLyrics: ' ', albumName: null, duration: 0 });
  const timed = record({ plainLyrics: null });
  const another = record({ trackName: 'Synthetic Reprise' });
  const invalid = [null, false, 'text', [], {}, record({ artistName: ' ' }), record({ trackName: 7 }),
    record({ instrumental: true, plainLyrics: '', syncedLyrics: null })];
  const choices = lyrics.lrclibCandidates([plain, ...invalid, timed, another]);
  assert.deepEqual(choices, [
    { record: timed, title: timed.trackName, artist: timed.artistName, album: timed.albumName, duration: 200, synced: true },
    { record: another, title: another.trackName, artist: another.artistName, album: another.albumName, duration: 200, synced: true },
    { record: plain, title: plain.trackName, artist: plain.artistName, album: '', duration: null, synced: false },
  ]);
  assert.equal(choices[0].record, timed);
  for (const value of [null, undefined, 'text', 2, {}]) assert.deepEqual(lyrics.lrclibCandidates(value), []);
  for (const duration of [-1, NaN, Infinity, '200']) {
    assert.equal(lyrics.lrclibCandidates([record({ duration })])[0].duration, null);
  }
  const manyPlain = Array.from({ length: 21 }, (_, i) => record({ trackName: 'Plain ' + i, syncedLyrics: null }));
  const manyTimed = manyPlain.map(({ trackName }) => record({ trackName: 'Timed ' + trackName }));
  assert.deepEqual(lyrics.lrclibCandidates([...manyPlain, timed]).map(c => c.record), [timed, ...manyPlain.slice(0, 19)]);
  assert.deepEqual(lyrics.lrclibCandidates([...manyPlain, ...manyTimed]).map(c => c.record), manyTimed.slice(0, 20));
});

test('durationFromLyrics prefers length and caps the final timed line estimate', () => {
  const inferred = duration => ({ duration, source: 'lastLine' });
  assert.deepEqual(lyrics.durationFromLyrics(lyrics.parseLRC('[length:7200]\n[00:01]甲')), { duration: 7200, source: 'length' });
  assert.deepEqual(lyrics.durationFromLyrics(lyrics.parseLRC('[length:0.001]')), { duration: 0.001, source: 'length' });
  assert.deepEqual(lyrics.durationFromLyrics(lyrics.parseLRC('[00:55]乙\n[00:22]甲\n[01:00.125]')), inferred(70.125));
  assert.deepEqual(lyrics.durationFromLyrics(lyrics.parseLRC('[120:00]甲')), inferred(7200));
  for (const length of [undefined, 0, -1, 7200.001, Infinity, NaN, '30']) {
    const lines = [{ start: 1, end: 100 }, { start: 5.1256, end: Infinity }, { text: '无时间' }];
    assert.deepEqual(lyrics.durationFromLyrics({ lines, meta: { length } }), inferred(15.126));
  }
  for (const other of [null, undefined, 'text', [], {}, { lines: [] }, { meta: { length: 2 } },
    { lines: [], meta: [] }, { lines: [null, { start: '3' }], meta: {} }, lyrics.parsePlain('无时间')]) {
    assert.equal(lyrics.durationFromLyrics(other), null);
  }
});

test('pickLRCLIB takes the same song by normalized names and duration', () => {
  const song = { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 200 };
  const wrongArtist = record({ artistName: 'Other Unit' });
  const tooLong = record({ duration: 203.5 });
  const plainOnly = record({ duration: 201, syncedLyrics: null });
  const synced = record({ trackName: 'ＳＹＮＴＨＥＴＩＣ ANTHEM', artistName: 'fixture-unit', duration: 202.5 });
  const closer = record({ duration: 199 });
  assert.equal(lyrics.pickLRCLIB([wrongArtist, tooLong, plainOnly, synced], song), synced);
  assert.equal(lyrics.pickLRCLIB([wrongArtist, synced, closer], song), closer);
  assert.equal(lyrics.pickLRCLIB([plainOnly, record({ instrumental: true, plainLyrics: null, syncedLyrics: null })], song), plainOnly);
  assert.equal(lyrics.pickLRCLIB([wrongArtist, tooLong], song), null);
  // 1.5 % of a long song is more than 3 s.
  const long = { ...song, duration: 400 };
  assert.ok(lyrics.pickLRCLIB([record({ duration: 405.9 })], long));
  assert.equal(lyrics.pickLRCLIB([record({ duration: 406.1 })], long), null);
  // Nothing to compare: no match rather than a wrong one.
  assert.equal(lyrics.pickLRCLIB([record({})], { ...song, duration: 0 }), null);
  assert.equal(lyrics.pickLRCLIB([record({})], { ...song, artist: '!!' }), null);
  assert.equal(lyrics.pickLRCLIB([record({ duration: null }), null, 'x', record({ trackName: 7 })], song), null);
  assert.equal(lyrics.pickLRCLIB({ error: 'busy' }, song), null);
});

test('fromLRCLIB reads the fields the editor uses', () => {
  assert.deepEqual(lyrics.fromLRCLIB(record({})), {
    synced: '[00:01.00]Paper lanterns rise', plain: 'Paper lanterns rise', instrumental: false, duration: 200,
    title: 'Synthetic Anthem', artist: 'Fixture Unit', album: 'Test Album',
  });
  assert.deepEqual(lyrics.fromLRCLIB(record({ instrumental: true, plainLyrics: null, syncedLyrics: '  ', albumName: '' })), {
    synced: null, plain: null, instrumental: true, duration: 200, title: 'Synthetic Anthem', artist: 'Fixture Unit', album: null,
  });
  const empty = { synced: null, plain: null, instrumental: false, duration: null, title: null, artist: null, album: null };
  for (const odd of [null, undefined, 'text', [], { duration: -1, instrumental: 'yes' }]) assert.deepEqual(lyrics.fromLRCLIB(odd), empty);
  const reply = lyrics.fromLRCLIB(record({}));
  assert.deepEqual(lyrics.parseLRC(reply.synced).lines, [{ start: 1, text: 'Paper lanterns rise' }]);
});

// Looking up in more spellings. Groups and songs below are invented ("=PETAL", "≠ORBIT", "≒DRIFT").

test('lrclibTitleVariants: as typed, NFKC, without version notes, without quotes', () => {
  assert.deepEqual(lyrics.lrclibTitleVariants(' Paper Lantern！ '), ['Paper Lantern！', 'Paper Lantern!']);
  assert.deepEqual(lyrics.lrclibTitleVariants('Paper Lantern (Short ver.)'), ['Paper Lantern (Short ver.)', 'Paper Lantern']);
  assert.deepEqual(lyrics.lrclibTitleVariants('紙灯籠（Full Size）[Live]'), ['紙灯籠（Full Size）[Live]', '紙灯籠(Full Size)[Live]', '紙灯籠']);
  assert.deepEqual(lyrics.lrclibTitleVariants('紙灯籠〜夜の部〜'), ['紙灯籠〜夜の部〜', '紙灯籠']);
  assert.deepEqual(lyrics.lrclibTitleVariants('Paper Lantern - From Studio Session'), ['Paper Lantern - From Studio Session', 'Paper Lantern']);
  assert.deepEqual(lyrics.lrclibTitleVariants('「紙灯籠の歌」'), ['「紙灯籠の歌」', '紙灯籠の歌']);
  // A dash that does not name a version, or a title that is only a note, stays.
  assert.deepEqual(lyrics.lrclibTitleVariants('Paper - Lantern'), ['Paper - Lantern']);
  assert.deepEqual(lyrics.lrclibTitleVariants('(Untitled)'), ['(Untitled)']);
  assert.deepEqual(lyrics.lrclibTitleVariants('Lantern (a (b) c)'), ['Lantern (a (b) c)', 'Lantern']);
  for (const blank of ['', '  ', null, undefined, 7]) assert.deepEqual(lyrics.lrclibTitleVariants(blank), []);
});

test('lrclibArtistVariants: width, reading in brackets, symbols spelled out', () => {
  assert.deepEqual(lyrics.lrclibArtistVariants('=PETAL'), ['=PETAL', 'Equal PETAL']);
  assert.deepEqual(lyrics.lrclibArtistVariants('＝PETAL'), ['＝PETAL', '=PETAL', 'Equal PETAL']);
  assert.deepEqual(lyrics.lrclibArtistVariants('≠ORBIT'), ['≠ORBIT', 'Not Equal ORBIT']);
  assert.deepEqual(lyrics.lrclibArtistVariants('≒DRIFT'), ['≒DRIFT', 'Nearly Equal DRIFT']);
  assert.deepEqual(lyrics.lrclibArtistVariants('=PETAL (イコールペタル)'), ['=PETAL (イコールペタル)', '=PETAL', 'Equal PETAL']);
  assert.deepEqual(lyrics.lrclibArtistVariants('Fixture Unit'), ['Fixture Unit']);
  assert.deepEqual(lyrics.lrclibArtistVariants(' '), []);
});

const song = { title: '紙灯籠', artist: '≒DRIFT', duration: 240 };

test('matchLRCLIB accepts other spellings of the same song and keeps covers apart', () => {
  const spelled = record({ trackName: '紙灯籠', artistName: 'nearly-equal-drift', duration: 241 });
  const words = record({ trackName: '紙灯籠 (Short ver.)', artistName: 'Nearly Equal DRIFT', duration: 239, syncedLyrics: null });
  const joint = record({ trackName: '紙灯籠', artistName: '≠ORBIT, ≒DRIFT', duration: 240 });
  const reading = record({ trackName: '紙灯籠', artistName: '≒DRIFT (ニアリーイコールドリフト)', duration: 242 });
  const cover = record({ trackName: '紙灯籠', artistName: 'Other Unit', duration: 240 });
  const live = record({ trackName: '紙灯籠 (Live)', artistName: '≒DRIFT', duration: 300 });
  const karaoke = record({ trackName: '紙灯籠 (Instrumental)', artistName: '≒DRIFT', duration: 240 });
  const other = record({ trackName: '別の歌', artistName: '≒DRIFT', duration: 240 });
  const result = lyrics.matchLRCLIB([karaoke, other, live, cover, words, spelled, joint, reading], song);
  assert.equal(result.best, joint);
  assert.deepEqual(result.matches, [joint, spelled, reading]);
  // Same title only without its note: offered, never taken as the song.
  assert.deepEqual(result.near, [cover, words]);
  // A title that asks for the instrumental may match one.
  assert.equal(lyrics.matchLRCLIB([karaoke], { ...song, title: '紙灯籠 (Instrumental)' }).best, karaoke);
  // Without a duration the length is not compared.
  const plainLive = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 300 });
  assert.deepEqual(lyrics.matchLRCLIB([plainLive, other], { title: '紙灯籠', artist: '≒DRIFT' }).matches, [plainLive]);
  // Different parts of a title are different songs; words merely containing "ver" or "live" are not notes.
  const part = { title: 'Lantern (Part 2)', artist: 'Fixture Unit', duration: 200 };
  assert.deepEqual(lyrics.matchLRCLIB([record({ trackName: 'Lantern (Part 1)' })], part).matches, []);
  assert.deepEqual(lyrics.lrclibTitleVariants('Lantern - Forever'), ['Lantern - Forever']);
  assert.deepEqual(lyrics.lrclibTitleVariants('Lantern - Delivery'), ['Lantern - Delivery']);
  // The user's artist is not split: "A & B" is not "A", "B feat. A" is not "A"; a record credited to several artists is.
  const lantern = fields => record({ trackName: 'Lantern', duration: 200, ...fields });
  for (const artist of ['Fixture & Unit', 'Unit feat. Fixture', 'Fixture and the Band', 'Fixture x Unit']) {
    assert.deepEqual(lyrics.matchLRCLIB([lantern({ artistName: 'Fixture' })], { title: 'Lantern', artist, duration: 200 }).matches, [], artist);
  }
  assert.equal(lyrics.matchLRCLIB([lantern({ artistName: 'Other & Fixture' })], { title: 'Lantern', artist: 'Fixture', duration: 200 }).best.artistName, 'Other & Fixture');
  for (const odd of [null, 'x', {}]) assert.deepEqual(lyrics.matchLRCLIB(odd, song), { best: null, matches: [], near: [] });
  assert.deepEqual(lyrics.matchLRCLIB([spelled], { ...song, title: ' ' }), { best: null, matches: [], near: [] });
});

test('lrclibQueries: exact lookup, search with artist, title spellings, spelled-out artist', () => {
  const urls = lyrics.lrclibQueries({ title: '紙灯籠！ (Short ver.)', artist: '≒DRIFT', duration: 240.4 }).map(step => `${step.kind} ${decodeURIComponent(step.url)}`);
  assert.deepEqual(urls, [
    'get https://lrclib.net/api/get?track_name=紙灯籠！ (Short ver.)&artist_name=≒DRIFT&duration=240',
    'search https://lrclib.net/api/search?track_name=紙灯籠！ (Short ver.)&artist_name=≒DRIFT',
    'search https://lrclib.net/api/search?track_name=紙灯籠！ (Short ver.)',
    'get https://lrclib.net/api/get?track_name=紙灯籠!&artist_name=Nearly Equal DRIFT&duration=240',
    'search https://lrclib.net/api/search?track_name=紙灯籠!',
  ]);
  // Without a duration: searches only. Without a title: nothing.
  assert.deepEqual(lyrics.lrclibQueries({ title: '紙灯籠', artist: 'Fixture Unit' }).map(step => step.kind), ['search', 'search']);
  assert.deepEqual(lyrics.lrclibQueries({ title: '', artist: 'x', duration: 200 }), []);
  // Only the title, artist and duration are sent; LRCLIB folds width, so the NFKC spelling is not searched twice.
  for (const step of lyrics.lrclibQueries({ title: 'ＡＢＣ', artist: 'x', duration: 200 })) {
    assert.match(step.url, /^https:\/\/lrclib\.net\/api\/(get|search)\?track_name=[^&]+(&artist_name=[^&]+)?(&duration=\d+)?$/);
  }
  assert.equal(lyrics.lrclibQueries({ title: 'ＡＢＣ', artist: 'x', duration: 200 }).length, 3);
});

test('retryAfter reads seconds or an HTTP date', () => {
  assert.equal(lyrics.retryAfter('3'), 3);
  assert.equal(lyrics.retryAfter(' 1.5 '), 1.5);
  assert.equal(lyrics.retryAfter('Wed, 02 Dec 2026 00:00:10 GMT', Date.parse('Wed, 02 Dec 2026 00:00:00 GMT')), 10);
  assert.equal(lyrics.retryAfter('Wed, 02 Dec 2026 00:00:00 GMT', Date.parse('Wed, 02 Dec 2026 00:01:00 GMT')), 0);
  for (const odd of [null, '', 'soon', 5]) assert.equal(lyrics.retryAfter(odd), null);
});

/** A fake LRCLIB: `routes` maps an address prefix to replies (functions or values), used in order. */
function fakeLRCLIB(routes) {
  const calls = [], sleeps = [];
  const fetch = async (url, init) => {
    calls.push({ url: decodeURIComponent(url), init });
    const key = Object.keys(routes).find(prefix => decodeURIComponent(url).startsWith(prefix));
    const queue = key ? routes[key] : [];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    const reply = typeof next === 'function' ? next(init) : next;
    if (reply instanceof Error) throw reply;
    const { status = 200, body = [], headers = {} } = reply || { status: 404, body: { name: 'TrackNotFound' } };
    return { ok: status >= 200 && status < 300, status, headers: { get: name => headers[name] ?? null }, json: async () => body };
  };
  const sleep = async ms => { sleeps.push(ms); };
  return { calls, sleeps, io: { fetch, sleep, random: () => 0.5 } };
}
const GET = 'https://lrclib.net/api/get?';
const SEARCH = 'https://lrclib.net/api/search?';

test('lookupLRCLIB stops at the first synced match and sends the client header', async () => {
  const hit = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 240 });
  const lrclib = fakeLRCLIB({ [GET]: [{ body: hit }] });
  const result = await lyrics.lookupLRCLIB(song, { ...lrclib.io, options: { credentials: 'omit' } });
  assert.deepEqual(result, { outcome: 'found', record: hit, candidates: [], requests: 1 });
  assert.equal(lrclib.calls.length, 1);
  assert.deepEqual(lrclib.calls[0].init.headers, { 'Lrclib-Client': 'CheerBook-editor/1' });
  assert.equal(lrclib.calls[0].init.credentials, 'omit');
  assert.deepEqual(lrclib.sleeps, []);
});

test('lookupLRCLIB tries the spellings in order, pausing between requests', async () => {
  const spelled = record({ trackName: '紙灯籠', artistName: 'Nearly Equal DRIFT', duration: 241 });
  const lrclib = fakeLRCLIB({
    [GET]: [{ status: 404, body: {} }],
    [`${SEARCH}track_name=紙灯籠&artist_name`]: [{ body: [] }],
    [`${SEARCH}track_name=紙灯籠`]: [{ body: [record({ artistName: 'Other' }), spelled] }],
  });
  const result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'found');
  assert.equal(result.record, spelled);
  assert.deepEqual(lrclib.calls.map(c => c.url.split('?')[0].split('/').pop()), ['get', 'search', 'search']);
  assert.deepEqual(lrclib.sleeps, [lyrics.LRCLIB_PAUSE, lyrics.LRCLIB_PAUSE]);
});

test('lookupLRCLIB keeps a plain match but goes on for a synced one', async () => {
  const plain = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 240, syncedLyrics: null });
  const lrclib = fakeLRCLIB({ [GET]: [{ body: plain }], [SEARCH]: [{ body: [] }] });
  const result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'found');
  assert.equal(result.record, plain);
  assert.equal(result.requests, 4);
});

test('lookupLRCLIB offers same-title records when no artist spelling matches', async () => {
  const cover = record({ trackName: '紙灯籠', artistName: 'ニアリーイコールドリフト', duration: 240 });
  const lrclib = fakeLRCLIB({ [GET]: [{ status: 404, body: {} }], [SEARCH]: [{ body: [cover] }] });
  const result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'candidates');
  assert.deepEqual(result.candidates.map(c => c.record), [cover]);
  assert.equal(result.record, null);
});

test('lookupLRCLIB lists a record once when several requests return it (by its LRCLIB id, else the object itself)', async () => {
  // Each reply is parsed anew, so the same LRCLIB record arrives as a new object from every search.
  const cover = () => record({ id: 7, trackName: '紙灯籠', artistName: 'ニアリーイコールドリフト', duration: 240 });
  const other = () => record({ id: 8, trackName: '紙灯籠', artistName: 'Other Unit', duration: 241 });
  let lrclib = fakeLRCLIB({ [GET]: [{ status: 404, body: {} }], [SEARCH]: [() => ({ body: [cover(), other()] })] });
  let result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.ok(lrclib.calls.filter(c => c.url.startsWith(SEARCH)).length >= 2, 'more than one search answered');
  assert.equal(result.outcome, 'candidates');
  assert.deepEqual(result.candidates.map(c => c.record.id), [7, 8]);
  // Without a duration too: the same song's records, the old search and other artists share one list.
  lrclib = fakeLRCLIB({ [SEARCH]: [() => ({ body: [cover(), other()] })] });
  result = await lyrics.lookupLRCLIB({ title: '紙灯籠', artist: '≒DRIFT' }, lrclib.io);
  assert.deepEqual(result.candidates.map(c => c.record.id), [7, 8]);
  // Records without an id are told apart by the object: two equal ones from one reply both stay.
  const bare = record({ trackName: '紙灯籠', artistName: 'Other Unit', duration: 241 });
  lrclib = fakeLRCLIB({ [GET]: [{ status: 404, body: {} }], [SEARCH]: [{ body: [bare, { ...bare }] }] });
  result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.candidates.length, 2);
});

test('lookupLRCLIB without a duration lists the same song first, then the old search, then other artists', async () => {
  const noLength = { title: '紙灯籠', artist: '≒DRIFT' };
  const loose = record({ trackName: 'Another Song', artistName: '≒DRIFT' });
  const same = record({ trackName: '紙灯籠', artistName: 'nearly-equal-drift', duration: 250 });
  const other = record({ trackName: '紙灯籠', artistName: 'Other Unit', duration: 210 });
  const lrclib = fakeLRCLIB({ [`${SEARCH}track_name=紙灯籠&artist_name`]: [{ body: [loose] }], [SEARCH]: [{ body: [other, same] }] });
  const result = await lyrics.lookupLRCLIB(noLength, lrclib.io);
  assert.equal(result.outcome, 'candidates');
  assert.deepEqual(result.candidates.map(c => c.record), [same, loose, other]);
  assert.ok(lrclib.calls.every(c => !c.url.startsWith(GET)));
});

test('lookupLRCLIB stops at the request cap', async () => {
  const lrclib = fakeLRCLIB({ [GET]: [{ status: 404, body: {} }], [SEARCH]: [{ body: [] }] });
  const result = await lyrics.lookupLRCLIB({ title: '紙灯籠 (Short ver.)', artist: '≒DRIFT (ニアリー)', duration: 240 }, { ...lrclib.io, maxRequests: 3 });
  assert.equal(result.outcome, 'none');
  assert.equal(result.requests, 3);
  assert.equal(lrclib.calls.length, 3);
  // The default cap holds for the longest plan.
  const steps = lyrics.lrclibQueries({ title: '「紙灯籠！」 (Short ver.)', artist: '＝DRIFT (イコール)', duration: 240 });
  assert.ok(steps.length <= lyrics.LRCLIB_MAX_REQUESTS, `${steps.length} steps`);
});

test('lookupLRCLIB waits out a 429 once, with jitter, and gives up on a long wait or a second refusal', async () => {
  const hit = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 240 });
  const limited = { status: 429, headers: { 'Retry-After': '2' }, body: { name: 'RateLimitExceeded' } };
  let lrclib = fakeLRCLIB({ [GET]: [limited, { body: hit }] });
  let result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'found');
  assert.equal(result.requests, 2);
  assert.deepEqual(lrclib.sleeps, [2300]);

  lrclib = fakeLRCLIB({ [GET]: [limited, limited] });
  result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'busy');
  assert.equal(lrclib.calls.length, 2);

  lrclib = fakeLRCLIB({ [GET]: [{ status: 429, headers: { 'Retry-After': '60' } }] });
  result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'busy');
  assert.equal(lrclib.calls.length, 1);
  assert.deepEqual(lrclib.sleeps, []);

  // A 503 without Retry-After waits a second.
  lrclib = fakeLRCLIB({ [GET]: [{ status: 503 }, { body: hit }] });
  result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'found');
  assert.deepEqual(lrclib.sleeps, [1150]);
});

test('lookupLRCLIB: a rejected exact reply, a plain-only gap rule, Retry-After 0, abort while waiting', async () => {
  // /api/get answering with another song is not taken.
  const wrong = record({ trackName: '別の歌', artistName: '≒DRIFT', duration: 240 });
  let lrclib = fakeLRCLIB({ [GET]: [{ body: wrong }], [SEARCH]: [{ body: [] }] });
  assert.equal((await lyrics.lookupLRCLIB(song, lrclib.io)).outcome, 'none');
  // Among plain matches the closer length wins, whatever order they came in.
  const far = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 242.5, syncedLyrics: null });
  const close = record({ trackName: '紙灯籠', artistName: 'Nearly Equal DRIFT', duration: 240.2, syncedLyrics: null });
  lrclib = fakeLRCLIB({ [GET]: [{ body: far }], [SEARCH]: [{ body: [close] }] });
  assert.equal((await lyrics.lookupLRCLIB(song, lrclib.io)).record, close);
  // Retry-After: 0 still waits the usual pause.
  const hit = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 240 });
  lrclib = fakeLRCLIB({ [GET]: [{ status: 429, headers: { 'Retry-After': '0' } }, { body: hit }] });
  assert.equal((await lyrics.lookupLRCLIB(song, lrclib.io)).outcome, 'found');
  assert.deepEqual(lrclib.sleeps, [Math.ceil(lyrics.LRCLIB_PAUSE * 1.15)]);
  // Aborted during the pause between requests: nothing more is sent.
  const controller = new AbortController();
  lrclib = fakeLRCLIB({ [GET]: [{ status: 404, body: {} }], [SEARCH]: [{ body: [] }] });
  const result = await lyrics.lookupLRCLIB(song, { ...lrclib.io, signal: controller.signal, sleep: async () => { controller.abort(); } });
  assert.equal(result.outcome, 'aborted');
  assert.equal(lrclib.calls.length, 1);
  // A plain-less match without the instrumental mark, then a failed network: not called instrumental.
  const empty = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 240, plainLyrics: null, syncedLyrics: null });
  lrclib = fakeLRCLIB({ [GET]: [{ body: empty }], [SEARCH]: [new TypeError('x')] });
  assert.equal((await lyrics.lookupLRCLIB(song, lrclib.io)).outcome, 'offline');
});

test('lookupLRCLIB without a duration keeps this song first even when only its plain lyrics exist', async () => {
  const plain = record({ trackName: '紙灯籠', artistName: '≒DRIFT', syncedLyrics: null });
  const other = record({ trackName: '紙灯籠', artistName: 'Other Unit' });
  const lrclib = fakeLRCLIB({ [`${SEARCH}track_name=紙灯籠&artist_name`]: [{ body: [] }], [SEARCH]: [{ body: [other, plain] }] });
  const result = await lyrics.lookupLRCLIB({ title: '紙灯籠', artist: '≒DRIFT' }, lrclib.io);
  assert.deepEqual(result.candidates.map(c => c.record), [plain, other]);
});

test('lookupLRCLIB stops when aborted and reports a failed network', async () => {
  const controller = new AbortController();
  let lrclib = fakeLRCLIB({ [GET]: [() => { controller.abort(); return { status: 404, body: {} }; }], [SEARCH]: [{ body: [] }] });
  let result = await lyrics.lookupLRCLIB(song, { ...lrclib.io, signal: controller.signal });
  assert.equal(result.outcome, 'aborted');
  assert.equal(lrclib.calls.length, 1);
  assert.equal(lrclib.calls[0].init.signal, controller.signal);

  lrclib = fakeLRCLIB({ [GET]: [new TypeError('Failed to fetch')] });
  result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'offline');
  assert.equal(lrclib.calls.length, 1);

  // What was found before the network failed is kept.
  const cover = record({ trackName: '紙灯籠', artistName: 'Other Unit', duration: 240 });
  lrclib = fakeLRCLIB({ [GET]: [{ status: 404, body: {} }], [`${SEARCH}track_name=紙灯籠&artist_name`]: [{ body: [cover] }], [SEARCH]: [new TypeError('x')] });
  result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'candidates');

  // An instrumental mark with nothing better.
  const quiet = record({ trackName: '紙灯籠', artistName: '≒DRIFT', duration: 240, instrumental: true, plainLyrics: null, syncedLyrics: null });
  lrclib = fakeLRCLIB({ [GET]: [{ body: quiet }], [SEARCH]: [{ body: [] }] });
  result = await lyrics.lookupLRCLIB(song, lrclib.io);
  assert.equal(result.outcome, 'instrumental');
  assert.equal(result.record, quiet);
});

test('overlappingLines names every lyric line a text repeats', () => {
  const lines = ['青い海を渡る合成', '星空ミライショウ!', '白い雲が流れる合成', 'ミライショウ!'];
  assert.deepEqual(lyrics.overlappingLines('ミライショウ！', lines), [1, 3]);
  assert.deepEqual(lyrics.overlappingLines('オー！ハイ！', lines), []);
  assert.deepEqual(lyrics.overlappingLines('备注里抄了白い雲が流れ', lines, { literal: false }), [2]);
  assert.deepEqual(lyrics.overlappingLines(undefined, lines), []);
  assert.deepEqual(lyrics.overlappingLines('ミライショウ！', [{ text: '星空ミライショウ!' }]), [0]);
});

test('lyrics are kept per song: matched by artist and title, newest first, at most 20', () => {
  const key = lyrics.songLyricsKey({ title: '合成 の 歌', artist: 'Test Group' });
  assert.equal(key, lyrics.songLyricsKey({ title: '合成の歌', artist: 'test group' }));
  assert.notEqual(key, lyrics.songLyricsKey({ title: '別の歌', artist: 'Test Group' }));
  assert.equal(lyrics.songLyricsKey({ title: '合成の歌', artist: '' }), null);
  assert.equal(lyrics.songLyricsKey(null), null);
  let store = lyrics.rememberSongLyrics(null, key, '[00:01.00]合成一行', 1);
  assert.equal(lyrics.songLyrics(store, key), '[00:01.00]合成一行');
  assert.equal(lyrics.songLyrics(store, 'other'), '');
  // Clearing the lyrics forgets them for that song.
  assert.equal(lyrics.songLyrics(lyrics.rememberSongLyrics(store, key, '  ', 2), key), '');
  // No key: nothing is written.
  assert.deepEqual(lyrics.rememberSongLyrics(store, null, 'x', 3), store);
  for (let i = 0; i < 25; i++) store = lyrics.rememberSongLyrics(store, 'song' + i, 'text' + i, 10 + i);
  assert.equal(Object.keys(store).length, lyrics.SONG_LYRICS_KEEP);
  assert.equal(lyrics.songLyrics(store, key), '');
  assert.equal(lyrics.songLyrics(store, 'song24'), 'text24');
  // What is not a record is dropped.
  assert.equal(lyrics.songLyrics({ a: { text: 5, at: 1 }, b: 'x', c: { text: 'ok', at: 1 } }, 'c'), 'ok');
  assert.equal(lyrics.songLyrics({ a: { text: 5, at: 1 } }, 'a'), '');
  assert.equal(lyrics.songLyrics([], 'a'), '');
});

test('lyrics restored from a draft are the chart’s when the draft says so, or the LRC’s tags name its song', () => {
  const song = { title: '合成の歌', artist: 'Test Group' };
  assert.equal(lyrics.restoredLyricsOwned({ lyricsOwned: true }, null, song), true);
  assert.equal(lyrics.restoredLyricsOwned({ lyricsOwned: false }, { ti: '合成の歌', ar: 'Test Group' }, song), false);
  // Older drafts: only tags that name this song count.
  assert.equal(lyrics.restoredLyricsOwned({}, { ti: '合成 の 歌', ar: 'test group' }, song), true);
  assert.equal(lyrics.restoredLyricsOwned({}, { ti: '別の歌', ar: 'Test Group' }, song), false);
  assert.equal(lyrics.restoredLyricsOwned({}, {}, song), false);
  assert.equal(lyrics.restoredLyricsOwned({}, undefined, song), false);
});
