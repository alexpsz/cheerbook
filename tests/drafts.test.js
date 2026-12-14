'use strict';
const { cue, suite, integers, pairs, assert, expectAll, catalogMessages } = require('./helpers.cjs');
const { editor } = require('./fixtures/editor-page.cjs'),
  E = require('../lib/editor'),
  D = require('../lib/drafts');
function memory() {
  const map = new Map(),
    raw = {
      map,
      get length() {
        return map.size;
      },
      key: i => [...map.keys()][i] ?? null,
      getItem: k => {
        raw.beforeRead?.(k);
        return map.get(k) ?? null;
      },
      setItem: (k, v) => {
        raw.beforeWrite?.(k, v);
        return map.set(k, v);
      },
      removeItem: k => map.delete(k),
    };
  return raw;
}
const record = (title = '') => ({ chart: E.newChart({ title, artist: '', duration: 0 }, '') }),
  setup = () => seeded();
function seeded(...slots) {
  const raw = memory(),
    store = D.repository(() => raw);
  for (const [i, value] of slots.entries())
    if (value) raw.setItem(D.LEGACY[i], typeof value === 'string' ? value : JSON.stringify(value));
  return { raw, store, tab: manager => D.documentDraft(store, manager) };
}
function saveEdit(tab, data, ...flags) {
  tab.change(data, ...flags);
  return tab.flush();
}
const listAfterMigration = async store => {
  await store.migrate();
  return store.list();
};
suite
  .from(
    'import checks only possible matches and reopens the newest copy, including escaped keys',
    setup,
    async ({ store, raw }, t) => {
      const incoming = record('Incoming'),
        digest = 'd'.repeat(64);
      store.save('unrelated', record('Other'));
      store.save('first', { ...incoming, importDigest: digest }, 1);
      const key = D.PREFIX + 'edited';
      store.save('edited', { ...record('Revised'), importText: 'original' }, 2);
      const read = t.mock.method(require('../lib/cheer'), 'readDraftChart');
      for (const spelling of ['importText', 'impor\\u0074Text']) {
        raw.setItem(key, raw.getItem(key).replace('importText', spelling));
        assert.equal((await store.importDraft(digest, incoming, 'original')).value.id, 'edited');
        assert.equal((await store.importDraft(null, incoming, 'original')).value.chart.song.title, 'Revised');
      }
      assert.ok(read.mock.calls.every(({ arguments: [chart] }) => chart.song.title !== 'Other'));
      raw.beforeRead = k => {
        if (k === D.PREFIX + 'unrelated') throw Error();
      };
      assert.equal((await store.importDraft(digest, incoming, 'other')).value.id, 'first');
      store.save('readable', record('Visible'), 3);
      const denied = await store.importDraft(null, incoming, 'other');
      expectAll
        .equal(denied.error, 'readDenied')
        .deepEqual(
          denied.items.map(item => item.id),
          ['readable', 'edited', 'first']
        )
        .equal(raw.length, 4);
    }
  )
  .from('viewing a document and selecting a member do not create a song', setup, ({ store, tab }) => {
    const doc = tab(),
      base = record('A');
    doc.open(null, base);
    expectAll.equal(saveEdit(doc, { ...base, member: 'm' }).ok, true).deepEqual(store.list().items, []);
    expectAll.equal(saveEdit(doc, { ...base, grid: { bpm: 90 } }).ok, true).equal(store.list().items[0].grid.bpm, 90);
  })
  .from(
    'two songs persist independently, including a pending edit flushed before switching',
    setup,
    ({ tab, store }) => {
      const a = tab(),
        b = tab();
      a.open(null, record());
      b.open(null, record());
      a.change(record('A'));
      b.change(record('B'));
      b.flush();
      a.flush();
      const first = a.current.id,
        second = b.current.id;
      saveEdit(a, record('last edit'));
      a.open(b.current, b.current);
      expectAll
        .equal(store.read(first).value.chart.song.title, 'last edit')
        .equal(store.read(second).value.chart.song.title, 'B')
        .equal(store.list().items.length, 2);
    }
  );
async function openNew(doc) {
  doc.open(null, record(), await doc.prepare(null));
}
function locks() {
  const held = new Set();
  return {
    held,
    async request(key, { ifAvailable }, callback) {
      assert.equal(ifAvailable, true);
      if (held.has(key)) return callback(null);
      held.add(key);
      try {
        await callback({ name: key });
      } finally {
        held.delete(key);
      }
    },
  };
}
async function writing(title) {
  const { store, tab, raw } = setup(),
    manager = locks(),
    doc = tab(manager);
  await openNew(doc);
  if (title) saveEdit(doc, record(title));
  return { store, raw, manager, doc, reader: () => tab(manager) };
}
const initialDraft = () => writing('initial');
suite
  .from(
    'an injected exclusive lock covers creation, deletion and independent writes',
    initialDraft,
    async ({ store, doc: a, reader }) => {
      const b = reader(),
        seen = a.current,
        lease = await b.prepare(seen);
      assert.ok(lease.busy);
      b.open(seen, seen, lease);
      assert.equal((await b.remove(seen)).error, 'busy');
      saveEdit(b, record('second'));
      saveEdit(a, record('first'));
      expectAll.notEqual(a.current.id, b.current.id).equal(store.read(seen.id).value.chart.song.title, 'first');
      a.release();
      b.release();
    }
  )
  .from(
    'a delete request rechecks the displayed body after the owner saves and releases',
    initialDraft,
    async ({ store, doc: owner, reader }) => {
      const [seen] = store.list().items;
      saveEdit(owner, record('saved during delete'));
      owner.release();
      await Promise.resolve();
      expectAll
        .equal((await reader().remove(seen)).error, 'changed')
        .equal(store.read(seen.id).value.chart.song.title, 'saved during delete');
    }
  )
  .rows(
    'a detached reader selecting a member does not fork, but changing only lyrics does',
    () => ['synthetic', ''],
    async lyricsText => {
      const { store, doc: owner, reader } = await writing('base'),
        b = reader(),
        opened = await b.prepare(owner.current);
      b.open(owner.current, record('base'), opened);
      saveEdit(b, { ...record('base'), member: 'm' });
      assert.equal(store.list().items.length, 1);
      saveEdit(b, { ...record('base'), lyricsText });
      expectAll
        .equal(store.list().items.length, 2)
        .notEqual(b.current.id, owner.current.id)
        .equal(store.read(b.current.id).value.lyricsText, lyricsText);
      b.release();
      owner.release();
    }
  )
  .from('file depth eight round trips through a saved draft and v1 migration', setup, async ({ store, raw }) => {
    const file = JSON.parse(E.serialize(E.newChart(cue.song(90, 'Song', 'Group'), '')));
    file.extension = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };
    const result = require('../lib/cheer').parse(new TextEncoder().encode(JSON.stringify(file)), { sharedFile: false });
    assert.ok(result.valid);
    store.save('file', { chart: result.chart });
    assert.deepEqual(store.read('file').value?.chart, result.chart);
    raw.setItem(D.LEGACY[0], JSON.stringify({ chart: result.chart }));
    assert.equal((await listAfterMigration(store)).items.filter(r => !r.corrupt).length, 2);
  })
  .from(
    'a denied body does not hide other readable bodies or pending legacy copies',
    () => seeded(...D.LEGACY.map((_, i) => record('old' + i))),
    async ({ store, raw }) => {
      for (const id of ['blocked', 'available']) store.save(id, record(id));
      raw.beforeRead = k => {
        if (k === D.PREFIX + 'blocked') throw Error();
      };
      const listed = await listAfterMigration(store);
      expectAll.equal(listed.ok, false).deepEqual(
        listed.items
          .filter(r => r.chart)
          .map(r => r.chart.song.title)
          .sort(),
        ['available', 'old0', 'old1']
      );
    }
  )
  .from(
    'the drafts menu offers every nonempty or unreadable list and stops at the first stored body',
    () => ['missing', 'corrupt', 'denied', 'saved'],
    states => {
      for (const a of states)
        for (const b of states) {
          const { store, raw } = setup(),
            slots = [a, b];
          slots.forEach((state, i) => store.save(String(i), record(state)));
          let reads = 0;
          const get = raw.getItem;
          raw.getItem = key => {
            const state = slots[Number(key.slice(D.PREFIX.length))];
            ++reads;
            if (state === 'denied') throw Error();
            return state === 'saved' ? get(key) : state === 'corrupt' ? '{' : null;
          };
          const visible = slots.some(state => state !== 'missing');
          expectAll.equal(store.hasDrafts(), visible).equal(reads, a === 'missing' ? 2 : 1);
          const listing = store.list();
          assert.equal(!listing.ok || listing.items.length > 0, visible);
        }
    }
  )
  .from(
    'a new document reads the saved bytes and a grant after pagehide is released',
    () => writing(),
    async ({ doc, manager }) => {
      const cleared = record();
      delete cleared.chart.song.title;
      saveEdit(doc, cleared, true);
      doc.release();
      await Promise.resolve();
      const back = await doc.prepare(doc.viewed);
      expectAll.equal(back.busy, false).equal(back.record.savedText, doc.viewed.savedText);
      doc.release();
      await Promise.resolve();
      const request = manager.request.bind(manager);
      let grant;
      manager.request = (...args) =>
        new Promise(resolve => {
          grant = () => resolve(request(...args));
        });
      const delayed = doc.prepare(doc.viewed);
      doc.release();
      grant();
      await delayed;
      await Promise.resolve();
      assert.equal(manager.held.size, 0);
    }
  )
  .from('missing, corrupt, refused reads, quota and refused writes remain distinct', setup, ({ store, raw, tab }) => {
    const doc = tab();
    assert.equal(store.read('absent').error, 'missing');
    doc.open(null, record());
    saveEdit(doc, record('A'));
    const key = D.PREFIX + doc.current.id;
    raw.setItem(key, '{');
    doc.change(record('pending'));
    expectAll
      .equal(store.read(doc.current.id).error, 'corrupt')
      .equal(raw.getItem(key), '{')
      .ok(store.list().items[0].corrupt);
    raw.beforeRead = () => {
      throw Error();
    };
    assert.equal(store.read(doc.current.id).error, 'readDenied');
    delete raw.beforeRead;
    raw.removeItem(key);
    for (const [name, error] of [
      ['QuotaExceededError', 'quota'],
      ['SecurityError', 'writeDenied'],
    ]) {
      raw.beforeWrite = () => {
        throw new DOMException('', name);
      };
      expectAll.equal(doc.flush().error, error).equal(doc.pending, true);
    }
  });
for (const [label, current, backup, expected] of [
  ['current', record('A'), null, ['A']],
  ['backup', null, record('B'), ['B']],
  ['both', record('A'), record('B'), ['A', 'B']],
  ['identical', record('A'), record('A'), ['A']],
  ['blank', record(), null, []],
  ['unfinished', { chart: { song: {}, credits: {}, events: [] } }, null, ['']],
  ['invalid', '{', record('B'), ['B']],
])
  suite.from(
    'copy migration preserves originals and is repeatable: ' + label,
    () => seeded(current, backup),
    async ({ store, raw }) => {
      const before = D.LEGACY.map(k => raw.getItem(k));
      await Promise.all([store.migrate(), store.migrate()]);
      assert.deepEqual(
        (await listAfterMigration(store)).items
          .filter(r => !r.corrupt)
          .map(r => r.chart.song.title || '')
          .sort(),
        expected
      );
      assert.deepEqual(
        D.LEGACY.map(k => raw.getItem(k)),
        before
      );
    }
  );
suite
  .from(
    'partial migration preserves success and retries only missing copies and later legacy edits',
    () => seeded(...D.LEGACY.map((_, i) => record(String(i)))),
    async ({ store, raw }) => {
      raw.beforeWrite = (k, v) => {
        if (k.startsWith(D.PREFIX) && JSON.parse(v).chart.song.title === '1')
          throw new DOMException('', 'QuotaExceededError');
      };
      const failed = await store.migrate();
      expectAll
        .equal(failed.error, 'quota')
        .equal(failed.fallback.chart.song.title, '1')
        .equal(store.list().items.filter(r => r.legacy).length, 1);
      delete raw.beforeWrite;
      assert.equal((await listAfterMigration(store)).items.length, 2);
      raw.setItem(D.LEGACY[0], JSON.stringify(record('later')));
      assert.deepEqual((await listAfterMigration(store)).items.map(r => r.chart.song.title).sort(), [
        '0',
        '1',
        'later',
      ]);
    }
  )
  .from('malformed members never enter migration or restoration', setup, async ({ store, raw }) => {
    const bad = record('unsafe');
    bad.chart.members = [null];
    raw.setItem(D.LEGACY[0], JSON.stringify(bad));
    raw.setItem(D.PREFIX + 'broken', JSON.stringify({ ...bad, id: 'broken', version: 2, updatedAt: 1 }));
    await store.migrate();
    expectAll.equal(store.read('broken').error, 'corrupt').deepEqual(
      store
        .list()
        .items.map(r => r.id)
        .sort(),
      ['broken', D.LEGACY[0]].sort()
    );
    assert.ok(store.list().items[0].corrupt);
    assert.ok(raw.getItem(D.LEGACY[0]));
  })
  .from(
    'new Chinese draft messages fit the 20-character sentence limit',
    () => catalogMessages('zh-Hans', 'editor'),
    words => {
      for (const [key, value] of Object.entries(words))
        if (key.startsWith('editor.drafts.')) {
          for (const sentence of value.match(/[^。！？]+[。！？]?/g)) assert.ok([...sentence].length <= 20, key);
        }
    }
  )
  .from(
    'provenance prevents duplicates with a missing receipt, but a failed body readback must never mark it migrated',
    setup,
    async ({ store, raw }) => {
      const legacy = JSON.stringify(record('A'));
      raw.setItem(D.LEGACY[0], legacy);
      raw.beforeRead = key => {
        if (key.startsWith(D.PREFIX) && raw.map.has(key)) throw new DOMException('', 'SecurityError');
      };
      const failed = await store.migrate();
      expectAll.equal(failed.error, 'readDenied').equal(failed.fallback.chart.song.title, 'A');
      assert.deepEqual(
        [...raw.map.keys()].filter(k => k.endsWith('sha256')),
        []
      );
      delete raw.beforeRead;
      raw.beforeWrite = k => {
        if (k.endsWith('sha256')) throw Error();
      };
      assert.equal((await store.migrate()).ok, true);
      const firstCopies = store.list().items;
      assert.ok(firstCopies.length);
      delete raw.beforeWrite;
      assert.equal((await listAfterMigration(store)).items.length, firstCopies.length);
      for (const copy of firstCopies) assert.deepEqual(store.read(copy.id).value, copy);
      assert.equal(raw.getItem(D.LEGACY[0]), legacy);
    }
  )
  .from(
    'only the exact default chart is skipped, including additional unfinished fields',
    setup,
    async ({ store, raw }) => {
      const partial = record();
      partial.chart.song.album = null;
      raw.setItem(D.LEGACY[0], JSON.stringify(partial));
      assert.deepEqual(
        (await listAfterMigration(store)).items.map(r => r.chart),
        [partial.chart]
      );
    }
  )
  .from(
    'the migration receipt still prevents resurrection after editing and deleting a copy',
    setup,
    async ({ raw, store, tab }) => {
      const entry = record('Source');
      raw.setItem(D.LEGACY[0], JSON.stringify(entry));
      raw.beforeWrite = k => {
        if (k.endsWith('sha256')) throw Error();
      };
      const [copy] = (await listAfterMigration(store)).items,
        doc = tab();
      doc.open(copy, copy);
      saveEdit(doc, record('Changed'));
      assert.equal(store.list().items[0].legacyDigest, copy.legacyDigest);
      delete raw.beforeWrite;
      assert.ok((await doc.remove(doc.current)).ok);
      expectAll
        .deepEqual((await listAfterMigration(store)).items, [])
        .equal(raw.getItem(D.LEGACY[0]), JSON.stringify(entry));
    }
  )
  .from('an unfinished record missing one default field is preserved', setup, async ({ raw, store }) => {
    const incomplete = record();
    delete incomplete.chart.song.duration;
    raw.setItem(D.LEGACY[0], JSON.stringify(incomplete));
    assert.equal((await listAfterMigration(store)).items.length, 1);
  })
  .test('a migrated body is first published with its document lock held', async () => {
    const raw = memory(),
      manager = locks(),
      store = D.repository(() => raw, manager);
    raw.setItem(D.LEGACY[0], JSON.stringify(record('Copy')));
    raw.beforeWrite = key => {
      if (key.startsWith(D.PREFIX)) assert.ok(manager.held.has('cheerbook.draft.' + key.slice(D.PREFIX.length)));
    };
    expectAll.equal((await store.migrate()).ok, true).equal(store.list().items[0].chart.song.title, 'Copy');
  })
  .test('a tab showing a failed legacy copy follows that same copy after successful migration', () => {
    const migrated = { id: 'second', legacyDigest: 'sample' },
      recent = { id: 'first' };
    assert.equal(
      D.choose([recent, migrated], new URLSearchParams({ draft: D.LEGACY[1], from: 'sample' })).draft,
      migrated
    );
  })
  .from('a denied lock request returns a storage failure and keeps the edit pending', setup, async ({ tab }) => {
    const doc = tab({
        request: async () => {
          throw new DOMException('', 'SecurityError');
        },
      }),
      prepared = await doc.prepare(null);
    assert.equal(prepared.error, 'writeDenied');
    doc.open(null, record(), prepared);
    expectAll.equal(saveEdit(doc, record('Unsaved')).ok, false).ok(doc.pending);
  })
  .from(
    'confirming deletion after a failed save cannot recreate the draft on pagehide',
    () => writing(),
    async ({ store, raw, doc }) => {
      const seen = saveEdit(doc, record('Saved')).value;
      raw.beforeWrite = () => {
        throw new DOMException('', 'QuotaExceededError');
      };
      expectAll.equal(saveEdit(doc, record('Unstored edit')).error, 'quota').ok((await doc.remove(seen)).ok);
      delete raw.beforeWrite;
      assert.ok(doc.flush().ok);
      assert.equal(store.read(seen.id).error, 'missing');
    }
  )
  .from(
    'a broken or ambiguous link never chooses the most recent draft',
    () => ({ id: 'recent', ...record('Recent') }),
    recent => {
      for (const query of [
        'cheer=%2Fcheers%2FGroup%2F100%25%2Fs.cheer.json',
        'draft=',
        'unknown=1',
        'new&draft=recent',
      ]) {
        const choice = D.choose([recent], new URLSearchParams(query), null);
        expectAll.equal(choice.draft, undefined, query).ok(choice.error, query);
      }
      assert.equal(D.choose([recent], new URLSearchParams(), null).draft, recent);
    }
  )
  .from(
    'the original knows which same-source copy requested it; legacy addresses match the digest',
    () => 'cheers/Group/Title/V.cheer.json',
    path => {
      const items = ['newer', 'older'].map(id => ({ id, sourcePath: path }));
      assert.equal(D.choose(items, new URLSearchParams('original&from=older'), path).related.id, 'older');
      assert.equal(D.choose(items, new URLSearchParams('original&from=unknown'), path).related, undefined);
      const old = { id: D.LEGACY[0], legacyDigest: 'later' },
        migrated = { id: 'copy', legacyDigest: 'first' },
        query = new URLSearchParams({ draft: old.id, from: 'first' });
      expectAll.equal(D.choose([old, migrated], query).draft, migrated).ok(D.choose([old], query).error);
    }
  )
  .from('migration read refusal remains visible to the document selector', setup, async ({ store, raw }) => {
    raw.beforeRead = key => {
      if (key === D.LEGACY[0]) throw Error();
    };
    expectAll.equal((await listAfterMigration(store)).error, 'readDenied').ok(store.hasDrafts());
    delete raw.beforeRead;
    assert.ok((await listAfterMigration(store)).ok);
    assert.equal(store.hasDrafts(), false);
  })
  .from('all three fresh-ID paths preserve an occupied key', setup, async ({ store, raw, tab }) => {
    const get = raw.getItem;
    raw.getItem = key => (key.startsWith(D.PREFIX) ? 'occupied' : get(key));
    assert.equal((await store.create(record('Incoming'))).error, 'changed');
    const doc = tab();
    await openNew(doc);
    assert.equal(saveEdit(doc, record('New edit')).error, 'changed');
    raw.setItem(D.LEGACY[0], JSON.stringify(record('Old')));
    expectAll.equal((await store.migrate()).error, 'changed').deepEqual([...raw.map.keys()], [D.LEGACY[0]]);
  })
  .from(
    'the drafts list shows an artist by the one display-name rule, never the directory slug',
    () => editor(),
    ({ run, get }) => {
      const groups = require('../lib/groups').groupList(),
        items = groups.map(({ id }) => ({ id, chart: { song: { title: 'A', artist: id } } }));
      run('drafts').list = () => ({ ok: true, items });
      get('drafts-dialog').open = true;
      run('refreshDraftList()');
      assert.deepEqual(
        get('draft-list').children.map(row => row.firstChild.textContent),
        groups.map(group => 'A · ' + group.name)
      );
    }
  )
  .rows(
    'migration recovers device calibration even from a skipped blank chart',
    () => D.LEGACY,
    async key => {
      const calibrated = { ...record(), compensation: 0.33 };
      const { store } =
        key === D.LEGACY[0] ? seeded(calibrated, { ...record(), compensation: 0.1 }) : seeded(null, calibrated);
      assert.ok((await store.migrate()).ok);
      expectAll.equal(store.list().items.length, 0).equal(store.compensation(), 0.33);
      store.setCompensation(0);
      await store.migrate();
      assert.equal(store.compensation(), 0);
    }
  )
  .from(
    'a detached edit never claims the migration origin of its parent',
    () => seeded(record('Migrated')),
    async ({ store, tab }) => {
      const manager = locks(),
        [copy] = (await listAfterMigration(store)).items,
        owner = tab(manager),
        reader = tab(manager);
      owner.open(copy, copy, await owner.prepare(copy));
      reader.open(copy, copy, await reader.prepare(copy));
      saveEdit(reader, record('Fork'));
      assert.equal(reader.current.legacyDigest, undefined);
      const query = new URLSearchParams({ draft: D.LEGACY[0], from: copy.legacyDigest });
      assert.equal(D.choose(store.list().items, query).draft.id, owner.current.id);
      reader.release();
      owner.release();
    }
  );
suite
  .test('no Web Crypto still migrates changed raw records once and respects deletion', async t => {
    t.mock.method(globalThis.crypto.subtle, 'digest', async () => {
      throw Error('unavailable');
    });
    const first = record('First'),
      { store, raw } = seeded(first, first),
      blocked = D.repository(() => raw);
    raw.beforeWrite = key => {
      if (key.startsWith(D.PREFIX)) throw new DOMException('', 'QuotaExceededError');
    };
    await blocked.migrate();
    delete raw.beforeWrite;
    assert.ok((await store.migrate()).ok);
    assert.equal(blocked.list().items.length, 1, 'A successful retry in another tab replaces the fallback');
    expectAll.equal((await listAfterMigration(store)).items.length, 1).ok(store.remove(store.list().items[0]).ok);
    raw.setItem(D.LEGACY[0], JSON.stringify(record('Later')));
    assert.ok((await store.migrate()).ok);
    assert.deepEqual(
      store.list().items.map(d => d.chart.song.title),
      ['Later']
    );
  })
  .from(
    'switching documents flushes the edited video start once and preserves it on return',
    setup,
    ({ store, tab }) => {
      const doc = tab(),
        base = record('Video');
      base.chart.videos = [cue.youtube('Synth0Video', 3)];
      doc.open(store.save('video', base).value, base);
      const next = structuredClone(base);
      next.chart.videos[0].start = 9;
      assert.equal(saveEdit(doc, next).ok, true);
      const text = store.raw(D.PREFIX + 'video').value;
      assert.ok(doc.flush().ok);
      assert.equal(store.raw(D.PREFIX + 'video').value, text);
      doc.open(null, record('Other'));
      assert.equal(store.read('video').value.chart.videos[0].start, 9);
    }
  );
for (const escaped of [false, true])
  suite.from(
    'previously saved v2 calibration is recovered if the device and old slots have no value' +
      (escaped ? ' (escaped JSON key)' : ''),
    setup,
    async ({ store, raw }) => {
      raw.setItem(
        D.PREFIX + 'early',
        JSON.stringify({ ...record('Early'), id: 'early', version: 2, updatedAt: 1, compensation: 0.2 })
      );
      const later = JSON.stringify({ ...record('Later'), id: 'later', version: 2, updatedAt: 2, compensation: 0.33 });
      raw.setItem(D.PREFIX + 'later', escaped ? later.replace('"compensation"', '"\\u0063ompensation"') : later);
      await store.migrate();
      assert.equal(store.compensation(), 0.33);
      const edited = store.save('later', store.read('later').value);
      assert.ok(edited.ok);
      assert.equal(Object.hasOwn(edited.value, 'compensation'), false);
    }
  );
suite
  .from(
    'a hashless legacy address follows the exact raw source when its slot has since changed',
    () => new URLSearchParams({ draft: D.LEGACY[0] }),
    query => {
      const copied = { id: 'copied', legacyText: 'first' },
        newer = { id: D.LEGACY[0], legacyText: 'later' };
      expectAll
        .equal(D.choose([newer, copied], query, null, { text: 'first' }).draft, copied)
        .ok(D.choose([newer], query, null, { text: 'first' }).error);
    }
  )
  .rows(
    'every pair of legacy slots survives interrupted migration, retry, deletion and restart',
    () => pairs([null, 'A', 'B'], [null, 'A', 'B']),
    async ([a, b]) => {
      for (let failAt = 0; failAt <= 4; failAt++) {
        const slots = [a, b].map(
          title => title && JSON.stringify({ ...record(title), grid: { bpm: 80 }, lyricsText: '' })
        );
        const { store, raw } = seeded(...slots);
        let writes = 0;
        raw.beforeWrite = () => {
          if (++writes === failAt) throw new DOMException('', 'QuotaExceededError');
        };
        await store.migrate();
        delete raw.beforeWrite;
        const reopened = D.repository(() => raw);
        assert.ok((await reopened.migrate()).ok);
        assert.ok((await reopened.migrate()).ok);
        const expected = Array.from(new Set([a, b].filter(Boolean))).sort(),
          copies = reopened.list().items;
        assert.deepEqual(copies.map(r => r.chart.song.title).sort(), expected);
        for (const copy of copies)
          expectAll.equal(copy.grid.bpm, 80).equal(copy.lyricsText, undefined).ok(reopened.remove(copy).ok);
        expectAll.deepEqual((await listAfterMigration(store)).items, []).deepEqual(
          D.LEGACY.map(key => raw.getItem(key)),
          slots
        );
      }
    }
  )
  .rows(
    'an old deletion request never deletes a newer edit, including after failed saves',
    () => pairs(['QuotaExceededError', 'SecurityError'], integers(0, 31)),
    ([failure, mask]) => {
      const { store, tab, raw } = setup(),
        doc = tab();
      doc.open(null, record());
      assert.ok(saveEdit(doc, record('initial')).ok);
      const seen = doc.current;
      let title = 'initial';
      for (let i = 0; i < 5; i++) {
        const next = 'version ' + i,
          denied = !!(mask & (1 << i));
        doc.change(record(next));
        raw.beforeWrite = denied
          ? () => {
              throw new DOMException('', failure);
            }
          : null;
        expectAll.equal(doc.flush().ok, !denied).equal(doc.pending, denied);
        if (!denied) title = next;
        assert.equal(store.read(seen.id).value.chart.song.title, title);
      }
      delete raw.beforeWrite;
      assert.ok(doc.flush().ok);
      expectAll
        .equal(store.remove(seen).error, 'changed')
        .equal(store.read(seen.id).value.chart.song.title, 'version 4')
        .equal(store.list().items.length, 1);
    }
  )
  .from(
    'any two document selectors are ambiguous; an original link never opens its related draft',
    () => 'cheers/A/B/C.cheer.json',
    path => {
      const keys = ['draft', 'cheer', 'new'];
      for (const key of keys)
        for (const other of keys)
          assert.equal(
            D.choose(
              [],
              new URLSearchParams([
                [key, 'a'],
                [other, 'b'],
              ]),
              path
            ).error,
            'link'
          );
      for (let i = 0; i < 10; i++) {
        const items = Array.from({ length: 10 }, (_, j) => ({ id: String(j), sourcePath: path, corrupt: j % 3 === 0 }));
        const query = new URLSearchParams({ cheer: path, from: String(i) }),
          match = items[i].corrupt ? undefined : items[i];
        assert.equal(D.choose(items, query, path).draft, match);
        query.set('original', '');
        const choice = D.choose(items, query, path);
        expectAll.equal(choice.related, match).equal(choice.draft, null);
      }
    }
  );
