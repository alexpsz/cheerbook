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
