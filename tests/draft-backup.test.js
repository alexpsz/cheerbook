'use strict';
// The backup made before the web editor's draft is replaced (site/editor/dom.js backUpDraft): it
// must hold the last edit, even one still waiting for the draft's debounced save.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '../site/editor/dom.js'), 'utf8');
  const context = {};
  vm.runInNewContext(source.replace(/^export /gm, '') + '\nthis.backUpDraft = backUpDraft;\nthis.debounce = debounce;', context);
  return context;
}

function memoryStore({ fails = false } = {}) {
  const data = new Map();
  return { data, get: key => (data.has(key) ? JSON.parse(data.get(key)) : null), set: (key, value) => { if (fails) return false; data.set(key, JSON.stringify(value)); return true; } };
}

test('the backup is the editor as it is now, with a save still pending written first', () => {
  const { backUpDraft } = load();
  const store = memoryStore();
  const keys = { draftKey: 'draft', backupKey: 'backup' };
  // The stored draft is one edit behind: the start was 3, the editor now says 9, and the save is pending.
  store.set('draft', { chart: { videos: [{ platform: 'youtube', id: 'Synth0Video', start: 3 }] } });
  let current = { chart: { videos: [{ platform: 'youtube', id: 'Synth0Video', start: 9 }] } };
  let flushed = 0;
  const save = { pending: () => flushed === 0, flush: () => { flushed++; store.set('draft', current); } };
  assert.equal(backUpDraft(store, { save, record: () => current, ...keys }), true);
  assert.equal(flushed, 1);
  assert.equal(store.get('backup').chart.videos[0].start, 9);
  assert.equal(store.get('draft').chart.videos[0].start, 9);
  // Saving failed (storage full): the backup still comes from the editor, and says it could not be written.
  current = { chart: { videos: [] } };
  const full = memoryStore({ fails: true });
  assert.equal(backUpDraft(full, { save: { pending: () => false, flush() {} }, record: () => current, ...keys }), false);
});

test('with no editor yet the stored draft is copied, and nothing is written when there is none', () => {
  const { backUpDraft } = load();
  const store = memoryStore();
  assert.equal(backUpDraft(store, { save: null, record: null, draftKey: 'draft', backupKey: 'backup' }), false);
  assert.equal(store.get('backup'), null);
  store.set('draft', { chart: { events: [] } });
  assert.equal(backUpDraft(store, { save: null, record: null, draftKey: 'draft', backupKey: 'backup' }), true);
  assert.deepEqual(store.get('backup'), { chart: { events: [] } });
});
