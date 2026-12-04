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

test('viewing a document and selecting a member do not create a song', () => {
  const { store, tab } = setup(), doc = tab(), base = record('A');
  doc.open(null, base);
  doc.change({ ...base, member: 'm' });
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
test('a delete request rechecks the displayed body after the owner saves and releases', async () => {
  const { store } = setup(), manager = locks(), owner = D.documentDraft(store, manager);
  owner.open(null, record(), await owner.prepare(null));
  owner.change(record('initial')); owner.flush();
  const [seen] = store.list().items;
  owner.change(record('saved during delete')); owner.flush(); owner.release();
  await Promise.resolve();
  assert.equal((await D.documentDraft(store, manager).remove(seen)).error, 'changed');
  assert.equal(store.read(seen.id).value.chart.song.title, 'saved during delete');
});
test('a detached reader selecting a member does not fork, but changing only lyrics does', async () => {
  const { store } = setup(), manager = locks(), owner = D.documentDraft(store, manager);
  owner.open(null, record(), await owner.prepare(null));
  owner.change(record('base')); owner.flush();
  const b = D.documentDraft(store, manager), opened = await b.prepare(owner.current);
  b.open(owner.current, record('base'), opened);
  b.change({ ...record('base'), member: 'm' }); b.flush();
  assert.equal(store.list().items.length, 1);
  b.change({ ...record('base'), lyricsText: 'synthetic' }); b.flush();
  assert.equal(store.list().items.length, 2);
  assert.notEqual(b.current.id, owner.current.id);
  b.release(); owner.release();
});
test('file depth eight round trips through a saved draft and v1 migration', async () => {
  const { store, raw } = setup();
  const file = JSON.parse(E.serialize(E.newChart({title:'Song', artist:'Group', duration:90}, '')));
  file.extension = {a:{b:{c:{d:{e:{f:{g:1}}}}}}};
  const result = require('../lib/cheer').parse(new TextEncoder().encode(JSON.stringify(file)), {sharedFile:false});
  assert.ok(result.valid);
  store.save('file', { chart: result.chart });
  assert.deepEqual(store.read('file').value?.chart, result.chart);
  raw.setItem(D.LEGACY[0], JSON.stringify({chart:result.chart}));
  await store.migrate();
  assert.equal(store.list().items.filter(r => !r.corrupt).length, 2);
});
test('a denied body does not hide other readable bodies or pending legacy copies', async () => {
  const { store, raw } = setup();
  for (const [i,k] of D.LEGACY.entries()) raw.setItem(k, JSON.stringify(record('old'+i)));
  for (const id of ['blocked','available']) store.save(id, record(id));
  const get = raw.getItem;
  raw.getItem = k => { if (k === D.PREFIX+'blocked') throw Error(); return get(k); };
  await store.migrate();
  const listed = store.list();
  assert.equal(listed.ok, false);
  assert.deepEqual(listed.items.filter(r=>r.chart).map(r=>r.chart.song.title).sort(), ['available','old0','old1']);
});
test('a new document reads the saved bytes and a grant after pagehide is released', async () => {
  const { store } = setup(), manager = locks(), doc = D.documentDraft(store, manager);
  doc.open(null, record(), await doc.prepare(null));
  const cleared = record(); delete cleared.chart.song.title;
  doc.change(cleared, true); doc.flush();
  doc.release(); await Promise.resolve();
  const back = await doc.prepare(doc.viewed);
  assert.equal(back.busy, false);
  assert.equal(back.record.savedText, doc.viewed.savedText);
  doc.release(); await Promise.resolve();
  const request = manager.request.bind(manager);
  let grant;
  manager.request = (...args) => new Promise(resolve => { grant = () => resolve(request(...args)); });
  const delayed = doc.prepare(doc.viewed);
  doc.release(); grant(); await delayed; await Promise.resolve();
  assert.equal(manager.held.size, 0);
});
test('missing, corrupt, refused reads, quota and refused writes remain distinct', () => {
  const { store, raw, tab } = setup(), doc = tab();
  assert.equal(store.read('absent').error, 'missing');
  doc.open(null, record()); doc.change(record('A')); doc.flush();
  const key = D.PREFIX + doc.current.id;
  raw.setItem(key, '{');
  doc.change(record('pending'));
  assert.equal(store.read(doc.current.id).error, 'corrupt');
  assert.equal(raw.getItem(key), '{');
  assert.ok(store.list().items[0].corrupt);
  const read = raw.getItem;
  raw.getItem = () => { throw Error(); };
  assert.equal(store.read(doc.current.id).error, 'readDenied');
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
  assert.deepEqual(store.list().items.filter(r => !r.corrupt).map(r => r.chart.song.title || '').sort(), expected);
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
  assert.deepEqual(store.list().items.map(r => r.id).sort(), ['broken', D.LEGACY[0]].sort());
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
  assert.equal(D.choose([recent, migrated], new URLSearchParams({draft:D.LEGACY[1], from:'sample'})).draft, migrated);
});

test('a denied lock request returns a storage failure and keeps the edit pending', async () => {
  const { store } = setup();
  const doc = D.documentDraft(store, { request: async () => { throw new DOMException('', 'SecurityError'); } });
  const prepared = await doc.prepare(null);
  assert.equal(prepared.error, 'writeDenied');
  doc.open(null, record(), prepared);
  doc.change(record('Unsaved'));
  assert.equal(doc.flush().ok, false);
  assert.ok(doc.pending);
});

test('confirming deletion after a failed save cannot recreate the draft on pagehide', async () => {
  const { store, raw } = setup();
  const doc = D.documentDraft(store, locks());
  doc.open(null, record(), await doc.prepare(null));
  doc.change(record('Saved'));
  const seen = doc.flush().value;
  const write = raw.setItem;
  raw.setItem = () => { throw new DOMException('', 'QuotaExceededError'); };
  doc.change(record('Unstored edit'));
  assert.equal(doc.flush().error, 'quota');
  assert.ok((await doc.remove(seen)).ok);
  raw.setItem = write;
  assert.ok(doc.flush().ok);
  assert.equal(store.read(seen.id).error, 'missing');
});

test('a broken or ambiguous link never chooses the most recent draft', () => {
  const recent = { id: 'recent', ...record('Recent') };
  for (const query of ['cheer=%2Fcheers%2FGroup%2F100%25%2Fs.cheer.json', 'draft=', 'unknown=1', 'new&draft=recent']) {
    const choice = D.choose([recent], new URLSearchParams(query), null);
    assert.equal(choice.draft, undefined, query);
    assert.ok(choice.error, query);
  }
  assert.equal(D.choose([recent], new URLSearchParams(), null).draft, recent);
});

test('the original knows which same-source copy requested it; legacy addresses match the digest', () => {
  const path = 'cheers/Group/Title/V.cheer.json';
  const items = ['newer', 'older'].map(id => ({ id, sourcePath: path }));
  assert.equal(D.choose(items, new URLSearchParams('original&from=older'), path).related.id, 'older');
  assert.equal(D.choose(items, new URLSearchParams('original&from=unknown'), path).related, undefined);
  const old = { id: D.LEGACY[0], legacyDigest: 'later' };
  const migrated = { id: 'copy', legacyDigest: 'first' };
  const query = new URLSearchParams({ draft: old.id, from: 'first' });
  assert.equal(D.choose([old, migrated], query).draft, migrated);
  assert.ok(D.choose([old], query).error);
});

test('migration read refusal remains visible to the document selector', async () => {
  const { store, raw } = setup();
  const read = raw.getItem;
  raw.getItem = key => { if (key === D.LEGACY[0]) throw Error(); return read(key); };
  await store.migrate();
  assert.equal(store.list().error, 'readDenied');
  raw.getItem = read;
  await store.migrate();
  assert.ok(store.list().ok);
});

test('all three fresh-ID paths preserve an occupied key', async () => {
  const { store, raw } = setup();
  const get = raw.getItem;
  raw.getItem = key => key.startsWith(D.PREFIX) ? 'occupied' : get(key);
  assert.equal((await store.create(record('Incoming'))).error, 'changed');
  const doc = D.documentDraft(store);
  doc.open(null, record(), await doc.prepare(null));
  doc.change(record('New edit'));
  assert.equal(doc.flush().error, 'changed');
  raw.setItem(D.LEGACY[0], JSON.stringify(record('Old')));
  assert.equal((await store.migrate()).error, 'changed');
  assert.deepEqual([...raw.map.keys()], [D.LEGACY[0]]);
});

test('the drafts list shows an artist by the one display-name rule, never the directory slug', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'site/editor/app.js'), 'utf8');
  assert.match(app, /const name = \[title, d\.chart\?\.song\.artist && G\.artistName\(d\.chart\.song\.artist\)\]/);
});

test('migration recovers device calibration even from a skipped blank chart', async () => {
  for (const key of D.LEGACY) {
    const { store, raw } = setup();
    raw.setItem(key, JSON.stringify({ ...record(), compensation: 0.33 }));
    if (key === D.LEGACY[0]) raw.setItem(D.LEGACY[1], JSON.stringify({ ...record(), compensation: 0.1 }));
    assert.ok((await store.migrate()).ok);
    assert.equal(store.list().items.length, 0);
    assert.equal(store.compensation(), 0.33);
    store.setCompensation(0);
    await store.migrate();
    assert.equal(store.compensation(), 0);
  }
});

test('a detached edit never claims the migration origin of its parent', async () => {
  const { store, raw } = setup(), manager = locks();
  raw.setItem(D.LEGACY[0], JSON.stringify(record('Migrated')));
  await store.migrate();
  const [copy] = store.list().items;
  const owner = D.documentDraft(store, manager), reader = D.documentDraft(store, manager);
  owner.open(copy, copy, await owner.prepare(copy));
  reader.open(copy, copy, await reader.prepare(copy));
  reader.change(record('Fork')); reader.flush();
  assert.equal(reader.current.legacyDigest, undefined);
  const query = new URLSearchParams({ draft: D.LEGACY[0], from: copy.legacyDigest });
  assert.equal(D.choose(store.list().items, query).draft.id, owner.current.id);
  reader.release(); owner.release();
});

test('no Web Crypto still migrates changed raw records once and respects deletion', async t => {
  t.mock.method(globalThis.crypto.subtle, 'digest', async () => { throw Error('unavailable'); });
  const { store, raw } = setup();
  const old = JSON.stringify(record('First'));
  raw.setItem(D.LEGACY[0], old); raw.setItem(D.LEGACY[1], old);
  assert.ok((await store.migrate()).ok);
  await store.migrate();
  assert.equal(store.list().items.length, 1);
  assert.ok(store.remove(store.list().items[0]).ok);
  raw.setItem(D.LEGACY[0], JSON.stringify(record('Later')));
  assert.ok((await store.migrate()).ok);
  assert.deepEqual(store.list().items.map(d => d.chart.song.title), ['Later']);
});

test('switching documents flushes the edited video start once and preserves it on return', () => {
  const { store, tab } = setup(), doc = tab(), base = record('Video');
  base.chart.videos = [{platform:'youtube', id:'Synth0Video', start:3}];
  const original = store.save('video', base).value;
  doc.open(original, base);
  const next = structuredClone(base);
  next.chart.videos[0].start = 9;
  doc.change(next);
  assert.equal(doc.flush().ok, true);
  const text = store.raw(D.PREFIX + 'video').value;
  assert.ok(doc.flush().ok);
  assert.equal(store.raw(D.PREFIX + 'video').value, text);
  doc.open(null, record('Other'));
  assert.equal(store.read('video').value.chart.videos[0].start, 9);
});

test('previously saved v2 calibration is recovered if the device and old slots have no value', async () => {
  const { store, raw } = setup();
  raw.setItem(D.PREFIX + 'early', JSON.stringify({...record('Early'), id:'early', version:2, updatedAt:1, compensation:0.2}));
  raw.setItem(D.PREFIX + 'later', JSON.stringify({...record('Later'), id:'later', version:2, updatedAt:2, compensation:0.33}));
  await store.migrate();
  assert.equal(store.compensation(), 0.33);
  const edited = store.save('later', store.read('later').value);
  assert.ok(edited.ok);
  assert.equal(Object.hasOwn(edited.value, 'compensation'), false);
});

test('a hashless legacy address follows the exact raw source when its slot has since changed', () => {
  const query = new URLSearchParams({draft:D.LEGACY[0]});
  const copied = {id:'copied',legacyText:'first'};
  const newer = {id:D.LEGACY[0],legacyText:'later'};
  assert.equal(D.choose([newer, copied], query, null, {text:'first'}).draft, copied);
  assert.ok(D.choose([newer], query, null, {text:'first'}).error);
});
