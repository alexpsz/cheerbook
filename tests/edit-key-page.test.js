'use strict';
const { storageFor, suite, assert, expectAll } = require('./helpers.cjs'),
  editorModule = require('./fixtures/editor-module.cjs');
suite
  .test('the edit key: a fresh random key per browser, kept, replaced only by a well-formed one', async () => {
    const { makeKey, keyStore, keyFields, KEY_FORMAT } = await editorModule('editkey');
    expectAll
      .equal(makeKey({ getRandomValues: bytes => bytes.fill(255) }), 'cbk1_' + '_'.repeat(42) + '8')
      .match(makeKey(), KEY_FORMAT);
    assert.notEqual(makeKey(), makeKey());
    const storage = storageFor(),
      store = keyStore(storage);
    expectAll.equal(store.get(), null).deepEqual(keyFields(store, true), {}, 'a change without a kept key sends none');
    const fields = keyFields(store, false);
    expectAll.match(fields.editKey, KEY_FORMAT).deepEqual(keyFields(store, false), fields, 'the same key every time');
    expectAll
      .deepEqual(keyFields(store, true), fields)
      .equal(store.use('cbk1_short'), false)
      .equal(store.get(), fields.editKey);
    const other = 'cbk1_' + 'C'.repeat(43);
    expectAll
      .equal(store.use('  ' + other + '\n'), 'saved')
      .equal(keyStore(storage).get(), other, 'kept in the browser');
    const old = 'cbk1_' + 'D'.repeat(43),
      fresh = 'cbk1_' + 'E'.repeat(43);
    const stuck = keyStore({
      getItem: () => old,
      setItem: () => {
        throw new Error('quota');
      },
    });
    expectAll
      .equal(stuck.get(), old, 'Reading the old key must still work when writes are blocked')
      .equal(stuck.use(fresh), 'page');
    assert.deepEqual(keyFields(stuck, true), { editKey: fresh });
    const refusing = keyStore({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    assert.match(refusing.ensure(), KEY_FORMAT, 'a browser without storage keeps the key for the page');
    assert.equal(refusing.pageOnly(), true, "and says it is the page's only");
    assert.equal(stuck.pageOnly(), true);
    assert.equal(store.pageOnly(), false);
  })
  .from(
    'the edit key: two tabs of one browser follow the key saved last',
    () => editorModule('editkey'),
    async ({ keyStore, keyFields }) => {
      const storage = storageFor(),
        tabA = keyStore(storage),
        tabB = keyStore(storage),
        first = keyFields(tabA, false).editKey;
      assert.equal(tabB.get(), first);
      const second = 'cbk1_' + 'F'.repeat(43);
      assert.equal(tabB.use(second), 'saved');
      assert.deepEqual(
        keyFields(tabA, false),
        { editKey: second },
        'A second tab can replace the key used by the next submission'
      );
      assert.equal(keyStore(storage).get(), second);
    }
  );
