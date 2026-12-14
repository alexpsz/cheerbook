'use strict';
// CheerEditor#insertMix called the way the editor's MIX list calls it (site/editor/app-members.js):
// a library entry, the playback position, the beat grid or null, the member for {name}, and { spans } of the sung lines.
const { test } = require('node:test');
const { cue, assert } = require('./helpers.cjs');
const suggest = require('../lib/suggest');
const { CheerEditor } = require('../lib/editor-model'),
  { validateChart, fillSlots } = require('../lib/editor');

const OFFSET = 1.5; // File time is playback time plus 1.5 s.
const members = [cue.member('m1', 'Alpha', '#E4007F'), cue.member('m2', 'Beta', '#00A0E9')];
const timeline = () =>
  cue.timeline(cue.song(60, 'Synthetic Anthem', 'Fixture Unit'), [cue.call(30, 31, 'Hey!')], {
    offset: OFFSET,
    members,
    author: 'Maker',
  });
// 120 BPM with a bar line at 0.25 s: a beat every 0.5 s, a bar every 2 s. Songs of 60 s take cheers up to 65 s file time.
const grid = suggest.gridFromBPM(120, 0.25, 60);
// The fields an insert reads from a library entry (lib/suggest.js libraryEntries) or an artist's own MIX (lib/mixes.js artistEntries).
const named = { id: 'synthetic-wave', name: '合成波MIX', kind: 'mix', text: '{name}！合成！波動！', bars: [2, 4] };
const plain = { id: 'synthetic-plain', name: '合成MIX', kind: 'mix', text: '合成！波動！', bars: [4, 8] };
const generalCall = { id: 'synthetic-call', name: '合成コール', kind: 'call', text: 'せーの！', bars: [1, 1] };
const artistCall = {
  scope: 'artist',
  match: 'artist',
  artist: 'Fixture Unit',
  id: 'fixture-chant',
  name: 'Fixture Chant',
  kind: 'call',
  text: '{name}！せーの！',
  bars: [1, 2],
};
const clean = { valid: true, errors: [], warnings: [] };

test('inserting a MIX returns its new row, on the next beat in file time, named for the member passed in', () => {
  const editor = new CheerEditor(timeline());
  const before = editor.chart;
  assert.equal(editor.currentMember, 'm1', 'The page passes its own member, which need not be the current one');
  const index = editor.insertMix(named, 10.1, grid, 'm2', { spans: [] });
  assert.equal(index, before.events.length, 'The new row follows the existing ones');
  assert.equal(editor.chart.events.length, before.events.length + 1);
  assert.deepEqual(editor.chart.events[0], before.events[0], 'The existing call is untouched');
  // The next beat after 10.1 s is 10.25 s. Two bars last 4 s. Three words land on the beats 0, 1 and 2.5 s in.
  const event = editor.chart.events[index];
  assert.deepEqual(event, {
    start: 10.25 + OFFSET,
    end: 14.25 + OFFSET,
    kind: 'mix',
    text: '{name}！合成！波動！',
    members: ['m2'],
    mixRef: 'tradition:synthetic-wave',
    steps: [0, 1, 2.5],
  });
  assert.equal(fillSlots(event.text, event.members, editor.chart.members), 'Beta！合成！波動！');
  assert.deepEqual(validateChart(editor.chart), clean);
  const alone = suggest.insertMix(before, named, 10.1, grid, 'm2', { spans: [] });
  assert.deepEqual({ chart: editor.chart, index }, alone, 'The editor places it exactly as the chart function does');
});

test('a grid moves the start to the next beat; without one the MIX starts at the position, never before 0', () => {
  const rows = [
    [10.25, grid, [11.75, 15.75], 'A position on a beat stays there'],
    [10.26, grid, [12.25, 16.25], 'Just after a beat waits for the next one'],
    [10.375, null, [11.875, 15.875], 'Without a grid, two bars are two 2 s bars'],
    [-3, null, [1.5, 5.5], 'A position before the song starts at 0'],
  ];
  for (const [position, beat, span, message] of rows) {
    const editor = new CheerEditor(timeline());
    const index = editor.insertMix(named, position, beat, 'm2', { spans: [] });
    assert.notEqual(index, null, message);
    assert.deepEqual(cue.span(editor.chart.events[index]), span, message);
    assert.equal(editor.chart.events[index].steps.length, 3, message);
  }
});

test('the sung lines and later cheers passed in bound the inserted MIX', () => {
  const between = new CheerEditor(timeline());
  const lines = [
    { start: 9, end: 10.6 },
    { start: 20, end: 22 },
  ];
  const a = between.insertMix(named, 10.1, grid, 'm2', { spans: lines });
  // The current line ends at 10.6 s, so it starts on the 10.75 s beat; it ends on the last bar line before 20 s, 18.25 s.
  assert.deepEqual(cue.span(between.chart.events[a]), [10.75 + OFFSET, 18.25 + OFFSET]);
  const free = new CheerEditor(timeline());
  const b = free.insertMix(named, 10.25, null, 'm2', { spans: [{ start: 12.5, end: 14 }] });
  assert.deepEqual(
    cue.span(free.chart.events[b]),
    [10.25 + OFFSET, 12.5 + OFFSET],
    'Without a grid it ends as the next line starts'
  );
  const beforeCall = new CheerEditor(timeline());
  const c = beforeCall.insertMix(named, 27.6, grid, 'm2', { spans: [] });
  assert.deepEqual(
    cue.span(beforeCall.chart.events[c]),
    [27.75 + OFFSET, 30],
    'It stops where the existing call starts'
  );
  for (const editor of [between, free, beforeCall]) assert.deepEqual(validateChart(editor.chart), clean);
});

test('the entry decides the kind, the member slot and the link back to the library', () => {
  const rows = [
    [
      plain,
      { kind: 'mix', text: '合成！波動！', mixRef: 'tradition:synthetic-plain', steps: [0, 4] },
      8,
      'No {name}, so no member',
    ],
    [generalCall, { kind: 'call', text: 'せーの！', steps: [0] }, 2, 'A library call has no MIX link'],
    [
      artistCall,
      { kind: 'call', text: '{name}！せーの！', members: ['m2'], name: 'Fixture Chant', steps: [0, 1] },
      2,
      "An artist's own MIX keeps its name instead of a library link",
    ],
  ];
  for (const [entry, fields, length, message] of rows) {
    const editor = new CheerEditor(timeline());
    const index = editor.insertMix(entry, 2, null, 'm2', { spans: [] });
    assert.deepEqual(editor.chart.events[index], { start: 2 + OFFSET, end: 2 + length + OFFSET, ...fields }, message);
    assert.deepEqual(validateChart(editor.chart), clean, message);
  }
  const editor = new CheerEditor(timeline());
  const index = editor.insertMix(artistCall, 2, null, 'm1', { spans: [] });
  const event = editor.chart.events[index];
  assert.equal(fillSlots(event.text, event.members, editor.chart.members), 'Alpha！せーの！');
});

test('with no room at the position the insert returns null and leaves the chart and its history alone', () => {
  const rows = [
    [63.3, grid, 'The next beat, 63.75 s, is past the end the chart allows (63.5 s)'],
    [63.5, null, 'The position is already at the end the chart allows'],
    [Number.NaN, null, 'The position is not a number'],
    [Number.POSITIVE_INFINITY, grid, 'The position is not finite'],
  ];
  for (const [position, beat, message] of rows) {
    const editor = new CheerEditor(timeline());
    editor.insertMix(named, 10.1, grid, 'm2', { spans: [] });
    editor.undo();
    const before = editor.chart;
    assert.equal(editor.insertMix(named, position, beat, 'm2', { spans: [] }), null, message);
    assert.equal(editor.chart, before, message);
    assert.deepEqual([editor.canUndo, editor.canRedo, editor.hasUnsavedChanges], [false, true, false], message);
  }
});

test('each insert is one undo step, and redo puts the same rows back', () => {
  const editor = new CheerEditor(timeline());
  const original = editor.chart;
  const first = editor.insertMix(named, 10.1, grid, 'm2', { spans: [] });
  const afterFirst = editor.chart;
  const second = editor.insertMix(plain, 40, grid, 'm2', { spans: [] });
  const afterSecond = editor.chart;
  assert.deepEqual([first, second], [1, 2]);
  assert.equal(editor.hasUnsavedChanges, true);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.chart, afterFirst, 'One undo removes only the latest insert');
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.chart, original, 'A second undo restores the chart as it was');
  assert.deepEqual([editor.canUndo, editor.hasUnsavedChanges], [false, false], 'Two inserts took exactly two steps');
  assert.equal(editor.redo(), true);
  assert.deepEqual(editor.chart, afterFirst);
  assert.equal(editor.redo(), true);
  assert.deepEqual(editor.chart, afterSecond, 'Redo inserts the same row again');
  assert.equal(editor.canRedo, false);
});
