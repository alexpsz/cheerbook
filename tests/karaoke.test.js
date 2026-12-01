'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { convertASS } = require('../lib/karaoke');
const { parseLRC } = require('../lib/lyrics');

const ass = (...events) => '\uFEFF[Events]\r\n' + events.join('\r\n');
const sing = (start, text, style = 'Default') => 'Dialogue: 0,0:00:' + start + ',0:01:00.00,' + style + ',,0,0,0,,' + text;
const read = result => parseLRC(result.text).lines;
test('ASS centiseconds, empty lead-in, negative spacers, colors, ruby continuations and four karaoke tag variants', () => {
  const score = ass(sing('10.00', String.raw`{\pos(20,40)}{\k100}{\K30}灯|<あ{\kf20}#|<か{\ko30}り{\k-5} {\k25}a{\bord1}b`));
  const result = convertASS(score);
  assert.deepEqual([result.lines, result.words, result.offset, result.matched], [1, 3, 0, 0]);
  assert.deepEqual(read(result)[0].words, [
    { start: 11, end: 11.5, text: '灯' },
    { start: 11.5, end: 11.75, text: 'り ' },
    { start: 11.75, end: 12, text: 'ab' },
  ]);
});
test('track selection, real speech order, and lyric-based regrouping with one global shift', () => {
  const score = ass(
    sing('10.00', String.raw`{\k10}{\k40}Sun`, 'K2'),
    sing('09.00', String.raw`{\k200}{\k40}rise`, 'K1'),
    sing('13.10', String.raw`{\k50}Étoile`, 'K2'),
    sing('15.10', String.raw`{\k20}星{\k30}空`, 'K1'),
    sing('00.00', String.raw`{\k20}Auxiliary`, 'other'),
    sing('01.00', String.raw`{\k20}Translation`, 'noK'));
  const baseline = '[00:04.10]Sun rise\n[00:07.10]Étoile\n[00:09.10]星 空';
  const result = convertASS(score, baseline);
  assert.deepEqual([result.lines, result.words, result.offset, result.matched], [3, 5, -6, 3]);
  assert.deepEqual(read(result).map(({ start, text }) => [start, text]), [[4.1, 'Sun rise'], [7.1, 'Étoile'], [9.1, '星 空']]);
  assert.deepEqual(read(result)[0].words.map(({ start, end }) => [start, end]), [[4.1, 4.5], [5, 5.4]]);
});
test('offset requires agreement across distinct phrases; missing words survive a partial baseline', () => {
  const events = ass(...['AA', 'BB', 'CC', 'DD'].map((name, i) => sing('1' + i + '.00', '{\\k20}' + name)));
  for (const baseline of ['', '[00:01.00]AA', '[00:01.00]AA\n[00:02.00]BB\n[00:09.00]CC']) {
    const result = convertASS(events, baseline);
    assert.equal(result.offset, 0);
    assert.deepEqual(read(result).map(l => l.text), ['AA', 'BB', 'CC', 'DD']);
    assert.equal(read(result)[0].start, 10);
  }
  const repeats = ass(...['01', '02', '03'].map(t => sing(t + '.00', '{\\k20}echo')));
  assert.equal(convertASS(repeats, '[00:02][00:03][00:04]echo').offset, 0);
});
test('UTF-8, multiple visual lines, custom event format, comments and vector drawing', () => {
  const score = ass('Format: Style, Start, End, Text',
    String.raw`Comment: Default,0:00:02.00,0:00:10.00,{\k100}hidden`,
    String.raw`Dialogue: Default,0:00:02.00,0:00:10.00,{\p1\k20}m 1 0 l 2 3{\p0\k20}羽🦋\N{\k30}飛,行`);
  const result = convertASS(score);
  assert.deepEqual(read(result).map(l => [l.start, l.text]), [[2.2, '羽🦋'], [2.4, '飛,行']]);
  assert.equal(result.words, 2);
});
test('rejects empty, untimed and drawing-only files', () => {
  for (const input of ['', 'plain lyrics', ass(sing('02.00', 'no timing')), ass(sing('invalid', '{\\k30}text')),
    ass(sing('01.00', '{\\p1\\k10}m 1 0 l 2 3'))]) assert.throws(() => convertASS(input), /卡拉 OK/);
});

test('a baseline taken solely from the second of two identical choruses does not shift the song', () => {
  const phrases = ['North', 'South', 'East'];
  const score = ass(...[10, 40].flatMap(sec => phrases.map((phrase, i) => sing((sec + i) + '.00', '{\\k20}' + phrase))));
  const result = convertASS(score, phrases.map((phrase, i) => '[00:' + (40 + i) + ']' + phrase).join('\n'));
  assert.equal(result.offset, 0);
  assert.equal(result.matched, 0);
  assert.deepEqual(read(result).map(line => line.start), [10, 11, 12, 40, 41, 42]);
});
test('ignores generated effects and nested transform commands, while retaining source karaoke dialogue', () => {
  const score = ass('Format: Style, Start, End, Effect, Text',
    String.raw`Dialogue: K1,0:00:01.00,0:00:09.00,fx,{\k50}★`,
    String.raw`Dialogue: K1,0:00:01.00,0:00:09.00,karaoke,{\k25\t(0,20,\clip(1,2,3,4)\k100)}Sun{\k25}light`);
  assert.deepEqual(read(convertASS(score))[0].words, [
    { start: 1, end: 1.25, text: 'Sun' }, { start: 1.25, end: 1.5, text: 'light' },
  ]);
});
test('both UTF-16 BOM forms and UTF-8 decode losslessly; malformed bytes and expanded lyrics are refused', () => {
  const { decodeASS, MAX_ASS_BYTES } = require('../lib/karaoke');
  const value = ass(sing('02.00', '{\\k20}羽🦋'));
  const little = Buffer.from(value, 'utf16le');
  for (const bytes of [little, Buffer.from(little).swap16(), Buffer.from(value)]) {
    assert.equal(convertASS(decodeASS(bytes)).words, 1);
  }
  assert.throws(() => decodeASS(Uint8Array.of(0xff, 0xc1)), /编码/);
  assert.throws(() => decodeASS(new Uint8Array(MAX_ASS_BYTES + 1)), /过大/);
  assert.throws(() => convertASS(value, '[00:00]'.repeat(3000) + 'X'.repeat(1000)), /过大/);
  assert.throws(() => convertASS(value, '[00:00]'.repeat(5001) + 'X'), /过大/);
  assert.throws(() => convertASS(ass(sing('00.00', '{\\k1}X'.repeat(30001)))), /过大/);
});
test('many same-onset lines all end with the following blank timestamp', () => {
  const { lines } = parseLRC('[00:01]echo\n'.repeat(5000) + '[00:02]\n[00:02]alternate');
  assert.equal(lines.length, 5001);
  assert.equal(lines[0].end, 2);
  assert.equal(lines[4999].end, 2);
  assert.equal(lines.at(-1).end, undefined);
});
