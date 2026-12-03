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

/** Runs the script once. `stored`: the saved choice (undefined: none; 'throw': storage blocked). `storage`: a
 *  local storage to use instead (shared between two runs); `session`: a Map for session storage; `menu`: a
 *  language menu (see menuOf); `arrival`: window.__cbArrival. */
function run({ pathname = '/editor/', search = '', hash = '', locale = 'zh-Hans', locales = 'zh-Hans ja en ko', stored, languages = ['ja-JP'], readyState = 'loading', storage, session, menu = null, arrival } = {}) {
  const store = new Map(stored === undefined || stored === 'throw' ? [] : [['cheerbook.locale.v1', stored]]);
  const localStorage = storage || (stored === 'throw'
    ? { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }
    : { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) });
  const replaced = [];
  const document = new Node('#document');
  document.readyState = readyState;
  document.body = new Node('body');
  document.currentScript = { dataset: { locale, locales } };
  document.createElement = tag => new Node(tag);
  document.querySelector = selector => (selector === '[data-locale-menu]' ? menu : null);
  const window = { localStorage, navigator: { languages, language: languages[0] } };
  if (session) window.sessionStorage = { getItem: k => (session.has(k) ? session.get(k) : null), setItem: (k, v) => session.set(k, String(v)), removeItem: k => session.delete(k) };
  if (arrival !== undefined) window.__cbArrival = arrival;
  const location = { pathname, search, hash, replace: url => replaced.push(url) };
  const context = vm.createContext({ window, document, location });
  window.window = window;
  vm.runInContext(SOURCE, context);
  const ready = () => document.dispatchEvent(new Event('DOMContentLoaded'));
  return { window, document, location, store, replaced, ready, bar: () => document.body.children.find(node => node.className === 'locale-offer') };
}

/** A language menu as build-site.js draws it: one link per language and "Auto", each with data-locale-choice. */
function menuOf(choices = ['zh-Hans', 'ja', 'en', 'ko', 'auto']) {
  const menu = new Node('ul');
  const links = choices.map(choice => {
    const link = new Node('a');
    link.setAttribute('data-locale-choice', choice);
    link.dataset.localeChoice = choice;
    link.href = '(as built)';
    link.closest = () => link;
    link.removeAttribute = k => { delete link.attributes[k]; };
    link.parent = menu;
    return link;
  });
  const auto = new Node('li');
  auto.hidden = true;
  auto.querySelector = () => null;
  menu.querySelectorAll = () => links;
  menu.querySelector = selector => (selector === '[data-locale-auto]' ? auto : null);
  /** Follows a choice as a click does: the menu's listener runs, then the link's href is what the browser opens. */
  menu.choose = (choice, props = {}) => {
    const link = links.find(item => item.dataset.localeChoice === choice);
    const event = Object.assign(new Event('click', { cancelable: true }), props);
    menu.lastEvent = event;
    Object.defineProperty(event, 'target', { value: link });
    menu.dispatchEvent(event);
    return link.href;
  };
  menu.link = choice => links.find(item => item.dataset.localeChoice === choice);
  return menu;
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

test('the menu follows the address as it is when used, not as it was when the page opened', () => {
  const menu = menuOf();
  const page = run({ pathname: '/mix/', hash: '#builtin', stored: 'zh-Hans', locales: 'zh-Hans en', menu });
  page.ready();
  assert.equal(menu.link('en').href, '/en/mix/#builtin');
  // A link within the page moved to another section; the editor dropped its one-time ?cheer=.
  page.location.hash = '#artists';
  assert.equal(menu.choose('en'), '/en/mix/#artists');
  page.location.search = '?cheer=%2Fcheers%2Fa.cheer.json';
  page.location.hash = '';
  menu.dispatchEvent(new Event('pointerdown'));
  assert.equal(menu.link('ja').href, '/ja/mix/?cheer=%2Fcheers%2Fa.cheer.json');
  page.location.search = '';
  menu.dispatchEvent(new Event('focusin'));
  assert.equal(menu.link('ja').href, '/ja/mix/');
  assert.equal(page.store.get('cheerbook.locale.v1'), 'en');
});

test('a choice holds even when local storage refuses to store it: the page it opens does not send the visitor back', () => {
  // Readable, but every write fails (a full or read-only store); Chinese was chosen earlier.
  const store = new Map([['cheerbook.locale.v1', 'zh-Hans']]);
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem() { throw new Error('QuotaExceededError'); }, removeItem: k => store.delete(k) };
  const session = new Map();
  const menu = menuOf();
  const page = run({ pathname: '/mix/', storage, session, locales: 'zh-Hans en', menu });
  assert.deepEqual(page.replaced, []);
  page.ready();
  assert.equal(menu.choose('en'), '/en/mix/');
  // The English page, in the same tab with the same storage, stays.
  const landed = run({ pathname: '/en/mix/', locale: 'en', storage, session, locales: 'zh-Hans en' });
  assert.deepEqual(landed.replaced, []);
  assert.equal(landed.window.__cbRedirecting, undefined);
  // So does the bar's switch.
  store.set('cheerbook.locale.v1', 'zh-Hans');
  session.clear();
  const offered = run({ pathname: '/mix/', storage: { ...storage, getItem: () => null }, session, languages: ['en'], locales: 'zh-Hans en' });
  offered.ready();
  offered.bar().children[1].click();
  assert.deepEqual(offered.replaced, ['/en/mix/']);
  assert.equal(session.get('cheerbook.locale.v1'), 'en');
  assert.deepEqual(run({ pathname: '/en/mix/', locale: 'en', storage, session, locales: 'zh-Hans en' }).replaced, []);
  // Once a choice is stored for good, the tab's own copy is dropped.
  const working = new Map();
  const ok = { getItem: k => (working.has(k) ? working.get(k) : null), setItem: (k, v) => working.set(k, v), removeItem: k => working.delete(k) };
  const later = run({ pathname: '/en/mix/', locale: 'en', storage: ok, session, locales: 'zh-Hans en', menu: menuOf() });
  later.ready();
  later.document.querySelector('[data-locale-menu]').choose('zh-Hans');
  assert.equal(working.get('cheerbook.locale.v1'), 'zh-Hans');
  assert.equal(session.has('cheerbook.locale.v1'), false);
});

test('while the page is still taking what its address brought (a draft from Liveglow), a switch carries it', () => {
  // The editor took #draft= out of the address at once and is still importing it.
  const page = run({ hash: '', languages: ['ko-KR'], arrival: { search: '', hash: '#draft=abc' }, menu: menuOf() });
  page.ready();
  page.bar().children[1].click();
  assert.deepEqual(page.replaced, ['/ko/editor/#draft=abc']);
  assert.equal(page.document.querySelector('[data-locale-menu]').link('ja').href, '/ja/editor/#draft=abc');
  // Once taken (the global removed), the address as it is now.
  delete page.window.__cbArrival;
  assert.equal(page.document.querySelector('[data-locale-menu]').choose('ja'), '/ja/editor/');
  // Only a query and a `#` part are carried; anything else is ignored.
  for (const arrival of [{ search: '//evil.example', hash: '' }, { search: '', hash: 'javascript:x' }, { search: 1, hash: '#a' }, 'x']) {
    const odd = run({ stored: 'ja', search: '?a=1', arrival });
    assert.deepEqual(odd.replaced, ['/ja/editor/?a=1'], JSON.stringify(arrival));
  }
});

test('a menu choice followed in this tab stills the page; this page’s own language opens nothing again', () => {
  const menu = menuOf();
  const page = run({ hash: '', stored: 'zh-Hans', arrival: { search: '', hash: '#draft=abc' }, menu });
  page.ready();
  // This page's own language: the choice is stored, nothing is opened (the draft being taken stays here).
  assert.equal(menu.link('zh-Hans').href, '/editor/');
  menu.choose('zh-Hans');
  assert.equal(menu.lastEvent.defaultPrevented, true);
  assert.equal(page.store.get('cheerbook.locale.v1'), 'zh-Hans');
  assert.equal(menu.link('zh-Hans').attributes['aria-current'], 'true');
  assert.equal(page.window.__cbRedirecting, undefined);
  // Another language opened in a new tab: this page carries on.
  assert.equal(menu.choose('ja', { metaKey: true }), '/ja/editor/#draft=abc');
  assert.equal(menu.lastEvent.defaultPrevented, false);
  assert.equal(page.window.__cbRedirecting, undefined);
  // Followed here: this page's scripts stand still, as when /locale.js replaces it at once.
  assert.equal(menu.choose('en'), '/en/editor/#draft=abc');
  assert.equal(menu.lastEvent.defaultPrevented, false);
  assert.equal(page.window.__cbRedirecting, true);
});

test('a link to the Chinese original (data-locale-stay) opens it once without moving back; the choice stays', () => {
  const session = new Map();
  // On the English guide, following the link asks the Chinese page not to move once.
  const english = run({ stored: 'en', pathname: '/en/guide/', locale: 'en', session });
  assert.deepEqual(english.replaced, []);
  const link = { pathname: '/guide/', closest: () => link };
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: link });
  english.document.dispatchEvent(click);
  assert.equal(session.get('cheerbook.locale.stay.v1'), '/guide/');
  // The Chinese guide stays, once; the stored choice is untouched and the request is used up.
  const original = run({ stored: 'en', pathname: '/guide/', session });
  assert.deepEqual(original.replaced, []);
  assert.equal(original.store.get('cheerbook.locale.v1'), 'en');
  assert.equal(session.has('cheerbook.locale.stay.v1'), false);
  assert.deepEqual(run({ stored: 'en', pathname: '/guide/', session }).replaced, ['/en/guide/']);
  // A request for another page never holds this one; a modified click asks nothing.
  session.set('cheerbook.locale.stay.v1', '/takedown/');
  assert.deepEqual(run({ stored: 'en', pathname: '/guide/', session }).replaced, ['/en/guide/']);
  const page = run({ stored: 'en', pathname: '/en/guide/', locale: 'en', session });
  const modified = new Event('click');
  Object.defineProperty(modified, 'target', { value: link });
  Object.defineProperty(modified, 'metaKey', { value: true });
  page.document.dispatchEvent(modified);
  assert.equal(session.has('cheerbook.locale.stay.v1'), false);
});
