'use strict';
// The home page's card script (site/browse.js) on a page without cards: what it listens to, and that it looks for cards.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../site/browse.js'), 'utf8');
const IMPORT = "import lib from '/browse-lib.js';";

function run() {
  assert.ok(SOURCE.includes(IMPORT));
  const listeners = [];
  const touched = [];
  const target = name => ({ addEventListener: (type) => listeners.push(`${name}:${type}`) });
  const session = new Map([['cheerbook.home.play.v1', '{"intent":1}']]);
  const document = {
    ...target('document'),
    querySelectorAll: selector => { touched.push(selector); return []; },
    getElementById: id => { touched.push('#' + id); return { hidden: true, setAttribute() {}, getAttribute() {}, addEventListener: type => listeners.push(`#${id}:${type}`) }; },
  };
  const lib = { i18n: require('../lib/i18n'), browse: {
    PLAY_KEY: 'cheerbook.home.play.v1',
    cardVideos: () => [{ platform: 'youtube', id: 'synthetic01' }],
  } };
  const context = vm.createContext({
    document, window: target('window'), globalThis: undefined, ResizeObserver: class { observe() {} unobserve() {} },
    sessionStorage: { getItem: k => session.get(k) ?? null, removeItem: k => session.delete(k), setItem: (k, v) => session.set(k, v) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    __lib: lib, Element: class {},
  });
  context.globalThis = context;
  vm.runInContext(SOURCE.replace('await globalThis.CBLocale?.ready;', '').replace(IMPORT, 'const lib = globalThis.__lib;'), context);
  return { listeners, touched };
}

test('the page wires card and locale listeners once', () => {
  // No cards here: wiring a real card needs the whole of lib/browse.js, which tests/browse.test.js covers.
  const page = run();
  for (const listener of ['document:click', 'document:auxclick', 'window:pageshow', 'window:storage', 'document:cb-locale-change']) assert.ok(page.listeners.includes(listener), listener);
  assert.ok(page.touched.includes('.tile[data-videos]'));
});
