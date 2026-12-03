'use strict';
// /locale.js in a fake browser: who is moved, who is only offered, and who is left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../site/locale.js'), 'utf8');

class Node extends EventTarget {
  constructor(tag) { super(); this.tagName = tag; this.children = []; this.attributes = {}; this.dataset = {}; this.hidden = false; this.textContent = ''; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  append(...nodes) { this.children.push(...nodes); for (const node of nodes) node.parent = this; }
  prepend(node) { this.children.unshift(node); node.parent = this; }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  click() { this.dispatchEvent(new Event('click')); }
}

/** Runs the script once. `stored`: the saved choice (undefined: none; 'throw': storage blocked). */
function run({ pathname = '/editor/', search = '', hash = '', locale = 'zh-Hans', locales = 'zh-Hans ja en ko', stored, languages = ['ja-JP'], readyState = 'loading' } = {}) {
  const store = new Map(stored === undefined || stored === 'throw' ? [] : [['cheerbook.locale.v1', stored]]);
  const localStorage = stored === 'throw'
    ? { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }
    : { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const replaced = [];
  const document = new Node('#document');
  document.readyState = readyState;
  document.body = new Node('body');
  document.currentScript = { dataset: { locale, locales } };
  document.createElement = tag => new Node(tag);
  document.querySelector = () => null;
  const window = { localStorage, navigator: { languages, language: languages[0] } };
  const context = vm.createContext({ window, document, location: { pathname, search, hash, replace: url => replaced.push(url) } });
  window.window = window;
  vm.runInContext(SOURCE, context);
  const ready = () => document.dispatchEvent(new Event('DOMContentLoaded'));
  return { window, document, store, replaced, ready, bar: () => document.body.children.find(node => node.className === 'locale-offer') };
}

test('without a stored choice nothing moves; a bar offers the browser’s language when this page has it', () => {
  const page = run({ languages: ['ja-JP', 'en'] });
  assert.deepEqual(page.replaced, []);
  assert.equal(page.window.__cbRedirecting, undefined);
  page.ready();
  const bar = page.bar();
  assert.ok(bar);
  assert.equal(bar.lang, 'ja');
  assert.equal(bar.children[0].textContent, 'このページは日本語でもご覧いただけます。');
  // Closing remembers this page's language and moves nothing.
  bar.children[2].click();
  assert.equal(page.store.get('cheerbook.locale.v1'), 'zh-Hans');
  assert.equal(page.bar(), undefined);
  assert.deepEqual(page.replaced, []);
});

test('the bar’s switch remembers the language and moves to it, keeping the query and the draft in the hash', () => {
  const page = run({ search: '?cheer=%2Fcheers%2Fa.cheer.json', hash: '#draft=abc', languages: ['ko-KR'] });
  page.ready();
  page.bar().children[1].click();
  assert.equal(page.store.get('cheerbook.locale.v1'), 'ko');
  assert.deepEqual(page.replaced, ['/ko/editor/?cheer=%2Fcheers%2Fa.cheer.json#draft=abc']);
  assert.equal(page.window.__cbRedirecting, true);
});

test('no bar when the browser’s language is this page’s, or this page does not exist in it', () => {
  const same = run({ languages: ['zh-CN'] });
  same.ready();
  assert.equal(same.bar(), undefined);
  const missing = run({ languages: ['ja'], locales: 'zh-Hans' });
  missing.ready();
  assert.equal(missing.bar(), undefined);
  assert.deepEqual([...same.replaced, ...missing.replaced], []);
});

test('a stored language moves the page at once, sets the flag first, and keeps search and hash', () => {
  const page = run({ stored: 'ja', search: '?type=artist', hash: '#draft=xyz' });
  assert.deepEqual(page.replaced, ['/ja/editor/?type=artist#draft=xyz']);
  assert.equal(page.window.__cbRedirecting, true);
  page.ready();
  assert.equal(page.bar(), undefined);
  // Back to Chinese from a prefixed page, and between two prefixes.
  assert.deepEqual(run({ stored: 'zh-Hans', pathname: '/en/mix/', locale: 'en' }).replaced, ['/mix/']);
  assert.deepEqual(run({ stored: 'ko', pathname: '/ja/', locale: 'ja' }).replaced, ['/ko/']);
  // A doubled slash never turns into an address on another site.
  assert.deepEqual(run({ stored: 'zh-Hans', pathname: '/ja//evil.example/x', locale: 'ja' }).replaced, ['/evil.example/x']);
  assert.deepEqual(run({ stored: 'en', pathname: '//evil.example/x' }).replaced, ['/en/evil.example/x']);
  // '/ja' without its slash is the Japanese home page; a page never replaces itself.
  assert.deepEqual(run({ stored: 'zh-Hans', pathname: '/ja', locale: 'ja' }).replaced, ['/']);
  assert.deepEqual(run({ stored: 'en', pathname: '/ja', locale: 'ja' }).replaced, ['/en/']);
  const mislabelled = run({ stored: 'zh-Hans', pathname: '/mix/', locale: 'ja' });
  assert.deepEqual(mislabelled.replaced, []);
  assert.equal(mislabelled.window.__cbRedirecting, undefined);
});

test('Auto follows the browser by prefix, English when none matches; the page’s own language stays', () => {
  assert.deepEqual(run({ stored: 'auto', languages: ['ko-KR', 'ja'] }).replaced, ['/ko/editor/']);
  assert.deepEqual(run({ stored: 'auto', languages: ['fr-FR', 'de'] }).replaced, ['/en/editor/']);
  assert.deepEqual(run({ stored: 'auto', languages: ['zh-TW'] }).replaced, []);
  const stays = run({ stored: 'ja', pathname: '/ja/editor/', locale: 'ja' });
  assert.deepEqual(stays.replaced, []);
  assert.equal(stays.window.__cbRedirecting, undefined);
});

test('a stored language this page does not exist in, or an unknown value, moves nothing', () => {
  assert.deepEqual(run({ stored: 'ja', locales: 'zh-Hans' }).replaced, []);
  const odd = run({ stored: 'fr' });
  assert.deepEqual(odd.replaced, []);
  odd.ready();
  assert.equal(odd.bar(), undefined);
});

test('blocked local storage fails quietly: no move, no bar, no error', () => {
  const page = run({ stored: 'throw', languages: ['ja'] });
  assert.deepEqual(page.replaced, []);
  page.ready();
  assert.equal(page.bar(), undefined);
  assert.equal(page.window.__cbRedirecting, undefined);
});

test('the pages that load it are the pages with the header; /submit/ and the user script never do', () => {
  const build = fs.readFileSync(path.join(__dirname, '../tools/build-site.js'), 'utf8');
  const submit = build.slice(build.indexOf('function submitPage'), build.indexOf('function submitPage') + 1200);
  assert.doesNotMatch(submit, /locale\.js/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../site/extras/bilibili-sync.user.js'), 'utf8'), /locale\.js/);
});
