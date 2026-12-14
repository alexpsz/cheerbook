'use strict'; // Display, storage and export use the same start from loadedSongStart and videostart.js regardless of input method.
const { suite, checkEach, test, assert, expectAll } = require('./helpers.cjs'),
  VD = require('../lib/video.js');
let parseSignedStart, formatSignedStart, startActions, typedStart;
test.before(async () => {
  ({ parseSignedStart, formatSignedStart, startActions, typedStart } =
    await require('./fixtures/editor-module.cjs')('videostart'));
});
// The page's songStartOf is exactly this, with the start the editor's time runs on (app.js).
const songStartOf = (video, offset) => VD.loadedSongStart(video, offset),
  link = VD.parseVideoLink('https://www.youtube.com/watch?v=abcdefghijk');
/** The page's start changes, as app.js makes them (setStart): to the millisecond, marked when not 0. */ function startAt(
  seconds
) {
  const offset = Math.round(seconds * 1000) / 1000;
  return { video: { mode: 'youtube', link, marked: offset !== 0 }, offset };
}
/** What app.js keeps in this browser for it (rememberVideo), and what it would write into the file. */
const record = ({ video, offset }) => ({ link: video.link, offset, marked: video.marked === true });
function agree(state) {
  const shown = songStartOf(state.video, state.offset),
    remembered = VD.recordStart(record(state)),
    written = VD.fileEntry(state.video.link, shown).start;
  expectAll.equal(remembered, shown).equal(written, shown);
  return shown;
}
suite
  .test('a first nudge from 0, without marking, is the start the file and this browser get', () => {
    expectAll.equal(agree(startAt(0 - 0.1)), -0.1).equal(agree(startAt(0 + 0.1)), 0.1);
    assert.equal(
      songStartOf({ mode: 'youtube', link, marked: false }, -0.1),
      -0.1,
      'A nudge counts before marking the start'
    );
  })
  .test('nudges cross 0, add up over ten presses, and zero again is plain 0', () => {
    let offset = 0.2;
    for (let i = 0; i < 4; i++) offset = Math.round((offset - 0.1) * 10) / 10;
    assert.equal(agree(startAt(offset)), -0.2);
    for (let i = 0; i < 10; i++) offset = Math.round((offset + 0.1) * 10) / 10;
    assert.equal(agree(startAt(offset)), 0.8);
    const zero = startAt(0);
    expectAll.equal(zero.video.marked, false).equal(agree(zero), 0);
  })
  .from(
    'a file start with milliseconds survives being restored and written back',
    () => [VD.fileEntry(link, 12.345)],
    file => {
      const restored = {
        video: { mode: 'youtube', link, marked: true },
        offset: Math.round(VD.fileStart(file[0]) * 1000) / 1000,
      };
      expectAll
        .equal(agree(restored), 12.345)
        .equal(VD.matchesFile(link, songStartOf(restored.video, restored.offset), file), true);
    }
  )
  .from(
    'a file start of 12 s, set to 0 here, then restored from the file',
    () => [[VD.fileEntry(link, 12)], startAt(0)],
    ([file, local]) => {
      expectAll.equal(agree(local), 0).equal(VD.matchesFile(link, songStartOf(local.video, local.offset), file), false);
      const restored = startAt(VD.fileStart(file[0]));
      expectAll
        .equal(agree(restored), 12)
        .equal(VD.matchesFile(link, songStartOf(restored.video, restored.offset), file), true);
    }
  )
  .test('there is no start while the video is loading, or for a video the page does not time', () => {
    expectAll
      .equal(songStartOf({ mode: 'youtube', link, loading: true }, 3), null)
      .equal(songStartOf({ mode: 'external' }, 3), null);
    expectAll
      .equal(songStartOf(null, 3), null)
      .equal(songStartOf({ mode: 'bilibili', link: { platform: 'bilibili' }, start: 5, songStart: -2 }, 9), -2);
  })
  .test('a typed start: seconds, m:ss.s, a minus for a video that begins mid-song', () => {
    expectAll.equal(parseSignedStart('12'), 12).equal(parseSignedStart('1:23.4'), 83.4);
    expectAll
      .equal(parseSignedStart('1：05'), 65)
      .equal(parseSignedStart('-0.5'), -0.5)
      .equal(parseSignedStart('−0:01.2'), -1.2);
    expectAll
      .equal(parseSignedStart(' 0.04 '), 0.04)
      .equal(parseSignedStart('12.345'), 12.345)
      .equal(parseSignedStart('-0'), 0);
    expectAll
      .equal(parseSignedStart('7201'), 7201, 'Clamp to −7200 through 86400 seconds')
      .equal(parseSignedStart('-7200'), -7200);
    for (const bad of ['', 'abc', '1:60', '1:2:3', '86401', '-7201', '--1'])
      assert.equal(parseSignedStart(bad), null, bad);
  })
  .test('a start as shown: tenths, with a minus only when it is below 0', () => {
    expectAll
      .equal(formatSignedStart(0), '0:00.0')
      .equal(formatSignedStart(83.4), '1:23.4')
      .equal(formatSignedStart(-1.2), '−0:01.2');
    expectAll.equal(formatSignedStart(-0.01), '0:00.0').equal(parseSignedStart(formatSignedStart(-61.5)), -61.5);
  })
  .test('"归零" only when the start is not 0; "恢复文件起点" only when the file gives another start', () => {
    expectAll
      .deepEqual(startActions(0, null), { zero: false, fileStart: false })
      .deepEqual(startActions(-0.2, null), { zero: true, fileStart: false });
    assert.deepEqual(startActions(12.3, null), { zero: true, fileStart: false });
    assert.deepEqual(startActions(0, 12.345), { zero: false, fileStart: true }, 'Offer 12.345 unless already in use');
    expectAll
      .deepEqual(startActions(12.245, 12.345), { zero: true, fileStart: true })
      .deepEqual(startActions(12.345, 12.345), { zero: true, fileStart: false });
    assert.deepEqual(startActions(3, 0), { zero: true, fileStart: false }, 'Reset already offers zero');
  })
  .test('Enter on the start field as it opened keeps a start to the millisecond; an edit is read as typed', () => {
    checkEach([2.125, -12.345, 0.049, 83.999], formatSignedStart, (shown, start) =>
      expectAll.equal(typedStart(shown, shown, start), start).equal(typedStart(`  ${shown} `, shown, start), start)
    );
    expectAll.equal(typedStart('0:02.2', '0:02.1', 2.125), 2.2).equal(typedStart('2.125', '0:02.1', 2.125), 2.125);
    expectAll
      .equal(typedStart('junk', '0:02.1', 2.125), null)
      .equal(typedStart('0:02.1', undefined, 2.125), 2.1, 'Without an initial value, use only the text');
  });
