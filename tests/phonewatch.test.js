'use strict';
// Watching on a phone: 上一句 / 下一句, 重复这一段 and what the page opens in. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../lib/lyricsview.js');

const starts = [10, 15, 20.5, 30];

test('下一句: the next row, 1.5 s early; none after the last', () => {
  assert.equal(V.stepTarget(starts, 0, 1), 8.5);
  assert.equal(V.stepTarget(starts, 8.5, 1), 13.5); // just jumped to the first row: on to the second
  assert.equal(V.stepTarget(starts, 8.4, 1), 13.5); // a seek that lands a little short still counts
  assert.equal(V.stepTarget(starts, 12, 1), 13.5);
  assert.equal(V.stepTarget(starts, 16, 1), 19);
  assert.equal(V.stepTarget(starts, 29, 1), null);
  assert.equal(V.stepTarget(starts, 40, 1), null);
});

test('上一句: back to the row before, or to this row\'s start a while into it; before the first row, to 0', () => {
  assert.equal(V.stepTarget(starts, 14, -1), 8.5); // 0.5 s into the second row's lead-in: the row before
  assert.equal(V.stepTarget(starts, 18, -1), 13.5); // 4.5 s in: this row again
  assert.equal(V.stepTarget(starts, 13.5, -1), 8.5);
  assert.equal(V.stepTarget(starts, 9, -1), 0);
  assert.equal(V.stepTarget(starts, 2, -1), 0);
  assert.equal(V.stepTarget(starts, 60, -1), 28.5);
});

test('steps: rows starting together count once; unsorted and missing starts are handled; no rows, no step', () => {
  assert.equal(V.stepTarget([10, 10.02, 15], 8.5, 1), 13.5);
  assert.equal(V.stepTarget([15, NaN, 10], 0, 1), 8.5);
  // Rows 0.2 s apart are each reached, forward and back.
  assert.equal(V.stepTarget([10, 10.2, 15], 0, 1), 8.5);
  assert.equal(V.stepTarget([10, 10.2, 15], 8.5, 1), 8.7);
  assert.equal(V.stepTarget([10, 10.2, 15], 8.7, 1), 13.5);
  assert.equal(V.stepTarget([10, 10.2, 15], 8.7, -1), 8.5);
  assert.equal(V.stepTarget([10, 10.2, 15], 8.5, -1), 0);
  // Rows close together at the song's start: each its own place, not all at 0.
  assert.deepEqual(V.stepStarts([1, 1.2, 10]), [0, 0.2, 8.5]);
  assert.equal(V.stepTarget([1, 1.2, 10], 0, 1), 0.2);
  assert.equal(V.stepTarget([1, 1.2, 10], 0.2, 1), 8.5);
  assert.equal(V.stepTarget([1, 1.2, 10], 0.2, -1), 0);
  assert.equal(V.stepTarget([], 5, 1), null);
  assert.equal(V.stepTarget([], 5, -1), null);
  // A row starting within the lead of the song's start goes to 0, never below.
  assert.equal(V.stepTarget([1, 5], 0, 1), 3.5);
  assert.equal(V.stepTarget([1, 5], 3, -1), 0);
});

test('step rows: lines and cheers of a chart without lyrics; a stretch only when it holds a MIX, call or note', () => {
  const rows = [
    { kind: 'gap', start: 0, events: [{ event: { kind: 'part' } }] },
    { kind: 'line', start: 5, events: [] },
    { kind: 'gap', start: 9, events: [{ event: { kind: 'mix' } }] },
    { kind: 'gap', start: 20, events: [] },
    { kind: 'event', start: 30, events: [{ event: { kind: 'part' } }] },
    { kind: 'gap', start: 40, events: [{ event: { kind: 'note' } }] },
  ];
  assert.deepEqual(V.stepRows(rows).map(row => row.start), [5, 9, 30, 40]);
});

test('重复这一段: the row from 1.5 s early to its end, else the next start, else the song end', () => {
  const rows = [{ start: 10, end: 14 }, { start: 15 }, { start: 20.5 }];
  assert.deepEqual(V.loopSpan(rows, 0, 60), { start: 8.5, end: 14 });
  assert.deepEqual(V.loopSpan(rows, 1, 60), { start: 13.5, end: 20.5 });
  assert.deepEqual(V.loopSpan(rows, 2, 60), { start: 19, end: 60 });
  assert.deepEqual(V.loopSpan(rows, 2, 0), { start: 19, end: 24.5 });
  // Never shorter than a second; never before 0; never past the song.
  assert.deepEqual(V.loopSpan([{ start: 0.5, end: 0.6 }], 0, 60), { start: 0, end: 1.5 });
  assert.deepEqual(V.loopSpan([{ start: 58, end: 70 }], 0, 60), { start: 56.5, end: 60 });
  assert.equal(V.loopSpan(rows, 5, 60), null);
  assert.equal(V.loopSpan([{ start: NaN }], 0, 60), null);
});

test('the row being practised: the one whose lead-in has come', () => {
  assert.equal(V.stepIndex(starts, 0), -1);
  assert.equal(V.stepIndex(starts, 8.5), 0);
  assert.equal(V.stepIndex(starts, 13.4), 1);
  assert.equal(V.stepIndex(starts, 100), 3);
});

test('what a phone opens in; a computer keeps its own rules', () => {
  assert.equal(V.entryMode({ phone: false, hasContent: true }), null);
  assert.equal(V.entryMode({ phone: false, community: true }), null);
  assert.equal(V.entryMode({ phone: true, handoff: true, stored: 'watch', hasContent: true }), 'edit');
  assert.equal(V.entryMode({ phone: true, community: true, stored: 'edit' }), 'watch');
  assert.equal(V.entryMode({ phone: true, stored: 'edit', hasContent: true }), 'edit');
  assert.equal(V.entryMode({ phone: true, stored: 'watch', hasContent: false }), 'watch');
  assert.equal(V.entryMode({ phone: true, stored: 'junk', hasContent: true }), 'watch');
  assert.equal(V.entryMode({ phone: true, hasContent: true }), 'watch');
  assert.equal(V.entryMode({ phone: true, hasContent: false }), 'empty');
  assert.equal(V.entryMode(), null);
});

test('"⋯" on a phone: a sheet under a player in portrait, beside it in landscape, never over it', () => {
  const portrait = { width: 393, height: 660 };
  const above = { left: 0, top: 48, right: 393, bottom: 269, width: 393, height: 221 };
  assert.deepEqual(V.sheetBox(portrait, above), { left: 0, right: 0, maxHeight: 383 });
  // No player: the whole height but a margin at the top.
  assert.deepEqual(V.sheetBox(portrait, null), { left: 0, right: 0, maxHeight: 612 });
  assert.deepEqual(V.sheetBox(portrait, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }), { left: 0, right: 0, maxHeight: 612 });
  // Landscape: the side away from the player, the full height.
  const landscape = { width: 852, height: 393 };
  assert.deepEqual(V.sheetBox(landscape, { left: 59, top: 0, right: 471, bottom: 232, width: 412, height: 232 }), { left: 479, right: 0, maxHeight: 345 });
  assert.deepEqual(V.sheetBox(landscape, { left: 381, top: 0, right: 793, bottom: 232, width: 412, height: 232 }), { left: 0, right: 479, maxHeight: 345 });
  // Too little room under the player: null, and the caller places an ordinary menu.
  assert.equal(V.sheetBox({ width: 393, height: 400 }, above), null);
  // Whatever it returns keeps clear of the player.
  for (const [viewport, frame] of [[portrait, above], [landscape, { left: 59, top: 0, right: 471, bottom: 232, width: 412, height: 232 }]]) {
    const box = V.sheetBox(viewport, frame);
    const sheet = { left: box.left, right: viewport.width - box.right, top: viewport.height - box.maxHeight, bottom: viewport.height };
    const overlaps = sheet.left < frame.right && sheet.right > frame.left && sheet.top < frame.bottom && sheet.bottom > frame.top;
    assert.equal(overlaps, false);
  }
});

test('"⋯" sheet: a player running past the bottom leaves no room; the least room is enough', () => {
  assert.equal(V.sheetBox({ width: 393, height: 660 }, { left: 0, top: 400, right: 393, bottom: 900, width: 393, height: 500 }), null);
  const frame = { left: 0, top: 48, right: 393, bottom: 492, width: 393, height: 444 };
  assert.deepEqual(V.sheetBox({ width: 393, height: 660 }, frame), { left: 0, right: 0, maxHeight: 160 });
  assert.equal(V.sheetBox({ width: 393, height: 659 }, frame), null);
});
