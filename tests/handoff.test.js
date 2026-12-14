'use strict';
// lib/handoff.js: the draft hand-over envelope (docs/draft-handoff.md) against the fixtures
// (Liveglow's CheerDraftEnvelopeTests.swift reads the copy it pinned), plus the launch link.
const { cue, suite, checkEach, assert, expectAll, makeRepo, fs, path, spawnSync } = require('./helpers.cjs'),
  { createHash } = require('node:crypto'),
  zlib = require('node:zlib');
const H = require('../lib/handoff'),
  { copyLocalDraft, newChart, serialize } = require('../lib/editor');
const fixture = require('./fixtures/draft-handoff.json');
// The same envelope deflated at another level: bytes a different zlib build could have written.
const recompressed = payload =>
  H.VERSION_PREFIX +
  H.toBase64URL(
    zlib.deflateRawSync(zlib.inflateRawSync(H.fromBase64URL(payload.slice(H.VERSION_PREFIX.length))), { level: 1 })
  );
const summary = result => ({
  title: result.chart.song.title,
  artist: result.chart.song.artist,
  duration: result.chart.song.duration,
  events: result.chart.events.length,
  grid: result.grid,
  source: result.source,
});
/** A valid case reads back to what its expect says. */
async function readsAsExpected(entry) {
  const result = await H.decode(entry.payload);
  expectAll
    .equal(result.ok, true, `${entry.from}: ${entry.name}: ${result.reason}`)
    .deepEqual(summary(result), entry.expect, entry.name);
}
/** An invalid case is refused for its reason. */
async function refusedAsExpected(entry) {
  const result = await H.decode(entry.payload);
  // Some decompressors accept trailing data. The enclosed chart itself must still match.
  if (entry.enforcedBy && result.ok) {
    assert.equal(result.chart.song.title, '合成曲目');
    return;
  }
  assert.equal(result.ok, false, entry.name);
  if (entry.reason !== null) assert.equal(result.reason, entry.reason, entry.name);
}
/**
 * Deflate output depends on the zlib build (the x86 CI runners and Apple silicon write different bytes), so a file
 * rebuilt on another machine is compared case by case: the same cases and expectations in the same order, Liveglow's
 * payloads byte for byte, and every payload of ours read the way its case says.
 */
async function sameCases(rebuilt, saved) {
  const meaning = ({ payload, ...entry }) => (entry.from === 'liveglow' ? { payload, ...entry } : entry);
  expectAll
    .equal(rebuilt.about, saved.about)
    .deepEqual(rebuilt.valid.map(meaning), saved.valid.map(meaning))
    .deepEqual(rebuilt.invalid.map(meaning), saved.invalid.map(meaning));
  for (const entry of rebuilt.valid) await readsAsExpected(entry);
  for (const entry of rebuilt.invalid) await refusedAsExpected(entry);
  // Ours carry the same envelope whatever bytes deflate chose; every payload is text, as both readers take it.
  for (const [i, entry] of rebuilt.valid.entries()) {
    const [here, there] = await Promise.all([H.decode(entry.payload), H.decode(saved.valid[i].payload)]);
    const carried = ({ chart, grid, source }) => ({ chart, grid, source });
    assert.deepEqual(carried(there), carried(here), entry.name);
  }
  for (const entry of [...saved.valid, ...saved.invalid]) assert.equal(typeof entry.payload, 'string', entry.name);
}
suite
  .test('every valid fixture, from either encoder, decodes to what it says', async () => {
    assert.ok(fixture.valid.some(entry => entry.from === 'cheerbook'));
    assert.ok(
      fixture.valid.some(entry => entry.from === 'liveglow'),
      'Liveglow-made payloads are in the fixture'
    );
    for (const entry of fixture.valid) await readsAsExpected(entry);
  })
  .rows('every invalid fixture is refused for its reason', () => fixture.invalid, refusedAsExpected)
  .test('encoding round-trips, drops invalid extras and never carries more than the three fields', async () => {
    const chart = JSON.parse(serialize(newChart(cue.song(120, '合成曲', '合成组合'), '')));
    const made = await H.encode({
      chart,
      grid: { bpm: 140, anchor: 2 },
      source: { path: 'cheers/甲/乙/丙.cheer.json', sha256: 'b'.repeat(64) },
    });
    expectAll.equal(made.ok, true).ok(made.url.startsWith('https://cheerbook.kozueginko.com/editor/#draft=v1.'));
    const back = await H.decode(made.payload);
    expectAll
      .deepEqual(back.grid, { bpm: 140, anchor: 2 })
      .deepEqual(back.source, { path: 'cheers/甲/乙/丙.cheer.json', sha256: 'b'.repeat(64) });
    const dropped = await H.decode(
      (await H.encode({ chart, grid: { bpm: 999, anchor: 0 }, source: { path: '/tmp/x', sha256: 'z' } })).payload
    );
    expectAll
      .equal(dropped.grid, null)
      .equal(dropped.source, null)
      .equal((await H.encode({ chart: { ...chart, format: 'x' } })).reason, 'chart');
  })
  .test('a draft too long for an address has no URL, so the editor falls back to the clipboard', async () => {
    const chart = JSON.parse(serialize(newChart(cue.song(600, '合成曲', '合成组合'), '')));
    const syllables = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワ';
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    chart.events = Array.from({ length: 900 }, (_, i) => ({
      kind: 'call',
      start: i * 0.6,
      end: i * 0.6 + 0.5,
      members: [],
      text: Array.from({ length: 20 }, () => syllables[Math.floor(random() * syllables.length)]).join(''),
    }));
    const made = await H.encode({ chart });
    expectAll.equal(made.ok, true, 'Encode even difficult-to-compress synthetic syllables').equal(made.url, null);
    assert.ok((await H.decode(made.payload)).ok, 'the payload itself is still valid');
  })
  .test('the limits are the ones Liveglow uses (CheerDraftEnvelopeTests.limitsMatchTheWebEditor)', () => {
    expectAll.equal(H.MAX_ENVELOPE_BYTES, 528384).equal(H.MAX_PAYLOAD_CHARS, 705880).equal(H.MAX_URL_CHARS, 32000);
  })
  .from(
    "a community path too long for Liveglow's link limit is left out, the draft still goes",
    () => '合'.repeat(320),
    part => {
      const source = { path: `cheers/${part}/${part}/${part}.cheer.json`, sha256: 'e'.repeat(64) };
      assert.ok(H.validSourcePath(source.path));
      const url = H.liveglowLink('a'.repeat(64), { grid: { bpm: 120, anchor: 0 }, source, duration: 100 });
      assert.equal(url, 'liveglow://cheer/draft?sha256=' + 'a'.repeat(64) + '&bpm=120&anchor=0');
      assert.ok(
        H.liveglowLink('a'.repeat(64), { source: { ...source, path: 'cheers/a/b/c.cheer.json' } }).includes('&path=')
      );
    }
  )
  .rows(
    'drafts reject raw numbers and strings that cannot round-trip before inspecting the version',
    () => ['1e400', '-1.8e308', '1' + '0'.repeat(309), '"\\ud800"', '"\\uDFFF"'],
    async raw => {
      const chart = { format: 'liveglow-cheer', version: 2, extra: JSON.rawJSON(raw) };
      assert.deepEqual(await H.encode({ chart }), {
        ok: false,
        reason: 'chart',
        errors: [{ code: 'notJSON', path: '' }],
      });
    }
  )
  .test("a chart nested past the engine's stack is refused, not thrown", async () => {
    let deep = {};
    for (let i = 0; i < 20000; i++) deep = { a: deep };
    assert.equal(
      H.readEnvelope(new TextEncoder().encode('{"chart":{"x":' + '['.repeat(100000) + ']'.repeat(100000) + '}}')).ok,
      false
    );
    assert.equal((await H.encode({ chart: { format: 'liveglow-cheer', version: 1, deep } })).ok, false);
  })
  .test('inflating stops feeding input once the output is over the limit', async () => {
    const OriginalStream = globalThis.DecompressionStream; // Model browser back-pressure, which Node's decompressor doesn't propagate.
    let taken = 0;
    globalThis.DecompressionStream = class extends TransformStream {
      constructor() {
        super({
          transform(chunk, controller) {
            taken += chunk.length;
            controller.enqueue(new Uint8Array(chunk.length * 1024));
          },
        });
      }
    };
    try {
      assert.equal((await H.decode('v1.' + H.toBase64URL(new Uint8Array(64 * 1024).fill(7)))).reason, 'tooLarge');
    } finally {
      globalThis.DecompressionStream = OriginalStream;
    }
    assert.ok(taken <= 2 * 1024, `fed ${taken} of ${64 * 1024} bytes`);
  })
  .test('the address forms the editor reads', () => {
    expectAll
      .deepEqual(H.fromHash('#draft=v1.abc'), { kind: 'draft', payload: 'v1.abc' })
      .deepEqual(H.fromHash('#paste'), { kind: 'paste' });
    for (const other of ['', '#', '#pasted', '#draft', '?draft=v1.x', null]) assert.equal(H.fromHash(other), null);
  })
  .test("source paths are the library's own, as Liveglow's CheerCommunityClient.chartURL accepts", () => {
    assert.ok(H.validSourcePath('cheers/合成组合/合成曲目/作者.cheer.json'));
    [
      'cheers/a/b.cheer.json',
      'cheers/a/b/c/d.cheer.json',
      'mix/a/b/c.cheer.json',
      'cheers/a/b/.cheer.json',
      'cheers/a/../c.cheer.json',
      'cheers/a/b/c.json',
      'cheers/a\\x/b/c.cheer.json',
      'cheers/a/​b/c.cheer.json',
      'cheers//b/c.cheer.json',
    ].forEach(bad => assert.equal(H.validSourcePath(bad), false, bad));
  })
  .test('the Liveglow link adds the tempo and the community file only when there are any', async () => {
    const draft = newChart(cue.song(20, '合成曲', '合成组合'), '');
    draft.events = [{ kind: 'note', text: '举灯', start: 1, end: 3 }];
    let written;
    const plain = await copyLocalDraft(draft, text => {
      written = text;
    });
    const digest = createHash('sha256').update(written, 'utf8').digest('hex');
    assert.equal(plain.url, 'liveglow://cheer/draft?sha256=' + digest, 'unchanged for older Liveglow versions');
    const full = await copyLocalDraft(draft, () => {}, {
      grid: { bpm: 128.5, anchor: 0.25 },
      source: { path: 'cheers/甲/乙/丙.cheer.json', sha256: 'c'.repeat(64) },
    });
    assert.equal(
      full.url,
      'liveglow://cheer/draft?sha256=' +
        digest +
        '&bpm=128.5&anchor=0.25&path=' +
        encodeURIComponent('cheers/甲/乙/丙.cheer.json') +
        '&source=' +
        'c'.repeat(64)
    );
    const outOfSong = await copyLocalDraft(draft, () => {}, { grid: { bpm: 128, anchor: 25 } });
    assert.equal(outOfSong.url, plain.url, 'a tempo whose bar line is past the song is left out');
  })
  .test('the fixture keeps the layout Liveglow reads: about, then valid and invalid cases', () => {
    assert.deepEqual(Object.keys(fixture), ['about', 'valid', 'invalid']);
    for (const entry of fixture.valid)
      assert.deepEqual(Object.keys(entry), ['name', 'from', 'payload', 'expect'], entry.name);
    for (const entry of fixture.invalid)
      assert.deepEqual(Object.keys(entry).slice(0, 3), ['name', 'payload', 'reason'], entry.name);
  })
  .from(
    'the fixture tool rebuilds the same cases on any machine, byte for byte on one, and takes in the cases Liveglow wrote',
    t =>
      makeRepo(
        {},
        {
          inputs: ['lib', 'tools/make-handoff-fixtures.js', 'tests/fixtures/draft-handoff.json'],
          t,
        }
      ),
    async root => {
      const file = path.join(root, 'tests', 'fixtures', 'draft-handoff.json');
      // As committed from another machine: its zlib build compressed the same envelopes into other bytes.
      const elsewhere = structuredClone(fixture);
      for (const entry of elsewhere.valid.filter(entry => entry.from === 'cheerbook'))
        entry.payload = recompressed(entry.payload);
      fs.writeFileSync(file, JSON.stringify(elsewhere, null, 2) + '\n');
      const make = (...args) =>
        spawnSync(process.execPath, ['tools/make-handoff-fixtures.js', ...args], { cwd: root, encoding: 'utf8' });
      const rebuilt = make();
      assert.equal(rebuilt.status, 0, rebuilt.stderr);
      const here = fs.readFileSync(file, 'utf8'),
        remade = JSON.parse(here);
      await sameCases(remade, elsewhere);
      // A hand edit that keeps every summary the same still changes what a payload carries, or what a payload is.
      const edited = structuredClone(elsewhere),
        mine = edited.valid.find(entry => entry.from === 'cheerbook'),
        raw = payload => zlib.inflateRawSync(H.fromBase64URL(payload.slice(H.VERSION_PREFIX.length)));
      const envelope = JSON.parse(raw(mine.payload));
      envelope.chart.events[0].text = '合成改词';
      mine.payload = H.VERSION_PREFIX + H.toBase64URL(zlib.deflateRawSync(JSON.stringify(envelope)));
      await assert.rejects(sameCases(remade, edited), new RegExp(mine.name));
      const blank = structuredClone(elsewhere);
      blank.invalid.find(entry => entry.payload === '').payload = null;
      await assert.rejects(sameCases(remade, blank), /empty/);
      const again = make(); // On one machine the output is fixed: a second rebuild changes no byte.
      expectAll.equal(again.status, 0, again.stderr).equal(fs.readFileSync(file, 'utf8'), here);
      const [sample] = fixture.valid.filter(entry => entry.from === 'liveglow');
      const cases = path.join(root, 'liveglow-cases.json');
      fs.writeFileSync(
        cases,
        JSON.stringify([{ name: 'liveglow: synthetic', payload: sample.payload, expect: sample.expect }])
      );
      const merged = make(cases);
      assert.equal(merged.status, 0, merged.stderr);
      const written = JSON.parse(fs.readFileSync(file, 'utf8'));
      const own = entries => entries.filter(entry => entry.from === 'cheerbook');
      assert.deepEqual(
        written.valid.filter(entry => entry.from === 'liveglow'),
        [{ name: 'liveglow: synthetic', from: 'liveglow', payload: sample.payload, expect: sample.expect }]
      );
      assert.deepEqual(own(written.valid), own(remade.valid));
      assert.deepEqual(written.invalid, remade.invalid);
      // A beat anchor Liveglow writes as -0 is the 0 the file keeps: JSON has one zero.
      const tapped = fixture.valid.find(entry => entry.from === 'liveglow' && entry.expect.grid?.anchor === 0);
      fs.writeFileSync(
        cases,
        JSON.stringify([{ name: 'liveglow: negative zero', payload: tapped.payload, expect: tapped.expect }]).replace(
          '"anchor":0',
          '"anchor":-0'
        )
      );
      const zero = make(cases);
      assert.equal(zero.status, 0, zero.stderr);
      assert.deepEqual(
        JSON.parse(fs.readFileSync(file, 'utf8')).valid.filter(entry => entry.from === 'liveglow'),
        [{ name: 'liveglow: negative zero', from: 'liveglow', payload: tapped.payload, expect: tapped.expect }]
      );
    }
  )
  .from(
    'the fixture tool refuses a Liveglow case file that would drop or damage its cases, and writes nothing',
    t =>
      makeRepo(
        {},
        {
          inputs: ['lib', 'tools/make-handoff-fixtures.js', 'tests/fixtures/draft-handoff.json'],
          t,
        }
      ),
    root => {
      const file = path.join(root, 'tests', 'fixtures', 'draft-handoff.json'),
        saved = fs.readFileSync(file, 'utf8');
      const [sample] = fixture.valid.filter(entry => entry.from === 'liveglow'),
        cases = path.join(root, 'liveglow-cases.json');
      const entry = { name: 'liveglow: synthetic', payload: sample.payload, expect: sample.expect };
      const { payload, ...noPayload } = entry;
      checkEach(
        [
          ['[]', /liveglow-cases\.json：没有样例/],
          ['{"name":"x"}', /liveglow-cases\.json：须是样例数组/],
          ['[', /liveglow-cases\.json：不是有效的 JSON/],
          [JSON.stringify([noPayload]), /第 1 条须有文字的 name、payload 和对象 expect/],
          [JSON.stringify([entry, entry]), /liveglow: synthetic 重复/],
          [JSON.stringify([{ ...entry, payload: '' }]), /liveglow: synthetic 读不出来（payload）/],
          [JSON.stringify([{ ...entry, expect: {} }]), /liveglow: synthetic 读出的内容和 expect 不一致/],
          [
            JSON.stringify([{ ...entry, expect: { ...entry.expect, events: entry.expect.events + 1 } }]),
            /liveglow: synthetic 读出的内容和 expect 不一致/,
          ],
        ],
        ([text]) => {
          fs.writeFileSync(cases, text);
          return spawnSync(process.execPath, ['tools/make-handoff-fixtures.js', cases], {
            cwd: root,
            encoding: 'utf8',
          });
        },
        (result, [text, message]) => {
          expectAll
            .equal(result.status, 1, text)
            .match(result.stderr, message, text)
            .equal(fs.readFileSync(file, 'utf8'), saved, text);
        }
      );
    }
  );
