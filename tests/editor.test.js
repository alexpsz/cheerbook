'use strict';
// lib/editor.js against the cases of Liveglow's CheerEditorTests.swift, CheerWordTapsTests.swift,
// CheerShareFlowTests.swift and the band cases of CheerPresentationTests.swift, with the same
// made-up content; plus the file writer against a file Liveglow saved, and a check that the
// browser bundle loads without Node APIs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cheer = require('../lib/cheer');
const suggest = require('../lib/suggest');
const editorModule = require('../lib/editor');
const library = require('../spec/mix-library.json');

const {
  CheerEditor, keyFor, newChart, calibrationReaction, CALIBRATION_INTERVAL, wordTaps, wordTapLeadIn, wordTapPrompt,
  serialize, validateChart, shareOutcome, shareNote, shareOrigin, prepareForSharing, saveShareCredits, sharingOf,
  eventTitle, legibleColor, contrastOnBlack, bandItems, secondsUntilChange, accessibilityLabel, bandAnnouncements,
} = editorModule;

const songQuery = { id: 'local:1', title: 'Synthetic Anthem', artist: 'Fixture Unit', album: 'QA', duration: 200 };
const close = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);
const assertClean = chart => assert.deepEqual(validateChart(chart), { valid: true, errors: [], warnings: [] });

function editorWithMembers() {
  const editor = new CheerEditor(newChart(songQuery, 'Fixture Maker'));
  editor.addMember('Alpha', '#E4007F');
  editor.addMember('Beta', '#00A0E9');
  return editor;
}

// Stands in for lib/lyrics.js's `lyricIssues`: an event whose text holds a whole lyric line.
const lyricIssues = (chart, lyrics) => chart.events.flatMap((event, i) =>
  (typeof event.text === 'string' && lyrics.some(line => line.trim() && event.text.includes(line)) ? [{ code: 'lyricOverlap', path: `events[${i}].text` }] : []));
const share = (chart, lyrics, confirmed = false) => shareOutcome(chart, lyrics, confirmed, { lyricIssues });

// MARK: CheerEditorTests.swift

test('parseDuration reads clocks and seconds to the nearest millisecond', () => {
  for (const [input, seconds] of [
    ['3:45', 225], [' 03：45.5 ', 225.5], ['1：02:03', 3723], ['225', 225], ['225.5', 225.5],
    ['0.0005', 0.001], ['1.0005', 1.001], ['00:59.9999', 60], ['1:59:59.999', 7199.999],
    ['2:00:00', 7200], ['120:00', 7200], ['7200.0004', 7200],
  ]) assert.equal(editorModule.parseDuration(input), seconds, input);
  for (const input of [null, undefined, 225, {}, '', ' \t', '0', '0.0004', '-1', '+1', '.5', '5.',
    '3:60', '0:60:00', '0:00:60.1', '0.1:01', '0:01.5:00', '1::3', '1:2:3:4', ':1', '1:',
    '1: 20', '2e2', 'Infinity', '1秒', '2:00:00.001', '7200.0005']) {
    assert.equal(editorModule.parseDuration(input), null, String(input));
  }
});

test('place applies offset without compensation and undoes one event', () => {
  const editor = editorWithMembers();
  editor.edit(chart => { chart.offset = 1.25; });
  editor.compensation = 0.45;
  assert.equal(editor.place('part', 12, 15, { member: 'm2', echo: true }), 0);
  const before = editor.chart;
  assert.deepEqual(before.events, [{ start: 13.25, end: 16.25, kind: 'part', members: ['m2'] }]);
  assert.equal(editor.place('mix', 4, 6, { member: 'm1', echo: true }), 1);
  assert.deepEqual(editor.chart.events[1], { start: 5.25, end: 7.25, kind: 'mix', members: ['m1'] });
  editor.undo();
  assert.deepEqual(editor.chart, before);
  editor.redo();
  assert.equal(editor.chart.events.length, 2);
});

test('place selects members, echo and default spans by kind', () => {
  const editor = editorWithMembers();
  editor.edit(chart => { chart.offset = -2; });
  const placed = (kind, start, end, options) => {
    const index = editor.place(kind, start, end, options);
    return editor.chart.events[index];
  };
  assert.deepEqual(placed('mix', 1, 0, { member: 'unknown' }), { kind: 'mix', start: 0, end: 4 });
  assert.deepEqual(placed('mix', 1, 3), { kind: 'mix', start: 0, end: 1 });
  assert.deepEqual(placed('part', 5, NaN, { member: 'm2' }), { kind: 'part', start: 3, end: 5, members: ['m2'] });
  assert.deepEqual(placed('call', 5, Infinity, { echo: true, member: 'm1' }), { kind: 'call', start: 3, end: 4, echo: true });
  assert.deepEqual(placed('call', 5, 5.049, { echo: 1 }), { kind: 'call', start: 3, end: 4 });
  assert.deepEqual(placed('note', 5, undefined, { echo: true, member: 'm1' }), { kind: 'note', start: 3, end: 4 });
  assert.deepEqual(placed('note', 5, 5.05), { kind: 'note', start: 3, end: 3.05 });
  editor.edit(chart => { chart.offset = 0.1; });
  close(placed('note', 0.3, 0.35).end, 0.45);
  close(placed('note', 0.3, 0.3499999).end, 1.4);
});

test('place caps the end and rejects invalid spans without an edit', () => {
  const editor = new CheerEditor(newChart(songQuery, 'Fixture Maker'));
  assert.equal(editor.place('mix', 204.95, 210), 0);
  assert.equal(editor.chart.events[0].end, 205);
  assert.equal(editor.place('mix', 204, '204.5'), 1);
  assert.equal(editor.chart.events[1].end, 205);
  editor.undo();
  const before = editor.chart;
  for (const args of [['mix', 204.951, 210], ['note', 205], ['note', 206], ['bad', 0, 1],
    ['part', 0, 1], ['part', 0, 1, { member: 'unknown' }], ...[NaN, Infinity, -Infinity, '1', null].map(start => ['mix', start, 4])]) {
    assert.equal(editor.place(...args), null);
    assert.equal(editor.chart, before);
    assert.equal(editor.canRedo, true);
  }
});

test('editor keys map digits and kinds only', () => {
  assert.deepEqual(keyFor('1'), { member: 0 });
  assert.deepEqual(keyFor('9'), { member: 8 });
  assert.equal(keyFor('M'), 'mix');
  assert.equal(keyFor('c'), 'call');
  assert.equal(keyFor('n'), 'note');
  for (const character of ['x', ' ', '１', '', '12', '０']) assert.equal(keyFor(character), null, character);
  // The tenth member has 0, and P records for the current member (Liveglow's CheerEditor.Key reads the same).
  assert.deepEqual(keyFor('0'), { member: 9 });
  assert.equal(keyFor('p'), 'current');
  assert.equal(keyFor('P'), 'current');
});

test('holding a key records a span with reaction compensation', () => {
  const editor = editorWithMembers();
  assert.deepEqual(editor.chart.members.map(member => member.id), ['m1', 'm2']);
  assert.equal(editor.currentMember, 'm1');
  const pressed = editor.press({ member: 1 }, 10.15);
  const repeated = editor.press({ member: 1 }, 10.5);   // Key repeat is not a new span.
  const both = editor.press('mix', 11.15);              // Two keys at once record overlapping spans.
  assert.ok(pressed && !repeated && both);
  const mix = editor.release('mix', 14.15), part = editor.release({ member: 1 }, 20.15);
  assert.deepEqual(editor.chart.events[mix], { start: 11, end: 14, kind: 'mix', members: ['m2'] });
  assert.deepEqual(editor.chart.events[part], { start: 10, end: 20, kind: 'part', members: ['m2'] });
  // A tap gets the kind's default length; a digit without a member does nothing.
  editor.press('call', 30.15);
  const call = editor.release('call', 30.2);
  assert.deepEqual([editor.chart.events[call].start, editor.chart.events[call].end], [30, 31]);
  assert.equal(editor.press({ member: 5 }, 1), false);
  assert.equal(editor.release({ member: 5 }, 2), null);
  editor.press('note', 40);
  editor.cancelRecordings();
  assert.equal(editor.release('note', 41), null);
  assert.equal(editor.recordings.size, 0);
});

test('a member key may name the member by id', () => {
  const editor = editorWithMembers();
  assert.ok(editor.press({ member: 'm2' }, 5));
  assert.deepEqual([...editor.recordings.keys()], ['member:1']);
  assert.equal(editor.press({ member: 1 }, 6), false);   // The same key, held.
  const index = editor.release({ member: 'm2' }, 8);
  assert.deepEqual(editor.chart.events[index].members, ['m2']);
  assert.equal(editor.press({ member: 'nobody' }, 9), false);
});

test('editor times follow the file offset and stay in the song', () => {
  const editor = editorWithMembers();
  editor.edit(chart => { chart.offset = 1; });
  close(editor.fileTime(10), 10.85);
  editor.compensation = 0;
  assert.equal(editor.fileTime(-3), 0);
  assert.equal(editor.fileTime(Number.NaN), 1);
  // A tap near the end keeps its default length only up to the song's end + 5 s.
  editor.press('mix', 203);
  const index = editor.release('mix', 203.1);
  assert.equal(editor.chart.events[index].end, 205);
});

test('undo, redo and edits', () => {
  const editor = editorWithMembers();
  editor.press({ member: 0 }, 5); editor.release({ member: 0 }, 9);
  editor.press('call', 6); editor.release('call', 7);
  editor.updateEvent(1, { ...editor.chart.events[1], text: 'Hey!' });
  editor.nudge(1, { start: -0.05, end: 0.05 });
  close(editor.chart.events[1].start, 5.8);
  close(editor.chart.events[1].end, 6.9);
  assert.equal(editor.nudge(1, { start: 2 }), false);   // Would cross the end; refused without an undo step.
  close(editor.chart.events[1].start, 5.8);
  editor.undo();
  assert.equal(editor.chart.events[1].text, 'Hey!');
  close(editor.chart.events[1].start, 5.85);
  editor.undo();
  assert.equal(editor.chart.events[1].text, undefined);
  assert.ok(editor.canRedo);
  editor.redo(); editor.redo();
  close(editor.chart.events[1].start, 5.8);
  assert.ok(!editor.canRedo);
  editor.removeMember('m1');
  assert.deepEqual(editor.chart.events.map(event => event.kind), ['call']);
  assert.equal(editor.currentMember, 'm2');
  editor.removeEvent(0);
  assert.deepEqual(editor.chart.events, []);
  editor.undo();
  assert.equal(editor.chart.events.length, 1);
});

test('the chart is read-only outside edits, and edits may return a new chart', () => {
  const source = newChart(songQuery, 'Fixture Maker');
  const editor = new CheerEditor(source);
  source.song.title = 'Changed outside';
  assert.equal(editor.chart.song.title, 'Synthetic Anthem');   // The editor keeps its own copy.
  assert.throws(() => { editor.chart.events.push({}); }, TypeError);
  assert.equal(editor.edit(chart => ({ ...chart, offset: 2 })), true);
  assert.equal(editor.chart.offset, 2);
  assert.equal(editor.edit(() => {}), false);                    // No change, no undo step.
  assert.equal(editor.apply({ ...editor.chart, offset: 2 }), false);
  editor.undo();
  assert.equal(editor.chart.offset, 0);
  assert.ok(!editor.canUndo);
});

test('a new chart is the listener’s own work', () => {
  const chart = newChart(songQuery, 'Fixture Maker');
  assert.deepEqual(chart.song, { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 200, album: 'QA' });
  assert.equal(chart.credits.permission, 'original');
  assert.deepEqual(chart.credits.sources, [{ kind: 'self' }]);
  assert.equal(sharingOf(chart.credits), 'shareable');
  // No name is needed to keep a chart, only to share it.
  assertClean(newChart(songQuery, ''));
  assert.deepEqual(newChart(songQuery, '  ').credits.authors, []);
  assert.ok(validateChart(newChart(songQuery, ''), { sharing: true }).errors.some(found => found.code === 'authorMissing' && found.path === 'credits.authors'));
  assert.equal(newChart(songQuery, '', { generator: 'Other tool' }).generator, 'Other tool');
});

test('calibration takes the median lag', () => {
  const pulses = Array.from({ length: 10 }, (_, i) => i * CALIBRATION_INTERVAL);
  const taps = [0.18, 0.95, 1.79, 2.6, 3.4, 9.0];   // The last tap matches no pulse.
  close(calibrationReaction(taps, pulses), 0.19);
  assert.equal(calibrationReaction([0.2, 1.0, 1.8], pulses), null);
  close(calibrationReaction([0.38, 1.18, 1.98, 2.78], pulses), 0.38);
  assert.equal(calibrationReaction([0.7, 1.5, 2.3, 3.1], pulses), 0);   // Early taps clamp to 0.
});

test('sharing follows the permission and the lyrics', () => {
  const editor = editorWithMembers();
  editor.press('call', 6); editor.release('call', 7);
  editor.updateEvent(0, { ...editor.chart.events[0], text: '合成的歌词第一行' });
  const lyrics = ['合成的歌词第一行'];
  assert.deepEqual(share(editor.chart, lyrics), { kind: 'blocked', issues: [{ code: 'lyricOverlap', path: 'events[0].text' }] });
  editor.updateEvent(0, { ...editor.chart.events[0], text: 'Hey!' });
  const file = share(editor.chart, lyrics);
  assert.equal(file.kind, 'file');
  assert.deepEqual(cheer.parse(Buffer.from(file.text)).chart, editor.chart);

  editor.edit(chart => {
    chart.credits.permission = 'public-only';
    chart.credits.sources = [{ kind: 'video', title: 'Synthetic clip', url: 'https://example.com/v', retrieved: '2026-10-18' }];
  });
  const note = share(editor.chart, lyrics);
  assert.equal(note.kind, 'noteOnly');
  assert.ok(note.note.includes('视频 · Synthetic clip · https://example.com/v · 获取于 2026-10-18'));
  assert.ok(note.note.includes('授权：仅公开可见') && !note.note.includes('Hey!'));
  assert.equal(note.note, shareNote(editor.chart));
  const broken = { ...editor.chart, credits: { ...editor.chart.credits, authors: [] } };
  assert.deepEqual(share(broken, []), { kind: 'blocked', issues: [{ code: 'authorMissing', path: 'credits.authors' }] });
});

test('the share note lists the song, authors, permission and other sources', () => {
  const chart = newChart(songQuery, 'Fixture Maker');
  chart.credits = { authors: [{ name: '甲' }, { name: '乙' }], sources: [{ kind: 'self' }, { kind: 'call-sheet', url: 'https://example.com/c' }], permission: 'unknown', note: '合成说明' };
  assert.equal(shareNote(chart), [
    '映场应援 · 来源说明', '歌曲：Synthetic Anthem — Fixture Unit', '作者：甲、乙', '授权：未标明（应援数据只在制作者本机使用，此处只附来源）',
    '来源：', '- 粉丝 call 表 · https://example.com/c', '说明：合成说明', '',
  ].join('\n'));
});

test('typing into one field undoes as one step', () => {
  const editor = editorWithMembers();
  for (const name of ['A', 'Al', 'Ali']) editor.edit(chart => { chart.members[0].name = name; }, 'members[0].name');
  editor.edit(chart => { chart.members[1].name = 'B'; }, 'members[1].name');
  editor.undo();
  assert.deepEqual(editor.chart.members.map(member => member.name), ['Ali', 'Beta']);
  editor.undo();
  assert.deepEqual(editor.chart.members.map(member => member.name), ['Alpha', 'Beta']);
});

test('taps count only while the chart’s song plays', () => {
  const editor = editorWithMembers();
  assert.ok(editor.isEditing(songQuery));
  assert.ok(!editor.isEditing({ ...songQuery, title: 'Elsewhere' }) && !editor.isEditing(null));
  assert.ok(!editor.isEditing({ ...songQuery, duration: 230 }));
});

test('the editor knows unsaved work', () => {
  const editor = new CheerEditor(newChart(songQuery, 'Fixture Maker'));
  assert.ok(!editor.hasUnsavedChanges);
  editor.addMember('Alpha', '#E4007F');
  assert.ok(editor.hasUnsavedChanges);
  editor.markSaved();
  assert.ok(!editor.hasUnsavedChanges);
  editor.undo();
  assert.ok(editor.hasUnsavedChanges);
});

test('unchecked lyrics need confirmation to share', () => {
  const editor = editorWithMembers();
  editor.press('call', 6); editor.release('call', 7);
  editor.updateEvent(0, { ...editor.chart.events[0], text: 'Hey!' });
  assert.deepEqual(share(editor.chart, []), { kind: 'unchecked' });
  assert.deepEqual(share(editor.chart, ['', '  ']), { kind: 'unchecked' });
  assert.equal(share(editor.chart, [], true).kind, 'file');
  // Parts alone carry no text, so there is nothing to check.
  const partsOnly = editorWithMembers();
  partsOnly.press({ member: 0 }, 1); partsOnly.release({ member: 0 }, 5);
  assert.equal(share(partsOnly.chart, []).kind, 'file');
});

// MARK: CheerShareFlowTests.swift

function tappedChart() {
  const chart = newChart(songQuery, '');
  chart.members = [{ id: 'm1', name: 'Alpha', color: '#E4007F' }];
  chart.events = [{ start: 10, end: 20, kind: 'part', members: ['m1'] }, { start: 12, end: 13, kind: 'call', text: 'Hey!' }];
  return chart;
}

test('local copies need no name, but shared files do', () => {
  assertClean(tappedChart());
  assert.deepEqual(validateChart(tappedChart(), { sharing: true }).errors, [{ code: 'authorMissing', path: 'credits.authors' }]);
});

test('the share choice derives the permission', () => {
  const own = prepareForSharing(tappedChart(), '  灯海小队 ', { kind: 'selfMade' });
  assert.deepEqual(own.credits.authors, [{ name: '灯海小队' }]);
  assert.equal(own.credits.permission, 'original');
  assert.equal(sharingOf(own.credits), 'shareable');
  assert.equal(share(own, ['合成的歌词第一行']).kind, 'file');

  const link = 'https://example.com/clip';
  const agreed = prepareForSharing(tappedChart(), '灯海小队', { kind: 'referenced', link, consented: true });
  assert.equal(agreed.credits.permission, 'consented');
  assert.deepEqual(agreed.credits.sources, [{ kind: 'other', url: link }]);
  assert.equal(sharingOf(agreed.credits), 'shareable');

  const unsure = prepareForSharing(tappedChart(), '灯海小队', { kind: 'referenced', link, consented: false });
  assert.equal(unsure.credits.permission, 'public-only');
  assert.equal(sharingOf(unsure.credits), 'localOnly');
  const note = share(unsure, ['合成的歌词第一行']);
  assert.equal(note.kind, 'noteOnly');
  assert.ok(note.note.includes(link) && !note.note.includes('Hey!'));

  // No name, no share.
  assert.deepEqual(share(prepareForSharing(tappedChart(), ' ', { kind: 'selfMade' }), ['x']), { kind: 'blocked', issues: [{ code: 'authorMissing', path: 'credits.authors' }] });
  // An open licence stays when its author agreed; the step reads its own answers back.
  const licensed = tappedChart();
  licensed.credits = { authors: [{ name: 'A' }], sources: [{ kind: 'video', url: 'https://example.com/v' }], permission: 'open-license', license: 'CC-BY-4.0' };
  assert.deepEqual(shareOrigin(licensed.credits), { kind: 'referenced', link: 'https://example.com/v', consented: true });
  const kept = prepareForSharing(licensed, 'A', shareOrigin(licensed.credits));
  assert.equal(kept.credits.permission, 'open-license');
  assert.deepEqual(kept.credits.sources, licensed.credits.sources);
  assert.deepEqual(shareOrigin(tappedChart().credits), { kind: 'selfMade' });
  assert.deepEqual(shareOrigin(unsure.credits), { kind: 'referenced', link, consented: false });
  // The chart given is left alone.
  assert.deepEqual(licensed.credits.authors, [{ name: 'A' }]);
});

test('a personal edition keeps its full credits, canonicalizes a BV number and reopens from the local file', () => {
  const base = tappedChart();
  const authors = [{ name: '甲', url: 'https://example.com/a' }, { name: '乙' }];
  const reference = { kind: 'video', title: '合成现场', url: 'https://example.com/concert', retrieved: '2026-10-18' };
  base.credits = { authors, sources: [reference], permission: 'public-only' };
  const editor = new CheerEditor(base);
  const bv = 'BV1abc123DEF';
  const canonical = 'https://www.bilibili.com/video/' + bv + '/';
  const prepare = links => prepareForSharing(editor.chart, '替换作者', { kind: 'selfMade', referenceLinks: links });
  assert.equal(saveShareCredits(editor, prepare([reference.url, bv, canonical])), true);
  const reopened = new CheerEditor(cheer.parse(new TextEncoder().encode(serialize(editor.chart))).chart);
  assert.deepEqual(shareOrigin(reopened.chart.credits), { kind: 'selfMade' });
  assert.deepEqual(reopened.chart.credits.authors, authors);
  assert.deepEqual(reopened.chart.credits.references, [reference, { kind: 'other', url: canonical }]);
  assert.deepEqual(reopened.chart.events, base.events);
  const before = editor.chart;
  assert.equal(saveShareCredits(editor, prepare(['BV1abc'])), false);
  assert.strictEqual(editor.chart, before);
  assert.equal(saveShareCredits(editor, prepare([])), true);
  assert.equal(editor.chart.credits.references, undefined);
});

test('draft repost edits retain source details, other authors and existing licence', () => {
  const chart = tappedChart();
  const authors = [{ name: '甲' }, { name: '乙', url: 'https://example.com/b' }];
  const sources = [{ kind: 'official', title: '线下说明' }, { kind: 'video', title: '参考现场', url: 'https://example.com/a' },
    { kind: 'call-sheet', title: '现场记录', url: 'https://example.com/b' }];
  chart.credits = { authors, sources, references: [{ kind: 'video', title: '参考资料' }], permission: 'open-license', license: 'CC-BY-4.0' };
  const editor = new CheerEditor(chart);
  assert.deepEqual(prepareForSharing(editor.chart, '甲、乙', shareOrigin(chart.credits)).credits, chart.credits);
  const corrected = prepareForSharing(editor.chart, '甲、乙', { kind: 'referenced', link: 'https://example.com/fixed', consented: true });
  assert.deepEqual(corrected.credits.sources[0], { ...sources[1], url: 'https://example.com/fixed' });
  const revised = prepareForSharing(editor.chart, '甲、乙', { kind: 'referenced', link: sources[2].url, consented: true });
  assert.equal(saveShareCredits(editor, revised), true);
  assert.equal(editor.chart.credits.permission, 'open-license');
  assert.equal(editor.chart.credits.license, chart.credits.license);
  assert.deepEqual(editor.chart.credits.authors, authors);
  assert.deepEqual(editor.chart.credits.sources, [sources[2], sources[0]]);
  assert.deepEqual(editor.chart.credits.references, chart.credits.references);
  const published = new CheerEditor({ ...chart, submittedBy: { name: '投稿者' } });
  assert.deepEqual(prepareForSharing(published.chart, '甲', { kind: 'selfMade', referenceLinks: [] }), published.chart);
  assert.equal(saveShareCredits(published, revised), false);
  assert.deepEqual(published.chart.credits, chart.credits);
});

test('the share step takes lyricIssues from lib/lyrics.js unless given one', () => {
  let calls = 0;
  const counting = (chart, lyrics) => { calls++; return lyricIssues(chart, lyrics); };
  assert.equal(shareOutcome(tappedChart(), ['合成的歌词第一行'], false, { lyricIssues: counting }).kind, 'blocked');   // No author: not compared.
  assert.equal(calls, 0);
  const named = prepareForSharing(tappedChart(), 'A', { kind: 'selfMade' });
  assert.equal(shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues: counting }).kind, 'file');
  assert.equal(calls, 1);
  // Only overlaps block; other issues from the comparison are left to `cannotCheckLyrics`.
  assert.equal(shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues: () => [{ code: 'lyricsUnchecked', path: '' }] }).kind, 'file');
});

test('a niconico entry the reader would skip opens, but blocks sharing, named by its video', () => {
  const named = prepareForSharing(tappedChart(), 'A', { kind: 'selfMade' });
  // As a restored draft or an old file may hold them: the second breaks a rule of a platform added within v1.
  named.videos = [{ platform: 'youtube', id: 'Synth0Video', start: 2 }, { platform: 'niconico', id: 'sm9', page: 2 }, { platform: 'niconico', id: 'sm0' }];
  assert.equal(validateChart(named).valid, true);
  const outcome = shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues });
  assert.equal(outcome.kind, 'blocked');
  assert.deepEqual(outcome.issues, [{ code: 'unusableVideo', path: 'videos[1]', detail: 'videoPage' }, { code: 'unusableVideo', path: 'videos[2]', detail: 'videoID' }]);
  assert.equal(require('../lib/messages').issueMessage(outcome.issues[1]),
    '第 3 个对时视频：这个视频条目不能用：编号不对，niconico 是 sm、so 或 nm 后接 1 到 12 位数字、首位不是 0（如 sm9）。已跳过这个视频，时间轴照常打开；改正后重新附带这个视频，或者删掉它。');
  // Corrected, it shares.
  named.videos = [named.videos[0], { platform: 'niconico', id: 'sm9' }];
  assert.equal(shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues }).kind, 'file');
});

test('a public-only draft with an unusable video can still download its source note', () => {
  const chart = prepareForSharing(tappedChart(), '合成作者', {
    kind: 'referenced', link: 'https://example.com/source', consented: false,
  });
  const expected = shareOutcome(chart);
  assert.equal(expected.kind, 'noteOnly');
  chart.videos = [{ platform: 'niconico', id: 'sm9', page: 2 }];
  assert.deepEqual(shareOutcome(chart), expected);
  chart.credits.note = '这是一段用来回归测试的合成歌词';
  assert.equal(shareOutcome(chart, [chart.credits.note]).issues[0].code, 'lyricOverlap');
  chart.credits.authors = [];
  assert.equal(shareOutcome(chart).issues[0].code, 'authorMissing');
});

// MARK: CheerWordTapsTests.swift

const tapGrid = suggest.makeGrid(0.5, 0, 'taps');                       // 120 BPM.
const truth = Array.from({ length: 8 }, (_, i) => 194 + 0.5 * i);         // One word a beat.
const jitter = [0.03, -0.04, 0.02, 0, -0.03, 0.04, -0.02, 0.01];
const late = 0.15;                                                       // The listener's reaction time.
const presses = (times = truth) => times.map((time, i) => time + late + jitter[i % 8]);
const steps = truth.map(time => time - 194);
const synthetic = (events, offset = 0) => ({
  song: { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 240 }, offset, members: [], events,
  credits: { authors: [], sources: [], permission: 'original' },
});

test('word taps snap back to the beat', () => {
  const result = wordTaps(presses(), 8, late, tapGrid, null);
  assert.equal(result.start, 194);
  assert.deepEqual(result.steps, steps);
  assert.deepEqual([result.snapped, result.unsnapped, result.filled, result.dropped], [8, 0, 0, 0]);
  assert.equal(result.end, 198);   // The last word plus one average step.
  assert.equal(result.summary, '已对齐 8 个词到节拍（BPM 120）');
  assert.equal(result.gridFromPresses, false);
});

test('word taps find the tempo on their own', () => {
  const result = wordTaps(presses(), 8, late, null, null);
  assert.ok(result.gridFromPresses && Math.abs(result.grid.bpm - 120) < 1.5);
  assert.equal(result.snapped, 8);
  assert.ok(result.steps.every((step, i) => Math.abs(step - steps[i]) < 0.03));
  // Too few presses for a grid: kept as pressed.
  const two = wordTaps([10.15, 10.65], 2, late, null, null);
  assert.equal(two.grid, null);
  assert.equal(two.summary, '已记录 2 个词');
});

test('word taps leave a stray press where it was', () => {
  const stray = presses();
  stray[3] += 0.2;   // 0.2 s off a 0.5 s beat, more than a quarter beat.
  const result = wordTaps(stray, 8, late, tapGrid, null);
  assert.deepEqual([result.snapped, result.unsnapped], [7, 1]);
  close(result.steps[3], 1.5 + 0.2);
  assert.ok(result.summary.includes('1 个词偏离较大，未吸附'));
});

test('word taps handle too many or too few presses', () => {
  const more = wordTaps(presses([...truth, 198, 198.5]), 8, late, tapGrid, null);
  assert.equal(more.steps.length, 8);
  assert.equal(more.dropped, 2);
  assert.ok(more.summary.includes('多按的 2 下已忽略'));
  const fewer = wordTaps(presses().slice(0, 5), 8, late, tapGrid, null);
  assert.equal(fewer.filled, 3);
  assert.deepEqual(fewer.steps, steps);   // The rest at the average step.
  assert.ok(fewer.summary.includes('少按了 3 下'));
  assert.equal(wordTaps([], 8, late, tapGrid, null), null);
  assert.equal(wordTaps(presses(), 0, late, tapGrid, null), null);
});

test('word taps never run into the next line', () => {
  const result = wordTaps(presses(), 8, late, tapGrid, 197.75);
  assert.equal(result.end, 197.75);
  assert.equal(result.steps.at(-1), 3.5);
  // Without compensation the words would land a beat-fraction late, and snap only by luck.
  const raw = wordTaps(presses(), 8, 0, tapGrid, null);
  assert.ok(raw.snapped < 8 || raw.start !== 194);
});

test('word taps are one undo step', () => {
  const editor = new CheerEditor(synthetic([{ start: 193, end: 210, kind: 'mix', text: 'A！B！C！D！E！F！G！H！' }], 0.5), { compensation: late });
  const lyricSpans = [{ start: 186, end: 193.5, estimated: false }, { start: 203, end: 207, estimated: false }];
  const result = editor.applyWordTaps(0, presses(), tapGrid, lyricSpans);
  assert.equal(result.end, 198);
  // Chart times are playback times plus the chart's offset.
  const event = editor.chart.events[0];
  assert.deepEqual([event.start, event.end, event.steps.length, event.tapped], [194.5, 198.5, 8, true]);
  assertClean(editor.chart);
  editor.undo();
  assert.equal(editor.chart.events[0].start, 193);
  assert.equal(editor.chart.events[0].steps, undefined);
  // An event without words, or out of range, is left alone.
  assert.equal(editor.applyWordTaps(5, presses(), tapGrid, []), null);
});

test('word tapping starts from the line before', () => {
  const lyricSpans = [{ start: 190, end: 192.9, estimated: false }, { start: 203, end: 207, estimated: false }];
  assert.equal(wordTapLeadIn(198, lyricSpans, tapGrid), 189.5);
  assert.equal(wordTapLeadIn(198, lyricSpans, null), 189.4);
  assert.equal(wordTapLeadIn(230, lyricSpans, tapGrid), 227.5);  // The line before is 27 s back: the 2.5 s run-up alone.
  assert.equal(wordTapLeadIn(1, lyricSpans, tapGrid), 0);
  // An intro with back-to-back MIXes and no lyrics yet: start a beat before the cheer before it.
  assert.ok(Math.abs(wordTapLeadIn(3.1, lyricSpans, tapGrid, [0.6, 6]) - 0.1) < 1e-9);
  // A cheer too close to give a run-up is skipped for the next one back, or for the run-up alone.
  assert.equal(wordTapLeadIn(198, lyricSpans, tapGrid, [197]), 189.5);
  assert.equal(wordTapLeadIn(50, [], tapGrid, [49]), 47.5);
  // The run-up is never shorter than two beats of a slow song.
  assert.equal(wordTapLeadIn(50, [], { beat: 1.5 }), 47);
  const editor = new CheerEditor(synthetic([{ start: 198, end: 200, kind: 'mix', text: 'A！B！C！D！E！F！G！H！' }]), { compensation: late });
  const applied = editor.applyWordTaps(0, presses(), tapGrid, lyricSpans);
  assert.equal(applied.start, 194);
  assert.deepEqual([editor.chart.events[0].start, editor.chart.events[0].end], [194, 198]);
});

test('the tapping prompt counts in and steps', () => {
  const at = (count, position) => wordTapPrompt(count, 12, position, 194, 0.5);
  assert.deepEqual(at(0, 190), { kind: 'waiting' });
  assert.deepEqual(at(0, 193.2), { kind: 'countdown', value: 2 });
  assert.deepEqual(at(0, 193.5), { kind: 'countdown', value: 1 });
  assert.deepEqual(at(0, 193.9), { kind: 'countdown', value: 1 });
  assert.deepEqual(at(0, 194.2), { kind: 'next', index: 0 });   // Late is fine: the first word is still next.
  assert.deepEqual(at(3, 195), { kind: 'next', index: 3 });
  assert.deepEqual(at(11, 199), { kind: 'next', index: 11 });
  assert.deepEqual(at(12, 199.5), { kind: 'done' });
  assert.deepEqual(at(14, 199.5), { kind: 'done' });
  assert.deepEqual(wordTapPrompt(0, 4, 9, 10, Number.NaN), { kind: 'countdown', value: 2 });   // 0.6 s without a beat.
});

test('a tapped mark keeps its start when aligned', () => {
  const lyricSpans = [{ start: 186, end: 193.5, estimated: false }, { start: 197, end: 201, estimated: false }];   // The next line comes early.
  const editor = new CheerEditor(synthetic([
    { start: 190, end: 210, kind: 'mix', text: 'A！B！C！D！E！F！G！H！' }, { start: 220, end: 230, kind: 'mix', text: 'A！B！' },
  ]), { compensation: late });
  editor.applyWordTaps(0, presses(), tapGrid, []);   // Tapped at 194–198.
  assert.deepEqual([editor.chart.events[0].tapped, editor.chart.events[0].start, editor.chart.events[0].end], [true, 194, 198]);
  const tappedSteps = editor.chart.events[0].steps;
  // Aligning keeps the start and the words; only the end that runs into the next line comes back.
  editor.fitToLyricGap(0, lyricSpans, tapGrid);
  assert.equal(editor.chart.events[0].start, 194);
  assert.deepEqual(editor.chart.events[0].steps, tappedSteps);
  assert.equal(editor.chart.events[0].end, 197.55);   // Just after its last word.
  editor.fitAllMixToLyricGaps(lyricSpans, tapGrid);
  assert.equal(editor.chart.events[0].start, 194);
  assert.deepEqual(editor.chart.events[0].steps, tappedSteps);
  // The mark travels in the file.
  const named = { ...editor.chart, credits: { ...editor.chart.credits, authors: [{ name: 'Fixture Maker' }] } };
  const loaded = cheer.parse(Buffer.from(serialize(named)));
  assert.ok(loaded.chart.events.some(event => event.tapped === true) && loaded.chart.events.some(event => event.tapped === undefined));
  // Asked for, the start moves out of a sung line, the words spread again and the mark goes.
  editor.fitToLyricGap(0, [{ start: 190, end: 195.5, estimated: false }, { start: 203, end: 207, estimated: false }], null, { movingStart: true });
  assert.equal(editor.chart.events[0].start, 195.5);
  assert.notDeepEqual(editor.chart.events[0].steps, tappedSteps);
  assert.equal(editor.chart.events[0].tapped, undefined);
});

// MARK: CheerPresentationTests.swift (the band)

const timeline = {
  song: { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 60 }, offset: 0,
  members: [{ id: 'a', name: 'Alpha', color: '#E4007F' }, { id: 'b', name: 'Beta', color: '#101010' }],
  events: [
    { start: 0, end: 10, kind: 'part', members: ['a'] }, { start: 10, end: 20, kind: 'part', members: ['b'] },
    { start: 1, end: 3, kind: 'mix', text: 'Go {name}!', members: ['a'] },
    { start: 12, end: 13, kind: 'call', text: 'Hey!' },
    { start: 14, end: 16, kind: 'call', echo: true },
    { start: 30, end: 31, kind: 'note', text: 'Lights' },
  ],
  credits: { authors: [{ name: 'Fixture Maker' }], sources: [], permission: 'original' },
};
const content = { lines: [{ start: 0, text: 'L1' }, { start: 4, text: 'L2' }, { start: 11, text: 'L3' }, { start: 14, text: 'Sing along' }, { start: 17, text: 'L5' }] };
const band = (chart, time, options = {}) => bandItems(chart, time, { lyrics: content, lead: 2, library, ...options });

test('the band shows current events and singers', () => {
  const now = band(timeline, 1.5, { hint: 15 });
  assert.deepEqual(now.singers.map(singer => singer.name), ['Alpha']);
  assert.deepEqual(now.current.map(item => item.text), ['Go Alpha!']);
  assert.equal(now.current[0].label, 'MIX');
  // The call at 12 s is within a 15 s hint window; seconds stay out of the screen-reader text.
  assert.equal(now.upcoming.label, 'Call');
  assert.equal(now.countdown, 11);
  assert.ok(!now.imminent && !now.showsUpcomingText);
  assert.equal(accessibilityLabel(now), '演唱：Alpha。MIX：Go Alpha!。下一条，Call：Hey!');
  const quiet = band(timeline, 40);
  assert.ok(quiet.isEmpty);
  assert.equal(accessibilityLabel(quiet), '应援：暂无');
});

test('a sing-along shows the listener’s own lyric', () => {
  const now = band(timeline, 14.5);
  assert.deepEqual(now.current.map(item => item.label), ['跟唱']);
  assert.deepEqual(now.current.map(item => item.text), ['Sing along']);
  assert.deepEqual(band(timeline, 14.5, { lyrics: { lines: [] } }).current.map(item => item.text), ['']);
  assert.deepEqual(band(timeline, 14.5, { lyrics: null }).current.map(item => item.text), ['']);
  // Lyric lines are taken to cheer time with the chart offset and the listener's own offset.
  const shifted = { ...timeline, offset: 0.5 };
  assert.deepEqual(band(shifted, 14.5, { userOffset: 0.3 }).current.map(item => item.text), ['L3 / Sing along']);
});

test('practice preview counts down and wakes on time', () => {
  // In practice mode notes count too; the words show within the lead (at least 3 s), and it looks
  // as far ahead as its lead when that beats the everyday 5 s hint.
  assert.equal(band(timeline, 20, { practice: true }).upcoming, null);
  const early = band(timeline, 20, { practice: true, lead: 10 });
  assert.equal(early.upcoming.text, 'Lights');
  assert.equal(early.countdown, 10);
  assert.ok(early.showsUpcomingText);
  const hinted = band(timeline, 25.5, { practice: true });
  assert.equal(hinted.countdown, 5);
  assert.ok(!hinted.showsUpcomingText);
  const near = band(timeline, 27.5, { practice: true });
  assert.equal(near.countdown, 3);
  assert.ok(near.imminent && near.showsUpcomingText);
  assert.equal(accessibilityLabel(near), '提示：Lights 即将开始');
  close(secondsUntilChange(timeline, 26, { practice: true, lead: 2 }), 1);
  close(secondsUntilChange(timeline, 28.3, { practice: true, lead: 2 }), 0.7);
  close(secondsUntilChange(timeline, 28, { practice: true, lead: 2 }), 1);
  close(secondsUntilChange(timeline, 26, { practice: false, lead: 2 }), 4);
  assert.equal(secondsUntilChange(timeline, 31, { practice: true, lead: 2 }), null);
  // Outside practice mode a note is not previewed, and with nothing coming the band is empty.
  const quiet = band(timeline, 28.3);
  assert.ok(quiet.upcoming === null && quiet.isEmpty);
});

test('announcements read only newly started events', () => {
  const before = band(timeline, 0.5, { practice: true });
  const during = band(timeline, 1.5, { practice: true });
  assert.deepEqual(bandAnnouncements(before, during), ['MIX：Go Alpha!']);
  assert.deepEqual(bandAnnouncements(during, during), []);
  assert.deepEqual(bandAnnouncements(null, during), ['MIX：Go Alpha!']);
});

test('member colours are lifted until legible on the dark backdrop', () => {
  assert.ok(contrastOnBlack(legibleColor('#101010', false)) >= 3);
  assert.ok(contrastOnBlack(legibleColor('#101010', true)) >= 4.5);
  assert.equal(legibleColor('#E4007F', true), '#e4007f');
  assert.equal(legibleColor('#FFFFFF', true), '#ffffff');
  assert.equal(legibleColor('#fff'), '#ffffff');
  assert.equal(legibleColor('not a colour'), '#ffffff');
  assert.deepEqual(band(timeline, 15).singers, [{ id: 'b', name: 'Beta', color: legibleColor('#101010', false) }]);
});

const mixTimeline = {
  song: { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 60 }, offset: 0, members: [],
  events: [{ start: 20, end: 26, kind: 'mix', text: '有明！十六夜！朧月！' }, { start: 40, end: 44, kind: 'mix', text: 'A！B！', steps: [0, 3] }],
  credits: { authors: [], sources: [], permission: 'original' },
};

test('a MIX lights word by word', () => {
  const at = time => band(mixTimeline, time).current[0];
  assert.deepEqual(at(20.5).words, ['有明！', '十六夜！', '朧月！']);
  assert.deepEqual(at(20.5).steps, [20, 22, 24]);
  assert.equal(at(20.5).activeWord, 0);
  assert.equal(at(23.5).activeWord, 1);
  assert.equal(at(25.9).activeWord, 2);
  assert.equal(at(42).activeWord, 0);
  assert.equal(at(43.1).activeWord, 1);   // Stored steps win.
  // The band wakes for each word, and a new word is not a new event for the screen reader.
  close(secondsUntilChange(mixTimeline, 20.5, { lead: 2 }), 1.5);
  assert.deepEqual(bandAnnouncements(band(mixTimeline, 20.5), band(mixTimeline, 23.5)), []);
});

test('a countdown leads into the MIX', () => {
  const at = time => band(mixTimeline, time);
  assert.ok(at(2).isEmpty && at(14.5).isEmpty);   // Beyond 5 s: nothing drawn.
  assert.equal(at(15.5).upcoming.label, 'MIX');
  assert.equal(at(15.5).countdown, 5);
  assert.ok(!at(15.5).imminent);
  assert.ok(at(17.2).countdown === 3 && at(17.2).imminent);
  assert.equal(at(18.5).countdown, 2);
  assert.equal(at(19.9).countdown, 1);
  assert.equal(accessibilityLabel(at(18.5)), '有明！十六夜！… 即将开始');
  close(secondsUntilChange(mixTimeline, 2, { lead: 2 }), 13);   // Enters the window at 15 s.
  // The listener can ask for an earlier hint (3–15 s); below 3 the countdown still shows.
  const early = band(mixTimeline, 8, { hint: 12 });
  assert.ok(early.countdown === 12 && !early.imminent);
  assert.equal(band(mixTimeline, 17.5, { hint: 1 }).countdown, 3);
  close(secondsUntilChange(mixTimeline, 17.2, { lead: 2 }), 0.8);
});

test('the plate shows only for something to call', () => {
  const at = time => band(timeline, time);
  assert.ok(at(1.5).needsPlate);                                                   // A MIX now.
  assert.ok(at(7.5).singers.map(singer => singer.name).join() === 'Alpha' && at(7.5).needsPlate);   // A call 4.5 s ahead.
  assert.ok(at(5).singers.map(singer => singer.name).join() === 'Alpha' && !at(5).needsPlate);      // 7 s ahead is beyond the hint.
  assert.ok(!at(18).needsPlate && !at(18).isEmpty);                                // Beta sings, nothing to call.
  assert.ok(!at(40).needsPlate && at(40).isEmpty);
});

test('the countdown names the next event', () => {
  const roster = { members: [{ id: 'a', name: 'Alpha', color: '#e4007f' }] };
  const oborozuki = suggest.mixEvent(suggest.entryById(library, 'oborozuki'), 0, 16, null);
  assert.equal(eventTitle(oborozuki, roster, library), '朧月MIX');                  // The library's name.
  const ppph = suggest.mixEvent(suggest.entryById(library, 'ppph'), 0, 8, null);
  assert.equal(eventTitle(ppph, roster, library), 'PPPH');                         // A library call, by its text.
  assert.equal(eventTitle({ start: 0, end: 4, kind: 'mix', text: '有明！十六夜！朧月！', name: '我的 MIX' }, roster, library), '我的 MIX');
  assert.equal(eventTitle({ start: 0, end: 4, kind: 'mix', text: '有明！十六夜！朧月！' }, roster, library), '有明！十六夜！…');
  assert.equal(eventTitle({ start: 0, end: 4, kind: 'mix', text: '虎！火！' }, roster, library), '虎！火！');
  assert.equal(eventTitle({ start: 0, end: 1, kind: 'call', text: '{name}大好き！ずっと一緒！', members: ['a'] }, roster, library), 'Call：Alpha大好き…');
  assert.equal(eventTitle({ start: 0, end: 1, kind: 'call', echo: true }, roster, library), '跟唱');
  assert.equal(eventTitle({ start: 0, end: 1, kind: 'note', text: '' }, roster, library), '提示');
  assert.equal(eventTitle({ start: 0, end: 1, kind: 'part', members: ['a'] }, roster, library), '演唱');
  assert.equal(eventTitle({ start: 0, end: 4, kind: 'mix', text: '虎！火！', mixRef: 'tradition:standard', name: ' ' }, null, null), '虎！火！');
  // A name is for a MIX or call, short and on one line.
  const named = {
    song: { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 60 }, offset: 0, members: roster.members,
    events: [{ start: 1, end: 3, kind: 'mix', text: '虎！火！', name: '我的 MIX' }, { start: 4, end: 5, kind: 'note', text: 'Lights', name: 'x' },
      { start: 6, end: 7, kind: 'call', text: 'Hey!', name: '长'.repeat(33) }],
    credits: { authors: [{ name: 'Fixture Maker' }], sources: [], permission: 'original' },
  };
  assert.deepEqual(validateChart(named).errors.filter(found => found.code === 'eventName').map(found => found.path), ['events[1].name', 'events[2].name']);
  const valid = { ...named, events: named.events.slice(0, 1) };
  assert.equal(cheer.parse(Buffer.from(serialize(valid))).chart.events[0].name, '我的 MIX');
  // The band item carries the same title, and library readings with names filled.
  const item = band({ ...timeline, events: [suggest.mixEvent(suggest.entryById(library, 'gachikoi'), 0, 40, 'a')] }, 1).current[0];
  assert.equal(item.title, 'ガチ恋口上');
  assert.ok(item.text.includes('やっぱりAlphaはかわいいよ'));
  assert.equal(item.kana[1], 'やっぱりAlphaはかわいいよ');
  assert.equal(item.romaji.length, item.words.length);
  // A file saved before スタンダードMIX's opening changed (2026-11-30) keeps the old text with
  // mixRef standard: it is still called スタンダードMIX and shows the old opening's readings.
  const yossha = suggest.entryById(library, 'standard-yossha');
  const old = { start: 0, end: 8, kind: 'mix', text: '（よっしゃー！いくぞー！）タイガー！ファイヤー！サイバー！ファイバー！ダイバー！バイバー！ジャージャー！', mixRef: 'tradition:standard' };
  const oldItem = band({ ...timeline, events: [old] }, 1).current[0];
  assert.equal(oldItem.title, 'スタンダードMIX');
  assert.deepEqual(oldItem.kana, yossha.readings.kana);
  assert.deepEqual(oldItem.romaji, yossha.readings.romaji);
  assert.equal(oldItem.romaji[0], 'Yossha');
});

// MARK: Editing a library MIX or call word by word

const applied = (event, patch) => {
  const next = { ...event, ...patch };
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  return next;
};

test('dropping words of a library call keeps the other words’ readings and times, and names it as changed', () => {
  const entry = suggest.entryById(library, 'haiseno-oi');
  const call = suggest.mixEvent(entry, 10, 14, null);
  assert.deepEqual(editorModule.libraryOrigin(call, library), { entry, edited: false });
  // Drop おーい！ then おい！: the short intro form.
  const once = applied(call, editorModule.removeWordPatch(call, 1, library));
  const short = applied(once, editorModule.removeWordPatch(once, 1, library));
  assert.equal(short.text, 'はいせーの！おいおいおいおい！');
  assert.deepEqual(short.readings, { kana: ['はいせーの', 'おいおいおいおい'], romaji: ['Hai sēno', 'Oioioioi'] });
  assert.deepEqual(short.steps, [0, 3]);
  assert.equal(short.start, 10);
  assert.equal(short.name, 'はいせーの（おーいおい）（改）');
  assert.equal(eventTitle(short, null, library), 'はいせーの（おーいおい）（改）');
  assert.deepEqual(editorModule.libraryOrigin(short, library), { entry, edited: true });
  assert.ok(validateChart(synthetic([short])).valid);
  // The last word cannot go, and a sing-along has none.
  const single = applied(short, editorModule.removeWordPatch(short, 0, library));
  assert.equal(editorModule.removeWordPatch(single, 0, library), null);
  assert.equal(editorModule.removeWordPatch({ start: 0, end: 2, kind: 'call', echo: true }, 0, library), null);
  // Typing the library text back restores it: no name of ours, the library's readings, no stale steps.
  const back = applied(short, editorModule.retextPatch(short, entry.text, library));
  assert.deepEqual(back, call);
  // A name the user chose stays.
  const own = { ...call, name: '前奏用' };
  assert.equal(applied(own, editorModule.removeWordPatch(own, 1, library)).name, '前奏用');
});

test('a library MIX whose words change drops its mixRef, so it is not shown under the library name', () => {
  const entry = suggest.entryById(library, 'standard');
  const mix = suggest.mixEvent(entry, 0, 8, null);
  const steps = suggest.effectiveSteps(mix);
  // Dropping the first word moves the start to the second word, which keeps its time.
  const trimmed = applied(mix, editorModule.removeWordPatch(mix, 0, library));
  assert.equal(trimmed.mixRef, undefined);
  assert.equal(trimmed.name, 'スタンダードMIX（改）');
  assert.equal(trimmed.start, Math.round(steps[1] * 1000) / 1000);
  assert.equal(trimmed.steps.length, cheer.words(trimmed.text).length);
  assert.equal(trimmed.steps[0], 0);
  assert.equal(trimmed.readings.romaji[0], 'Ikuzō');
  assert.ok(validateChart(synthetic([trimmed])).valid);
  // Free typing that lands on another entry's text takes that entry; the old opening is standard-yossha.
  const yossha = suggest.entryById(library, 'standard-yossha');
  const retyped = applied(trimmed, editorModule.retextPatch(trimmed, yossha.text, library));
  assert.equal(retyped.mixRef, 'tradition:standard-yossha');
  assert.equal(retyped.name, undefined);
  assert.equal(retyped.steps, undefined);
  assert.equal(eventTitle(retyped, null, library), yossha.name);
  // Typing something of one's own keeps the "（改）" name and drops readings that no longer fit.
  const own = applied(mix, editorModule.retextPatch(mix, 'タイガー！ファイヤー！', library));
  assert.equal(own.mixRef, undefined);
  assert.equal(own.name, 'スタンダードMIX（改）');
  assert.equal(own.readings, undefined);
  // A MIX typed to a call's text gets no mixRef (§4.3 names built-in MIX only).
  const ppph = suggest.entryById(library, 'ppph');
  assert.equal(applied(mix, editorModule.retextPatch(mix, ppph.text, library)).mixRef, undefined);
  // Text left as it was changes nothing: an old file keeps its mixRef and its own readings.
  const oldFile = { start: 0, end: 8, kind: 'mix', text: yossha.text, mixRef: 'tradition:standard', readings: { kana: yossha.readings.kana.map(() => 'あ') } };
  assert.deepEqual(editorModule.retextPatch(oldFile, oldFile.text, library), { text: oldFile.text });
  // Own readings that fit are kept when the text becomes a library entry's.
  const custom = { ...trimmed, readings: { kana: yossha.readings.kana.map(() => 'あ') } };
  assert.deepEqual(applied(custom, editorModule.retextPatch(custom, yossha.text, library)).readings, custom.readings);
  // Events not from the library are untouched apart from the text.
  const plain = { start: 0, end: 2, kind: 'call', text: 'あ！い！' };
  assert.deepEqual(editorModule.retextPatch(plain, 'あ！', library), { text: 'あ！' });
});

// MARK: The file writer

const SAMPLE = path.join(__dirname, '..', 'spec', 'samples', 'valid', 'saved-by-liveglow.cheer.json');

test('serialize writes a file exactly as Liveglow saves it', () => {
  const bytes = fs.readFileSync(SAMPLE);
  const { chart } = cheer.parse(bytes);
  assert.equal(serialize(chart), bytes.toString('utf8'));
  // The editor's own chart writes the same, and events are sorted on the way out.
  const editor = new CheerEditor(chart);
  editor.edit(value => { value.events.reverse(); });
  assert.equal(serialize(editor.chart), bytes.toString('utf8'));
});

test('serialize writes videos as Liveglow saves them, and nothing when there are none', () => {
  const sample = path.join(__dirname, '..', 'spec', 'samples', 'valid', 'videos-saved.cheer.json');
  const bytes = fs.readFileSync(sample);
  const { chart } = cheer.parse(bytes);
  assert.equal(chart.videos.length, 2);
  assert.equal(serialize(chart), bytes.toString('utf8'));
  // Without videos (absent, null or empty) the file is exactly what it was before the field existed.
  const plain = cheer.parse(fs.readFileSync(SAMPLE)).chart;
  for (const videos of [undefined, null, []]) assert.equal(serialize({ ...plain, videos }), fs.readFileSync(SAMPLE, 'utf8'));
  // Only the format's fields of a video are written; null ones are left out.
  const extra = { ...plain, videos: [{ platform: 'youtube', id: 'Synth0Video', start: null, kind: null, page: null, title: '不写', ui: true }] };
  const text = serialize(extra);
  assert.ok(text.includes('"videos" : [\n    {\n      "id" : "Synth0Video",\n      "platform" : "youtube"\n    }\n  ]'));
  assert.ok(!text.includes('不写') && !text.includes('"ui"'));
  // validateChart checks them as the reader does.
  assert.deepEqual(validateChart({ ...plain, videos: [{ platform: 'youtube', id: 'short', start: 2 }] }).errors, [{ code: 'videoID', path: 'videos[0].id' }]);
});

test('serialize writes numbers, empty lists and text as Swift’s JSONEncoder does', () => {
  // Expected forms checked against JSONEncoder (.prettyPrinted, .sortedKeys, .withoutEscapingSlashes) on macOS 26.
  const value = synthetic([{ start: 1e-7, end: 2 ** 53 + 2, kind: 'call', text: 'a"b\\c/d\n\t\u{1}\u{7f}\u{2028}é', steps: [0.0001, 9.99e-5, 1e16, 1e15, 123456789.123] }]);
  value.offset = -0;
  const text = serialize(value);
  assert.ok(text.includes('"members" : [\n\n  ],'));
  assert.ok(text.includes('"sources" : [\n\n    ]'));
  assert.ok(text.includes('"offset" : -0,'));
  assert.ok(text.includes('"start" : 1e-07'));
  assert.ok(text.includes('"end" : 9.007199254740994e+15'));
  assert.ok(text.includes('0.0001,\n        9.99e-05,\n        1e+16,\n        1000000000000000,\n        123456789.123\n'));
  assert.ok(text.includes(String.raw`"text" : "a\"b\\c/d\n\t\u0001` + '\u{7f}\u{2028}é"'));
  assert.ok(text.startsWith('{\n  "credits" : {') && text.endsWith('\n  "version" : 1\n}'));
  // Unknown fields are not written; null optional fields are left out.
  const extra = { ...synthetic([{ start: 1, end: 2, kind: 'note', text: 'x', mixRef: null, ui: true }]), draft: 1 };
  assert.ok(!serialize(extra).includes('ui') && !serialize(extra).includes('draft') && !serialize(extra).includes('mixRef'));
  // Numbers JSON cannot hold.
  assert.throws(() => serialize(synthetic([{ start: Number.NaN, end: 2, kind: 'note', text: 'x' }])), TypeError);
  assert.deepEqual(validateChart(synthetic([{ start: Infinity, end: 2, kind: 'note', text: 'x' }])).errors, [{ code: 'malformed', path: '' }]);
});

test('validateChart names events by their place in the chart, not sorted', () => {
  const value = synthetic([{ start: 10, end: 11, kind: 'note', text: 'ok' }, { start: 1, end: 2, kind: 'note', text: ' ' }]);
  assert.deepEqual(validateChart(value).errors, [{ code: 'textRequired', path: 'events[1].text' }]);
  const derived = synthetic([]);
  derived.credits.sources = [{ kind: 'video' }];
  assert.deepEqual(validateChart(derived).warnings, [{ code: 'derivedMarkedOriginal', path: 'credits.permission' }]);
});

// MARK: The browser bundle

test('lib/editor.js and lib/suggest.js load in a bundle without Node APIs', () => {
  const names = ['cheer', 'suggest', 'editor'];
  const sources = Object.fromEntries(names.map(name => [name, fs.readFileSync(path.join(__dirname, '..', 'lib', name + '.js'), 'utf8')]));
  for (const name of ['suggest', 'editor']) {
    const code = sources[name].replace(/\/\/.*$/gm, '');
    assert.ok(!/\b(Buffer|process|__dirname|__filename|setImmediate)\b/.test(code), name);
    for (const [, target] of code.matchAll(/require\(([^)]*)\)/g)) assert.match(target, /^'\.\/[a-z-]+'$/, `${name} requires ${target}`);
  }
  // A loader like the site's: each file a function of (module, exports, require), resolved by name.
  const context = vm.createContext({ TextEncoder, TextDecoder, URL });
  const modules = {};
  const load = name => {
    if (modules[name]) return modules[name].exports;
    const module = { exports: {} };
    modules[name] = module;
    vm.runInContext(`(function (module, exports, require) {\n${sources[name]}\n})`, context)(module, module.exports, target => load(target.replace(/^\.\//, '')));
    return module.exports;
  };
  const bundled = load('editor');
  const sample = fs.readFileSync(SAMPLE, 'utf8');
  const chart = load('cheer').parse(new TextEncoder().encode(sample)).chart;
  assert.equal(bundled.serialize(chart), sample);
  const editor = new bundled.CheerEditor(chart);
  assert.equal(editor.insertMix(load('suggest').entryById(JSON.parse(JSON.stringify(library)), 'standard'), 100, null), 7);
  assert.equal(bundled.eventTitle(editor.chart.events[7], editor.chart, library), 'スタンダードMIX');
});

test('local handoff writes the exact anonymous chart and hashes only the UTF-8 payload', async () => {
  const { createHash } = require('node:crypto');
  const { copyLocalDraft, newChart, serialize } = require('../lib/editor');
  const draft = newChart({ title: '合成曲', artist: ' Fixture & Unit ', duration: 20 }, '');
  draft.events = [{ kind: 'note', text: '举灯', start: 1, end: 3 }];
  draft.audioName = 'private-audio';
  draft.lyricsText = 'private-lyrics';
  let written;
  const pending = copyLocalDraft(draft, text => { written = text; });
  assert.equal(written, serialize(draft), 'clipboard write starts in the initiating click turn');
  assert.ok(!written.includes('private-'));
  const digest = createHash('sha256').update(written, 'utf8').digest('hex');
  assert.deepEqual(await pending, { url: 'liveglow://cheer/draft?sha256=' + digest });
});

test('malformed or oversized local handoffs never write, and clipboard denial yields no URL', async () => {
  const { copyLocalDraft, newChart } = require('../lib/editor');
  const draft = newChart({ title: 'Sample', artist: 'Fixture', duration: 20 }, '');
  const noWrite = () => assert.fail('invalid handoff should never touch clipboard');
  assert.ok((await copyLocalDraft({ ...draft, song: { ...draft.song, duration: 0 } }, noWrite)).errors.length);
  const tooLarge = { ...draft, events: Array.from({ length: 1800 }, () =>
    ({ kind: 'mix', start: 1, end: 3, text: '字'.repeat(120) })) };
  assert.equal((await copyLocalDraft(tooLarge, noWrite)).errors[0].code, 'tooLarge');
  await assert.rejects(copyLocalDraft(draft, async () => { throw new Error('denied'); }), /denied/);
});

test('a public submitter survives export separately from the original authors', () => {
  const bytes = fs.readFileSync(path.join(__dirname, '../spec/samples/valid/full-fields.cheer.json'));
  const output = JSON.parse(serialize(cheer.parse(bytes).chart));
  assert.deepEqual(output.submittedBy, { name: '合成投稿者', url: 'https://example.com/sender' });
  assert.equal(output.credits.authors[0].name, '合成作者');
});

// The web editor's wiring of word tapping and the timing moves (site/editor/app.js), as pure rules.
test('only a MIX or call with words can be tapped word by word', () => {
  const { wordTappable } = editorModule;
  assert.equal(wordTappable({ start: 1, end: 2, kind: 'mix', text: 'A！B！' }), true);
  assert.equal(wordTappable({ start: 1, end: 2, kind: 'call', text: 'Hey' }), true);
  assert.equal(wordTappable({ start: 1, end: 2, kind: 'call', echo: true, text: 'Hey' }), false);
  assert.equal(wordTappable({ start: 1, end: 2, kind: 'call', text: '　' }), false);
  assert.equal(wordTappable({ start: 1, end: 2, kind: 'note', text: '举灯' }), false);
  assert.equal(wordTappable({ start: 1, end: 2, kind: 'part', members: ['m1'] }), false);
  assert.equal(wordTappable(null), false);
});

test('T taps words on a selected MIX or call, else the tempo', () => {
  const { tKeyAction } = editorModule;
  const mix = { start: 1, end: 2, kind: 'mix', text: 'A！B！' };
  const note = { start: 1, end: 2, kind: 'note', text: '举灯' };
  assert.equal(tKeyAction({ selected: mix }), 'start');
  assert.equal(tKeyAction({ selected: note }), 'tempo');
  assert.equal(tKeyAction({}), 'tempo');
  assert.equal(tKeyAction({ wordTapping: true, selected: null }), 'finish');
  assert.equal(tKeyAction({ wordTapping: true, tempoTapping: true, selected: mix }), 'finish');
  // Tempo taps still coming in keep going, even if a MIX was selected meanwhile (the page counts them as
  // coming in only for 3 s after the last one).
  assert.equal(tKeyAction({ tempoTapping: true, selected: mix }), 'tempo');
});

test('the tapping prompt shows the words with names and readings filled', () => {
  const { wordTapWords } = editorModule;
  const chart = {
    song: { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 200 },
    members: [{ id: 'm1', name: 'Alpha', color: '#E4007F' }],
    events: [
      { start: 10, end: 14, kind: 'mix', text: '{name}！いくぞ！', members: ['m1'], readings: { kana: ['{name}！', 'いくぞ！'], romaji: ['{name}!', 'ikuzo!'] } },
      { start: 20, end: 21, kind: 'call', echo: true },
      { start: 30, end: 31, kind: 'call', text: 'ハイ！ハイ！' },
    ],
    credits: { authors: [], sources: [{ kind: 'self' }], permission: 'original' },
  };
  assert.deepEqual(wordTapWords(chart, 0), { words: ['Alpha！', 'いくぞ！'], kana: ['Alpha！', 'いくぞ！'], romaji: ['Alpha!', 'ikuzo!'] });
  assert.deepEqual(wordTapWords(chart, 2), { words: ['ハイ！', 'ハイ！'], kana: [], romaji: [] });
  assert.equal(wordTapWords(chart, 1), null);
  assert.equal(wordTapWords(chart, 9), null);
});

test('edges move by 0.1 s, and by a beat only when the beat is known', () => {
  const { edgeSteps } = editorModule;
  assert.deepEqual(edgeSteps(null), [{ seconds: -0.1, beat: false }, { seconds: 0.1, beat: false }]);
  assert.deepEqual(edgeSteps(suggest.makeGrid(0.5, 0, 'taps')).map(step => step.seconds), [-0.5, -0.1, 0.1, 0.5]);
  assert.deepEqual(edgeSteps({ beat: 0 }).length, 2);
  // A whole event moved a beat keeps its length and its word times.
  const editor = new CheerEditor(synthetic([{ start: 10, end: 12, kind: 'mix', text: 'A！B！', steps: [0, 1] }], 0));
  assert.equal(editor.shift(0, { start: 0.5, end: 0.5 }), true);
  assert.deepEqual([editor.chart.events[0].start, editor.chart.events[0].end, editor.chart.events[0].steps], [10.5, 12.5, [0, 1]]);
});

test('saving to this computer refuses a file the reader could not open again', () => {
  const { localSave } = editorModule;
  // Made-up calls of the longest allowed text until the file is just under 512 KiB.
  const text = 'ア'.repeat(cheer.TEXT_LIMIT.call);
  const base = { ...synthetic([], 0), song: { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 4000 }, credits: { authors: [{ name: 'Fixture Maker' }], sources: [{ kind: 'self' }], permission: 'original' } };
  const withCalls = count => ({ ...base, events: Array.from({ length: count }, (_, i) => ({ start: i, end: i + 1, kind: 'call', text })) });
  const size = chart => new TextEncoder().encode(serialize(chart)).length;
  let count = 1;
  while (size(withCalls(count + 1)) <= cheer.MAX_BYTES) count++;
  assert.ok(count < 2000, 'the size limit comes before the event limit');
  const under = withCalls(count), over = withCalls(count + 1);
  // Just under: saved, and the saved bytes open again.
  const saved = localSave(under);
  assert.deepEqual(saved.errors, []);
  assert.equal(cheer.parse(new TextEncoder().encode(saved.text), { sharedFile: false }).valid, true);
  // One more cheer: the live check says so, and nothing is written.
  assert.deepEqual(validateChart(over).errors.map(found => found.code), ['tooLarge']);
  assert.deepEqual(localSave(over), { text: null, errors: [{ code: 'tooLarge', path: '' }] });
  // Another error still saves the work, and says why it will not open yet.
  const unfinished = { ...under, events: [{ start: 5, end: 1, kind: 'call', text: 'Hey' }] };
  const kept = localSave(unfinished);
  assert.equal(typeof kept.text, 'string');
  assert.ok(kept.errors.length > 0);
  assert.equal(cheer.parse(new TextEncoder().encode(kept.text), { sharedFile: false }).valid, false);
});

// Groups of more than nine: every member records, by digit up to the tenth and by P past it.
test('drag previews use resting midpoints and survive reversing over uneven-height rows', () => {
  const boxes = [{ top: 0, bottom: 44 }, { top: 46, bottom: 110 }, { top: 112, bottom: 156 }, { top: 158, bottom: 202 }];
  const target = dy => editorModule.memberDropIndex(boxes, 1, dy);
  assert.deepEqual([0, 23, 25, 90, 30, 2, -26].map(target), [1, 1, 2, 3, 2, 1, 0]);
  assert.equal(editorModule.memberDropIndex([boxes[0]], 0, 0), 0);
});

test('member grip arrow keys and edge keys announce the destination and total', () => {
  const editor = editorWithMembers();
  editor.addMember('Gamma', '#33AA66');
  const { memberKeyIndex, memberPosition } = editorModule;
  const key = name => {
    const index = editor.chart.members.findIndex(member => member.id === 'm2');
    const to = memberKeyIndex(index, editor.chart.members.length, name);
    return editor.moveMemberTo('m2', to);
  };
  assert.ok(key('ArrowUp'));
  assert.equal(memberPosition(editor.chart.members, 'm2'), 'Beta，第 1 位，共 3 位');
  assert.equal(key('ArrowUp'), false);
  assert.ok(key('ArrowDown'));
  assert.equal(memberPosition(editor.chart.members, 'm2'), 'Beta，第 2 位，共 3 位');
  assert.ok(key('End'));
  assert.equal(key('ArrowDown'), false);
  assert.ok(key('Home'));
  assert.equal(memberKeyIndex(0, 3, 'Escape'), null);
  assert.equal(memberPosition(editor.chart.members, 'absent'), '');
});

test('one multi-row drop preserves stable event/member IDs, reassigns 1–0 and undoes in one step', () => {
  const initial = newChart(songQuery, 'Fixture Maker');
  initial.members = Array.from({ length: 12 }, (_, i) => ({ id: 'm' + (i + 1), name: 'Member ' + (i + 1), color: '#123456' }));
  initial.events = [{ start: 1, end: 2, kind: 'part', members: ['m1'] }];
  const editor = new CheerEditor(initial);
  editor.selectMember('m12');
  const start = editor.chart;
  // Cross nine neighbours before letting go. Hit testing never mutates the draft or its history.
  const boxes = initial.members.map((_, i) => ({ top: i * 48, bottom: (i + 1) * 48 }));
  const drop = dy => editorModule.memberDropIndex(boxes, 0, dy);
  [48, 96, 144, 192].forEach(drop);
  assert.equal(editor.canUndo, false);
  assert.equal(editor.moveMemberTo('m1', drop(9 * 48)), true);
  const ids = editor.chart.members.map(member => member.id);
  assert.deepEqual(ids, ['m2','m3','m4','m5','m6','m7','m8','m9','m10','m1','m11','m12']);
  assert.equal(ids[keyFor('1').member], 'm2');
  assert.equal(ids[keyFor('0').member], 'm1');
  assert.equal(editorModule.memberHint(ids.indexOf('m1')), '0');
  assert.equal(editor.currentMember, 'm12');
  assert.deepEqual(editor.chart.events, start.events);
  assert.equal(editor.undo(), true);
  assert.equal(editor.chart, start);
  assert.equal(editor.canUndo, false);
  assert.equal(editor.redo(), true);
  for (const invalid of [-1, 12, NaN, 1.5, null, 9]) assert.equal(editor.moveMemberTo('m1', invalid), false);
  assert.ok(editor.press(keyFor('0'), 10));
  assert.equal(editor.moveMemberTo('m1', 1), false);
  assert.equal(editor.release(keyFor('0'), 11), 1);
  assert.deepEqual(editor.chart.events[1].members, ['m1']);
});

test('members past the ninth record with 0 and with P for the current member', () => {
  const { memberHint } = editorModule;
  const editor = new CheerEditor(newChart(songQuery, 'Fixture Maker'));
  for (let i = 1; i <= 12; i++) editor.addMember('Member ' + i, '#E4007F');
  assert.deepEqual([0, 8, 9, 10, 11].map(memberHint), ['1', '9', '0', '', '']);
  assert.ok(editor.press(keyFor('0'), 10));
  editor.release(keyFor('0'), 12);
  assert.deepEqual(editor.chart.events.at(-1).members, ['m10']);
  assert.equal(editor.currentMember, 'm10');
  assert.equal(editor.press('current', 20), true);
  assert.equal(editor.press('current', 20.5), false, 'a held P is not pressed again');
  editor.selectMember('m1');
  editor.release('current', 22);
  assert.deepEqual(editor.chart.events.at(-1).members, ['m10'], 'P keeps the member it was pressed for');
  assert.equal(editor.selectMember('m12'), true);
  assert.equal(editor.selectMember('nobody'), false);
  editor.press('current', 30);
  editor.release('current', 31);
  assert.deepEqual(editor.chart.events.at(-1).members, ['m12']);
  assert.equal(editor.cycleMember(1), 'm1', 'wraps round');
  assert.equal(editor.cycleMember(-1), 'm12');
  editor.press('current', 40);
  editor.cancelRecordings();
  assert.equal(editor.release('current', 41), null);
});

test('a member moves in the list, keeping its events, and undo puts it back', () => {
  const editor = new CheerEditor(newChart(songQuery, 'Fixture Maker'));
  editor.addMember('Alpha', '#E4007F');
  editor.addMember('Beta', '#00A0E9');
  editor.press(keyFor('2'), 1);
  editor.release(keyFor('2'), 3);
  assert.equal(editor.moveMember('m2', -1), true);
  assert.deepEqual(editor.chart.members.map(member => member.id), ['m2', 'm1']);
  assert.deepEqual(editor.chart.events[0].members, ['m2']);
  assert.equal(editor.moveMember('m2', -1), false, 'already first');
  assert.equal(editor.moveMember('nobody', 1), false);
  editor.press(keyFor('1'), 5);
  assert.equal(editor.moveMember('m1', -1), false, 'not while a span is held');
  editor.cancelRecordings();
  editor.undo();
  assert.deepEqual(editor.chart.members.map(member => member.id), ['m1', 'm2']);
});

test('penlight colours can be typed as a code', () => {
  const { normalizedColor } = editorModule;
  assert.equal(normalizedColor('#e4007f'), '#E4007F');
  assert.equal(normalizedColor(' E4007F '), '#E4007F');
  assert.equal(normalizedColor('#f0a'), '#FF00AA');
  assert.equal(normalizedColor('fff'), '#FFFFFF');
  for (const bad of ['', '#', '#12345', '#1234567', 'red', 'rgb(1,2,3)', '#GGGGGG', '＃E4007F', null]) assert.equal(normalizedColor(bad), null, String(bad));
});

test('leaving checks the complete draft after a synchronous save', () => {
  const D = require('../lib/drafts');
  const memory = new Map();
  let reject = false;
  const doc = D.documentDraft(D.repository(() => ({
    getItem: k => memory.get(k) ?? null,
    setItem(k, v) { if (reject) throw Error(); memory.set(k, v); },
  })));
  const initial = { chart: editorModule.newChart({ title: '', artist: '', duration: 0 }, '') };
  doc.open(null, initial);
  assert.ok(doc.flush().ok);
  doc.change({ ...initial, grid: { bpm: 90 } });
  reject = true;
  assert.equal(doc.flush().ok, false);
  assert.ok(doc.pending);
  reject = false;
  assert.ok(doc.flush().ok);
  assert.equal(doc.pending, false);
});

test('serialize keeps the content language of a file that names one, and writes nothing when it has none', () => {
  const plain = cheer.parse(fs.readFileSync(SAMPLE)).chart;
  for (const language of [undefined, null]) assert.equal(serialize({ ...plain, language }), fs.readFileSync(SAMPLE, 'utf8'));
  const text = serialize({ ...plain, language: 'zh-Hans' });
  assert.ok(text.includes('\n  "language" : "zh-Hans",\n'));
  const again = cheer.parse(Buffer.from(text));
  assert.equal(again.valid, true);
  assert.equal(again.chart.language, 'zh-Hans');
});

test('a local save writes back the unknown top-level fields and a language that is not a tag; sharing leaves them out (§14 rule 7)', () => {
  const { localSave } = editorModule;
  const base = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  const file = { ...base, language: 'ja_JP', 'x-tool': { a: [1, null, 'b'], n: null }, zz: null };
  const read = cheer.parse(Buffer.from(JSON.stringify(file)));
  assert.equal(read.valid, true);
  assert.deepEqual(read.warnings, [{ code: 'language', path: 'language' }]);
  // Edited in the editor, then saved: the unknown values come back exactly as they were.
  const editor = new CheerEditor(read.chart);
  editor.edit(value => { value.offset = 1; });
  const saved = localSave(editor.chart);
  assert.deepEqual(saved.errors, []);
  const again = JSON.parse(saved.text);
  assert.equal(again.language, 'ja_JP');
  assert.deepEqual(again['x-tool'], { a: [1, null, 'b'], n: null });
  assert.equal(again.zz, null);
  assert.equal(again.offset, 1);
  // Saved and read again, the file is the same: a round trip loses nothing.
  const reread = cheer.parse(Buffer.from(saved.text));
  assert.equal(localSave(reread.chart).text, saved.text);
  // A recognised language written now wins over the kept value.
  assert.equal(JSON.parse(localSave({ ...editor.chart, language: 'ko' }).text).language, 'ko');
  // A shared file and the plain serialization have only the format's own fields.
  const shared = JSON.parse(serialize(editor.chart));
  assert.ok(!('language' in shared) && !('x-tool' in shared) && !('zz' in shared));
  assert.ok(!('unknownFields' in again) && !('unknownFields' in shared));
  // Without unknown fields a local save is exactly what it was before.
  assert.equal(localSave(cheer.parse(fs.readFileSync(SAMPLE)).chart).text, fs.readFileSync(SAMPLE, 'utf8'));
});

test('a partial reference does not discard complete share form rows', () => {
  const ed = new CheerEditor(tappedChart());
  const url = 'https://example.com/finished';
  const prepared = prepareForSharing(ed.chart, 'Synthetic', { kind: 'selfMade', referenceLinks: [url, 'https://'] });
  saveShareCredits(ed, prepared);
  assert.deepEqual(ed.chart.credits.references.map(row => row.url), [url]);
});

test('an unfinished replacement keeps both complete repost source records', () => {
  const chart = tappedChart();
  const sources = ['a', 'b'].map(name => ({ kind: 'video', url: 'https://example.com/' + name, title: name, retrieved: '2026-01-01' }));
  chart.credits.sources = sources;
  const editor = new CheerEditor(chart);
  const prepared = prepareForSharing(chart, '', { kind: 'referenced', link: 'https://', consented: true });
  assert.equal(saveShareCredits(editor, prepared), false);
  assert.deepEqual(editor.chart.credits.sources, sources);
});

test('a clipboard handoff without a digest copies the chart and supplies no launch URL', async t => {
  t.mock.method(globalThis.crypto.subtle, 'digest', async () => { throw Error('unavailable'); });
  let copied;
  const chart = editorModule.newChart({ title:'Synthetic', artist:'Group', duration:20 }, '');
  const result = await editorModule.copyLocalDraft(chart, text => { copied = text; });
  assert.equal(copied, serialize(chart));
  assert.equal(result.url, null);
});

test('editing a citation through another row’s URL keeps the identity of both rows', () => {
  const [a, b] = ['a', 'b'].map(title => ({ title, kind: 'video', url: 'https://example.com/' + title }));
  let rows = editorModule.sourceFormRows([a, b]);
  rows = editorModule.editSourceRows(rows, [b.url, b.url]);
  rows = editorModule.editSourceRows(rows, ['https://', b.url]);
  assert.deepEqual(rows.map(row => row.saved), [a, b]);
});

test('unchanged citation rows with the same URL preserve both saved records', () => {
  const chart = tappedChart();
  const references = ['first', 'second'].map(title => ({ title, kind: 'video', url: 'https://example.com/source' }));
  chart.credits.references = references;
  const rows = editorModule.sourceFormRows(references);
  assert.deepEqual(prepareForSharing(chart, '', { kind: 'selfMade', rows }).credits.references, references);
});

test('typing a citation before the first URL and then splitting the line preserves the original binding', () => {
  const saved = { kind: 'video', title: 'First', url: 'https://example.com/first' };
  const added = 'https://example.com/added';
  let rows = editorModule.sourceFormRows([saved]);
  rows = editorModule.editSourceRows(rows, [added + saved.url]);
  rows = editorModule.editSourceRows(rows, [added, saved.url]);
  assert.equal(rows[0].saved ?? null, null);
  assert.deepEqual(rows[1].saved, saved);
});

test('a source line removed and typed back keeps its saved title, kind and date', () => {
  const a = { kind: 'video', url: 'https://example.com/a', title: 'A', retrieved: '2026-01-01' };
  const b = { kind: 'video', url: 'https://example.com/b', title: 'B', retrieved: '2026-01-02' };
  // The record may be a reference or another source: the citation box lists both.
  const credits = { references: [a], sources: [{ kind: 'self' }, b] };
  let rows = editorModule.shareFormRows(credits);
  rows = editorModule.followSourceRows(rows, [a.url], credits);
  rows = editorModule.followSourceRows(rows, [a.url, b.url], credits);
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map(row => row.saved))), [a, b]);
  // Two lines with one address cannot both claim the single saved record.
  rows = editorModule.followSourceRows(editorModule.sourceFormRows([a]), [b.url, b.url], credits);
  assert.equal(rows.filter(row => row.saved && row.saved.url === b.url).length, 1);
});

test('two typed lines with one address stay one record however often the form is saved', () => {
  const editor = new CheerEditor(tappedChart());
  const url = 'https://example.com/x';
  let rows = [];
  for (let round = 0; round < 3; round++) {
    rows = editorModule.followSourceRows(rows, [url, url], editor.chart.credits);
    const prepared = prepareForSharing(editor.chart, 'A', { kind: 'selfMade', rows });
    assert.equal(saveShareCredits(editor, prepared, rows), true);
    rows = editorModule.savedFormRows(rows, editor.chart.credits);
    assert.deepEqual(editor.chart.credits.references, [{ kind: 'other', url }]);
  }
  // A line typed above the line that already holds the address is the same address written twice as well.
  const [a, x] = ['a', 'x'].map(title => ({ kind: 'video', title, url: 'https://example.com/' + title }));
  const saved = { ...tappedChart(), credits: { ...tappedChart().credits, references: [a, x] } };
  const above = editorModule.followSourceRows(editorModule.shareFormRows(saved.credits), [x.url, a.url, x.url], saved.credits);
  assert.deepEqual(above.map(row => row.saved), [null, a, x], 'the new line cannot take the record its neighbour holds');
  assert.deepEqual(prepareForSharing(saved, 'A', { kind: 'selfMade', rows: above }).credits.references, [a, x]);
  // Two records that were already saved alike each keep their own line.
  const twice = [{ kind: 'video', title: 'T', url }, { kind: 'video', title: 'T', url }];
  const kept = editorModule.savedFormRows(editorModule.followSourceRows([], [url, url], { references: twice }), { references: twice });
  assert.deepEqual(kept.map(row => row.saved), twice);
  assert.notEqual(kept[0].saved, kept[1].saved);
});

test('an address written again above a saved address-only source stays one record however often it is saved', () => {
  // An address-only record is exactly what the new line would write, so after a save the new line
  // must not take the record from the line that held it, or the next save keeps both lines.
  const url = 'https://example.com/x';
  const editor = new CheerEditor({ ...tappedChart(), credits: { ...tappedChart().credits, references: [{ kind: 'other', url }] } });
  let rows = editorModule.followSourceRows(editorModule.shareFormRows(editor.chart.credits), ['typing', url], editor.chart.credits);
  rows = editorModule.followSourceRows(rows, [url, url], editor.chart.credits);
  assert.deepEqual(rows.map(row => row.saved ?? null), [null, { kind: 'other', url }]);
  for (let round = 0; round < 3; round++) {
    const prepared = prepareForSharing(editor.chart, 'A', { kind: 'selfMade', rows });
    assert.equal(saveShareCredits(editor, prepared, rows), true);
    rows = editorModule.savedFormRows(rows, editor.chart.credits);
    assert.deepEqual(editor.chart.credits.references, [{ kind: 'other', url }], `save ${round + 1}`);
    assert.deepEqual(rows.map(row => row.saved ?? null), [null, { kind: 'other', url }], `the line that held the record keeps it after save ${round + 1}`);
  }
});

test('clearing the only line of a saved source and saving removes the reference', () => {
  const url = 'https://example.com/x';
  const editor = new CheerEditor({ ...tappedChart(), credits: { ...tappedChart().credits, references: [{ kind: 'other', url }] } });
  const rows = editorModule.followSourceRows(editorModule.shareFormRows(editor.chart.credits), [''], editor.chart.credits);
  assert.deepEqual(rows, [{ text: '', saved: { kind: 'other', url } }], 'the emptied line still holds its record');
  const prepared = prepareForSharing(editor.chart, 'A', { kind: 'selfMade', rows });
  assert.equal(saveShareCredits(editor, prepared, rows), true);
  assert.equal(editor.chart.credits.references, undefined);
});

test('each share form field takes its rows from one list, which the page does not assemble itself', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(title => ({ kind: 'video', title, url: 'https://example.com/' + title }));
  const credits = { authors: [{ name: 'A' }], references: [a, { kind: 'official', title: 'no link' }], sources: [{ kind: 'self' }, { kind: 'official', title: 'offline' }, b, c], permission: 'public-only' };
  assert.deepEqual(editorModule.shareFormRows(credits).map(row => row.saved), [a, b, c]);
  assert.deepEqual(editorModule.shareFormRows(credits, true).map(row => row.saved), [b]);
  assert.equal(shareOrigin(credits).link, b.url);
  // Opening the form and preparing without rows read the same records in the same order.
  const chart = { ...tappedChart(), credits };
  assert.deepEqual(prepareForSharing(chart, '', { kind: 'selfMade', rows: editorModule.shareFormRows(credits) }), prepareForSharing(chart, '', { kind: 'selfMade' }));
  const app = require('./fixtures/editor-words').editorAppSource();
  assert.doesNotMatch(app, /E\.(?:sourceFormRows|editSourceRows|rebindSourceRows)\(/);
});

test('a menu keeps to its button\'s side of the player when it fits there, and never lies over the player', () => {
  const { menuRoom } = require('../lib/watchview');
  const viewport = { width: 1512, height: 827 }, frame = { left: 16, top: 128, right: 1096, bottom: 736, width: 1080 };
  const strip = ({ left, ceiling, floor }) => ({ left, ceiling, floor });
  const room = (anchor, options = {}) => menuRoom({ anchor: { left: 81, right: 200, ...anchor }, frame, viewport, width: 160, ...options });
  // Under the player the strip beneath it is the menu's, however much taller the one above is.
  assert.deepEqual(strip(room({ top: 777, bottom: 807 }, { start: true, needs: 50 })), { left: 81, ceiling: 744, floor: 819 });
  assert.deepEqual(strip(room({ top: 777, bottom: 807 }, { start: true })), { left: 81, ceiling: 744, floor: 819 }, 'a menu that says nothing of its height stays');
  assert.deepEqual(strip(room({ top: 60, bottom: 92 }, { needs: 112 })), { left: 40, ceiling: 8, floor: 120 });
  // One too tall for its side would only scroll in a slit there: it takes the taller strip, as does a
  // button level with the player, which has no side of its own.
  assert.deepEqual(strip(room({ top: 777, bottom: 807 }, { start: true, needs: 76 })), { left: 81, ceiling: 8, floor: 120 });
  assert.deepEqual(strip(menuRoom({ anchor: { left: 200, right: 250, top: 84, bottom: 116 }, frame: { left: 16, top: 120, right: 374, bottom: 322, width: 358 }, viewport: { width: 390, height: 720 }, width: 288, needs: 380 })),
    { left: 8, ceiling: 330, floor: 712 });
  assert.deepEqual(strip(room({ top: 400, bottom: 430 }, { start: true })), { left: 81, ceiling: 8, floor: 120 });
  assert.deepEqual(strip(menuRoom({ anchor: { left: 81, right: 200, top: 400, bottom: 430 }, frame: { ...frame, top: 28, bottom: 636 }, viewport, width: 160, start: true })), { left: 81, ceiling: 644, floor: 819 });
  // Beside the player, or with none, the whole window; and always inside the window.
  assert.deepEqual(strip(room({ left: 1300, right: 1400, top: 777, bottom: 807 }, { needs: 2000 })), { left: 1240, ceiling: 8, floor: 819 });
  assert.deepEqual(strip(menuRoom({ anchor: { left: 81, right: 200, top: 777, bottom: 807 }, frame: { left: 0, top: 0, right: 0, bottom: 0, width: 0 }, viewport, width: 160, start: true })), { left: 81, ceiling: 8, floor: 819 });
  assert.deepEqual([room({ left: 1450, right: 1500, top: 10, bottom: 40 }, { start: true }).left, room({ left: 10, right: 60, top: 10, bottom: 40 }).left], [1344, 8]);
  // Within its strip a menu opens from its button's edge and has what is left from there, but never less
  // than 120px of a strip that has them: then it lies over its button. `height` is all it gets.
  const placed = ({ top, bottom, height }) => ({ top, bottom, height });
  assert.deepEqual(placed(room({ left: 1300, right: 1400, top: 777, bottom: 807 }, { up: true })), { top: undefined, bottom: 771, height: 763 });
  assert.deepEqual(placed(room({ top: 777, bottom: 807 }, { start: true, up: true })), { top: undefined, bottom: 819, height: 75 });
  assert.deepEqual(placed(menuRoom({ anchor: { left: 81, right: 200, top: 610, bottom: 640 }, frame: { ...frame, bottom: 592 }, viewport: { width: 1512, height: 808 }, width: 160, start: true, up: true })),
    { top: undefined, bottom: 720, height: 120 }, 'a button high in a tall strip: 120px, not the strip');
  assert.deepEqual(placed(room({ top: 60, bottom: 92 }, { needs: 112 })), { top: 8, bottom: undefined, height: 112 });
  assert.deepEqual(placed(room({ left: 1300, right: 1400, top: 60, bottom: 92 })), { top: 98, bottom: undefined, height: 721 });
});

test('the watching list says a cheer\'s real name over all its words', () => {
  const W = require('../lib/watchview');
  const chart = { members: [{ id: 'a', name: '合成甲' }, { id: 'b', name: '合成乙' }] };
  const library = require('./fixtures/snapshot/spec/mix-library.json');
  const E = editorModule;
  const hint = '合成提示：副歌前把应援棒换成红色，听到鼓点再一起举高';
  const words = 'あー！よっしゃいくぞー！合成タイガー！合成ファイヤー！';
  // No name of its own: the whole text, where the title would be cut short.
  assert.equal(E.eventTitle({ kind: 'note', text: hint }, chart, library), '提示：合成提示：副歌前…');
  assert.deepEqual(W.watchRow({ kind: 'note', start: 1, end: 2, text: hint }, chart, library), { name: '', text: hint });
  assert.deepEqual(W.watchRow({ kind: 'note', start: 1, end: 2, text: '短提示' }, chart, library), { name: '', text: '短提示' });
  assert.deepEqual(W.watchRow({ kind: 'call', start: 1, end: 2, text: '{name}ちゃーん', members: ['a', 'b'] }, chart, library), { name: '', text: '合成甲・合成乙ちゃーん' });
  assert.equal(E.eventTitle({ kind: 'mix', text: words }, chart, library), 'あー！よっしゃいくぞー！…');
  assert.deepEqual(W.watchRow({ kind: 'mix', start: 1, end: 2, text: words }, chart, library), { name: '', text: words });
  // A real name is said too, above the words: the event's own, or the library's by reference or by the same text.
  assert.deepEqual(W.watchRow({ kind: 'call', start: 1, end: 2, name: ' 合成口号 ', text: 'おーれーの合成' }, chart, library), { name: '合成口号', text: 'おーれーの合成' });
  assert.deepEqual(W.watchRow({ kind: 'mix', start: 1, end: 2, mixRef: 'tradition:synthetic-one', text: 'ゴウセイ！ミックス！' }, chart, library), { name: 'ゴウセイMIX', text: 'ゴウセイ！ミックス！' });
  assert.deepEqual(W.watchRow({ kind: 'mix', start: 1, end: 2, text: 'ゴウセイ！ミックス！' }, chart, library), { name: 'ゴウセイMIX', text: 'ゴウセイ！ミックス！' });
  assert.equal(E.eventName({ kind: 'note', text: hint }, library), '');
  // A cheer without words of its own shows its title once, not as a name over the same words.
  assert.deepEqual(W.watchRow({ kind: 'call', start: 1, end: 2, name: '合成口号' }, chart, library), { name: '', text: '合成口号' });
});
