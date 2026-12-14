#!/usr/bin/env node
'use strict';
// Writes tests/fixtures/draft-handoff.json: synthetic draft hand-over payloads (docs/draft-handoff.md)
// that this repository's lib/handoff.js and Liveglow's CheerDraftEnvelope.swift must both read the
// same way. Cases made by Liveglow's encoder (`"from": "liveglow"`) are kept as they are when the
// file is written again. Synthetic data only.
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const H = require('../lib/handoff');

const file = path.join(__dirname, '..', 'tests', 'fixtures', 'draft-handoff.json');

const chart = {
  format: 'liveglow-cheer',
  version: 1,
  song: { title: '合成曲目', artist: '合成组合', duration: 200 },
  members: [
    { id: 'a', name: '合成成员A', color: '#FF3366' },
    { id: 'b', name: '合成成员B', color: '#33AAFF' },
  ],
  events: [
    { kind: 'mix', start: 10, end: 14, text: 'タイガー！ファイヤー！', members: [] },
    { kind: 'call', start: 30, end: 31.5, text: 'ハイ！', members: ['a'] },
    { kind: 'part', start: 40, end: 50, members: ['b'] },
    { kind: 'note', start: 60, end: 61, text: '拍手', members: [] },
  ],
  credits: { authors: [], permission: 'original' },
};
const grid = { bpm: 128, anchor: 1.234 };
const source = { path: 'cheers/合成组合/合成曲目/合成作者.cheer.json', sha256: 'a'.repeat(64) };

async function raw(text) {
  const bytes = await new Response(
    new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  ).arrayBuffer();
  return H.VERSION_PREFIX + H.toBase64URL(new Uint8Array(bytes));
}

const summary = (c, g, s) => ({
  title: c.song.title,
  artist: c.song.artist,
  duration: c.song.duration,
  events: c.events.length,
  grid: g,
  source: s,
});

/** The cases in a file Liveglow wrote. They replace the kept ones, so a file that would drop or damage any is refused. */
async function liveglowCases(input) {
  const where = path.relative(process.cwd(), input);
  let cases;
  try {
    cases = JSON.parse(fs.readFileSync(input, 'utf8'));
  } catch (error) {
    throw new Error(`${where}：不是有效的 JSON（${error.message}）。请用映场 CheerDraftEnvelopeTests 重新导出。`);
  }
  if (!Array.isArray(cases)) throw new Error(`${where}：须是样例数组，每条写 name、payload 和 expect。`);
  if (!cases.length) throw new Error(`${where}：没有样例。导入会换掉现有的全部映场样例，请确认映场导出了样例再运行。`);
  const names = new Set();
  cases.forEach((entry, i) => {
    const complete =
      entry &&
      typeof entry.name === 'string' &&
      entry.name &&
      typeof entry.payload === 'string' &&
      entry.expect &&
      typeof entry.expect === 'object' &&
      !Array.isArray(entry.expect);
    if (!complete) throw new Error(`${where}：第 ${i + 1} 条须有文字的 name、payload 和对象 expect。`);
    if (names.has(entry.name)) throw new Error(`${where}：样例名 ${entry.name} 重复，请给每条样例起不同的名字。`);
    names.add(entry.name);
  });
  for (const entry of cases) {
    // Each payload must read back to its own expect here, before it replaces a case that does.
    const result = await H.decode(entry.payload);
    if (!result.ok)
      throw new Error(`${where}：样例 ${entry.name} 读不出来（${result.reason}）。请用映场重新导出这条样例。`);
    // Compared as the file will hold them: JSON keeps one zero, so a -0 Liveglow writes is the 0 decoded here.
    const asWritten = value => JSON.parse(JSON.stringify(value));
    if (!isDeepStrictEqual(asWritten(summary(result.chart, result.grid, result.source)), asWritten(entry.expect)))
      throw new Error(`${where}：样例 ${entry.name} 读出的内容和 expect 不一致。请用映场重新导出这条样例。`);
  }
  return cases;
}

async function main() {
  const kept = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8')).valid.filter(entry => entry.from === 'liveglow')
    : [];
  // `node tools/make-handoff-fixtures.js <cases.json>` merges the cases Liveglow's CheerDraftEnvelopeTests wrote.
  if (process.argv[2]) {
    const added = await liveglowCases(process.argv[2]);
    kept.splice(
      0,
      kept.length,
      ...added.map(entry => ({ name: entry.name, from: 'liveglow', payload: entry.payload, expect: entry.expect }))
    );
  }
  const valid = [];
  const add = async (name, input) => {
    const made = await H.encode(input);
    if (!made.ok) throw new Error(name + ': ' + made.reason);
    valid.push({
      name,
      from: 'cheerbook',
      payload: made.payload,
      expect: summary(input.chart, input.grid || null, input.source || null),
    });
  };
  await add('chart only', { chart });
  await add('chart, grid and source', { chart, grid, source });
  await add('tapped grid, fractional tempo', { chart, grid: { bpm: 127.53, anchor: 0 } });

  const env = extra => JSON.stringify({ chart, ...extra });
  const good = (await H.encode({ chart, grid })).payload;
  const invalid = [
    { name: 'empty', payload: '', reason: 'payload' },
    { name: 'no version', payload: good.slice(3), reason: 'payload' },
    { name: 'newer version', payload: 'v2.' + good.slice(3), reason: 'version' },
    { name: 'not base64url', payload: 'v1.abc$def', reason: 'payload' },
    { name: 'truncated', payload: good.slice(0, Math.floor(good.length / 2)), reason: 'payload' },
    {
      name: 'trailing data after the deflate stream',
      payload: H.VERSION_PREFIX + H.toBase64URL(new Uint8Array([...H.fromBase64URL(good.slice(3)), 1, 2, 3])),
      reason: 'payload',
      enforcedBy:
        'browsers (Compression Streams standard); Node 22 and Apple Compression stop at the end of the stream and cannot see it',
    },
    {
      name: 'tampered byte',
      payload: good.slice(0, 20) + (good[20] === 'A' ? 'B' : 'A') + good.slice(21),
      reason: null,
    },
    { name: 'not deflate', payload: 'v1.' + H.toBase64URL(new TextEncoder().encode(env({}))), reason: 'payload' },
    {
      name: 'inflates past the limit',
      payload: await raw(JSON.stringify({ chart }) + ' '.repeat(H.MAX_ENVELOPE_BYTES)),
      reason: 'tooLarge',
    },
    { name: 'not an object', payload: await raw('[1,2]'), reason: 'notJSON' },
    { name: 'not JSON', payload: await raw('{"chart":'), reason: 'notJSON' },
    {
      name: 'duplicate key',
      payload: await raw('{"chart":' + JSON.stringify(chart) + ',"grid":{"bpm":120,"bpm":121,"anchor":0}}'),
      reason: 'duplicateKey',
    },
    { name: 'unknown envelope field', payload: await raw(env({ note: 'x' })), reason: 'unknownField' },
    { name: 'lyrics key in the envelope', payload: await raw(env({ lyrics: '合成歌词' })), reason: 'unknownField' },
    { name: 'no chart', payload: await raw(JSON.stringify({ grid })), reason: 'unknownField' },
    {
      name: 'lyrics key in the chart',
      payload: await raw(JSON.stringify({ chart: { ...chart, lyrics: ['合成歌词'] } })),
      reason: 'chart',
    },
    {
      name: 'lines key deep in the chart',
      payload: await raw(JSON.stringify({ chart: { ...chart, song: { ...chart.song, extra: { lines: [] } } } })),
      reason: 'chart',
    },
    {
      name: 'invalid chart',
      payload: await raw(JSON.stringify({ chart: { ...chart, format: 'other' } })),
      reason: 'chart',
    },
    { name: 'unknown grid field', payload: await raw(env({ grid: { ...grid, lyric: 'x' } })), reason: 'grid' },
    { name: 'tempo out of range', payload: await raw(env({ grid: { bpm: 500, anchor: 0 } })), reason: 'grid' },
    { name: 'tempo as text', payload: await raw(env({ grid: { bpm: '120', anchor: 0 } })), reason: 'grid' },
    { name: 'anchor past the end', payload: await raw(env({ grid: { bpm: 120, anchor: 201 } })), reason: 'grid' },
    { name: 'negative anchor', payload: await raw(env({ grid: { bpm: 120, anchor: -1 } })), reason: 'grid' },
    { name: 'grid missing anchor', payload: await raw(env({ grid: { bpm: 120 } })), reason: 'grid' },
    {
      name: 'source outside the library',
      payload: await raw(env({ source: { ...source, path: 'cheers/../x/y.cheer.json' } })),
      reason: 'source',
    },
    {
      name: 'source with a local path',
      payload: await raw(env({ source: { ...source, path: '/Users/x/Music/a.cheer.json' } })),
      reason: 'source',
    },
    {
      name: 'source checksum not hex',
      payload: await raw(env({ source: { ...source, sha256: 'A'.repeat(64) } })),
      reason: 'source',
    },
    {
      name: 'unknown source field',
      payload: await raw(env({ source: { ...source, account: 'x' } })),
      reason: 'source',
    },
  ];
  const fixture = {
    about:
      'Draft hand-over payloads (docs/draft-handoff.md). Synthetic data. `valid[].expect` is what each reader must get; `invalid[].reason` is the reason both give (null: any rejection). Written by tools/make-handoff-fixtures.js; cases from Liveglow are kept.',
    valid: [...valid, ...kept],
    invalid,
  };
  fs.writeFileSync(file, JSON.stringify(fixture, null, 2) + '\n');
  console.log(`${fixture.valid.length} valid, ${invalid.length} invalid → ${path.relative(process.cwd(), file)}`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
