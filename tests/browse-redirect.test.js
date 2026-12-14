'use strict'; // The home page's card script (site/browse.js) on a page without cards: what it listens to, and that it looks for cards.
const { storageFor, suite, assert, repoText, vm } = require('./helpers.cjs');
const SOURCE = repoText('site/browse.js'),
  IMPORT = "import lib from '/browse-lib.js';";
function run() {
  assert.ok(SOURCE.includes(IMPORT));
  const listeners = [],
    touched = [],
    target = name => ({ addEventListener: type => listeners.push(`${name}:${type}`) });
  const session = new Map([['cheerbook.home.play.v1', '{"intent":1}']]);
  const document = {
    ...target('document'),
    querySelectorAll: selector => {
      touched.push(selector);
      return [];
    },
    getElementById: id => {
      touched.push('#' + id);
      return {
        hidden: true,
        setAttribute() {},
        getAttribute() {},
        addEventListener: type => listeners.push(`#${id}:${type}`),
      };
    },
  };
  const lib = {
    i18n: require('../lib/i18n'),
    browse: { PLAY_KEY: 'cheerbook.home.play.v1', cardVideos: () => [{ platform: 'youtube', id: 'synthetic01' }] },
  };
  const context = vm.createContext({
    document,
    window: target('window'),
    globalThis: undefined,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
    },
    sessionStorage: { ...storageFor(session), removeItem: k => session.delete(k) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    __lib: lib,
    Element: class {},
  });
  context.globalThis = context;
  vm.runInContext(
    SOURCE.replace('await globalThis.CBLocale?.ready;', '').replace(IMPORT, 'const lib = globalThis.__lib;'),
    context
  );
  return { listeners, touched };
}
suite.test('the page wires card and locale listeners once', () => {
  const page = run(); // No cards here: wiring a real card needs the whole of lib/browse.js, which tests/browse.test.js covers.
  for (const listener of [
    'document:click',
    'document:auxclick',
    'window:pageshow',
    'window:storage',
    'document:cb-locale-change',
  ])
    assert.ok(page.listeners.includes(listener), listener);
  assert.ok(page.touched.includes('.tile[data-videos]'));
});
