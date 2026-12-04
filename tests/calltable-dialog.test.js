'use strict';
// site/editor/calltable-dialog.js ("导入文字表…") on a minimal fake DOM, with the real lib modules
// and the Chinese catalog (strict: a missing word fails). All table text is synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const { editorAppSource } = require('./fixtures/editor-words');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadCatalogs, buildTranslator } = require('../tools/i18n');
const lib = {
  calltable: require('../lib/calltable'),
  editor: require('../lib/editor'),
  cheer: require('../lib/cheer'),
};
const library = require('../spec/mix-library.json');

const ROOT = path.join(__dirname, '..');
const t = buildTranslator(loadCatalogs(ROOT), 'zh-Hans');

class Element {
  constructor(tag) {
    Object.assign(this, { tag, attributes: {}, children: [], listeners: {}, hidden: false, disabled: false, value: '', open: false, dataset: {}, focused: 0 });
    this.ownText = '';
  }
  removeAttribute(key) { delete this.attributes[key]; }
  setAttribute(key, value) { this.attributes[key] = value; if (key === 'hidden') this.hidden = true; if (key === 'disabled') this.disabled = true; }
  append(...nodes) { for (const node of nodes) this.children.push(typeof node === 'string' ? Object.assign(new Element('#text'), { ownText: node }) : node); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  dispatch(type, event = {}) { for (const listener of this.listeners[type] || []) listener({ target: this, ...event }); }
  get childElementCount() { return this.children.length; }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  showModal() { this.open = true; }
  close(value) { this.open = false; this.returnValue = value; this.dispatch('close'); }
  focus() { this.focused += 1; }
  getBoundingClientRect() { return { left: 0, right: 100, top: 0, bottom: 100 }; }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) { const found = child.find(predicate); if (found) return found; }
    return null;
  }
  all(predicate, out = []) { if (predicate(this)) out.push(this); for (const child of this.children) child.all(predicate, out); return out; }
}

function h(tag, props = {}, ...children) {
  const node = new Element(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child instanceof Element ? child : String(child));
  return node;
}

function setup({ lyrics = null, events = [], members = [], maxEvents = 2000, song = { duration: 60 }, offset, phone = false } = {}) {
  const host = new Element('div');
  if (phone) host.dataset.phone = 'narrow';
  const opener = new Element('button');
  const back = new Element('button');
  const imported = [];
  let lyricsOpened = 0;
  const source = fs.readFileSync(path.join(ROOT, 'site', 'editor', 'calltable-dialog.js'), 'utf8')
    .replace(/^import .*$/m, '')
    .replace('export function setupCalltableDialog', 'function setupCalltableDialog');
  // The rule for giving the focus back when the dialog closes is dom.js's own, not a stand-in.
  const dom = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'site', 'editor', 'dom.js'), 'utf8').replace(/^export /gm, '') + '\nthis.focusOnClose = focusOnClose;', dom);
  const context = {
    h, clear: node => { node.children = []; node.ownText = ''; return node; },
    debounce: fn => fn, formatTime: seconds => seconds.toFixed(1), TextEncoder, focusOnClose: dom.focusOnClose,
  };
  vm.runInNewContext(source + '\nthis.setupCalltableDialog = setupCalltableDialog;', context);
  const chart = { members, events, song, offset };
  const api = context.setupCalltableDialog({
    t, lib, host, opener, returnFocus: back, loadLyrics: () => { lyricsOpened += 1; },
    context: () => ({ chart, lyrics, library, entries: [], maxEvents }),
    onImport: (list, message) => imported.push({ list, message }),
  });
  const dialog = host.children[0];
  const field = dialog.find(node => node.tag === 'textarea');
  const buttons = dialog.all(node => node.tag === 'button');
  const [lyricsButton, cancel, apply] = buttons;
  const summary = dialog.find(node => node.attributes.id === 'calltable-summary');
  const lists = dialog.all(node => node.tag === 'ul');
  const type = text => { field.value = text; field.dispatch('input'); };
  const details = dialog.find(node => node.tag === 'details');
  return { api, dialog, opener, field, lyricsButton, cancel, apply, summary, details, back, problems: lists[0], preview: lists[1], imported, type, lyricsOpened: () => lyricsOpened };
}

test('the dialog opens inside the editor and says whether timed lyrics will help', () => {
  const ui = setup();
  ui.opener.dispatch('click');
  assert.equal(ui.dialog.open, true);
  assert.equal(ui.dialog.attributes['aria-labelledby'], 'calltable-title');
  assert.match(ui.dialog.textContent, /还没有带时间的歌词/);
  assert.equal(ui.lyricsButton.hidden, false);
  assert.equal(ui.field.focused, 1);
  assert.equal(ui.apply.disabled, true);
  // "加载歌词…" closes this dialog (keeping the text) without taking the focus back.
  ui.type('あ（ハイ）');
  ui.lyricsButton.dispatch('click');
  assert.deepEqual([ui.dialog.open, ui.lyricsOpened(), ui.back.focused, ui.field.value], [false, 1, 0, 'あ（ハイ）']);
  const withLyrics = setup({ lyrics: { lines: [{ start: 10, text: 'あかいそら' }] } });
  withLyrics.opener.dispatch('click');
  assert.match(withLyrics.dialog.textContent, /已加载带时间的歌词/);
  assert.equal(withLyrics.lyricsButton.hidden, true);
});

test('on a phone the sheet takes the focus, not the text field', () => {
  const ui = setup({ phone: true });
  ui.opener.dispatch('click');
  assert.deepEqual([ui.dialog.focused, ui.field.focused, ui.dialog.tabIndex], [1, 0, -1]);
});

test('typing a table previews what it reads and enables the import with its count', () => {
  const ui = setup({ lyrics: { lines: [{ start: 10, text: 'あかいそら' }, { start: 14, text: 'あおいうみ' }] } });
  ui.opener.dispatch('click');
  ui.type('（MIX）\nあかいそら（ハイ！）\nないしょ（オイ！）\nあおい（ハイ！そら\n（ガチ恋口上）\nあおいうみ（一緒に）');
  assert.equal(ui.summary.textContent, '识别到 5 条：3 条已估出时间，1 条按顺序暂排，1 条不导入。');
  assert.equal(ui.apply.disabled, false);
  assert.equal(ui.apply.textContent, '导入 4 条');
  assert.deepEqual(ui.problems.children.map(item => [item.attributes.class, item.textContent]), [
    ['error', '第 4 行：括号没有闭合，未闭合的部分按歌词处理。'],
    [undefined, '1 行在已加载的歌词里没找到，会按顺序暂排。行号：3'],
  ]);
  assert.equal(ui.details.open, true);
  assert.match(ui.details.textContent, /^需要留意的行（2）/);
  const rows = ui.preview.children.map(item => item.textContent);
  assert.match(rows[0], /^6\.0MIX · /);
  assert.match(rows[0], /只写了“MIX”/);
  assert.match(rows[2], /^暂排至 14\.0Call · オイ！/);
  assert.match(rows[3], /^不导入MIX · .*\{name\}/);
  assert.match(rows[3], /选好成员后插入/);
  assert.match(rows[4], /^14\.0跟唱 · あおいうみ第 6 行$/);
});

test('lines only missing from the lyrics leave the list folded; times are not shown when nothing has one', () => {
  const ui = setup({ lyrics: { lines: [{ start: 10, text: 'あかいそら' }] } });
  ui.opener.dispatch('click');
  ui.type('ないしょ（オイ！）');
  assert.equal(ui.details.hidden, false);
  assert.equal(ui.details.open, false);
  assert.equal(ui.summary.textContent, '识别到 1 条：1 条按顺序暂排。');
  assert.match(ui.preview.children[0].textContent, /^暂排Call/);
});

test('importing hands over the events and a message, then closes, clears and gives the focus back', () => {
  const ui = setup({ events: [{}, {}] });
  ui.opener.dispatch('click');
  ui.type('（MIX）\nあかい（ハイ！）');
  assert.equal(ui.dialog.textContent.includes('会加在现有的 2 条之后'), true);
  ui.apply.dispatch('click');
  assert.equal(ui.imported.length, 1);
  assert.deepEqual(ui.imported[0].list.map(event => [event.kind, event.start, event.end]), [['mix', 0, 4], ['call', 4, 5]]);
  assert.equal(ui.imported[0].message, '已导入 2 条（2 条暂排），请播放核对，可撤销。');
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.field.value, '');
  assert.equal(ui.back.focused, 1);
});

test('imported times carry the chart offset; lines past the song end are not imported', () => {
  const ui = setup({ offset: 2, lyrics: { lines: [{ start: 10, text: 'あかいそら' }] } });
  ui.opener.dispatch('click');
  ui.type('（せーの）あかいそら\n[05:00.00] （ハイ）');
  const rows = ui.preview.children.map(item => item.textContent);
  assert.match(rows[0], /^9\.0Call/);              // the preview shows playback time
  assert.match(rows[1], /^不导入Call · ハイ第 2 行 · 超出了歌曲时长/);
  ui.apply.dispatch('click');
  assert.deepEqual(ui.imported[0].list.map(event => [event.start, event.end]), [[11, 12]]);
});

test('an offset that would put an event before 0 shows where it ends up, marked as moved', () => {
  const ui = setup({ offset: -10 });
  ui.opener.dispatch('click');
  ui.type('[00:03.00]（ハイ）\n[00:20.00]（オイ）');
  const rows = ui.preview.children.map(item => item.textContent);
  assert.match(rows[0], /^10\.0Call · ハイ第 1 行 · 偏移会让它早于 0 秒，已挪到开头$/);
  assert.match(rows[1], /^20\.0Call · オイ第 2 行$/);
  ui.apply.dispatch('click');
  assert.deepEqual(ui.imported[0].list.map(event => [event.start, event.end]), [[0, 1], [10, 11]]);
});

test('the draft plus the new events over the 512 KiB file limit cannot be imported', () => {
  // Synthetic notes, enough to bring the existing draft just under the limit.
  const note = i => ({ kind: 'note', start: i, end: i + 1, text: '合成'.repeat(29) + String(i % 10) });
  const bytes = list => Buffer.byteLength(lib.editor.serialize({ members: [], song: { duration: 60 }, offset: 0, events: list }));
  const events = [];
  for (let i = 0; bytes(events) < lib.cheer.MAX_BYTES - 600; i += 1) events.push(note(i));
  const ui = setup({ events, maxEvents: 100000 });
  ui.opener.dispatch('click');
  ui.type('（ハイ）');
  assert.equal(ui.apply.disabled, false); // one more still fits
  ui.type(new Array(20).fill('（ハイ）').join('\n'));
  assert.match(ui.summary.textContent, /超过 512 KiB/);
  assert.equal(ui.apply.disabled, true);
  ui.apply.dispatch('click');
  assert.equal(ui.imported.length, 0);
});

test('problems are listed once per line and kind, and a long list is cut short with a count', () => {
  const ui = setup();
  ui.opener.dispatch('click');
  ui.type(new Array(80).fill('あ（ハイ（オイ').join('\n'));
  const items = ui.problems.children.map(item => item.textContent);
  assert.equal(items.length, 51);
  assert.equal(items[0], '第 1 行：括号没有闭合，未闭合的部分按歌词处理。');
  assert.equal(items[50], '另有 30 处没有列出。');
  assert.match(ui.details.textContent, /^需要留意的行（80）/);
});

test('far over the event limit, the count is still right and the file is not written out to measure', () => {
  const ui = setup({ song: {} }); // no duration yet: nothing is cut at the song's end
  let serialized = 0;
  const serialize = lib.editor.serialize;
  lib.editor.serialize = chart => { serialized += 1; return serialize(chart); };
  try {
    ui.opener.dispatch('click');
    ui.type(new Array(500).fill('（MIX）×16').join('\n'));
    assert.equal(ui.summary.textContent, '可导入 8000 条，但这份应援最多还能加 2000 条（上限 2000 条）。请删减后再导入。');
    assert.equal(ui.apply.disabled, true);
    assert.equal(serialized, 0);
  } finally {
    lib.editor.serialize = serialize;
  }
});

test('a repeated MIX is imported once per repeat', () => {
  const ui = setup();
  ui.opener.dispatch('click');
  ui.type('（MIX）×2');
  assert.equal(ui.apply.textContent, '导入 2 条');
  ui.apply.dispatch('click');
  assert.deepEqual(ui.imported[0].list.map(event => [event.kind, event.start, event.end]), [['mix', 0, 4], ['mix', 4, 8]]);
});

test('Esc after "加载歌词…" still gives the focus back, and the problem list keeps the reader\'s choice', () => {
  const ui = setup();
  ui.opener.dispatch('click');
  ui.lyricsButton.dispatch('click');
  ui.opener.dispatch('click');
  // Esc: the browser closes without a new return value.
  ui.dialog.open = false;
  ui.dialog.dispatch('close');
  assert.equal(ui.back.focused, 1);
  const folded = setup({ lyrics: { lines: [{ start: 10, text: 'あかいそら' }] } });
  folded.opener.dispatch('click');
  folded.type('ないしょ（オイ！）');
  assert.equal(folded.details.open, false);
  folded.details.open = true;
  folded.type('ないしょ（オイ！）\nないしょ（ハイ！）');
  assert.equal(folded.details.open, true);
});

test('nothing to import, too many events, or cancel never call onImport', () => {
  const ui = setup({ events: new Array(1999).fill({}) });
  ui.opener.dispatch('click');
  ui.type('ただのうた');
  assert.match(ui.summary.textContent, /没有识别到应援内容/);
  assert.equal(ui.apply.disabled, true);
  ui.type('あ（ハイ）\nい（ハイ）');
  assert.equal(ui.summary.textContent, '可导入 2 条，但这份应援最多还能加 1 条（上限 2000 条）。请删减后再导入。');
  assert.equal(ui.apply.disabled, true);
  ui.apply.dispatch('click');
  ui.cancel.dispatch('click');
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.imported.length, 0);
  const full = setup({ events: new Array(2000).fill({}) });
  full.opener.dispatch('click');
  full.type('あ（ハイ）');
  assert.equal(full.summary.textContent, '这份应援已经有 2000 条，不能再加了。请先删掉一些已有条目。');
});

test('the editor page and app.js hook the dialog up with one menu item and one call', () => {
  const page = fs.readFileSync(path.join(ROOT, 'site', 'editor', 'page.html'), 'utf8');
  const app = editorAppSource();
  assert.match(page, /<button type="button" id="open-calltable" data-edit-only>\{\{t:editor\.calltable\.open\}\}<\/button>/);
  assert.match(app, /import \{ setupCalltableDialog \} from '\/editor\/calltable-dialog\.js';/);
  assert.equal(app.match(/setupCalltableDialog\(/g).length, 1);
  // Opening it pauses and hides the video, as every dialog does.
  assert.match(app, /watcher\.observe\(calltable\.dialog, \{ attributes: true, attributeFilter: \['open'\] \}\);/);
});
