'use strict';
// The video start the editor shows, remembers and writes (lib/video.js loadedSongStart, with the typed and
// shown forms in site/editor/videostart.js): one value for all three, however it was reached.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const VD = require('../lib/video.js');

const source = fs.readFileSync(path.join(__dirname, '../site/editor/videostart.js'), 'utf8');
const context = {};
vm.runInNewContext(source.replace(/export function /g, 'function ') + '\nthis.api = { parseSignedStart, formatSignedStart, startActions, typedStart };', context);
const { parseSignedStart, formatSignedStart, startActions, typedStart } = context.api;
// The page's songStartOf is exactly this, with the start the editor's time runs on (app.js).
const songStartOf = (video, offset) => VD.loadedSongStart(video, offset);

const link = VD.parseVideoLink('https://www.youtube.com/watch?v=abcdefghijk');

/** The page's start changes, as app.js makes them (setStart): to the millisecond, marked when not 0. */
function startAt(seconds) {
  const offset = Math.round(seconds * 1000) / 1000;
  return { video: { mode: 'youtube', link, marked: offset !== 0 }, offset };
}
/** What app.js keeps in this browser for it (rememberVideo), and what it would write into the file. */
const record = ({ video, offset }) => ({ link: video.link, offset, marked: video.marked === true });
function agree(state) {
  const shown = songStartOf(state.video, state.offset);
  const remembered = VD.recordStart(record(state));
  const written = VD.fileEntry(state.video.link, shown).start;
  assert.equal(remembered, shown);
  assert.equal(written, shown);
  return shown;
}

test('a first nudge from 0, without marking, is the start the file and this browser get', () => {
  assert.equal(agree(startAt(0 - 0.1)), -0.1);
  assert.equal(agree(startAt(0 + 0.1)), 0.1);
  // A case that once went wrong: a video never marked, already nudged, used to report 0 for the file.
  assert.equal(songStartOf({ mode: 'youtube', link, marked: false }, -0.1), -0.1);
});

test('nudges cross 0, add up over ten presses, and zero again is plain 0', () => {
  let offset = 0.2;
  for (let i = 0; i < 4; i++) offset = Math.round((offset - 0.1) * 10) / 10;
  assert.equal(agree(startAt(offset)), -0.2);
  for (let i = 0; i < 10; i++) offset = Math.round((offset + 0.1) * 10) / 10;
  assert.equal(agree(startAt(offset)), 0.8);
  const zero = startAt(0);
  assert.equal(zero.video.marked, false);
  assert.equal(agree(zero), 0);
});

test('a file start with milliseconds survives being restored and written back', () => {
  const file = [VD.fileEntry(link, 12.345)];
  const restored = { video: { mode: 'youtube', link, marked: true }, offset: Math.round(VD.fileStart(file[0]) * 1000) / 1000 };
  assert.equal(agree(restored), 12.345);
  assert.equal(VD.matchesFile(link, songStartOf(restored.video, restored.offset), file), true);
});

test('a file start of 12 s, set to 0 here, then restored from the file', () => {
  const file = [VD.fileEntry(link, 12)];
  const local = startAt(0);
  assert.equal(agree(local), 0);
  assert.equal(VD.matchesFile(link, songStartOf(local.video, local.offset), file), false);
  const restored = startAt(VD.fileStart(file[0]));
  assert.equal(agree(restored), 12);
  assert.equal(VD.matchesFile(link, songStartOf(restored.video, restored.offset), file), true);
});

test('there is no start while the video is loading, or for a video the page does not time', () => {
  assert.equal(songStartOf({ mode: 'youtube', link, loading: true }, 3), null);
  assert.equal(songStartOf({ mode: 'external' }, 3), null);
  assert.equal(songStartOf(null, 3), null);
  assert.equal(songStartOf({ mode: 'bilibili', link: { platform: 'bilibili' }, start: 5, songStart: -2 }, 9), -2);
});

test('a typed start: seconds, m:ss.s, a minus for a video that begins mid-song', () => {
  assert.equal(parseSignedStart('12'), 12);
  assert.equal(parseSignedStart('1:23.4'), 83.4);
  assert.equal(parseSignedStart('1：05'), 65);
  assert.equal(parseSignedStart('-0.5'), -0.5);
  assert.equal(parseSignedStart('−0:01.2'), -1.2);
  assert.equal(parseSignedStart(' 0.04 '), 0.04);
  assert.equal(parseSignedStart('12.345'), 12.345);
  assert.equal(parseSignedStart('-0'), 0);
  // The format's range: −7200 to 86400 s.
  assert.equal(parseSignedStart('7201'), 7201);
  assert.equal(parseSignedStart('-7200'), -7200);
  for (const bad of ['', 'abc', '1:60', '1:2:3', '86401', '-7201', '--1']) assert.equal(parseSignedStart(bad), null, bad);
});

test('a start as shown: tenths, with a minus only when it is below 0', () => {
  assert.equal(formatSignedStart(0), '0:00.0');
  assert.equal(formatSignedStart(83.4), '1:23.4');
  assert.equal(formatSignedStart(-1.2), '−0:01.2');
  assert.equal(formatSignedStart(-0.01), '0:00.0');
  assert.equal(parseSignedStart(formatSignedStart(-61.5)), -61.5);
});

test('"归零" only when the start is not 0; "恢复文件起点" only when the file gives another start', () => {
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(startActions(0, null)), { zero: false, fileStart: false });
  assert.deepEqual(plain(startActions(-0.2, null)), { zero: true, fileStart: false });
  assert.deepEqual(plain(startActions(12.3, null)), { zero: true, fileStart: false });
  // A file start of 12.345: offered from 0 and from a nudged start, not once it is the start in use.
  assert.deepEqual(plain(startActions(0, 12.345)), { zero: false, fileStart: true });
  assert.deepEqual(plain(startActions(12.245, 12.345)), { zero: true, fileStart: true });
  assert.deepEqual(plain(startActions(12.345, 12.345)), { zero: true, fileStart: false });
  // A file start of 0 is what "归零" already does.
  assert.deepEqual(plain(startActions(3, 0)), { zero: true, fileStart: false });
});

test('Enter on the start field as it opened keeps a start to the millisecond; an edit is read as typed', () => {
  for (const start of [2.125, -12.345, 0.049, 83.999]) {
    const shown = formatSignedStart(start);
    assert.equal(typedStart(shown, shown, start), start);
    assert.equal(typedStart(`  ${shown} `, shown, start), start);
  }
  assert.equal(typedStart('0:02.2', '0:02.1', 2.125), 2.2);
  assert.equal(typedStart('2.125', '0:02.1', 2.125), 2.125);
  assert.equal(typedStart('junk', '0:02.1', 2.125), null);
  // Without what it opened with, the text is all there is.
  assert.equal(typedStart('0:02.1', undefined, 2.125), 2.1);
});
