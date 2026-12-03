'use strict';
// site/editor/calltable-dialog.js ("导入文字表…") on a minimal fake DOM, with the real lib modules
// and the Chinese catalog (strict: a missing word fails). All table text is synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadCatalogs, buildTranslator } = require('../tools/i18n');
const lib = {
  calltable: require('../lib/calltable'),
  editor: require('../lib/editor'),
};
const library = require('../spec/mix-library.json');

const ROOT = path.join(__dirname, '..');
const t = buildTranslator(loadCatalogs(ROOT), 'zh-Hans');

class Element {
  constructor(tag) {
    Object.assign(this, { tag, attributes: {}, children: [], listeners: {}, hidden: false, disabled: false, value: '', open: false });
    this.ownText = '';
  }
  setAttribute(key, value) { this.attributes[key] = value; if (key === 'hidden') this.hidden = true; if (key === 'disabled') this.disabled = true; }
  append(...nodes) { for (const node of nodes) this.children.push(typeof node === 'string' ? Object.assign(new Element('#text'), { ownText: node }) : node); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  dispatch(type, event = {}) { for (const listener of this.listeners[type] || []) listener({ target: this, ...event }); }
  get childElementCount() { return this.children.length; }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  showModal() { this.open = true; }
  close(value) { this.open = false; this.returnValue = value; }
  focus() {}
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

function setup({ lyrics = null, events = [], members = [], maxEvents = 2000, duration = 60 } = {}) {
  const body = new Element('body');
  const opener = new Element('button');
  const imported = [];
  const source = fs.readFileSync(path.join(ROOT, 'site', 'editor', 'calltable-dialog.js'), 'utf8')
    .replace(/^import .*$/m, '')
    .replace('export function setupCalltableDialog', 'function setupCalltableDialog');
  const context = {
    document: { body },
    h, clear: node => { node.children = []; node.ownText = ''; return node; },
    debounce: fn => fn, formatTime: seconds => seconds.toFixed(1),
  };
  vm.runInNewContext(source + '\nthis.setupCalltableDialog = setupCalltableDialog;', context);
  const chart = { members, events };
  const api = context.setupCalltableDialog({
    t, lib, opener,
    context: () => ({ chart, lyrics, library, entries: [], duration, maxEvents }),
    onImport: (list, message) => imported.push({ list, message }),
  });
  const dialog = body.children[0];
  const field = dialog.find(node => node.tag === 'textarea');
  const buttons = dialog.all(node => node.tag === 'button');
  const [cancel, apply] = buttons;
  const summary = dialog.find(node => node.attributes.id === 'calltable-summary');
  const lists = dialog.all(node => node.tag === 'ul');
  const type = text => { field.value = text; field.dispatch('input'); };
  return { api, dialog, opener, field, cancel, apply, summary, problems: lists[0], preview: lists[1], imported, type };
}

test('the dialog opens from its menu item and says whether timed lyrics will help', () => {
  const ui = setup();
  ui.opener.dispatch('click');
  assert.equal(ui.dialog.open, true);
  assert.equal(ui.dialog.attributes['aria-labelledby'], 'calltable-title');
  assert.match(ui.dialog.textContent, /还没有带时间的歌词/);
  assert.equal(ui.apply.disabled, true);
  const withLyrics = setup({ lyrics: { lines: [{ start: 10, text: 'あかいそら' }] } });
  withLyrics.opener.dispatch('click');
  assert.match(withLyrics.dialog.textContent, /已加载带时间的歌词/);
});

test('typing a table previews what it reads and enables the import with its count', () => {
  const ui = setup({ lyrics: { lines: [{ start: 10, text: 'あかいそら' }, { start: 14, text: 'あおいうみ' }] } });
  ui.opener.dispatch('click');
  ui.type('（MIX）\nあかいそら（ハイ！）\nないしょ（オイ！）\nあおい（ハイ！そら\n（ガチ恋口上）');
  assert.equal(ui.summary.textContent, '识别到 4 条：2 条估出了时间，1 条按顺序暂排，1 条不会导入。');
  assert.equal(ui.apply.disabled, false);
  assert.equal(ui.apply.textContent, '导入 3 条');
  assert.deepEqual(ui.problems.children.map(item => item.textContent), [
    '第 4 行：括号没有闭合，这一行按歌词处理。',
    '第 3 行：已加载的歌词里没有找到这一句。',
    '第 4 行：已加载的歌词里没有找到这一句。',
  ]);
  const rows = ui.preview.children.map(item => item.textContent);
  assert.match(rows[0], /^6\.0MIX · /);
  assert.match(rows[0], /只写了“MIX”/);
  assert.match(rows[2], /^暂排 /);
  assert.match(rows[3], /^不导入MIX · .*\{name\}/);
  assert.match(rows[3], /要先指定成员/);
});

test('importing hands over the events and a message, then closes and clears', () => {
  const ui = setup();
  ui.opener.dispatch('click');
  ui.type('（MIX）\nあかい（ハイ！）');
  ui.apply.dispatch('click');
  assert.equal(ui.imported.length, 1);
  assert.deepEqual(ui.imported[0].list.map(event => [event.kind, event.start, event.end]), [['mix', 0, 4], ['call', 4, 5]]);
  assert.equal(ui.imported[0].message, '已从文字表导入 2 条，其中 2 条按顺序暂排。请播放核对，也可以撤销。');
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.field.value, '');
});

test('nothing to import, too many events, or cancel never call onImport', () => {
  const ui = setup({ events: new Array(1999).fill({}) });
  ui.opener.dispatch('click');
  ui.type('ただのうた');
  assert.match(ui.summary.textContent, /还没有识别到 call/);
  assert.equal(ui.apply.disabled, true);
  ui.type('あ（ハイ）\nい（ハイ）');
  assert.equal(ui.summary.textContent, '要导入 2 条，但这份应援最多还能加 1 条（上限 2000 条）。请删掉一部分再导入。');
  assert.equal(ui.apply.disabled, true);
  ui.apply.dispatch('click');
  ui.cancel.dispatch('click');
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.imported.length, 0);
});

test('the editor page and app.js hook the dialog up with one menu item and one call', () => {
  const page = fs.readFileSync(path.join(ROOT, 'site', 'editor', 'page.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'site', 'editor', 'app.js'), 'utf8');
  assert.match(page, /<button type="button" id="open-calltable" data-edit-only>\{\{t:editor\.calltable\.open\}\}<\/button>/);
  assert.match(app, /import \{ setupCalltableDialog \} from '\/editor\/calltable-dialog\.js';/);
  assert.equal(app.match(/setupCalltableDialog\(/g).length, 1);
});
