'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('the edit key: a fresh random key per browser, kept, replaced only by a well-formed one', async () => {
  const { makeKey, keyStore, keyFields, KEY_FORMAT } = await import('../site/editor/editkey.js');
  const seeded = { getRandomValues: bytes => bytes.fill(255) };
  assert.equal(makeKey(seeded), 'cbk1_' + '_'.repeat(42) + '8');
  assert.match(makeKey(), KEY_FORMAT);
  assert.notEqual(makeKey(), makeKey());
  const map = new Map();
  const storage = { getItem: name => map.get(name) ?? null, setItem: (name, value) => map.set(name, value) };
  const store = keyStore(storage);
  assert.equal(store.get(), null);
  assert.deepEqual(keyFields(store, true), {}, 'a change without a kept key sends none');
  const fields = keyFields(store, false);
  assert.match(fields.editKey, KEY_FORMAT);
  assert.deepEqual(keyFields(store, false), fields, 'the same key every time');
  assert.deepEqual(keyFields(store, true), fields);
  assert.equal(store.use('cbk1_short'), false);
  assert.equal(store.get(), fields.editKey);
  const other = 'cbk1_' + 'C'.repeat(43);
  assert.equal(store.use('  ' + other + '\n'), 'saved');
  assert.equal(keyStore(storage).get(), other, 'kept in the browser');
  // Storage that reads but will not write: the key used on this page is the one sent, and the page says so.
  const old = 'cbk1_' + 'D'.repeat(43), fresh = 'cbk1_' + 'E'.repeat(43);
  const stuck = keyStore({ getItem: () => old, setItem: () => { throw new Error('quota'); } });
  assert.equal(stuck.get(), old);
  assert.equal(stuck.use(fresh), 'page');
  assert.deepEqual(keyFields(stuck, true), { editKey: fresh });
  const refusing = keyStore({ getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } });
  assert.match(refusing.ensure(), KEY_FORMAT, 'a browser without storage keeps the key for the page');
  assert.equal(refusing.pageOnly(), true, 'and says it is the page\'s only');
  assert.equal(stuck.pageOnly(), true);
  assert.equal(store.pageOnly(), false);
});

test('the edit key: two tabs of one browser follow the key saved last', async () => {
  const { keyStore, keyFields } = await import('../site/editor/editkey.js');
  const map = new Map();
  const storage = { getItem: name => map.get(name) ?? null, setItem: (name, value) => map.set(name, value) };
  const tabA = keyStore(storage), tabB = keyStore(storage);
  const first = keyFields(tabA, false).editKey;
  assert.equal(tabB.get(), first);
  const second = 'cbk1_' + 'F'.repeat(43);
  assert.equal(tabB.use(second), 'saved');
  // Tab A's next submission sends what the browser now keeps, the same key a newly opened page would read.
  assert.deepEqual(keyFields(tabA, false), { editKey: second });
  assert.equal(keyStore(storage).get(), second);
});
