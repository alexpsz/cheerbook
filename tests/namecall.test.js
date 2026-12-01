'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cheer = require('../lib/cheer');
const suggest = require('../lib/suggest');
const { NAMES, TIMES, BARS, LINE_LEAD, moras, shout, callText, patternOf, singer, remembered, retarget, retargetChange, afterLine, place } = require('../lib/namecall');

function chart(events = [], offset = 0) {
  return {
    song: { title: '合成曲目', artist: '合成组合', duration: 60 }, offset, events,
    members: [{ id: 'a', name: 'レノン', color: '#111111' }, { id: 'b', name: 'アオイ', color: '#222222' }],
    credits: { authors: [{ name: '合成作者' }], permission: 'original' },
  };
}

const grid = suggest.makeGrid(0.375, 0.25, 'manual'); // 1.5 seconds per bar.
const once = { member: 'a', pattern: 'once', position: 3.1 };
const four = { member: 'a', pattern: 'four', position: 5.25 };
const part = (start, end, ...members) => ({ kind: 'part', start, end, members });
const call = (start, pattern, text, ...members) => ({ kind: 'call', start, end: start + 2, name: NAMES[pattern], text, members });

// Check the entire generated file on every successful insertion.
function inserted(source, options) {
  const original = structuredClone(source);
  const result = place(source, options);
  assert.deepEqual(source, original);
  assert.equal(result.reason, null);
  assert.equal(result.index, original.events.length);
  assert.deepEqual(result.chart.events.slice(0, result.index), original.events);
  const file = { format: cheer.FORMAT, version: cheer.VERSION, ...result.chart };
  const read = cheer.parse(Buffer.from(JSON.stringify(file)));
  assert.equal(read.valid, true, JSON.stringify(read.errors));
  assert.deepEqual(read.warnings, []);
  return { event: result.chart.events[result.index], chart: result.chart };
}

function rejected(source, options, reason) {
  const original = structuredClone(source);
  assert.deepEqual(place(source, options), { chart: original, index: null, reason });
  assert.deepEqual(source, original);
}

test('moras join small vowels and glides, and count every other code point separately', () => {
  assert.deepEqual(moras('レノン'), ['レ', 'ノ', 'ン']);
  assert.deepEqual(moras('リョウコ'), ['リョ', 'ウ', 'コ']);
  assert.deepEqual(moras('ティッシュー'), ['ティ', 'ッ', 'シュ', 'ー']);
  assert.deepEqual(moras('ゃきゃんっ'), ['ゃ', 'きゃ', 'ん', 'っ']);
  assert.deepEqual(moras('𠮷あ'), ['𠮷', 'あ']);
  assert.deepEqual(moras(''), []);
});

test('shout lengthens the final kana or first kana mora using the chart blank set', () => {
  for (const [name, single, repeated] of [
    ['レノン', 'レノンー', 'レーノン'], ['ユウカ', 'ユウカー', 'ユーウカ'],
    ['リョウコ', 'リョウコー', 'リョーウコ'], ['マリー', 'マリー', 'マーリー'],
    ['ミーコ', 'ミーコー', 'ミーコ'], ['怜音', '怜音', '怜音'], ['Renon', 'Renon', 'Renon'],
    ['れのん', 'れのんー', 'れーのん'], ['リョ', 'リョー', 'リョー'], ['あ', 'あー', 'あー'],
    ['\u200b レノン\u0085', 'レノンー', 'レーノン'], ['', '', ''],
  ]) {
    assert.equal(shout(name, 'once'), single);
    assert.equal(shout(name, 'four'), repeated);
  }
});

test('callText repeats punctuated shouts and keeps existing exclamation marks', () => {
  assert.deepEqual(TIMES, { once: 1, four: 4 });
  assert.deepEqual(BARS, { once: 2, four: 8 });
  assert.equal(callText('レノンー', 'once'), 'レノンー！');
  assert.equal(callText('レーノン', 'four'), 'レーノン！レーノン！レーノン！レーノン！');
  assert.equal(callText('レノン！', 'once'), 'レノン！');
  assert.equal(callText('レノン!', 'four'), 'レノン!'.repeat(4));
});

test('patternOf recognizes only calls with the exact pattern name', () => {
  assert.deepEqual(NAMES, { once: '名前', four: '名前4連' });
  assert.equal(patternOf({ kind: 'call', name: '名前' }), 'once');
  assert.equal(patternOf({ kind: 'call', name: '名前4連' }), 'four');
  assert.equal(patternOf({ kind: 'mix', name: '名前' }), null);
  assert.equal(patternOf({ kind: 'call', name: ' 名前' }), null);
  assert.equal(patternOf(null), null);
});

test('singer ranks parts by overlap, then earlier start', () => {
  const source = chart([part(5, 10, 'missing', 'b'), part(2, 7, 'a'), call(3, 'once', 'ア！', 'a')]);
  assert.equal(singer(source, 5, 10), 'b');
  assert.equal(singer(source, 4, 8), 'a');
  assert.equal(singer(chart([part(5, 10, 'missing')]), 5, 10), null);
});

test('a line nobody is marked on has no singer, unless a lookback is asked for', () => {
  const source = chart([part(1, 12, 'b'), part(8, 10, 'a'), part(17, 20, 'a')]);
  // The part marked on the line before ends exactly where this line starts: it is not this line's singer.
  assert.equal(singer(source, 12, 14), null);
  assert.equal(singer(source, 12, 14, { within: 0 }), null);
  assert.equal(singer(source, 12, 14, { within: 4 }), 'b');
  assert.equal(singer(source, 16, 17, { within: 4 }), 'b');
  assert.equal(singer(source, 16, 17, { within: 3 }), null);
});

test('half-width and decomposed kana keep their sound marks and small kana with the mora', () => {
  assert.deepEqual(moras('ｶﾞｸ'), ['ｶﾞ', 'ｸ']);
  assert.deepEqual(moras('ｼｮｳｺ'), ['ｼｮ', 'ｳ', 'ｺ']);
  assert.equal(shout('ｶﾞｸ', 'four'), 'ｶﾞｰｸ');
  assert.equal(shout('ｼｮｳｺ', 'four'), 'ｼｮｰｳｺ');
  assert.equal(shout('ﾚﾉﾝ', 'once'), 'ﾚﾉﾝｰ');
  assert.equal(shout('ﾏﾘｰ', 'once'), 'ﾏﾘｰ');
  assert.equal(shout('ﾐｰｺ', 'four'), 'ﾐｰｺ');
  // "ガク" typed as カ + combining mark comes out composed, the long mark after the whole mora.
  assert.equal(shout('カ\u3099ク', 'four'), 'ガーク');
  assert.equal(shout(undefined, 'once'), '');
});

test('events a stored draft could hold in any shape are passed over, not thrown on', () => {
  const broken = chart([null, { kind: 'part', start: 0, end: 9, members: 'a' }, { kind: 'part', members: ['a'] },
    { kind: 'call', name: NAMES.once, start: 1, end: 2, text: 7, members: ['a'] }, { kind: 'call', name: NAMES.once, start: 3, end: 4, members: 'a' }]);
  assert.equal(singer(broken, 0, 9), null);
  assert.equal(remembered(broken, 'a', 'once'), null);
  assert.equal(retarget(broken, 3, 'a', 'b'), null);
  assert.equal(place(broken, once).reason, null);
});

test('a name call written with a name slot, or a sing-along, is not remembered as a spelling', () => {
  const slot = chart([call(1, 'once', '{name}ー！', 'a'), { ...call(2, 'once', undefined, 'a'), echo: true }]);
  delete slot.events[1].text;
  assert.equal(remembered(slot, 'a', 'once'), null);
  assert.equal(inserted(slot, once).event.text, 'レノンー！');
});

test('retarget rewrites a name call handed to one other member and nothing else', () => {
  const source = chart([
    call(1, 'once', 'アユミーン！', 'a'), call(5, 'four', 'レーノン！レーノン！レーノン！レーノン！', 'a'),
    call(9, 'once', 'あおちゃんー！', 'b'), call(12, 'once', 'せーの！ハイ！', 'a'), call(14, 'once', '{name}ー！', 'a'),
    { ...call(16, 'once', undefined, 'a'), echo: true }, { kind: 'call', start: 18, end: 19, text: 'レノンー！', members: ['a'] },
  ]);
  delete source.events[5].text;
  // The hand-written spelling goes with the member it was for; the new member gets the one remembered elsewhere.
  assert.equal(retarget(source, 0, 'a', 'b'), 'あおちゃんー！');
  assert.equal(retarget(source, 1, 'a', 'b'), 'アーオイ！アーオイ！アーオイ！アーオイ！');
  assert.equal(retarget(source, 2, 'b', 'a'), 'アユミーン！');
  // The same member again, no member before, an unknown member: left as it is.
  assert.equal(retarget(source, 0, 'a', 'a'), null);
  assert.equal(retarget(source, 0, null, 'b'), null);
  assert.equal(retarget(source, 0, 'a', 'missing'), null);
  // A call that only happens to be named "名前", one with a slot, a sing-along, a call without the name, an index out of range.
  for (const index of [3, 4, 5, 6, 99]) assert.equal(retarget(source, index, 'a', 'b'), null, String(index));
  const long = chart([call(1, 'four', 'レーノン！レーノン！レーノン！レーノン！', 'a')]);
  long.members[1].name = 'ア'.repeat(20);
  assert.equal(retarget(long, 0, 'a', 'b'), null);
});

test('once ends at the earliest later line whatever order the spans come in', () => {
  const { event } = inserted(chart(), { ...once, grid, spans: [{ start: 40, end: 42 }, { start: 4.5, end: 6 }, { start: 1, end: 3 }] });
  assert.equal(event.end, 4.5);
});

test('remembered selects the latest call for exactly this member and pattern', () => {
  const source = chart([
    call(8, 'four', 'アユミーン！アユミーン！', 'a'), call(1, 'four', 'レーノン！', 'a'), call(30, 'four', 'せーの！ハイ！', 'a'),
    call(20, 'four', 'アオイ!', 'b'), call(18, 'once', 'ユウカ！', 'a'), call(19, 'four', 'リョウコ！', 'a', 'b'),
  ]);
  assert.equal(remembered(source, 'a', 'four'), 'アユミーン');
  assert.equal(remembered(source, 'b', 'four'), 'アオイ');
  assert.equal(remembered(source, 'b', 'once'), null);
});

test('once starts on the next beat, lasts two bars and fits to the next lyric start', () => {
  const source = chart([part(0, 10, 'a')]);
  const options = { ...once, grid };
  const { event } = inserted(source, options);
  assert.deepEqual(event, {
    start: 3.25, end: 6.25, kind: 'call', members: ['a'], name: '名前', text: 'レノンー！', steps: [0],
  });
  const spans = [{ start: 3.2500005, end: 4 }, { start: 4.5, end: 6 }];
  assert.equal(inserted(source, { ...options, spans }).event.end, 4.5);
  assert.equal(inserted(source, { ...options, spans: [{ start: 3.27, end: 4 }] }).event.end, 6.25);
});

test('without a grid, once lasts four seconds and four spreads shouts over sixteen', () => {
  const single = inserted(chart(), { ...once, position: -1 }).event;
  assert.deepEqual([single.start, single.end, single.steps], [0, 4, [0]]);
  const repeated = inserted(chart(), four).event;
  assert.deepEqual([repeated.start, repeated.end, repeated.steps], [5.25, 21.25, [0, 4, 8, 12]]);
});

test('four spans eight bars over singing, with a shout on each odd-numbered bar', () => {
  const options = { ...four, grid, spans: [{ start: 6, end: 12 }] };
  const { event } = inserted(chart([], 0.625), options);
  assert.deepEqual(event, {
    start: 4.75 + 0.625, end: 16.75 + 0.625, kind: 'call', members: ['a'], name: '名前4連',
    text: 'レーノン！'.repeat(4), steps: [0, 3, 6, 9],
  });
  assert.equal(inserted(chart(), { ...options, position: 5.5 }).event.start, 4.75);
  assert.equal(inserted(chart(), { ...options, position: 5.51 }).event.start, 6.25);
  const lateAnchor = suggest.makeGrid(0.375, 4.75, 'manual');
  assert.equal(inserted(chart(), { ...options, grid: lateAnchor, position: -3 }).event.start, 0.25);
});

test('place clips to song end and reports insufficient room, nonnumeric positions or missing members', () => {
  const source = chart([], 1.25);
  const { event } = inserted(source, { ...once, position: 63 });
  assert.deepEqual([event.start, event.end], [64.25, 65]);
  rejected(source, { ...once, position: 63.72 }, 'room');
  for (const position of [NaN, Infinity, '3']) rejected(source, { ...once, position }, 'room');
  rejected(source, { ...once, member: 'unknown' }, 'member');
});

test('place uses a remembered spelling unless the maker supplies an override', () => {
  const source = chart([call(1, 'once', 'アユミーン！', 'a')]);
  assert.equal(inserted(source, once).event.text, 'アユミーン！');
  assert.equal(inserted(source, { ...once, shout: 'リョウコ!' }).event.text, 'リョウコ!');
});

test('negative offset clips file start to zero and recomputes steps on the playback grid', () => {
  const source = chart([], -1);
  const { event } = inserted(source, { ...four, grid, position: 0 });
  assert.deepEqual([event.start, event.end, event.steps], [0, 11.25, [0, 2.625, 5.625, 8.25]]);
  rejected(chart([], -3.97), { ...once, position: 0 }, 'room');
});

test('embedded exclamations get one step per actual word, and such a call is not taken for a spelling', () => {
  const result = inserted(chart(), { ...four, shout: 'レ!ノン！' });
  assert.equal(result.event.text, 'レ!ノン！'.repeat(4));
  assert.deepEqual(result.event.steps, [0, 2, 4, 6, 8, 10, 12, 14]);
  assert.equal(remembered(result.chart, 'a', 'four'), null);
});

test('literal braces in names and overrides survive recall and reinsertion', () => {
  const source = chart();
  source.members[0].name = '{name}レノン';
  const first = inserted(source, once);
  assert.equal(first.event.text, '{{name}}レノンー！');
  assert.deepEqual(cheer.parseSlots(first.event.text), [{ literal: '{name}レノンー！' }]);
  assert.equal(remembered(first.chart, 'a', 'once'), '{name}レノンー');
  assert.equal(inserted(first.chart, once).event.text, first.event.text);
  const override = inserted(source, { ...once, shout: '{{ア}}' });
  assert.equal(remembered(override.chart, 'a', 'once'), '{{ア}}');
  assert.equal(inserted(override.chart, once).event.text, '{{{{ア}}}}！');
});

test('the 60-code-point limit includes brace escaping, punctuation and repetitions', () => {
  const options = { ...four, shout: '𠮷'.repeat(12) + '{' };
  assert.equal(cheer.length(inserted(chart(), options).event.text), 60);
  rejected(chart(), { ...options, shout: '𠮷'.repeat(13) + '{' }, 'long');
});

test('place can fill the last event slot and then reports full', () => {
  const source = chart(Array.from({ length: 1999 }, () => part(0, 1, 'a')));
  const last = inserted(source, once);
  assert.equal(last.chart.events.length, 2000);
  rejected(last.chart, once, 'full');
});

test('a name call handed to another member keeps its word times only when the words still match', () => {
  const source = chart([call(1, 'once', 'アユミーン！', 'a'), call(5, 'four', 'レーノン！レーノン！レーノン！レーノン！', 'a')]);
  source.events[0].steps = [0];
  source.events[1].steps = [0, 2, 4, 6];
  source.events[1].tapped = true;
  // Same count of words: the times stay.
  assert.deepEqual(retargetChange(source, 1, 'a', 'b'), { text: 'アーオイ！アーオイ！アーオイ！アーオイ！', readings: undefined });
  // A name with "!" in it splits into more words: the times go, with the tapped mark.
  const bang = chart([call(1, 'once', 'アユミーン！', 'a')]);
  bang.events[0].steps = [0];
  bang.events[0].tapped = true;
  bang.members[1].name = 'ミ!ア';
  const change = retargetChange(bang, 0, 'a', 'b');
  assert.ok(change && cheer.words(change.text).length !== 1, JSON.stringify(change));
  assert.ok('steps' in change && change.steps === undefined && 'tapped' in change && change.tapped === undefined);
  // Applied as the editor does (undefined removes a field), the chart passes the reader.
  const event = { ...bang.events[0], ...change };
  for (const key of Object.keys(event)) if (event[key] === undefined) delete event[key];
  const fixed = { ...bang, events: [event] };
  const { validateChart } = require('../lib/editor');
  assert.equal(validateChart(fixed).valid, true, JSON.stringify(validateChart(fixed).errors));
  // Kept as they were, the old times would fail the reader: that is what the change prevents.
  const stale = { ...bang, events: [{ ...bang.events[0], text: change.text }] };
  assert.equal(validateChart(stale).valid, false);
  // Without steps nothing is said about them; nothing to change gives null.
  assert.deepEqual(Object.keys(retargetChange(chart([call(1, 'once', 'アユミーン！', 'a')]), 0, 'a', 'b')), ['text', 'readings']);
  assert.equal(retargetChange(source, 0, 'a', 'a'), null);
});

// Lines sung back to back (0:29.7, 0:35.5, 0:41.5, 0:46.9). "喊名字" on a
// line must stay on that line: a call starting at the next line's start (or within its 0.3 s lead)
// is listed under the next line.
const backToBack = [{ start: 29.7, end: 35.5 }, { start: 35.5, end: 41.5 }, { start: 41.5, end: 46.9 }, { start: 46.9, end: 52 }];
const onLine = (event, line) => event.start >= line.start - LINE_LEAD && event.start < backToBack[backToBack.indexOf(line) + 1].start - LINE_LEAD;

test('with lines back to back, once goes over the end of the line asked for and ends as the next begins', () => {
  // No grid: two bars of two seconds, ending at the next line.
  const plain = inserted(chart([], 0), { ...once, position: 35.5, lineStart: 29.7, spans: backToBack });
  assert.deepEqual([plain.event.start, plain.event.end], [31.5, 35.5]);
  assert.ok(onLine(plain.event, backToBack[0]));
  assert.equal(place(chart(), { ...once, position: 35.5, lineStart: 29.7, spans: backToBack }).fit, 'tail');
  // With a grid (1.5 s bars): ends on the last beat at or before the next line, starts on a beat, three seconds long.
  const timed = inserted(chart(), { ...once, position: 41.5, lineStart: 35.5, spans: backToBack, grid });
  assert.ok(timed.event.end <= 41.5 + 1e-9 && timed.event.end > 41.5 - 0.375, String(timed.event.end));
  assert.ok(Math.abs(((timed.event.start - 0.25) / 0.375) - Math.round((timed.event.start - 0.25) / 0.375)) < 1e-6, 'on a beat');
  assert.ok(Math.abs(timed.event.end - timed.event.start - 3) < 1e-9, 'two bars kept');
  assert.ok(onLine(timed.event, backToBack[1]));
  // A short line: shortened to the line, never before it.
  const short = [{ start: 10, end: 11 }, { start: 11, end: 14 }];
  const clipped = inserted(chart(), { ...once, position: 11, lineStart: 10, spans: short });
  assert.deepEqual([clipped.event.start, clipped.event.end], [10, 11]);
});

test('with room after the line, once still goes after it; the last line has room to the song end', () => {
  const rest = [{ start: 10, end: 13 }, { start: 20, end: 24 }];
  const after = place(chart(), { ...once, position: 13, lineStart: 10, spans: rest });
  assert.equal(after.fit, 'after');
  assert.deepEqual([after.chart.events[0].start, after.chart.events[0].end], [13, 17]);
  const onBeat = inserted(chart(), { ...once, position: 13, lineStart: 10, spans: rest, grid }).event;
  assert.deepEqual([onBeat.start, onBeat.end], [13, 16]);
  const last = place(chart(), { ...once, position: 24, lineStart: 20, spans: rest });
  assert.equal(last.fit, 'after');
  assert.deepEqual([last.chart.events[0].start, last.chart.events[0].end], [24, 28]);
  // A gap shorter than the next line's lead: over the tail instead, so it is not listed under the next line.
  const near = place(chart(), { ...once, position: 19.8, lineStart: 10, spans: rest });
  assert.equal(near.fit, 'tail');
  assert.equal(near.chart.events[0].end, 20);
});

test('afterLine: nothing that cannot fit, and the old placing without a line start', () => {
  assert.equal(afterLine({ lineStart: 5, lineEnd: 5, spans: [{ start: 5.01, end: 6 }], length: 1 }), null);
  assert.equal(afterLine({ lineStart: NaN, lineEnd: 5, spans: [], length: 1 }), null);
  assert.deepEqual(afterLine({ lineStart: 1, lineEnd: 3, spans: [{ start: 1, end: 3 }, { start: 3, end: 6 }], length: 1 }), { start: 2, end: 3, fit: 'tail' });
  // Without lineStart (older callers) the call still begins after the position.
  const old = place(chart(), { ...once, position: 35.5, spans: backToBack });
  assert.equal(old.chart.events[0].start, 35.5);
  assert.equal(old.fit, null);
});

test('four never starts in the line before the one asked for', () => {
  // Bar lines at 0.25 + 1.5k: the nearest to 9.9 is 9.25, in the line before; the next, 10.75, is taken.
  const lines = [{ start: 6, end: 9.9 }, { start: 9.9, end: 14 }];
  const event = inserted(chart(), { ...four, position: 9.9, lineStart: 9.9, spans: lines, grid }).event;
  assert.ok(event.start >= 9.9, String(event.start));
  assert.equal(event.start, 10.75);
  // Without a grid it starts at the line.
  assert.equal(inserted(chart(), { ...four, position: 9.9, lineStart: 9.9, spans: lines }).event.start, 9.9);
});

test('a four-call without a grid stays within the lyric row and the song', () => {
  const opts = { ...four, position: 9, lineStart: 9, lineEnd: 15, spans: [{ start: 9 }, { start: 12 }] };
  assert.equal(inserted(chart(), opts).event.end, 12);
  assert.equal(inserted(chart(), { ...opts, spans: [] }).event.end, 15);
  assert.equal(place(chart(), { ...opts, lineEnd: 9.01 }).index, null);
  assert.equal(inserted(chart(), { ...opts, lineEnd: 9 }).event.end, 12);
  assert.equal(inserted(chart(), { ...opts, position: 1.11, lineStart: 1.11, lineEnd: 1.16 }).event.end, 1.16);
  const last = chart();
  last.song.duration = 11;
  assert.equal(inserted(last, opts).event.end, 11);
});
