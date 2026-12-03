'use strict';
// lib/calltable.js: reading "lyrics + bracketed call" tables and turning them into draft events.
// Every table here is made up for the test (invented lines, no real song); members and lyrics
// are synthetic too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const calltable = require('../lib/calltable');
const { validateChart } = require('../lib/editor');
const library = require('../spec/mix-library.json');

const MEMBERS = [{ id: 'm1', name: 'ソラ', color: '#E4007F' }, { id: 'm2', name: 'ウミ', color: '#00A0E9' }];
const parse = (text, options = {}) => calltable.parse(text, { library, members: MEMBERS, ...options });
const codes = result => result.issues.map(issue => issue.code);
const cueOf = (text, options) => parse(text, options).rows[0].cues[0];

test('cues are split from the lyric with where they sit on the line', () => {
  const { rows, issues } = parse('（せーの）あかい[ハイ！]そら（オイ！）');
  assert.deepEqual(issues, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lyric, 'あかいそら');
  assert.deepEqual(rows[0].cues.map(cue => [cue.raw, cue.place, cue.at, cue.kind, cue.text]), [
    ['せーの', 'before', 0, 'call', 'せーの'],
    ['ハイ！', 'within', 3, 'call', 'ハイ！'],
    ['オイ！', 'after', 5, 'call', 'オイ！'],
  ]);
});

test('all bracket styles are read, and white space around cues is tidied', () => {
  const { rows } = parse('  みどり (ハイ！)  の 〔フッフー！〕かぜ ♪ ');
  assert.equal(rows[0].lyric, 'みどり の かぜ');
  assert.deepEqual(rows[0].cues.map(cue => [cue.text, cue.at]), [['ハイ！', 4], ['フッフー！', 6]]);
});

test('a repeat count after the bracket stays with the cue', () => {
  assert.equal(cueOf('きいろ（ハイ！）×4').text, 'ハイ！×4');
  assert.equal(cueOf('きいろ（ハイ！） x 8').text, 'ハイ！×8');
  assert.equal(parse('きいろ（ハイ！）×4').rows[0].lyric, 'きいろ');
});

test('MIX names and texts from the library become library MIX', () => {
  const japanese = cueOf('（ジャパニーズMIX）');
  assert.equal(japanese.kind, 'mix');
  assert.equal(japanese.mixRef, 'tradition:japanese');
  assert.equal(japanese.text, library.entries.find(entry => entry.id === 'japanese').text);
  assert.deepEqual(japanese.readings.kana.length, 9);
  // Same words with other punctuation and spacing still match the library text.
  const byText = cueOf('（タイガー! ファイヤー! サイバー! ファイバー! ダイバー! バイバー! ジャージャー!）');
  assert.equal(byText.mixRef, 'tradition:standard-double');
  // A line that is only a MIX name, without brackets.
  const bare = parse('【間奏】\nジャパニーズMIX').rows[0];
  assert.equal(bare.lyric, '');
  assert.equal(bare.section, '間奏');
  assert.deepEqual([bare.cues[0].place, bare.cues[0].mixRef], ['alone', 'tradition:japanese']);
  assert.equal(cueOf('PPPH').mixRef, undefined);
  assert.equal(cueOf('PPPH').text, library.entries.find(entry => entry.id === 'ppph').text);
});

test('a bare "MIX" is read as the standard MIX and flagged', () => {
  const result = parse('（MIX）');
  assert.equal(result.rows[0].cues[0].mixRef, 'tradition:standard');
  assert.deepEqual(result.issues, [{ line: 1, code: 'standardMix', cue: 0 }]);
  // Without the library it stays the word itself.
  const plain = calltable.parse('（MIX）');
  assert.deepEqual([plain.rows[0].cues[0].kind, plain.rows[0].cues[0].text], ['mix', 'MIX']);
});

test('an unknown MIX keeps its text and is flagged', () => {
  const result = parse('（ごうせいMIX）');
  assert.deepEqual([result.rows[0].cues[0].kind, result.rows[0].cues[0].text], ['mix', 'ごうせいMIX']);
  assert.deepEqual(codes(result), ['unknownMix']);
  // A lyric line that merely ends in "mix" is still a lyric.
  assert.equal(parse('we dance to the mix').rows[0].lyric, 'we dance to the mix');
});

test('sing-along markers become echo calls', () => {
  const cue = cueOf('あかいそら（一緒に）');
  assert.deepEqual([cue.kind, cue.echo, cue.text], ['call', true, undefined]);
  assert.equal(cueOf('あかいそら［跟唱］').echo, true);
  const alone = parse('（一緒に）');
  assert.deepEqual(codes(alone), ['echoWithoutLyric', 'noCues']);
});

test('actions become notes; names become member calls; placeholders are flagged', () => {
  const note = parse('あかい（ジャンプ）そら');
  assert.deepEqual([note.rows[0].cues[0].kind, note.rows[0].cues[0].text], ['note', 'ジャンプ']);
  assert.deepEqual(codes(note), ['note']);
  const member = cueOf('あかいそら（ソラちゃーん！）');
  assert.deepEqual([member.kind, member.members, member.text], ['call', ['m1'], 'ソラちゃーん！']);
  const placeholder = parse('あかいそら（○○ー！）');
  assert.deepEqual(codes(placeholder), ['namePlaceholder']);
  // A library chant with a name slot needs a member before it can be shared.
  const gachikoi = parse('（ガチ恋口上）');
  assert.match(gachikoi.rows[0].cues[0].text, /\{name\}/);
  assert.deepEqual(codes(gachikoi), ['needsMember']);
});

test('literal braces never read as name slots', () => {
  assert.equal(cueOf('あかい（{ハイ}）').text, '{{ハイ}}');
});

test('nested brackets stay inside the cue', () => {
  const cue = cueOf('（（よっしゃー！いくぞー！）タイガー！ファイヤー！サイバー！ファイバー！ダイバー！バイバー！ジャージャー！）');
  assert.equal(cue.mixRef, 'tradition:standard-yossha');
});

test('section labels, comments, timestamps and singer prefixes', () => {
  const text = [
    '【イントロ】',
    '［MIX］',
    '[00:12.50] あかいそら（ハイ！）',
    '［サビ］',
    '1:05.2 あおいうみ',
    'ソラ・ウミ：みどりのかぜ',
    '全員：しろいくも',
    'だれか：きいろ',
    '※2番も同じ',
  ].join('\n');
  const { rows } = parse(text);
  assert.deepEqual(rows.map(row => row.line), [2, 3, 5, 6, 7, 8, 9]);
  assert.deepEqual([rows[0].section, rows[0].cues[0].kind], ['イントロ', 'mix']);
  assert.deepEqual([rows[1].time, rows[1].lyric], [12.5, 'あかいそら']);
  assert.deepEqual([rows[2].section, rows[2].time, rows[2].lyric], ['サビ', 65.2, 'あおいうみ']);
  assert.deepEqual([rows[3].singers, rows[3].lyric], [['m1', 'm2'], 'みどりのかぜ']);
  assert.deepEqual(rows[4].singers, ['m1', 'm2']);
  assert.deepEqual([rows[5].singers, rows[5].lyric], [undefined, 'だれか：きいろ']);
  assert.equal(rows[6].comment, '2番も同じ');
  // Without members a colon is just part of the lyric.
  assert.equal(calltable.parse('ソラ：みどり').rows[0].lyric, 'ソラ：みどり');
});

test('broken tables are reported per line', () => {
  const result = parse(['あかい（ハイ！そら', 'あおい）うみ', 'みどり（ ）かぜ', '（' + 'オイ！'.repeat(25) + '）'].join('\r\n'));
  assert.deepEqual(result.issues, [
    { line: 1, code: 'unclosedBracket' },
    { line: 2, code: 'unmatchedClose' },
    { line: 3, code: 'emptyCue' },
    { line: 4, code: 'tooLong', cue: 0, limit: 60 },
  ]);
  assert.equal(result.rows[0].lyric, 'あかい（ハイ！そら');
  assert.deepEqual(codes(calltable.parse('')), ['noCues']);
  assert.deepEqual(codes(calltable.parse(null)), ['empty']);
  assert.deepEqual(codes(calltable.parse('\uFEFFただのうた\nもういちど')), ['noCues']);
});

// MARK: Draft events

const lyrics = {
  lines: [
    { start: 10, text: 'あかいそら' },
    { start: 14, text: 'あおいうみ' },
    { start: 18, text: 'みどりのかぜ', end: 21, words: [
      { start: 18, end: 19, text: 'みどりの' }, { start: 19.5, end: 21, text: 'かぜ' },
    ] },
    { start: 30, text: 'あかいそら' },
    { start: 34, text: 'しろいくも' },
  ],
};

const TABLE = [
  '【イントロ】MIX',
  'アカイソラ（ハイ！）',                 // matches line 0 only loosely (katakana) → not found
  'あかいそら（ハイ！）',
  '（せーの）あおいうみ',
  'みどりの（ジャンプ）かぜ（一緒に）',
  'ソラ：みどりのかぜ',                    // the same line again: its repeat is not in the lyrics
  'ジャパニーズMIX',
  'あかいそら（オイ！）',                 // the repeated line finds its own repeat (30 s)
  'ないしょのうた（ハイ！）',             // not in the lyrics
].join('\n');

function placedAt(result) {
  return result.items.map(item => [item.row, item.cue, item.event.kind, item.event.start, item.event.end]);
}

test('draft events are placed from timed lyrics', () => {
  const table = parse(TABLE);
  const result = calltable.draft(table, { lyrics });
  assert.deepEqual(placedAt(result), [
    [0, 0, 'mix', 6, 10],            // intro MIX ends as the first matched line starts
    [1, 0, 'call', null, null],
    [2, 0, 'call', 13, 14],          // after a line whose end is a guess: ends with it
    [3, 0, 'call', 13, 14],          // before: ends as the line starts
    [4, 0, 'note', 19, 20],          // inside: where the timed word before it ends
    [4, 1, 'call', 18, 20.75],       // echo spans the line (its end as lib/suggest.js reads word timing)
    [5, -1, 'part', null, null],
    [6, 0, 'mix', 26, 30],           // a line of its own: ends as the next matched line starts
    [7, 0, 'call', 33, 34],
    [8, 0, 'call', null, null],
  ]);
  assert.deepEqual(result.issues, [
    { line: 2, code: 'lyricNotFound' },
    { line: 6, code: 'lyricNotFound' },
    { line: 9, code: 'lyricNotFound' },
    { line: 0, code: 'timeUnknown', count: 3 },
  ]);
});

test('a guessed line end does not push an interlude MIX onto the next line', () => {
  const plain = { lines: [{ start: 22, text: 'しろいくも' }, { start: 30, text: 'あかいそら' }] };
  const result = calltable.draft(parse('しろいくも\nジャパニーズMIX\nあかいそら'), { lyrics: plain });
  assert.deepEqual(placedAt(result), [[1, 0, 'mix', 26, 30]]);
});

test('a lyric line with nothing to place is not reported as missing', () => {
  const result = calltable.draft(parse('ないしょのうた\nあかいそら（ハイ！）'), { lyrics });
  assert.deepEqual(result.issues, []);
});

test('cues before a far-off placed row follow the previous line instead', () => {
  const result = calltable.draft(parse('あかいそら\nジャパニーズMIX\n[09:00.00] （オイ！）'), { lyrics: { lines: [{ start: 10, end: 13, text: 'あかいそら' }] } });
  assert.deepEqual(placedAt(result), [[1, 0, 'mix', 13, 17], [2, 0, 'call', 540, 541]]);
});

test('without lyrics only timestamped rows are placed', () => {
  const table = parse('[00:05.00] （MIX）\n[00:20.00] あかいそら（ハイ！）\n（せーの）あおいうみ\nみどり（ハイ！）');
  const result = calltable.draft(table);
  assert.deepEqual(placedAt(result), [
    [0, 0, 'mix', 5, 9],
    [1, 0, 'call', null, null],      // "after" needs the line's end
    [2, 0, 'call', null, null],
    [3, 0, 'call', null, null],
  ]);
  assert.deepEqual(result.issues, [{ line: 0, code: 'timeUnknown', count: 3 }]);
  const before = calltable.draft(parse('[00:20.00] （せーの）あかいそら'));
  assert.deepEqual(placedAt(before), [[0, 0, 'call', 19, 20]]);
});

test('lyric offsets, custom lengths and time 0 are respected', () => {
  const shifted = { offset: 2, lines: [{ start: 12, text: 'あかいそら' }, { start: 16, text: 'あおいうみ' }] };
  const result = calltable.draft(parse('（MIX）\n（せーの）あかいそら'), { lyrics: shifted, lengthOf: kind => (kind === 'mix' ? 8 : 0.5) });
  assert.deepEqual(placedAt(result), [[0, 0, 'mix', 2, 10], [1, 0, 'call', 9.5, 10]]);
  const early = calltable.draft(parse('（せーの）あかいそら'), { lyrics: { lines: [{ start: 0.5, text: 'あかいそら' }] } });
  assert.deepEqual(placedAt(early), [[0, 0, 'call', 0, 0.5]]);
  const tooEarly = calltable.draft(parse('（せーの）あかいそら'), { lyrics: { lines: [{ start: 0.01, text: 'あかいそら' }] } });
  assert.deepEqual(placedAt(tooEarly), [[0, 0, 'call', null, null]]);
});

test('fuzzy matching tolerates small differences and keeps order', () => {
  const rows = parse('あかい そら!\nあおいうみよ\nしろいくも').rows;
  assert.deepEqual(calltable.matchLines(rows, lyrics), [0, 1, 4]);
  assert.equal(calltable.similarity('あいう', 'あいう'), 1);
  assert.equal(calltable.similarity('', 'あ'), 0);
});

test('placed draft events are valid cheer events', () => {
  const table = parse(TABLE + '\n（ソラー！）\n（ガチ恋口上）');
  const { items } = calltable.draft(table, { lyrics });
  const events = items.filter(item => item.placed).map(item => item.event);
  assert.ok(events.length >= 8);
  assert.deepEqual(items.filter(item => item.reason).map(item => [item.reason, item.event.start]), [['needsMember', null]]);
  const chart = {
    song: { title: '合成の曲', artist: '合成ユニット', duration: 60 }, offset: 0, members: MEMBERS, events,
    credits: { authors: [], sources: [], permission: 'original' },
  };
  assert.deepEqual(validateChart(chart).errors, []);
});

test('events the reader would refuse stay unplaced with a reason', () => {
  const long = calltable.draft(parse('[00:05.00] （' + 'オイ！'.repeat(25) + '）\n[00:20.00] （ガチ恋口上）'));
  assert.deepEqual(long.items.map(item => [item.reason, item.placed]), [['tooLong', false], ['needsMember', false]]);
  assert.deepEqual(long.issues, [{ line: 1, code: 'tooLong', cue: 0 }, { line: 2, code: 'needsMember', cue: 0 }]);
});

test('a timestamp moves word-timed positions with the line', () => {
  const result = calltable.draft(parse('[01:40.00] みどりの（ハイ）かぜ'), { lyrics });
  const { start } = result.items[0].event;
  assert.ok(start > 100 && start < 103, String(start));
});

test('cues on a timestamped line follow one another', () => {
  const result = calltable.draft(parse('[00:05.00] （MIX）（ハイ！）\n（オイ！）'), { lengthOf: kind => (kind === 'mix' ? 4 : 1) });
  assert.deepEqual(placedAt(result), [[0, 0, 'mix', 5, 9], [0, 1, 'call', 9, 10], [1, 0, 'call', 10, 11]]);
});

test('a table that leaves out a verse still finds the later lines', () => {
  // Twenty lines with no characters in common (two kana each, repeated).
  const kana = [...'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらり'];
  const text = i => (kana[2 * i] + kana[2 * i + 1]).repeat(3);
  const many = { lines: Array.from({ length: 20 }, (_, i) => ({ start: i * 4, text: text(i) })) };
  const rows = parse([text(0), text(16), text(17)].join('\n')).rows;
  assert.deepEqual(calltable.matchLines(rows, many), [0, 16, 17]);
});

test('labels that name a cue are cues, not sections', () => {
  for (const text of ['[間奏MIX]', '［サビで跳］', '[イントロMIX]']) {
    const { rows } = parse(text);
    assert.equal(rows.length, 1, text);
    assert.equal(rows[0].cues.length, 1, text);
  }
  assert.equal(parse('［サビ2］\nあかい').rows[0].section, 'サビ2');
});

test('a repeat count does not change what the cue is', () => {
  const mix = cueOf('（MIX）×2');
  assert.deepEqual([mix.mixRef, mix.repeat], ['tradition:standard', 2]);
  const echo = cueOf('あかい（一緒に）×2');
  assert.deepEqual([echo.echo, echo.text, echo.repeat], [true, undefined, 2]);
  const many = parse('あかい（ハイ）×12345');
  assert.deepEqual([many.rows[0].cues[0].text, many.rows[0].lyric], ['ハイ', 'あかい×12345']);
});

test('odd input does not crash and member names keep their own endings', () => {
  assert.doesNotThrow(() => calltable.parse('あ（ハイ）', null));
  assert.doesNotThrow(() => calltable.draft(calltable.parse('あ（ハイ）'), null));
  assert.doesNotThrow(() => calltable.parse('（ハイ）', { entries: [{ kind: 'mix', text: 'ハイ！', name: 7, id: null }] }));
  assert.deepEqual(codes(calltable.parse('x'.repeat(200001))), ['tooLarge']);
  const marie = calltable.parse('あかい（マリー！）', { members: [{ id: 'm3', name: 'マリー' }] });
  assert.deepEqual(marie.rows[0].cues[0].members, ['m3']);
  assert.equal(cueOf('あかい（👏🏻👏🏻）').kind, 'note');
  assert.equal(cueOf('あかい（❤\uFE0F）').kind, 'note');
  assert.equal(parse('Remix').rows[0].lyric, 'Remix');
  const bad = parse('[00:75] あかい（ハイ）');
  assert.deepEqual([bad.rows[0].time, bad.rows[0].lyric, codes(bad)], [undefined, 'あかい', ['badTime']]);
  // A cut-off fraction is still a timestamp, just a wrong one: not a cue.
  const cut = parse('[00:12.]（嗨）');
  assert.deepEqual([cut.rows[0].time, cut.rows[0].cues.map(cue => cue.text), codes(cut)], [undefined, ['嗨'], ['badTime']]);
});

test('arrange gives unplaced events provisional times in table order', () => {
  const table = parse(TABLE);
  const arranged = calltable.arrange(calltable.draft(table, { lyrics }).items);
  assert.deepEqual(arranged.map(item => [item.row, item.cue, item.event.start, item.event.end, Boolean(item.arranged)]), [
    [0, 0, 6, 10, false],
    [1, 0, 10, 11, true],            // between the intro MIX (ends 10) and the next placed call (13)
    [2, 0, 13, 14, false],
    [3, 0, 13, 14, false],
    [4, 0, 19, 20, false],
    [4, 1, 18, 20.75, false],
    [5, -1, 20.75, 22.75, true],     // after the echo, before the MIX at 26: a part's default 2 s
    [6, 0, 26, 30, false],
    [7, 0, 33, 34, false],
    [8, 0, 34, 35, true],            // after the last placed one
  ]);
  // Nothing placed: one after another from 0. A short gap is shared evenly.
  const loose = calltable.arrange(calltable.draft(parse('（MIX）\nあかい（ハイ）')).items);
  assert.deepEqual(loose.map(item => [item.event.start, item.event.end]), [[0, 4], [4, 5]]);
  const squeezed = calltable.arrange([
    { placed: true, event: { kind: 'call', text: 'ア', start: 1, end: 2 } },
    { placed: false, event: { kind: 'call', text: 'イ', start: null, end: null } },
    { placed: false, event: { kind: 'call', text: 'ウ', start: null, end: null } },
    { placed: true, event: { kind: 'call', text: 'エ', start: 3, end: 4 } },
  ]);
  assert.deepEqual(squeezed.map(item => [item.event.start, item.event.end]), [[1, 2], [2, 2.5], [2.5, 3], [3, 4]]);
  // At the song's end the arranged events share what is left; items left out for a reason stay out.
  const end = calltable.arrange([
    { placed: true, event: { kind: 'call', text: 'ア', start: 58, end: 59.5 } },
    { placed: false, event: { kind: 'mix', text: 'イ', start: null, end: null } },
    { placed: false, event: { kind: 'call', text: 'エ', start: null, end: null } },
    { placed: false, reason: 'tooLong', event: { kind: 'call', text: 'ウ', start: null, end: null } },
  ], { duration: 60 });
  assert.deepEqual(end.map(item => [item.event.start, item.event.end, item.placed, item.reason]),
    [[58, 59.5, true, undefined], [59.5, 59.75, true, undefined], [59.75, 60, true, undefined], [null, null, false, 'tooLong']]);
  assert.equal(calltable.events(calltable.finalize(end)).length, 3);
  // A 1 s song: three lone calls share it; with no room even for 0.05 s an event is left out ('noRoom').
  const tiny = calltable.arrange(calltable.draft(parse('（ハイ）\n（オイ）\n（ソレ）')).items, { duration: 1 });
  assert.deepEqual(tiny.map(item => [item.event.start, item.event.end, item.reason]),
    [[0, 0.333, undefined], [0.333, 0.667, undefined], [0.667, 1, undefined]]);
  const full = calltable.arrange([
    { placed: true, event: { kind: 'call', text: 'ア', start: 0, end: 1 } },
    { placed: false, event: { kind: 'call', text: 'イ', start: null, end: null } },
  ], { duration: 1 });
  assert.deepEqual([full[1].reason, full[1].placed], ['noRoom', false]);
  // The next row's known start ends the one before it.
  const next = calltable.arrange(calltable.draft(parse('[00:12]晴空（哈）\n[00:12.50]（嗨）')).items);
  assert.deepEqual(next.map(item => [item.event.start, item.event.end]), [[12, 12.5], [12.5, 13.5]]);
  // A singer's part with no lyrics to time it still starts at its row's time.
  const part = calltable.arrange(calltable.draft(parse('[00:12]ソラ：晴空')).items);
  assert.deepEqual(part.map(item => [item.event.kind, item.event.start, item.event.end]), [['part', 12, 14]]);
  // A row's own start is a lower bound for the events after it, even with no lyrics.
  const bound = calltable.arrange(calltable.draft(parse('[00:12.50]晴空（嗨）\n[00:23.00]海边（哈）')).items);
  assert.deepEqual(bound.map(item => item.event.start), [12.5, 23]);
});

test('imported events from a whole table pass the reader', () => {
  const table = parse(TABLE + '\n（ソラー！）\nうみ（一緒に）');
  const events = calltable.events(calltable.finalize(calltable.arrange(calltable.draft(table, { lyrics }).items, { duration: 60 }), { songDuration: 60 }));
  const chart = {
    song: { title: '合成の曲', artist: '合成ユニット', duration: 60 }, offset: 0, members: MEMBERS, events,
    credits: { authors: [], sources: [], permission: 'original' },
  };
  assert.deepEqual(validateChart(chart).errors, []);
});

test('finalize works out the written times: offset, rounding, the song end, moved events', () => {
  const items = [
    { placed: true, event: { kind: 'call', text: 'ア', start: 1, end: 2 } },
    { placed: true, event: { kind: 'call', text: 'イ', start: 10, end: 11 } },
  ];
  const at = (list, options) => calltable.events(calltable.finalize(list, options)).map(e => [e.start, e.end]);
  assert.deepEqual(at(items, { offset: 2 }), [[3, 4], [12, 13]]);
  assert.deepEqual(at(items, { offset: -1.5 }), [[0, 1], [8.5, 9.5]]); // moved to 0, same length
  // An offset that pushes a start below 0 moves it; the item says so and shows its new playback time.
  const moved = calltable.finalize(items, { offset: -10 });
  assert.deepEqual(moved.map(item => item.shifted), [true, undefined]);
  assert.deepEqual(moved[1].file, { start: 0, end: 1 });
  assert.deepEqual(moved[1].played, { start: 10, end: 11 });
  assert.deepEqual(moved[0].file, { start: 0, end: 1 });
  assert.deepEqual(moved[0].played, { start: 10, end: 11 });
  // The song-end check uses the rounded file times.
  const late = calltable.finalize(calltable.arrange(calltable.draft(parse('[04:00.00] （せーの）あ\n[00:10.00] （ハイ）')).items), { songDuration: 60 });
  assert.deepEqual(late.map(item => [item.reason, item.placed]), [['pastEnd', false], [undefined, true]]);
  const edge = calltable.finalize(calltable.arrange(calltable.draft(parse('[01:04]（嗨）')).items), { offset: 0.0006, songDuration: 60.0006 });
  assert.deepEqual([edge[0].reason, edge[0].placed], ['pastEnd', false]);
  // A repeated MIX becomes one event per repeat; before a lyric, the last one ends where it starts.
  const twice = calltable.finalize(calltable.arrange(calltable.draft(parse('（MIX）×2')).items));
  assert.deepEqual(calltable.events(twice).map(e => [e.kind, e.start, e.end]), [['mix', 0, 4], ['mix', 4, 8]]);
  const lead = calltable.finalize(calltable.arrange(calltable.draft(parse('[00:12]（MIX）×2晴空')).items));
  assert.deepEqual(calltable.events(lead).map(e => [e.kind, e.start, e.end]), [['mix', 4, 8], ['mix', 8, 12]]);
  // Rounding alone is not a move.
  const rounded = calltable.finalize(calltable.arrange(calltable.draft(parse('[00:01]（嗨）')).items), { offset: 0.0005 });
  assert.deepEqual([rounded[0].file.start, rounded[0].shifted], [1.001, undefined]);
});

test('a large table against long lyrics stays quick (anchors, far search budget)', () => {
  // Synthetic kana; a loose bound that only catches quadratic work coming back.
  const kana = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん';
  let seed = 7;
  const word = n => Array.from({ length: n }, () => kana[(seed = (seed * 1103515245 + 12345) % 2147483648) % kana.length]).join('');
  const lyricsLong = { lines: Array.from({ length: 2000 }, (_, i) => ({ start: i * 2, text: word(12) })) };
  const dense = { lines: Array.from({ length: 2000 }, (_, i) => ({ start: i * 2, text: 'あいあいあいあいあい' + (i % 7) })) };
  const started = Date.now();
  // None of these lines is in the lyrics: every one searches far ahead.
  calltable.draft(parse(Array.from({ length: 3900 }, () => word(12) + '（ハイ）').join('\n')), { lyrics: lyricsLong });
  // Lines that share most pairs with every lyric line.
  calltable.draft(parse(Array.from({ length: 3900 }, (_, i) => 'あいあいあいうえ' + (i % 5) + '（ハイ）').join('\n')), { lyrics: dense });
  // No times at all: every row looks for its nearest anchors.
  const loose = calltable.draft(parse(Array.from({ length: 3900 }, () => '（オイ）').join('\n')));
  calltable.finalize(calltable.arrange(loose.items, { duration: 600 }), { songDuration: 600 });
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

test('the module is pure: only lib modules, no DOM, files or Node API', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'calltable.js'), 'utf8');
  assert.deepEqual([...source.matchAll(/require\('([^']+)'\)/g)].map(match => match[1]), ['./cheer', './suggest']);
  assert.doesNotMatch(source, /\b(?:document|window|localStorage|process|Buffer|fetch)\b/);
});
