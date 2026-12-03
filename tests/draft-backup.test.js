'use strict';
// The backup made before the web editor's draft is replaced (site/editor/dom.js backUpDraft): it
// must hold the last edit, even one still waiting for the draft's debounced save.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { t } = require('./fixtures/editor-words');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '../site/editor/dom.js'), 'utf8');
  const context = {};
  vm.runInNewContext(source.replace(/^export /gm, '') + '\nthis.backUpDraft = backUpDraft;\nthis.debounce = debounce;\nthis.confirmReplace = confirmReplace;', context);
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

// A draft holding only members (twelve of them, renamed, no cheer yet) was replaced
// without asking when a community song is opened, nor its backup be overwritten by the next one.
test('replacing a draft with unsaved members asks first, keeps it on cancel, and backs it up on yes', () => {
  const { backUpDraft, confirmReplace } = load();
  const store = memoryStore();
  const members = Array.from({ length: 12 }, (_, i) => ({ id: 'm' + (i + 1), name: '合成' + (i + 1), color: '#111111' }));
  const draftA = { chart: { members, events: [] }, dirty: true };
  store.set('draft', draftA);
  const keys = { draftKey: 'draft', backupKey: 'backup' };
  const backUp = () => backUpDraft(store, { save: null, record: () => draftA, ...keys });
  const asked = [];
  // Opening B: asked at once; "cancel" leaves the draft and the backup slot as they were.
  assert.equal(confirmReplace({ t, unsaved: true, action: '打开社区库里的这份应援', ask: text => { asked.push(text); return false; }, backUp }), false);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /在这个浏览器里留一份备份/);
  assert.equal(store.get('backup'), null);
  assert.deepEqual(store.get('draft'), draftA);
  // Yes: the backup is written, members and names included.
  assert.equal(confirmReplace({ t, unsaved: true, action: '打开社区库里的这份应援', ask: () => true, backUp }), true);
  assert.deepEqual(store.get('backup').chart.members.map(m => m.name), members.map(m => m.name));
  // Opening C over B, which was opened and left unchanged: not asked, and A's backup stays.
  let askedAgain = false;
  assert.equal(confirmReplace({ t, unsaved: false, action: '打开社区库里的这份应援', ask: () => { askedAgain = true; return true; }, backUp: () => store.set('backup', { chart: { members: [] } }) }), true);
  assert.equal(askedAgain, false);
  assert.equal(store.get('backup').chart.members.length, 12);
});

test('when the backup cannot be written the second question does not promise one', () => {
  const { backUpDraft, confirmReplace } = load();
  const store = memoryStore({ fails: true });
  const asked = [];
  const backUp = () => backUpDraft(store, { save: null, record: () => ({ chart: { members: [{ id: 'm1', name: '合成', color: '#111111' }] } }), draftKey: 'draft', backupKey: 'backup' });
  assert.equal(confirmReplace({ t, unsaved: true, action: '新建空白应援', ask: text => { asked.push(text); return asked.length === 1; }, backUp }), false);
  assert.equal(asked.length, 2);
  assert.match(asked[1], /没能为当前草稿留备份/);
  assert.doesNotMatch(asked[1], /在这个浏览器里留一份备份/);
});
