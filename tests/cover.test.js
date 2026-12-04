'use strict';
// The home page's cover becoming the editor's video (continuity): the note a cover click leaves
// (lib/browse.js coverNote), the editor's <head> script that draws it before the first frame
// (site/editor/cover-sync.js), and the hand-over to the player (site/editor/cover.js). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { editorAppSource } = require('./fixtures/editor-words');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const B = require('../lib/browse');

const ID = 'Synthetic01';
const PATH = '/cheers/合成组合/合成之歌/合成作者.cheer.json';
const SRC = `https://i.ytimg.com/vi/${ID}/mqdefault.jpg`;
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('a cover note keeps only what the editor may draw, for a YouTube video', () => {
  const intent = B.playIntent(PATH, { platform: 'youtube', id: ID }, 1000);
  const note = B.coverNote(intent, { palette: 'blue', initial: '合', scale: 0.05123456, src: SRC });
  assert.deepEqual(note, { path: PATH, id: ID, at: 1000, palette: 'blue', initial: '合', scale: 0.0512, src: SRC });
  // An image of another video, another host or another size name is never passed on; the sleeve still is.
  for (const src of [`https://i.ytimg.com/vi/Synthetic02/mqdefault.jpg`, `https://example.com/vi/${ID}/mqdefault.jpg`, `https://i.ytimg.com/vi/${ID}/default.jpg`, 42]) {
    assert.equal(B.coverNote(intent, { src }).src, undefined, String(src));
  }
  assert.equal(B.coverNote(intent, { palette: 'green' }).palette, 'rose');
  assert.equal(B.coverNote(intent, { scale: 3 }).scale, undefined);
  // Bilibili has no cover a page may load, and no ready signal: no note.
  assert.equal(B.coverNote(B.playIntent(PATH, { platform: 'bilibili', id: 'BV1xx411c7mD' }, 1000), {}), null);
  // The listener's own video: the id comes from the card's choice.
  const own = B.playIntent(PATH, 'own', 1000);
  assert.equal(B.coverNote(own, {}), null);
  assert.equal(B.coverNote(own, { id: ID }).id, ID);
  assert.equal(B.coverNote(null, { id: ID }), null);
});

test('the editor’s head script uses the same keys and rules as lib/browse.js', () => {
  const source = read('site/editor/cover-sync.js');
  assert.ok(!source.includes(".get('cheer')"), 'the first frame uses the built shared URL reader');
  assert.ok(source.includes(`var KEY = '${B.COVER_KEY}';`));
  assert.ok(source.includes(`var PLAY_KEY = '${B.PLAY_KEY}';`));
  assert.ok(source.includes(`var TTL = ${B.PLAY_TTL};`));
  assert.ok(source.includes(`var HOME = ${B.HOME_PATH};`));
  assert.ok(source.includes(`var SRC = ${B.COVER_SRC};`));
});

/** Runs cover-sync.js against a fake page; `parse()` then adds the editor's video area as the parser would. */
function syncPage({ note, intent, search = '?cheer=' + encodeURIComponent(PATH), referrer = 'https://cheerbook.example.com/', redirecting = false, now = 2000, hash = '', reduced = false, arriving = null } = {}) {
  const session = new Map();
  if (note !== undefined) session.set(B.COVER_KEY, typeof note === 'string' ? note : JSON.stringify(note));
  if (intent !== undefined) session.set(B.PLAY_KEY, JSON.stringify(intent));
  const listeners = {};
  const attrs = new Map();
  const nodes = {};
  let observer = null;
  const element = tag => {
    const node = { tag, children: [], dataset: {}, attributes: new Map(), style: { props: new Map(), setProperty(k, v) { this.props.set(k, v); } },
      setAttribute(k, v) { this.attributes.set(k, String(v)); }, appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
      addEventListener() {}, remove() {} };
    return node;
  };
  const head = element('head');
  const document = {
    documentElement: { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) },
    head, referrer, createElement: element, activeViewTransition: arriving,
    getElementById: id => nodes[id] || null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  const window = {
    sessionStorage: { getItem: k => session.has(k) ? session.get(k) : null, removeItem: k => session.delete(k), setItem: (k, v) => session.set(k, v) },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    matchMedia: query => ({ matches: reduced && query === '(prefers-reduced-motion: reduce)' }),
  };
  if (redirecting) window.__cbRedirecting = true;
  const context = vm.createContext({
    editorLocation: B.editorLocation, quietTransition: B.quietTransition, skipTransition: B.skipTransition, window, document, location: { search, hash, origin: 'https://cheerbook.example.com' }, URL, URLSearchParams,
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} disconnect() { observer = null; } },
    Date: { now: () => now },
  });
  vm.runInContext(read('site/editor/cover-sync.js'), context);
  return {
    attrs, session, listeners, head, window,
    parse() {
      nodes['editor'] = element('div');
      nodes['video-panel'] = Object.assign(element('section'), { hidden: true });
      nodes['video-frame'] = element('div');
      observer?.();
      return nodes;
    },
  };
}

const goodNote = () => ({ path: PATH, id: ID, at: 1000, palette: 'blue', initial: '合', scale: 0.05, src: SRC });
const goodIntent = () => B.playIntent(PATH, { platform: 'youtube', id: ID }, 1000);

test('the head script draws the clicked cover before the first frame, once', () => {
  const page = syncPage({ note: goodNote(), intent: goodIntent() });
  assert.equal(page.attrs.get('data-cover'), 'loading');
  assert.ok(page.attrs.has('data-cover-morph'));
  assert.equal(page.session.has(B.COVER_KEY), false, 'taken at once');
  assert.equal(page.session.has(B.PLAY_KEY), true, 'the play intent stays for the editor');
  assert.equal(page.head.children[0].rel, 'expect');
  const nodes = page.parse();
  assert.equal(nodes['video-panel'].hidden, false);
  assert.equal(nodes.editor.dataset.video, 'frame');
  const [cover] = nodes['video-frame'].children;
  assert.equal(cover.id, 'video-cover');
  assert.equal(cover.dataset.palette, 'blue');
  const [sleeve, img] = cover.children;
  assert.equal(sleeve.children[0].textContent, '合');
  assert.equal(sleeve.children[0].style.props.get('font-size'), '5.000cqw');
  assert.equal(img.src, SRC);
  assert.equal(page.window.__cbCover.id, ID);
  assert.equal(page.window.__cbCover.element, cover);
});

test('the editor accepts only a validated thumbnail of the video actually clicked', () => {
  for (const src of [SRC.replace(ID, 'SynthCover1'), SRC.replace('i.ytimg.com', 'example.com')]) {
    const page = syncPage({ note: { ...goodNote(), src }, intent: goodIntent() });
    const [cover] = page.parse()['video-frame'].children;
    assert.equal(cover.children.length, 1);
    assert.equal(cover.children[0].className, 'video-cover-sleeve');
    assert.equal(cover.children[0].children[0].textContent, '合');
  }
});

test('less motion asked for: the editor draws nothing over its player, and the note is still taken away', () => {
  const page = syncPage({ note: goodNote(), intent: goodIntent(), reduced: true });
  assert.equal(page.attrs.has('data-cover'), false);
  assert.equal(page.session.has(B.COVER_KEY), false);
  assert.deepEqual(page.parse()['video-frame'].children, []);
});

test('without the image the same sleeve is drawn, and no image is asked for', () => {
  const note = goodNote();
  delete note.src;
  const nodes = syncPage({ note, intent: goodIntent() }).parse();
  assert.equal(nodes['video-frame'].children[0].children.length, 1);
});

test('a note for another page, too old, from elsewhere or without its play intent draws nothing and is dropped', () => {
  const cases = {
    'another file': { search: '?cheer=' + encodeURIComponent('/cheers/a/b/c.cheer.json') },
    'too old': { now: 1000 + B.PLAY_TTL + 1 },
    'from the future': { now: 999 },
    'not from the home page': { referrer: 'https://cheerbook.example.com/mix/' },
    'from another site': { referrer: 'https://example.com/' },
    'a draft in the address': { hash: '#draft=x' },
    'no play intent': { intent: undefined },
    'another video chosen': { intent: B.playIntent(PATH, { platform: 'youtube', id: 'Synthetic02' }, 1000) },
    'another click': { intent: goodIntent(), note: { ...goodNote(), at: 999 } },
    'broken': { note: '{' },
  };
  for (const [name, options] of Object.entries(cases)) {
    const page = syncPage({ note: goodNote(), intent: goodIntent(), ...options });
    assert.equal(page.attrs.has('data-cover'), false, name);
    assert.equal(page.session.has(B.COVER_KEY), false, name);
    assert.deepEqual(page.parse()['video-frame'].children, [], name);
  }
});

test('no transition ever leaves the editor, and one into it runs only to show a cover', () => {
  const skipped = [];
  const transition = name => ({ skipTransition: () => skipped.push(name), ready: Promise.resolve(), finished: Promise.resolve() });
  const plain = syncPage({});
  plain.listeners.pageswap({ viewTransition: transition('leave') });
  plain.listeners.pagereveal({ viewTransition: transition('plain arrival') });
  const covered = syncPage({ note: goodNote(), intent: goodIntent() });
  covered.listeners.pagereveal({ viewTransition: transition('cover arrival') });
  assert.deepEqual(skipped, ['leave', 'plain arrival']);
});

// The hand-over, with a fake frame and fake timers.
function coverModule() {
  const source = read('site/editor/cover.js').replace(/^export /gm, '').replace(/^const cover = .*$/m, '');
  const context = vm.createContext({ globalThis: {}, Promise });
  vm.runInContext(source + '\nglobalThis.createCover = createCover; globalThis.READY_HOLD = READY_HOLD; globalThis.STALL = STALL;', context);
  return context.globalThis;
}
const { createCover, READY_HOLD, STALL } = coverModule();

function fakeCover() {
  const attrs = new Map([['data-cover', 'loading']]);
  const make = tag => {
    const node = {
      tag, children: [], dataset: {}, attributes: new Map(), listeners: {}, parentNode: null, textContent: '',
      get isConnected() { return !!this.parentNode; },
      setAttribute(k, v) { this.attributes.set(k, v); }, removeAttribute(k) { this.attributes.delete(k); },
      append(...items) { for (const item of items) { item.parentNode = this; this.children.push(item); } },
      remove() { this.removed = (this.removed || 0) + 1; if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; },
      replaceWith(next) { const parent = this.parentNode; parent.children[parent.children.indexOf(this)] = next; next.parentNode = parent; this.parentNode = null; },
      get firstChild() { return this.children[0] || null; },
      get childNodes() { return this.children; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelector(selector) {
        const name = selector.replace(/^\./, '');
        const walk = node => node.children.find(child => child.className === name || child.tag === name) || node.children.map(walk).find(Boolean);
        return walk(this) || null;
      },
      contains(other) { return other === this || this.children.some(child => child.contains(other)); },
      focus() { document.activeElement = this; },
      ownerDocument: null,
    };
    return node;
  };
  const play = { disabled: false, focus() { document.activeElement = this; } };
  const document = { documentElement: { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) }, createElement: make, defaultView: null,
    activeElement: null, getElementById: id => (id === 'play' ? play : null) };
  const frame = make('div');
  const element = make('div');
  element.ownerDocument = document;
  for (const node of [frame, element]) node.ownerDocument = document;
  document.createElement = tag => Object.assign(make(tag), { ownerDocument: document });
  frame.append(element);
  let clock = 0;
  const timers = [];
  const timing = {
    setTimeout: (fn, ms) => { const timer = { fn, at: clock + ms, done: false }; timers.push(timer); return timer; },
    clearTimeout: timer => { if (timer) timer.done = true; },
    fadeMs: () => 0,
  };
  const advance = ms => {
    clock += ms;
    for (const timer of timers) if (!timer.done && timer.at <= clock) { timer.done = true; timer.fn(); }
  };
  return { element, frame, attrs, timing, advance, document, play };
}

const video = (mode, extra = {}) => ({ mode, link: { platform: 'youtube', id: ID }, ...extra });

test('a ready player that is not playing takes over after a short hold, never only on playing', () => {
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  let redraws = 0;
  cover.bind({ changed: () => redraws++ });
  assert.equal(cover.track(null), true, 'before the editor decides, no video yet is only the start');
  assert.equal(cover.track(video('youtube', { loading: true })), true);
  assert.equal(cover.track(video('youtube', { player: { paused: true } })), true);
  assert.equal(cover.phase, 'ready');
  page.advance(READY_HOLD - 1);
  assert.equal(cover.phase, 'ready');
  page.advance(1);
  assert.equal(cover.phase, 'gone');
  assert.equal(page.element.parentNode, null);
  assert.equal(page.attrs.has('data-cover'), false);
  return Promise.resolve().then(() => assert.equal(redraws, 1));
});

test('a player already playing takes over at once', () => {
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  cover.track(video('youtube', { player: { paused: false } }));
  assert.equal(cover.phase, 'gone');
});

test('nothing ready in time, or a failure, says so on the cover; retry waits again; a late player still takes over', () => {
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  const retried = [];
  cover.bind({ words: key => '«' + key + '»', retry: () => { retried.push(cover.track(null)); cover.track(video('youtube', { loading: true })); } });
  cover.track(video('youtube', { loading: true }));
  page.advance(STALL);
  assert.equal(cover.phase, 'failed');
  const problem = page.element.querySelector('.video-cover-problem');
  assert.equal(problem.children[0].textContent, '«editor.cover.failed»');
  const [again, open] = problem.children[1].children;
  assert.equal(again.textContent, '«editor.cover.retry»');
  assert.equal(open.href, `https://www.youtube.com/watch?v=${ID}`);
  assert.equal(open.rel, 'noopener noreferrer');
  again.listeners.click();
  assert.deepEqual(retried, [true], 'the moment without a video while retrying is not a close');
  assert.equal(cover.phase, 'waiting');
  assert.equal(page.element.querySelector('.video-cover-problem'), null);
  cover.track(video('failed', { failure: 'embedDisabled' }));
  assert.equal(cover.phase, 'failed');
  assert.equal(cover.failure, 'embedDisabled');
  cover.track(video('youtube', { player: { paused: true } }));
  assert.equal(cover.phase, 'ready');
  assert.equal(page.element.querySelector('.video-cover-problem'), null);
});

test('another video, none once decided, or a close removes the cover at once', () => {
  for (const [name, steps] of Object.entries({
    'another video': [video('youtube', { link: { platform: 'youtube', id: 'Synthetic02' } })],
    'a Bilibili video': [{ mode: 'bilibili', link: { platform: 'bilibili', bvid: 'BV1xx411c7mD' } }],
    'closed after loading': [video('youtube', { loading: true }), null],
  })) {
    const page = fakeCover();
    const cover = createCover({ id: ID, element: page.element }, page.timing);
    for (const step of steps) cover.track(step);
    assert.equal(cover.phase, 'gone', name);
    assert.equal(cover.holding(), false, name);
  }
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  assert.equal(cover.settle(null), false, 'the editor decided to load nothing');
  page.advance(STALL);
  assert.equal(cover.phase, 'gone');
});

test('with no cover every call holds nothing', () => {
  const cover = createCover(null);
  assert.equal(cover.track(video('youtube', { loading: true })), false);
  assert.equal(cover.settle(null), false);
  assert.equal(cover.holding(), false);
});

test('the home page names only the clicked cover, and drops it with the choice', () => {
  const source = read('site/browse.js');
  assert.match(source, /intent\.explicit \|\| \(onCover && leaveByCover\(link, tile, intent\)\)/);
  assert.match(source, /const dropIntent = \(\) => \{[^\n]*B\.COVER_KEY[^\n]*unname\(\);/);
  // The clicked cover's transition is left to run, with its interruption taken; any other is skipped.
  assert.match(source, /addEventListener\('pageswap', event => \{ if \(named\) B\.quietTransition\(event\.viewTransition\); else B\.skipTransition\(event\.viewTransition\); \}\)/);
  // Under reduced motion neither page opts in to the transition.
  for (const file of ['site/home.css', 'site/editor/editor.css']) {
    assert.match(read(file), /@media \(prefers-reduced-motion: no-preference\) \{\s*@view-transition \{ navigation: auto; \}\s*\}/, file);
  }
});

test('the wait for a player counts from when the editor starts loading it, not from the page’s start', () => {
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  page.advance(STALL * 2);
  assert.equal(cover.phase, 'waiting', 'the editor is still fetching the file');
  cover.track(video('youtube', { loading: true }));
  page.advance(STALL - 1);
  assert.equal(cover.phase, 'waiting');
  page.advance(1);
  assert.equal(cover.phase, 'failed');
});

test('the editor’s own retry keeps the cover over the new load; the end clears the transition mark', () => {
  const page = fakeCover();
  page.attrs.set('data-cover-morph', '');
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  cover.track(video('failed', { failure: 'failed' }));
  cover.again(() => { cover.track(null); cover.track(video('youtube', { loading: true })); });
  assert.equal(cover.phase, 'waiting');
  assert.equal(page.element.querySelector('.video-cover-problem'), null);
  cover.track(video('youtube', { player: { paused: false } }));
  assert.equal(cover.phase, 'gone');
  assert.equal(page.attrs.has('data-cover-morph'), false);
});

test('the editor’s hooks: watching taken ahead for a cover never hides a phone’s own watch entry or a chosen mode', () => {
  const app = editorAppSource();
  // Ahead of the file, only the mark and the size; setMode once the file is in.
  assert.match(app, /if \(cover\.holding\(\) && !incomingHash && [^\n]*\) \{ root\.dataset\.mode = 'watch'; sizeVideo\(\); \}/);
  // The phone's watch entry reads the switch, not the mark, so it still calls setMode.
  assert.match(app, /if \(entry === 'watch' && \$\('mode-watch'\)\.getAttribute\('aria-checked'\) !== 'true'\) setMode\(true\);/);
  // Only a mark that no setMode followed goes back to editing, before the cover settles.
  assert.match(app, /if \(\$\('mode-watch'\)\.getAttribute\('aria-checked'\) !== String\(root\.dataset\.mode === 'watch'\)\) setMode\(false\);\s*cover\.settle\(state\.video\);/);
  // The cover's retry loads the video afresh, whether it failed or is still trying to connect.
  assert.match(app, /retry: \(\) => \{ const video = state\.video; if \(video && \(video\.mode === 'failed' \|\| video\.loading\) && video\.link\) loadVideo\(/);
});

test('an error just after ready still wins: the cover offers retry instead of fading away', () => {
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  cover.track(video('youtube', { player: { paused: true } }));
  assert.equal(cover.phase, 'ready');
  cover.track(video('failed', { failure: 'embedDisabled' }));
  assert.equal(cover.phase, 'failed');
  page.advance(READY_HOLD * 2);
  assert.equal(cover.phase, 'failed', 'the hand-over waiting to start was cancelled');
  assert.ok(page.element.querySelector('.video-cover-problem'));
});

test('focus on the cover’s buttons goes somewhere stable when they go', () => {
  // Retry from the keyboard: the cover's "connecting" message takes it, then the player when it takes over.
  let page = fakeCover();
  let cover = createCover({ id: ID, element: page.element }, page.timing);
  cover.bind({ words: key => key });
  cover.track(video('youtube', { loading: true }));
  page.advance(STALL);
  const [again] = page.element.querySelector('.video-cover-problem').children[1].children;
  again.focus();
  again.listeners.click();
  assert.equal(page.document.activeElement, page.element);
  assert.equal(page.element.attributes.get('role'), 'status');
  assert.equal(page.element.attributes.get('aria-label'), 'editor.cover.loading');
  assert.equal(page.element.attributes.has('aria-hidden'), false);
  const iframe = Object.assign(page.document.createElement('iframe'), { focus() { page.document.activeElement = this; } });
  page.frame.append(iframe);
  cover.track(video('youtube', { player: { paused: false } }));
  assert.equal(cover.phase, 'gone');
  assert.equal(page.document.activeElement, iframe);
  // The player recovers by itself while focus is on "在 YouTube 打开": the play button takes it (no player frame yet).
  page = fakeCover();
  cover = createCover({ id: ID, element: page.element }, page.timing);
  cover.track(video('failed', { failure: 'failed' }));
  const [, open] = page.element.querySelector('.video-cover-problem').children[1].children;
  open.focus();
  cover.track(video('youtube', { player: { paused: true } }));
  assert.equal(page.document.activeElement, page.play);
});

test('while YouTube’s player script is still on its way the cover says it is connecting, and offers retry only on a real failure', () => {
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  let connecting = true;
  const retried = [];
  cover.bind({ words: key => key, connecting: () => connecting, retry: () => retried.push(true) });
  cover.track(video('youtube', { loading: true }));
  page.advance(STALL);
  assert.equal(cover.phase, 'waiting', 'not failed: the request is still out');
  let box = page.element.querySelector('.video-cover-problem');
  assert.equal(box.dataset.kind, 'connecting');
  assert.equal(box.attributes.get('role'), 'status');
  assert.equal(box.children[0].textContent, 'editor.cover.loading');
  assert.deepEqual(box.children[1].children.map(child => child.textContent), ['editor.cover.open'], 'no retry while connecting');
  // Asked again after another STALL: still connecting, the same message.
  page.advance(STALL);
  assert.equal(page.element.querySelector('.video-cover-problem'), box);
  // The script's own timeout fails the load: the editor's video fails, and now retry is offered, focus following.
  box.children[1].children[0].focus();
  cover.track(video('failed', { failure: 'failed' }));
  assert.equal(cover.phase, 'failed');
  box = page.element.querySelector('.video-cover-problem');
  assert.equal(box.dataset.kind, 'failed');
  const [again] = box.children[1].children;
  assert.equal(again.textContent, 'editor.cover.retry');
  assert.equal(page.document.activeElement, again, 'focus on the replaced message goes to the new first control');
  // The script arrived but no player came: after STALL that is a failure with retry.
  const late = fakeCover();
  const other = createCover({ id: ID, element: late.element }, late.timing);
  let still = true;
  other.bind({ words: key => key, connecting: () => still });
  other.track(video('youtube', { loading: true }));
  late.advance(STALL);
  assert.equal(late.element.querySelector('.video-cover-problem').dataset.kind, 'connecting');
  still = false;
  late.advance(STALL);
  assert.equal(other.phase, 'failed');
  assert.equal(late.element.querySelector('.video-cover-problem').dataset.kind, 'failed');
});

test('Enter on retry: the focused cover stays the same node while the editor empties the area and loads again', () => {
  const page = fakeCover();
  const cover = createCover({ id: ID, element: page.element }, page.timing);
  // The editor's own emptying of the video area (site/editor/app.js clearVideoFrame), run as it is.
  const app = editorAppSource();
  const body = /function clearVideoFrame\(\) \{\n([^]*?)\n\}/.exec(app)[1];
  const clearVideoFrame = new Function('$', 'cover', body).bind(null, id => (id === 'video-frame' ? page.frame : null), cover);
  const player = page.document.createElement('div');
  let during = null;
  // The editor's retry (loadVideo): closes the failed video, emptying the area, then puts a new player in front.
  cover.bind({ words: key => key, retry: () => {
    clearVideoFrame();
    cover.track(null);
    page.frame.children.unshift(player);
    player.parentNode = page.frame;
    cover.track(video('youtube', { loading: true }));
    during = page.document.activeElement;
  } });
  const old = page.document.createElement('iframe');
  page.frame.children.unshift(old);
  old.parentNode = page.frame;
  cover.track(video('failed', { failure: 'failed' }));
  const [again] = page.element.querySelector('.video-cover-problem').children[1].children;
  again.focus();
  again.listeners.click();
  assert.equal(during, page.element, 'focus was on the cover while the editor reloaded');
  assert.equal(page.document.activeElement, page.element);
  assert.equal(page.element.removed || 0, 0, 'the cover was never taken out');
  assert.equal(page.element.parentNode, page.frame);
  assert.equal(old.parentNode, null, 'the old player went');
  assert.deepEqual(page.frame.children, [player, page.element]);
  assert.equal(cover.phase, 'waiting');
  // Gone, the cover is no longer kept: the editor empties the area of it like anything else.
  cover.track(video('youtube', { player: { paused: false } }));
  assert.equal(cover.owns(page.element), false);
});

test('the editor empties the video area around the cover, and tells the cover whether YouTube is still connecting', () => {
  const app = editorAppSource();
  assert.equal((app.match(/clearVideoFrame\(\);/g) || []).length, 2, 'closeVideo and videoFailed');
  assert.match(app, /if \(!cover\.owns\(child\)\) child\.remove\(\)/);
  assert.match(app, /connecting: \(\) => youtubeAPILoading\(\)/);
  assert.match(read('site/editor/youtube.js'), /if \(!child\.classList\?\.contains\('video-cover'\)\) child\.remove\(\);\s*container\.prepend\(holder\);/);
});

/** A transition whose `ready` records what is attached to it. */
function heldTransition() {
  const caught = [];
  return { caught, skipped: 0, skipTransition() { this.skipped++; }, finished: Promise.resolve(), ready: { catch: fn => { caught.push(fn); } } };
}

test('an interrupted page transition is taken quietly; any other failure is still reported', () => {
  const transition = heldTransition();
  B.quietTransition(transition);
  const [taken] = transition.caught;
  assert.equal(typeof taken, 'function');
  // What browsers reject `ready` with when a transition is skipped, given up or timed out.
  for (const name of ['AbortError', 'InvalidStateError', 'TimeoutError']) assert.equal(taken(new DOMException('synthetic', name)), undefined, name);
  assert.throws(() => taken(new TypeError('synthetic')), TypeError);
  assert.throws(() => taken(new DOMException('synthetic', 'DataError')), { name: 'DataError' });
  for (const none of [null, undefined, {}]) assert.doesNotThrow(() => B.quietTransition(none));
});

test('the editor takes its arriving transition before the first frame, where the browser may already give it up', () => {
  // With a cover and without: the transition exists while the head script runs, before any `pagereveal`.
  for (const options of [{ note: goodNote(), intent: goodIntent() }, {}]) {
    const arriving = heldTransition();
    const page = syncPage({ ...options, arriving });
    assert.equal(arriving.caught.length, 1, 'taken as the script runs');
    assert.equal(arriving.skipped, 0, 'and left to the page reveal to keep or skip');
    assert.equal(typeof page.listeners.pagereveal, 'function');
  }
  // A browser without `document.activeViewTransition`, or no transition at all.
  assert.doesNotThrow(() => syncPage({ arriving: undefined }));
  // Every place that takes a transition's interruption goes through the one function.
  for (const file of ['site/editor/cover-sync.js', 'site/browse.js']) assert.doesNotMatch(read(file), /ready\??\.catch\(/, file);
});
