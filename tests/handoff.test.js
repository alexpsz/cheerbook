'use strict';
// lib/handoff.js: the draft hand-over envelope (docs/draft-handoff.md) against the shared fixtures
// that Liveglow's CheerDraftEnvelopeTests.swift reads too, plus the launch link for Liveglow.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const H = require('../lib/handoff');
const { copyLocalDraft, newChart, serialize } = require('../lib/editor');
const fixture = require('./fixtures/draft-handoff.json');

const summary = result => ({
  title: result.chart.song.title, artist: result.chart.song.artist, duration: result.chart.song.duration,
  events: result.chart.events.length, grid: result.grid, source: result.source,
});

test('every valid fixture, from either encoder, decodes to what it says', async () => {
  assert.ok(fixture.valid.some(entry => entry.from === 'cheerbook'));
  assert.ok(fixture.valid.some(entry => entry.from === 'liveglow'), 'Liveglow-made payloads are in the fixture');
  for (const entry of fixture.valid) {
    const result = await H.decode(entry.payload);
    assert.equal(result.ok, true, `${entry.from}: ${entry.name}: ${result.reason}`);
    assert.deepEqual(summary(result), entry.expect, entry.name);
  }
});

test('every invalid fixture is refused for its reason', async () => {
  for (const entry of fixture.invalid) {
    const result = await H.decode(entry.payload);
    // Node's DecompressionStream (like Apple's Compression in Liveglow) does not report data after the
    // end of the stream; browsers do (Compression Streams standard). What is read is the intact envelope.
    if (entry.enforcedBy && result.ok) { assert.equal(result.chart.song.title, '合成曲目'); continue; }
    assert.equal(result.ok, false, entry.name);
    if (entry.reason !== null) assert.equal(result.reason, entry.reason, entry.name);
  }
});

test('encoding round-trips, drops invalid extras and never carries more than the three fields', async () => {
  const chart = JSON.parse(serialize(newChart({ title: '合成曲', artist: '合成组合', duration: 120 }, '')));
  const made = await H.encode({ chart, grid: { bpm: 140, anchor: 2 }, source: { path: 'cheers/甲/乙/丙.cheer.json', sha256: 'b'.repeat(64) } });
  assert.equal(made.ok, true);
  assert.ok(made.url.startsWith('https://cheerbook.kozueginko.com/editor/#draft=v1.'));
  const back = await H.decode(made.payload);
  assert.deepEqual(back.grid, { bpm: 140, anchor: 2 });
  assert.deepEqual(back.source, { path: 'cheers/甲/乙/丙.cheer.json', sha256: 'b'.repeat(64) });
  const dropped = await H.decode((await H.encode({ chart, grid: { bpm: 999, anchor: 0 }, source: { path: '/tmp/x', sha256: 'z' } })).payload);
  assert.equal(dropped.grid, null);
  assert.equal(dropped.source, null);
  assert.equal((await H.encode({ chart: { ...chart, format: 'x' } })).reason, 'chart');
});

test('a draft too long for an address has no URL, so the editor falls back to the clipboard', async () => {
  const chart = JSON.parse(serialize(newChart({ title: '合成曲', artist: '合成组合', duration: 600 }, '')));
  // Text that barely compresses: distinct made-up syllables.
  const syllables = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワ';
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  chart.events = Array.from({ length: 900 }, (_, i) => ({
    kind: 'call', start: i * 0.6, end: i * 0.6 + 0.5, members: [],
    text: Array.from({ length: 20 }, () => syllables[Math.floor(random() * syllables.length)]).join(''),
  }));
  const made = await H.encode({ chart });
  assert.equal(made.ok, true);
  assert.equal(made.url, null);
  assert.ok((await H.decode(made.payload)).ok, 'the payload itself is still valid');
});

test('the limits are the ones Liveglow uses (CheerDraftEnvelopeTests.limitsMatchTheWebEditor)', () => {
  assert.equal(H.MAX_ENVELOPE_BYTES, 528384);
  assert.equal(H.MAX_PAYLOAD_CHARS, 705880);
  assert.equal(H.MAX_URL_CHARS, 32000);
});

test('a community path too long for Liveglow\'s link limit is left out, the draft still goes', () => {
  const part = '合'.repeat(320);
  const source = { path: `cheers/${part}/${part}/${part}.cheer.json`, sha256: 'e'.repeat(64) };
  assert.ok(H.validSourcePath(source.path));
  const url = H.liveglowLink('a'.repeat(64), { grid: { bpm: 120, anchor: 0 }, source, duration: 100 });
  assert.equal(url, 'liveglow://cheer/draft?sha256=' + 'a'.repeat(64) + '&bpm=120&anchor=0');
  assert.ok(H.liveglowLink('a'.repeat(64), { source: { ...source, path: 'cheers/a/b/c.cheer.json' } }).includes('&path='));
});

test('a chart nested past the engine\'s stack is refused, not thrown', async () => {
  let deep = {};
  for (let i = 0; i < 20000; i++) deep = { a: deep };
  const result = H.readEnvelope(new TextEncoder().encode('{"chart":{"x":' + '['.repeat(100000) + ']'.repeat(100000) + '}}'));
  assert.equal(result.ok, false);
  assert.equal((await H.encode({ chart: { format: 'liveglow-cheer', version: 1, deep } })).ok, false);
});

test('inflating stops feeding input once the output is over the limit', async () => {
  // Node's own DecompressionStream does not pass back-pressure to its writer (browsers' streams do),
  // so the feeding is checked against a standard TransformStream standing in for one: every input
  // byte "inflates" to 1 KiB, a bomb spread over 64 pieces of 1 KiB.
  const OriginalStream = globalThis.DecompressionStream;
  let taken = 0;
  globalThis.DecompressionStream = class extends TransformStream {
    constructor() {
      super({ transform(chunk, controller) { taken += chunk.length; controller.enqueue(new Uint8Array(chunk.length * 1024)); } });
    }
  };
  try {
    const result = await H.decode('v1.' + H.toBase64URL(new Uint8Array(64 * 1024).fill(7)));
    assert.equal(result.reason, 'tooLarge');
  } finally { globalThis.DecompressionStream = OriginalStream; }
  assert.ok(taken <= 2 * 1024, `fed ${taken} of ${64 * 1024} bytes`);
});

test('the address forms the editor reads', () => {
  assert.deepEqual(H.fromHash('#draft=v1.abc'), { kind: 'draft', payload: 'v1.abc' });
  assert.deepEqual(H.fromHash('#paste'), { kind: 'paste' });
  for (const other of ['', '#', '#pasted', '#draft', '?draft=v1.x', null]) assert.equal(H.fromHash(other), null);
});

test('source paths are the library\'s own, as Liveglow\'s CheerCommunityClient.chartURL accepts', () => {
  assert.ok(H.validSourcePath('cheers/合成组合/合成曲目/作者.cheer.json'));
  for (const bad of ['cheers/a/b.cheer.json', 'cheers/a/b/c/d.cheer.json', 'mix/a/b/c.cheer.json', 'cheers/a/b/.cheer.json',
    'cheers/a/../c.cheer.json', 'cheers/a/b/c.json', 'cheers/a\\x/b/c.cheer.json', 'cheers/a/​b/c.cheer.json', 'cheers//b/c.cheer.json']) {
    assert.equal(H.validSourcePath(bad), false, bad);
  }
});

test('the Liveglow link adds the tempo and the community file only when there are any', async () => {
  const draft = newChart({ title: '合成曲', artist: '合成组合', duration: 20 }, '');
  draft.events = [{ kind: 'note', text: '举灯', start: 1, end: 3 }];
  let written;
  const plain = await copyLocalDraft(draft, text => { written = text; });
  const digest = createHash('sha256').update(written, 'utf8').digest('hex');
  assert.equal(plain.url, 'liveglow://cheer/draft?sha256=' + digest, 'unchanged for older Liveglow versions');
  const full = await copyLocalDraft(draft, () => {}, { grid: { bpm: 128.5, anchor: 0.25 }, source: { path: 'cheers/甲/乙/丙.cheer.json', sha256: 'c'.repeat(64) } });
  assert.equal(full.url, 'liveglow://cheer/draft?sha256=' + digest + '&bpm=128.5&anchor=0.25&path=' + encodeURIComponent('cheers/甲/乙/丙.cheer.json') + '&source=' + 'c'.repeat(64));
  const outOfSong = await copyLocalDraft(draft, () => {}, { grid: { bpm: 128, anchor: 25 } });
  assert.equal(outOfSong.url, plain.url, 'a tempo whose bar line is past the song is left out');
});
