'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../lib/editor');
const D = require('../lib/drafts');

function memory() {
  const map = new Map();
  return { map, get length() { return map.size; }, key: i => [...map.keys()][i] ?? null,
    getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
}
const record = (title = '') => ({ chart: E.newChart({ title, artist: '', duration: 0 }, '') });
function setup() {
  const raw = memory();
  const store = D.repository(() => raw);
  return { raw, store, tab: () => D.documentDraft(store) };
}

test('viewing, loading accompanying lyrics and selecting a member do not create a song', () => {
  const { store, tab } = setup(), doc = tab(), base = record('A');
  doc.open(null, base);
  doc.change({ ...base, member: 'm', lyricsText: 'sample' });
  assert.equal(doc.flush().ok, true);
  assert.deepEqual(store.list().items, []);
  doc.change({ ...base, grid: { bpm: 90 } });
  assert.equal(doc.flush().ok, true);
  assert.equal(store.list().items[0].grid.bpm, 90);
});

test('two songs persist independently, including a pending edit flushed before switching', () => {
  const { tab, store } = setup(), a = tab(), b = tab();
  a.open(null, record()); b.open(null, record());
  a.change(record('A')); b.change(record('B'));
  b.flush(); a.flush();
  const first = a.current.id, second = b.current.id;
  a.change(record('last edit')); a.flush();
  a.open(b.current, b.current);
  assert.equal(store.read(first).value.chart.song.title, 'last edit');
  assert.equal(store.read(second).value.chart.song.title, 'B');
  assert.equal(store.list().items.length, 2);
});

function locks() {
  const held = new Set();
  return { held, async request(key, { ifAvailable }, callback) {
    assert.equal(ifAvailable, true);
    if (held.has(key)) return callback(null);
    held.add(key);
    try { await callback({ name: key }); } finally { held.delete(key); }
  } };
}
test('an injected exclusive lock covers creation, deletion and independent writes', async () => {
  const { store } = setup(), manager = locks();
  const a = D.documentDraft(store, manager), b = D.documentDraft(store, manager);
  a.open(null, record(), await a.prepare(null));
  a.change(record('initial')); a.flush();
  const seen = a.current;
  const lease = await b.prepare(seen);
  assert.ok(lease.busy);
  b.open(seen, seen, lease);
  assert.equal((await b.remove(seen)).error, 'busy');
  b.change(record('second')); b.flush();
  a.change(record('first')); a.flush();
  assert.notEqual(a.current.id, b.current.id);
  assert.equal(store.read(seen.id).value.chart.song.title, 'first');
  a.release(); b.release();
});
test('without locks a changed or deleted body forks on next write', () => {
  const { tab, store, raw } = setup(), a = tab(), b = tab();
  a.open(null, record()); a.change(record('initial')); a.flush();
  b.open(a.current, a.current);
  a.change(record('first')); a.flush(); b.change(record('second')); b.flush();
  assert.notEqual(b.current.id, a.current.id);
  assert.equal(store.read(a.current.id).value.chart.song.title, 'first');
  const deleted = b.current.id;
  raw.removeItem(D.PREFIX + deleted);
  b.change(record('third')); b.flush();
  assert.notEqual(b.current.id, deleted);
});
test('missing, corrupt, refused reads, quota and refused writes remain distinct', () => {
  const { store, raw, tab } = setup(), doc = tab();
  assert.equal(store.read('absent').error, 'missing');
  doc.open(null, record()); doc.change(record('A')); doc.flush();
  const key = D.PREFIX + doc.current.id;
  raw.setItem(key, '{');
  doc.change(record('pending'));
  assert.equal(doc.flush().error, 'corrupt');
  assert.equal(raw.getItem(key), '{');
  assert.ok(store.list().items[0].corrupt);
  const read = raw.getItem;
  raw.getItem = () => { throw Error(); };
  assert.equal(doc.flush().error, 'readDenied');
  raw.getItem = read;
  raw.removeItem(key);
  for (const [name, error] of [['QuotaExceededError', 'quota'], ['SecurityError', 'writeDenied']]) {
    raw.setItem = () => { throw new DOMException('', name); };
    assert.equal(doc.flush().error, error);
    assert.equal(doc.pending, true);
  }
});

for (const [label, current, backup, expected] of [
  ['current', record('A'), null, ['A']], ['backup', null, record('B'), ['B']],
  ['both', record('A'), record('B'), ['A', 'B']], ['identical', record('A'), record('A'), ['A']],
  ['blank', record(), null, []], ['unfinished', { chart: { song: {}, credits: {}, events: [] } }, null, ['']],
  ['invalid', '{', record('B'), ['B']],
]) test('copy migration preserves originals and is repeatable: ' + label, async () => {
  const { store, raw } = setup();
  for (const [i, value] of [current, backup].entries()) if (value) raw.setItem(D.LEGACY[i], typeof value === 'string' ? value : JSON.stringify(value));
  const before = D.LEGACY.map(k => raw.getItem(k));
  await Promise.all([store.migrate(), store.migrate()]);
  await store.migrate();
  assert.deepEqual(store.list().items.map(r => r.chart.song.title || '').sort(), expected);
  assert.deepEqual(D.LEGACY.map(k => raw.getItem(k)), before);
});

test('partial migration preserves success and retries only missing copies and later legacy edits', async () => {
  const { store, raw } = setup();
  for (const [i, k] of D.LEGACY.entries()) raw.setItem(k, JSON.stringify(record(String(i))));
  const write = raw.setItem;
  raw.setItem = (k, v) => {
    if (k.startsWith(D.PREFIX) && JSON.parse(v).chart.song.title === '1') throw new DOMException('', 'QuotaExceededError');
    write(k, v);
  };
  const failed = await store.migrate();
  assert.equal(failed.error, 'quota');
  assert.equal(failed.fallback.chart.song.title, '1');
  assert.equal(store.list().items.filter(r => r.legacy).length, 1);
  raw.setItem = write;
  await store.migrate();
  assert.equal(store.list().items.length, 2);
  raw.setItem(D.LEGACY[0], JSON.stringify(record('later')));
  await store.migrate();
  assert.deepEqual(store.list().items.map(r => r.chart.song.title).sort(), ['0', '1', 'later']);
});

test('malformed members never enter migration or restoration', async () => {
  const { store, raw } = setup(), bad = record('unsafe');
  bad.chart.members = [null];
  raw.setItem(D.LEGACY[0], JSON.stringify(bad));
  raw.setItem(D.PREFIX + 'broken', JSON.stringify({ ...bad, id: 'broken', version: 2, updatedAt: 1 }));
  await store.migrate();
  assert.equal(store.read('broken').error, 'corrupt');
  assert.deepEqual(store.list().items.map(r => r.id), ['broken']);
  assert.ok(store.list().items[0].corrupt);
  assert.ok(raw.getItem(D.LEGACY[0]));
});
test('new Chinese draft messages fit the 20-character sentence limit', () => {
  const words = require('../i18n/zh-Hans/editor.json').messages;
  for (const [key, value] of Object.entries(words)) if (key.startsWith('editor.drafts.')) {
    for (const sentence of value.match(/[^。！？]+[。！？]?/g)) assert.ok([...sentence].length <= 20, key);
  }
});

test('provenance prevents duplicates with a missing receipt, but a failed body readback must never mark it migrated', async () => {
  const { store, raw } = setup();
  const legacy = JSON.stringify(record('A'));
  raw.setItem(D.LEGACY[0], legacy);
  const read = raw.getItem;
  raw.getItem = key => {
    if (key.startsWith(D.PREFIX) && raw.map.has(key)) throw new DOMException('', 'SecurityError');
    return read(key);
  };
  const failed = await store.migrate();
  assert.equal(failed.error, 'readDenied');
  assert.equal(failed.fallback.chart.song.title, 'A');
  assert.deepEqual([...raw.map.keys()].filter(k => k.endsWith('sha256')), []);
  raw.getItem = read;
  const write = raw.setItem;
  raw.setItem = (k, v) => { if (k.endsWith('sha256')) throw Error(); write(k, v); };
  assert.equal((await store.migrate()).ok, true);
  const firstCopies = store.list().items;
  assert.ok(firstCopies.length);
  raw.setItem = write;
  await store.migrate();
  assert.equal(store.list().items.length, firstCopies.length);
  for (const copy of firstCopies) assert.deepEqual(store.read(copy.id).value, copy);
  assert.equal(read(D.LEGACY[0]), legacy);
});

test('only the exact default chart is skipped, including additional unfinished fields', async () => {
  const { store, raw } = setup();
  const partial = record();
  partial.chart.song.album = null;
  raw.setItem(D.LEGACY[0], JSON.stringify(partial));
  await store.migrate();
  assert.deepEqual(store.list().items.map(r => r.chart), [partial.chart]);
});

test('the migration receipt still prevents resurrection after editing and deleting a copy', async () => {
  const { raw, store, tab } = setup(), entry = record('Source');
  raw.setItem(D.LEGACY[0], JSON.stringify(entry));
  const write = raw.setItem;
  raw.setItem = (k, v) => { if (k.endsWith('sha256')) throw Error(); write(k, v); };
  await store.migrate();
  const [copy] = store.list().items;
  const doc = tab();
  doc.open(copy, copy); doc.change(record('Changed')); doc.flush();
  assert.equal(store.list().items[0].legacyDigest, copy.legacyDigest);
  raw.setItem = write;
  assert.ok((await doc.remove(doc.current)).ok);
  await store.migrate();
  assert.deepEqual(store.list().items, []);
  assert.equal(raw.getItem(D.LEGACY[0]), JSON.stringify(entry));
});

test('an unfinished record missing one default field is preserved', async () => {
  const { raw, store } = setup(), incomplete = record();
  delete incomplete.chart.song.duration;
  raw.setItem(D.LEGACY[0], JSON.stringify(incomplete));
  await store.migrate();
  assert.equal(store.list().items.length, 1);
});

test('a migrated body is first published with its document lock held', async () => {
  const raw = memory(), manager = locks(), store = D.repository(() => raw, manager);
  raw.setItem(D.LEGACY[0], JSON.stringify(record('Copy')));
  const set = raw.setItem;
  raw.setItem = (key, value) => {
    if (key.startsWith(D.PREFIX)) assert.ok(manager.held.has('cheerbook.draft.' + key.slice(D.PREFIX.length)));
    set(key, value);
  };
  assert.equal((await store.migrate()).ok, true);
  assert.equal(store.list().items[0].chart.song.title, 'Copy');
});

test('a tab showing a failed legacy copy follows that same copy after successful migration', () => {
  const migrated = { id: 'second', legacyDigest: 'sample' }, recent = { id: 'first' };
  assert.equal(D.choose([recent, migrated], { id: D.LEGACY[1], legacyDigest: 'sample' }).draft, migrated);
});
