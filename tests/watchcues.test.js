'use strict';
// Watching: the cheers along the bottom, under each lyric line, or both. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../lib/editor.js');
const V = require('../lib/lyricsview.js');

test('cue display: the band alone by default; both off falls back to the default', () => {
  assert.deepEqual(V.cueDisplay(undefined), { band: true, below: false });
  assert.deepEqual(V.cueDisplay(null), { band: true, below: false });
  assert.deepEqual(V.cueDisplay('junk'), { band: true, below: false });
  assert.deepEqual(V.cueDisplay({}), { band: true, below: false });
  assert.deepEqual(V.cueDisplay({ below: true }), { band: true, below: true });
  assert.deepEqual(V.cueDisplay({ band: false, below: true }), { band: false, below: true });
  assert.deepEqual(V.cueDisplay({ band: false, below: false }), { band: true, below: false });
  assert.deepEqual(V.cueDisplay({ band: false }), { band: true, below: false });
  // Only a literal true turns the lines on.
  assert.deepEqual(V.cueDisplay({ below: 'yes' }), { band: true, below: false });
  assert.notEqual(V.cueDisplay({}), V.CUE_DISPLAY_DEFAULT);
});

const chart = {
  song: { title: '合成曲', duration: 100 }, offset: 0,
  members: [{ id: 'a', name: '合成甲', color: '#E4007F' }, { id: 'b', name: '合成乙', color: '#00A0E9' }],
  events: [],
};

test('watch cues: MIX, calls and notes in time order with their text filled in; who sings is left out', () => {
  const items = [
    { index: 0, event: { kind: 'call', start: 12, end: 13, text: '{name}！', members: ['b'] } },
    { index: 1, event: { kind: 'part', start: 10, end: 14, members: ['a'] } },
    { index: 2, event: { kind: 'mix', start: 10.5, end: 12, text: 'いち！にー！' } },
    { index: 3, event: { kind: 'note', start: 13, end: 14, text: '合成提示' } },
  ];
  const cues = E.watchCues(items, chart);
  assert.deepEqual(cues.map(cue => cue.index), [2, 0, 3]);
  assert.deepEqual(cues.map(cue => cue.label), ['MIX', 'Call', '提示']);
  assert.deepEqual(cues.map(cue => cue.text), ['いち！にー！', '合成乙！', '合成提示']);
  assert.deepEqual(cues[1].members, ['b']);
  assert.deepEqual(cues[0].members, []);
});

test('watch cues: a 跟唱 is named without text; a cheer without text is skipped; nothing in, nothing out', () => {
  const cues = E.watchCues([
    { index: 0, event: { kind: 'call', start: 5, end: 6, echo: true } },
    { index: 1, event: { kind: 'mix', start: 6, end: 7, text: '' } },
  ], chart);
  assert.deepEqual(cues, [{ index: 0, kind: 'call', label: '跟唱', text: '', members: [] }]);
  assert.deepEqual(E.watchCues([], chart), []);
});

test('rows drawn while watching: lines always; a stretch nobody sings only with cheers shown under lines and one to show', () => {
  assert.equal(V.shownWhileWatching('line', 0, false), true);
  assert.equal(V.shownWhileWatching('event', 0, false), true);
  assert.equal(V.shownWhileWatching('gap', 2, false), false);
  assert.equal(V.shownWhileWatching('gap', 0, true), false);
  assert.equal(V.shownWhileWatching('gap', 1, true), true);
});

test('following with the stretch rows shown: the list is placed by the stretch itself, not the line before', () => {
  // Rows: line, line, gap (with a MIX), line. Focus on the gap.
  const kinds = ['line', 'line', 'gap', 'line'];
  const hidden = i => V.shownWhileWatching(kinds[i], kinds[i] === 'gap' ? 1 : 0, false);
  const shown = i => V.shownWhileWatching(kinds[i], kinds[i] === 'gap' ? 1 : 0, true);
  assert.equal(V.anchorRow(2, hidden), 1);
  assert.equal(V.anchorRow(2, shown), 2);
});

// The cheers under a lyric fill word by word (site/editor/app-cue-fill.js). Each character is 10 wide here and
// the edge is hard (no feather), so a character's ink reads 0 or 1 except inside the word being shouted.
const inkAt = (cue, time) => {
  const chars = [...cue.text];
  const widths = chars.map(() => 10);
  return V.fillInks({ widths, along: widths.map((_, i) => i * 10), feather: 0, words: V.cueWordRanges(chars, cue) }, time);
};
// As the page fills it: the characters as measured (`width` each, in a font of `size`), with the soft edge.
const drawnInk = (cue, time, { width = 10, size = 10 } = {}) => {
  const chars = [...cue.text];
  const widths = chars.map(() => width);
  return V.fillInks(V.cueFill(chars, cue, { widths, along: widths.map((_, i) => i * width), size }), time);
};

test('watch cues carry the words and times the band marks, so both light the same word at the same time', () => {
  const event = { kind: 'mix', start: 20, end: 24, text: 'あか！しろ！きい！みど！' };
  const [cue] = E.watchCues([{ index: 0, event }], chart);
  const band = E.bandItems({ ...chart, events: [event] }, 22.5).current[0];
  assert.deepEqual(cue.words, ['あか！', 'しろ！', 'きい！', 'みど！']);
  assert.deepEqual([cue.words, cue.steps, cue.start, cue.end], [band.words, band.steps, band.start, band.end]);
  assert.deepEqual(cue.steps, [20, 21, 22, 23]);
  const timed = E.watchCues([{ index: 0, event: { ...event, steps: [0, 0.5, 3, 3.5] } }], chart)[0];
  assert.deepEqual(timed.steps, [20, 20.5, 23, 23.5]);
  // Only what sounds now is lit: the same rule as the band's current cheers (start ≤ t < end).
  assert.deepEqual([19.99, 20, 23.99, 24].map(time => E.activeAt([cue], time).length), [0, 1, 1, 0]);
});

test('a cheer fills word by word: dark before, half its words at half its time, full at its end', () => {
  const [cue] = E.watchCues([{ index: 0, event: { kind: 'mix', start: 20, end: 24, text: 'あか！しろ！きい！みど！' } }], chart);
  assert.deepEqual(inkAt(cue, 19), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(inkAt(cue, 20), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(inkAt(cue, 22), [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  // Inside a word the fill runs on: halfway through the third word its first two characters are lit.
  assert.deepEqual(inkAt(cue, 22.5), [1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0]);
  assert.deepEqual(inkAt(cue, 24), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  // With a soft edge the ink rises along it, in steps of 1/50.
  const widths = [...cue.text].map(() => 10);
  const soft = V.fillInks({ widths, along: widths.map((_, i) => i * 10), feather: 20, words: V.cueWordRanges([...cue.text], cue) }, 22);
  assert.deepEqual(soft.slice(3, 7), [1, 1, 0.5, 0]);
});

test('as drawn, the soft edge runs out past the text: every word is full ink when the cheer ends, narrow letters too', () => {
  // Latin letters a third of the font's size wide: the edge (0.9 of the size) is nearly three letters long.
  const [shout] = E.watchCues([{ index: 0, event: { kind: 'call', start: 40, end: 41, text: 'Oi!' } }], chart);
  const narrow = { width: 3, size: 10 };
  assert.deepEqual(drawnInk(shout, 39.99, narrow), [0, 0, 0]);
  assert.deepEqual(drawnInk(shout, 40.5, narrow), [1, 0.66, 0.34]);
  assert.deepEqual(drawnInk(shout, 40.999, narrow), [1, 1, 1]);
  // Without the run-out the fill stops at the text's end, the last letters half lit: what a lyric line does, going on to its next line.
  const widths = [3, 3, 3];
  assert.deepEqual(V.fillInks({ widths, along: [0, 3, 6], feather: 9, words: V.cueWordRanges([...'Oi!'], shout) }, 40.999), [1, 0.66, 0.34]);
  // Several words: each is full ink by the end, and the words still to come are dark at half time.
  const [mix] = E.watchCues([{ index: 0, event: { kind: 'mix', start: 20, end: 24, text: 'Go! Go! Hi! Yo!' } }], chart);
  assert.deepEqual(drawnInk(mix, 23.999, narrow), Array(15).fill(1));
  assert.deepEqual(drawnInk(mix, 22, narrow).slice(11), [0, 0, 0, 0]);
  assert.deepEqual(drawnInk(mix, 22, narrow).slice(0, 4), [1, 1, 1, 1]);
  // The words `cueFill` hands on are the ones `cueWordRanges` finds, the last a place longer.
  const fill = V.cueFill([...shout.text], shout, { widths, along: [0, 3, 6], size: 10 });
  assert.deepEqual([fill.widths, fill.feather, fill.words], [[3, 3, 3, 9], 9, [{ start: 40, end: 41, from: 0, to: 4 }]]);
});

test('timed words become character ranges: each to its own end, else the next word, else the end given', () => {
  assert.deepEqual(V.wordRanges([{ start: 1, end: 2, count: 2 }, { start: 3, count: 1 }, { start: 5, count: 3 }], 9),
    [{ start: 1, end: 2, from: 0, to: 2 }, { start: 3, end: 5, from: 2, to: 3 }, { start: 5, end: 9, from: 3, to: 6 }]);
  assert.deepEqual(V.wordRanges([], 9), []);
});

test('a cheer with its own word times follows them; spaces light with the word after them', () => {
  const [cue] = E.watchCues([{ index: 0, event: { kind: 'call', start: 10, end: 14, text: 'おー！ はい！', steps: [0, 3] } }], chart);
  assert.deepEqual(V.cueWordRanges([...cue.text], cue), [{ start: 10, end: 13, from: 0, to: 3 }, { start: 13, end: 14, from: 3, to: 7 }]);
  assert.deepEqual(inkAt(cue, 11.5), [1, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(inkAt(cue, 12.99), [1, 1, 1, 0, 0, 0, 0]);
  assert.deepEqual(inkAt(cue, 13.5), [1, 1, 1, 1, 1, 0, 0]);
});

test('names filled into a cheer are found as the band writes them; a text that does not hold its words fills as one', () => {
  const [named] = E.watchCues([{ index: 0, event: { kind: 'call', start: 30, end: 32, text: 'せーの！{name}！', members: ['b'] } }], chart);
  assert.equal(named.text, 'せーの！合成乙！');
  assert.deepEqual(V.cueWordRanges([...named.text], named), [{ start: 30, end: 31, from: 0, to: 4 }, { start: 31, end: 32, from: 4, to: 8 }]);
  const whole = [{ start: 5, end: 9, from: 0, to: 4 }];
  assert.deepEqual(V.cueWordRanges([...'あいうえ'], { start: 5, end: 9, words: ['あい', 'かき'], steps: [5, 7] }), whole);
  assert.deepEqual(V.cueWordRanges([...'あいうえ'], { start: 5, end: 9, words: ['あい', 'うえ'], steps: [5] }), whole);
  assert.deepEqual(V.cueWordRanges([...'あいうえ'], { start: 5, end: 9 }), whole);
  // A name nobody was picked for leaves a word empty: it takes no characters, the others keep their times (as on the band).
  const [unnamed] = E.watchCues([{ index: 0, event: { kind: 'call', start: 30, end: 34, text: 'はい！{name}' } }], chart);
  assert.deepEqual([unnamed.text, unnamed.words, unnamed.steps], ['はい！', ['はい！', ''], [30, 32]]);
  assert.deepEqual(V.cueWordRanges([...unnamed.text], unnamed), [{ start: 30, end: 32, from: 0, to: 3 }, { start: 32, end: 34, from: 3, to: 3 }]);
  // A word never ends inside a character drawn as one (a flag is two code points).
  const flag = '\u{1F1EF}\u{1F1F5}';
  assert.deepEqual(V.cueWordRanges([flag, '！'], { start: 0, end: 2, words: ['\u{1F1EF}', '\u{1F1F5}！'], steps: [0, 1] }), [{ start: 0, end: 2, from: 0, to: 2 }]);
});
