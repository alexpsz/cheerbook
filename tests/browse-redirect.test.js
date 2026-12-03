'use strict';
// The home page's card script (site/browse.js) while /locale.js is moving the visitor to another language:
// it must do nothing at all, so the page the visitor lands on finds the video choice where it was left and no
// cover image of another site is asked for on the way out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../site/browse.js'), 'utf8');
const IMPORT = "import lib from '/browse-lib.js';";

function run({ redirecting, cards = true }) {
  assert.ok(SOURCE.includes(IMPORT));
  const listeners = [];
  const touched = [];
  const target = name => ({ addEventListener: (type) => listeners.push(`${name}:${type}`) });
  const session = new Map([['cheerbook.home.play.v1', '{"intent":1}']]);
  const tileElement = new Proxy({}, { get: (_, key) => { touched.push(String(key)); return () => null; } });
  const document = {
    ...target('document'),
    querySelectorAll: selector => { touched.push(selector); return cards ? [tileElement] : []; },
    getElementById: id => { touched.push('#' + id); return { hidden: true, setAttribute() {}, getAttribute() {}, addEventListener: type => listeners.push(`#${id}:${type}`) }; },
  };
  const lib = { i18n: require('../lib/i18n'), browse: {
    PLAY_KEY: 'cheerbook.home.play.v1', COVERS_KEY: 'cheerbook.home.covers.v1',
    cardVideos: () => [{ platform: 'youtube', id: 'synthetic01' }],
    coversOn: () => { touched.push('coversOn'); return true; },
  } };
  const context = vm.createContext({
    document, window: target('window'), globalThis: undefined, ResizeObserver: class { observe() {} unobserve() {} },
    sessionStorage: { getItem: k => session.get(k) ?? null, removeItem: k => session.delete(k), setItem: (k, v) => session.set(k, v) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    __lib: lib, Element: class {},
  });
  context.globalThis = context;
  if (redirecting) context.__cbRedirecting = true;
  vm.runInContext(SOURCE.replace(IMPORT, 'const lib = globalThis.__lib;'), context);
  return { listeners, touched, session };
}

test('while leaving for another language the card script touches nothing and listens to nothing', () => {
  const page = run({ redirecting: true });
  assert.deepEqual(page.listeners, []);
  // Not even the cards are read; the covers switch stays hidden and no cover is asked for.
  assert.deepEqual(page.touched.filter(name => name !== '#covers' && name !== '#covers-dialog'), []);
  assert.equal(page.session.get('cheerbook.home.play.v1'), '{"intent":1}');
});

test('the same fake page, not leaving, does wire the cards (the test above is not vacuous)', () => {
  // No cards here: wiring a real card needs the whole of lib/browse.js, which tests/browse.test.js covers.
  const page = run({ redirecting: false, cards: false });
  for (const listener of ['document:click', 'document:auxclick', 'window:pageshow', 'window:storage']) assert.ok(page.listeners.includes(listener), listener);
  assert.ok(page.touched.includes('.tile[data-videos]'));
});
