'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { editorSource: source, editorMessages } = require('./fixtures/editor-words');
const html = source('page.html');

// Run the page's handlers against the controls declared in its HTML. No player, network or timer.
function editor({ width = 1280, height = 720, rem = 16, hash = '', search = '', messages = editorMessages(), missingWords = 'throw', onScript = null } = {}) {
  const nodes = new Map();
  const document = new EventTarget();
  for (const tag of html.matchAll(/<[\w-]+\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const node = new EventTarget();
    const attributes = new Map([...tag[0].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    Object.assign(node, {
      id: tag[1], before(other) { other.nextElementSibling = this; }, dataset: {}, style: new Map(), hidden: /\shidden\b/.test(tag[0]),
      tabIndex: Number(attributes.get('tabindex') || 0),
      setAttribute: (k, v) => attributes.set(k, v), getAttribute: k => attributes.get(k),
      click: () => node.dispatchEvent(new Event('click')), focus: () => { document.activeElement = node; },
    });
    node.style.setProperty = node.style.set;
    node.style.removeProperty = node.style.delete;
    nodes.set(tag[1], node);
  }
  const get = id => nodes.get(id);
  document.getElementById = get;
  // Scripts the page adds (the Chinese words when its own are missing); a test answers through document.onScript.
  document.createElement = tag => ({ tag });
  document.onScript = onScript;
  document.head = { append(script) { if (document.onScript) document.onScript(script); } };
  document.documentElement = { clientWidth: width };
  const root = get('editor');
  root.dataset.mode = 'edit';
  const viewport = Object.assign(new EventTarget(), { innerHeight: height, scrollY: 0 });
  const compact = () => root.dataset.mode === 'edit' && width >= 48 * rem && viewport.innerHeight <= 54 * rem;
  const sideRail = () => compact() && width >= 72 * rem && viewport.innerHeight <= 46 * rem;
  const dock = { getBoundingClientRect: () => ({ left: 0, right: width, width, top: viewport.innerHeight - dock.offsetHeight, bottom: viewport.innerHeight }) };
  Object.defineProperty(dock, 'offsetHeight', { get: () => root.dataset.mode === 'watch' ? 125 : sideRail() ? 113 : 153 });
  const main = {}, pages = {};
  const tabList = { setAttribute() {}, get offsetHeight() { return sideRail() ? 112 : compact() ? 36 : 44; } };
  const summary = { get offsetHeight() { return compact() ? 28 : 36; } };
  document.querySelector = selector => ({ '.ed-dock': dock, main, '.tab-panels': pages, '.tab-list': tabList, '.issues-bar > summary': summary })[selector];
  const work = get('workarea');
  root.clientWidth = Math.min(width, 1920) - (width <= 640 ? 16 : 32);
  // Header + main inset + title line (18px × 1.7 plus padding/borders).
  const top = width <= 640 ? 134 : 45 + 8 + 18 * 1.7 + 14;
  work.previousElementSibling = { getClientRects: () => [1], getBoundingClientRect: () => ({ bottom: top }) };
  Object.defineProperty(get('timing-bar'), 'offsetHeight', {
    get: () => get('timing-bar').hidden ? 0 : get('video-timing').hidden ? 34 : root.dataset.mode === 'watch' ? 80 : 42,
  });

  const panel = get('video-panel');
  Object.defineProperty(panel, 'offsetHeight', {
    get() {
      const requested = parseFloat(panel.style.get('--video-w'));
      return Math.max(200, requested * 9 / 16) + 8 + get('timing-bar').offsetHeight + 6;
    },
  });

  const storage = new Map();
  const transport = { on() {}, videoOffset: 2, paused: true };
  const context = vm.createContext({
    lib: { cheer: require('../lib/cheer'), editor: require('../lib/editor'), video: require('../lib/video'), lyricsview: require('../lib/lyricsview'), handoff: require('../lib/handoff'), i18n: require('../lib/i18n'), messages: require('../lib/messages'), paths: require('../lib/paths') },
    document, window: viewport,
    Audio: class {}, createTransport: () => transport, location: { hash, search, pathname: '/editor/' },
    history: { replaceState(state, title, url) { const [, query = '', fragment = ''] = /^[^?#]*(\?[^#]*)?(#.*)?$/.exec(url); Object.assign(context.location, { search: query, hash: fragment }); } },
    URLSearchParams, DecompressionStream, confirm: () => true,
    matchMedia: () => ({ matches: false }),
    getComputedStyle(node) {
      if (node === document.documentElement) return { fontSize: rem + 'px' };
      if (node === get('status')) return { clipPath: node.clipPath ?? 'none' };
      if (node.computedStyle) return node.computedStyle;
      if (node === tabList) return { flexDirection: sideRail() ? 'column' : 'row' };
      if (node === root) return { rowGap: compact() ? '6px' : '12px' };
      if (node === work) return { columnGap: root.dataset.mode === 'watch' ? '16px' : '0px' };
      if (node === get('left-column')) return { rowGap: compact() ? '4px' : '10px' };
      if (node === panel) return { rowGap: '8px', paddingBottom: root.dataset.layout === 'page' ? '6px' : '0px' };
      if (node === get('video-frame')) return { minHeight: '200px', minWidth: '200px', maxWidth: root.dataset.mode === 'watch' ? '1152px' : '960px' };
      if (node === get('side-tabs')) return { borderTopWidth: '1px', borderBottomWidth: '1px' };
      if (node === get('issues-bar')) return { borderTopWidth: '1px' };
      if (node === pages) return { paddingTop: compact() ? '4px' : '14px', paddingBottom: compact() ? '4px' : '14px' };
      if (node === get('splitter')) return { width: '14px' };
      if (node === get('vsplitter')) return { height: '10px', marginTop: compact() ? '-4px' : '-6px', marginBottom: compact() ? '-4px' : '-6px' };
      if (node === main) return { paddingBottom: '10px' };
      return { width: '288px' };
    },
    requestAnimationFrame() {}, storage,
    // The Chinese words /i18n/editor.zh-Hans.js gives; a missing one stops the test.
    CB_MESSAGES: messages,
    console: { ...console, warn(message) { if (String(message).startsWith('[i18n]')) { if (missingWords === 'throw') throw new Error(message); return; } console.warn(message); } },
  });
  const run = code => vm.runInContext(code, context);
  run(source('videostart.js').replace(/^export /gm, ''));
  run('const debounce = fn => fn;');
  // No cover from the home page here: the real module, holding nothing.
  run(source('cover.js').replace(/^export /gm, ''));
  run(source('app.js').replace(/^import .*;$/gm, '').split('let startup = start()')[0]);
  run('wireModeSwitch(); wireTiming();');
  function video(mode) {
    get('video-panel').hidden = false;
    root.dataset.video = ['youtube', 'bilibili'].includes(mode) ? 'frame' : 'none';
    context.fixtureMode = mode;
    run('state.video = { mode: fixtureMode, link: { platform: fixtureMode }, songStart: -1 }; syncTiming();');
  }
  function key(id, value) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: value });
    get(id).dispatchEvent(event);
    return event;
  }
  return { get, run, video, key, root, document, transport, work, dock, storage, top };
}

test('a captured member drag previews, auto-scrolls, cancels or commits once; grip arrows reuse the order', () => {
  const { run, get } = editor();
  const list = get('members'), view = run('window');
  // EventTarget supplies the page's real handlers; the fixture supplies layout and pointer capture.
  const panel = { scrollTop: 0, scrollHeight: 240, clientHeight: 144, computedStyle: { overflowY: 'auto' },
    getBoundingClientRect: () => ({ top: 100, bottom: 244 }) };
  const grip = new EventTarget();
  let captured = null, nextFrame;
  const row = i => {
    const style = new Map();
    return { dataset: { member: 'm' + (i + 1) }, style: { setProperty: (k,v) => style.set(k,v), removeProperty: k => style.delete(k) },
      get shift() { return style.get('--member-shift'); },
      getBoundingClientRect: () => ({ top: 100 + 48 * i - panel.scrollTop, bottom: 148 + 48 * i - panel.scrollTop }) };
  };
  list.children = Array.from({ length: 5 }, (_, i) => row(i));
  list.getBoundingClientRect = () => ({ top: 100 - panel.scrollTop });
  list.closest = selector => selector === '.tab-panels' ? panel : grip;
  Object.assign(grip, {
    closest: () => list.children[0], setPointerCapture: id => { captured = id; },
    releasePointerCapture: () => { captured = null; }, hasPointerCapture: id => id === captured,
  });
  Object.assign(view, { AbortController, nextFrame: callback => { nextFrame = callback; return 1; } });
  run(`
    const AbortController = window.AbortController;
    requestAnimationFrame = window.nextFrame;
    const cancelAnimationFrame = () => {};
    const roster = E.newChart({ title: 'Fixture', duration: 120 }, '');
    roster.members = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((name, i) => ({ id: 'm' + (i + 1), name, color: '#123456' }));
    state.ed = new E.CheerEditor(roster);
    let renders = 0, announcement;
    changed = () => { renders++; };
    status = message => { announcement = message; };
    memberControl = () => ({ focus() {} });
    wireMemberOrder();
  `);
  const pointer = (type, y, id = 1) => (type === 'pointerdown' ? list : grip).dispatchEvent(
    Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId: id, clientY: y }));
  pointer('pointerdown', 124);
  pointer('pointermove', 128);
  assert.equal(list.children[0].dataset.lifted, undefined);
  pointer('pointermove', 180);
  assert.equal(list.children[0].shift, '56px');
  assert.equal(list.children[1].shift, '-48px');
  pointer('pointercancel', 180, 2);
  assert.equal(captured, 1);
  pointer('pointercancel', 180);
  assert.equal(captured, null);
  assert.ok(list.children.every(item => item.shift === undefined));
  assert.equal(run('state.ed.canUndo'), false);

  pointer('pointerdown', 124);
  pointer('pointermove', 235);
  for (let now = 1000; now <= 1080; now += 16) nextFrame(now);
  assert.ok(panel.scrollTop > 0, 'holding still near the edge keeps scrolling');
  assert.equal(run('state.ed.canUndo'), false);
  pointer('pointerup', 235);
  assert.equal(captured, null);
  assert.equal(run('renders'), 1);
  assert.equal(run('announcement'), 'Alpha，第 4 位，共 5 位。');
  assert.equal(run('state.ed.chart.members[3].id'), 'm1');
  list.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowUp' }));
  assert.equal(run('announcement'), 'Alpha，第 3 位，共 5 位。');
  assert.equal(run('state.ed.undo() && state.ed.chart.members[3].id'), 'm1');
  assert.equal(run('state.ed.undo() && state.ed.chart.members[0].id'), 'm1');
  assert.equal(run('state.ed.canUndo'), false);
});

function recordingKeys(width, keyWidths = Array(12).fill(96)) {
  const fixture = editor();
  const box = fixture.get('member-sticks');
  box.scrollLeft = 0;
  let nextLeft = 0;
  const members = keyWidths.map(keyWidth => {
    const classes = new Set();
    const left = nextLeft;
    nextLeft += keyWidth + 8;
    return {
      classes,
      classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
      getBoundingClientRect: () => ({ left: left - box.scrollLeft, right: left + keyWidth - box.scrollLeft }),
    };
  });
  box.scrollBy = ({ left }) => { box.scrollLeft = Math.max(0, Math.min(nextLeft - 8 - width, box.scrollLeft + left)); };
  box.querySelectorAll = () => members;
  box.getBoundingClientRect = () => ({ left: 0, right: width });
  const shown = () => {
    fixture.run("syncStickEdge($('member-sticks'))");
    return members.flatMap((key, i) => key.classes.has('clipped') ? [] : [i + 1]);
  };
  return { ...fixture, box, shown };
}

// Dispatch the page's real recording handlers with independent pointer IDs and a controlled clock.
// EventTarget has no native hit testing or capture. Record the requested capture on each button.
function gestureEditor(phone = true) {
  const { run, root, document, transport, get } = editor();
  if (phone) root.dataset.phone = 'tall';
  const buttons = new Map();
  get('status').classList = { remove() {}, toggle() {} };
  let time = 0;
  Object.assign(transport, { ready: true, paused: false, position: () => time });
  run(`
    const CSS = { escape: value => value }, formatTime = String, typingTarget = () => false;
    const clearTimeout = () => {}, setTimeout = () => 1;
    let stickRenders = 0;
    renderSticks = () => { stickRenders++; };
    renderMembers = markCurrentStick;
    changed = renderHeldTags = () => {};
    state.ed = new E.CheerEditor(E.newChart({ title: 'Fixture', duration: 100 }, ''), { compensation: 0.25 });
    state.ed.addMember('Alpha', '#ABCDEF');
    state.ed.addMember('Beta', '#FEDCBA');
    state.ed.addMember('Gamma', '#ABC123');
    state.ed.edit(chart => { chart.offset = 1; });
    state.member = state.ed.currentMember;
  `);
  for (const stick of run('stickKeys()')) {
    const classes = new Set();
    const button = Object.assign(new EventTarget(), {
      dataset: { stick: stick.id },
      classList: {
        add: name => classes.add(name), remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name), toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
      },
      captures: [], setPointerCapture(id) { this.captures.push(id); },
      getBoundingClientRect: () => ({ left: 0, right: 80, top: 0, bottom: 48 }),
    });
    buttons.set(stick.id, button);
    run('wireStickPointer')(button, stick);
  }
  document.querySelector = selector => buttons.get(selector.match(/data-stick="([^"]+)"/)?.[1]);
  document.querySelectorAll = selector => {
    if (selector === '.stick.down') return [...buttons.values()].filter(b => b.classList.contains('down'));
    if (selector === '.stick[data-stick^="member:"]') return [...buttons.values()].filter(b => b.dataset.stick.startsWith('member:'));
    return [];
  };
  const pointer = (stick, type, id, at, x = 40) => {
    time = at;
    buttons.get(stick).dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      pointerId: id, button: 0, isPrimary: id === 1, clientX: x, clientY: 24,
    }));
  };
  const key = (type, code, at) => {
    time = at;
    run('window').dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, key: code }));
  };
  return { run, root, get, buttons, pointer, key, transport, ed: run('state.ed') };
}

test('the replay plan rolls back both member selections only for the finger that owns them', () => {
  const { resumeSticks } = require('../lib/lyricsview');
  const initial = { member: null, currentMember: 'm2', id: null };
  const a = { member: 'm1', currentMember: 'm1', id: Symbol() };
  const c = { member: 'm3', currentMember: 'm3', id: Symbol() };
  const fingerA = { previousSelection: initial, selectionId: a.id };
  const fingerC = { previousSelection: a, selectionId: c.id };
  const mix = { stick: { key: 'mix' }, start: 2 };
  const pending = { pendingPlace: true };
  assert.deepEqual(resumeSticks([mix, pending], fingerA, a), {
    recordings: [mix], selection: initial, successor: undefined,
  });
  assert.deepEqual(resumeSticks([mix, fingerC], fingerA, c), {
    recordings: [mix, fingerC], selection: c, successor: fingerC,
  });
  assert.deepEqual(resumeSticks([fingerA], mix, a), {
    recordings: [fingerA], selection: a, successor: undefined,
  });
});

test('cancelling one of three fingers preserves the other events and ignores stale capture loss', () => {
  const a = 'member:m1', b = 'member:m2';
  function record(cancelB) {
    const { pointer, buttons, ed, run } = gestureEditor();
    if (cancelB) pointer(b, 'pointerdown', 1, 1);
    pointer(a, 'pointerdown', 2, 2);
    pointer('mix', 'pointerdown', 3, 3);
    if (cancelB) {
      pointer(a, 'pointerdown', 4, 4);
      pointer(a, 'pointerup', 4, 4);
      assert.deepEqual(buttons.get(a).captures, [2]);
      assert.deepEqual(buttons.get('mix').captures, [3]);
      pointer(b, 'pointercancel', 1, 4);
      pointer(b, 'lostpointercapture', 1, 4);
      assert.equal(ed.recordings.size, 2);
      assert.equal(ed.chart.events.length, 0);
      assert.equal(ed.currentMember, 'm1');
      assert.equal(run('state.member'), 'm1');
    }
    pointer(a, 'pointerup', 2, 6);
    pointer('mix', 'pointerup', 3, 7);
    return ed.chart.events;
  }
  const events = record(true);
  assert.deepEqual(events, record(false));
  assert.deepEqual(events, [
    { kind: 'part', members: ['m1'], start: 2.75, end: 6.75 },
    { kind: 'mix', members: ['m1'], start: 3.75, end: 7.75 },
  ]);
});

test('sliding off the current member preserves the P hold and the member used at MIX release', () => {
  const { pointer, key, buttons, ed, run } = gestureEditor();
  key('keydown', 'KeyP', 1);
  pointer('member:m2', 'pointerdown', 1, 2);
  pointer('mix', 'pointerdown', 2, 3);
  const beta = buttons.get('member:m2');
  pointer('member:m2', 'pointermove', 1, 4, 104);
  assert.ok(beta.classList.contains('cancelling'));
  pointer('member:m2', 'pointermove', 1, 4, 79);
  assert.ok(!beta.classList.contains('cancelling'));
  pointer('member:m2', 'pointermove', 1, 4, -25);
  pointer('member:m2', 'pointerup', 1, 5, -2);
  assert.ok(!beta.classList.contains('down') && !beta.classList.contains('cancelling'));
  assert.equal(ed.currentMember, 'm1');
  assert.equal(run('state.member'), 'm1');
  assert.equal(run("state.held.get('member:m1').code"), 'KeyP');
  key('keyup', 'KeyP', 6);
  pointer('mix', 'pointerup', 2, 7);
  assert.deepEqual(ed.chart.events, [
    { kind: 'part', members: ['m1'], start: 1.75, end: 6.75 },
    { kind: 'mix', members: ['m1'], start: 3.75, end: 7.75 },
  ]);
  ed.undo();
  ed.undo();
  assert.equal(ed.chart.events.length, 0);
  assert.equal(ed.chart.members.length, 3);
});

test('B → MIX → A: cancelling A restores B for the dot, draft, P and MIX', () => {
  const { pointer, ed, buttons, run } = gestureEditor();
  pointer('member:m2', 'pointerdown', 1, 1);
  pointer('mix', 'pointerdown', 2, 2);
  pointer('member:m1', 'pointerdown', 3, 3);
  pointer('member:m1', 'pointermove', 3, 4, -25);
  pointer('member:m1', 'pointerup', 3, 4, -25);
  assert.equal(ed.currentMember, 'm2');
  assert.equal(run('state.member'), 'm2');
  assert.equal(run('currentStick().id'), 'member:m2');
  assert.equal(run('storage.get(DRAFT_KEY).member'), 'm2');
  assert.equal(buttons.get('member:m2').dataset.current, 'true');
  assert.equal(buttons.get('member:m1').dataset.current, undefined);
  pointer('member:m2', 'pointerup', 1, 5);
  pointer('mix', 'pointerup', 2, 6);
  assert.deepEqual(ed.chart.events, [
    { kind: 'part', members: ['m2'], start: 1.75, end: 5.75 },
    { kind: 'mix', members: ['m2'], start: 2.75, end: 6.75 },
  ]);
});

test('a later C selection survives cancelling A, and cancelling both skips A altogether', () => {
  const { pointer, ed, run } = gestureEditor();
  run("state.ed.selectMember('m2'); state.member = null"); // A draft can have no dot while MIX still has a member.
  pointer('member:m1', 'pointerdown', 1, 1);
  pointer('member:m3', 'pointerdown', 2, 2);
  pointer('member:m1', 'pointercancel', 1, 3);
  assert.equal(ed.currentMember, 'm3');
  assert.equal(run('state.member'), 'm3');
  pointer('member:m3', 'pointercancel', 2, 4);
  assert.equal(ed.currentMember, 'm2');
  assert.equal(run('state.member'), null);
});

test('a member chosen again using the bracket keys survives cancelling the original press', () => {
  const { pointer, key, ed, run } = gestureEditor();
  pointer('member:m2', 'pointerdown', 1, 1);
  key('keydown', 'BracketRight', 2);
  key('keydown', 'BracketLeft', 3);
  pointer('member:m2', 'pointercancel', 1, 4);
  assert.equal(ed.currentMember, 'm2');
  assert.equal(run('state.member'), 'm2');
});

test('paused phone placements wait for lift and survive another finger cancelling a running span', () => {
  const { pointer, transport, ed, buttons, key, run, get } = gestureEditor();
  pointer('mix', 'pointerdown', 1, 1);
  transport.paused = true;
  pointer('call', 'pointerdown', 2, 2);
  assert.ok(buttons.get('call').classList.contains('down'));
  assert.equal(ed.chart.events.length, 0);
  pointer('mix', 'lostpointercapture', 1, 3);
  assert.equal(ed.recordings.size, 0);
  assert.equal(run('stickRenders'), 0);
  transport.paused = false;
  pointer('call', 'pointerup', 2, 3, 104);
  assert.equal(ed.chart.events[0].start, 3); // Down at 2, plus chart offset, even though the clock started.
  transport.paused = true;
  for (const [type, x] of [['pointerup', -25], ['pointercancel', 0], ['lostpointercapture', 0]]) {
    pointer('note', 'pointerdown', 3, 4);
    pointer('note', type, 3, 5, x);
    pointer('note', 'lostpointercapture', 3, 5);
    assert.ok(!buttons.get('note').classList.contains('down'));
  }
  assert.equal(get('status').textContent, '已取消这一下');
  assert.equal(get('phone-toast').hidden, true);
  assert.equal(run('stickRenders'), 3);
  pointer('note', 'pointerdown', 3, 6);
  key('keydown', 'Escape', 6);
  pointer('note', 'pointerup', 3, 7);
  assert.equal(ed.chart.events.length, 1);
});

test('a captured finger keeps its move and release rules across the phone breakpoint', () => {
  const { pointer, root, buttons, ed } = gestureEditor();
  pointer('call', 'pointerdown', 2, 1);
  pointer('note', 'pointerdown', 3, 2);
  delete root.dataset.phone;
  pointer('call', 'pointermove', 2, 3, -26);
  assert.ok(buttons.get('call').classList.contains('cancelling'));
  pointer('call', 'pointerup', 2, 3, -2);
  pointer('note', 'pointerup', 3, 4);
  assert.deepEqual(ed.chart.events, [{ kind: 'note', start: 2.75, end: 4.75 }]);
});

test('rotation drops holds but keeps the live workbench until leaving phone making', () => {
  const { pointer, root, run, ed, get } = gestureEditor();
  root.dataset.phSeg = 'sticks';
  pointer('mix', 'pointerdown', 1, 1);
  run('syncPhoneMaking()');
  assert.equal(ed.recordings.size, 1);
  root.dataset.phone = 'wide';
  let restores = 0;
  run('phoneHomes').set({}, { replaceWith() { restores++; } });
  run('syncPhoneMaking({ layoutChanged: true })');
  assert.equal(restores, 0);
  assert.equal(root.dataset.phSeg, 'sticks');
  assert.equal(ed.recordings.size, 0);
  pointer('mix', 'lostpointercapture', 1, 2);
  assert.equal(ed.chart.events.length, 0);
  get('ph-seg').children = ['sticks', 'mix', 'selected', 'members'].map(name => {
    const tab = get('ph-tab-' + name);
    tab.dataset.seg = name;
    return tab;
  });
  get('panel-mix').parentElement = { scrollTop: 10 };
  run("phoneSeg('mix')");
  assert.equal(get('ph-tab-mix').getAttribute('aria-selected'), 'true');
  root.dataset.phone = 'tall';
  run('syncPhoneMaking({ layoutChanged: true })');
  assert.equal(root.dataset.phSeg, 'mix');
  delete root.dataset.phone;
  run('syncPhoneMaking({ layoutChanged: true }); syncPhoneMaking()');
  assert.equal(restores, 1);
  assert.equal(root.dataset.phSeg, undefined);
});

test('desktop sticks still place on primary down and finish a recording on capture loss', () => {
  const { pointer, transport, ed } = gestureEditor(false);
  transport.paused = true;
  pointer('call', 'pointerdown', 2, 1);
  assert.equal(ed.chart.events.length, 0);
  pointer('call', 'pointerdown', 1, 2);
  assert.equal(ed.chart.events.length, 1);
  transport.paused = false;
  pointer('mix', 'pointerdown', 1, 3);
  pointer('mix', 'pointermove', 1, 4, -100);
  pointer('mix', 'lostpointercapture', 1, 5);
  assert.equal(ed.chart.events.length, 2);
});
test('ordered packing accounts for gaps, exact fits and individually oversized keys', () => {
  const { run } = editor();
  const fit = run('sticksFitRows');
  assert.equal(fit([], 8, 0, 2), true);
  assert.equal(fit([101, 137, 110], 8, 364, 1), true);
  assert.equal(fit([101, 137, 110], 8, 363, 1), false);
  assert.equal(fit([101, 137, 110], 8, 246, 2), true);
  assert.equal(fit([101, 137, 110], 8, 245, 2), false);
  assert.equal(fit([246], 8, 245, 2), false);
  const widths = Array.from({ length: 12 }, (_, i) => [101, 137, 110][i % 3]);
  assert.equal(fit(widths, 8, 967, 1), false);
  assert.equal(fit(widths, 8, 967, 2), true);
  assert.equal(fit(widths, 8, 479, 2), false);
});

test('two even rows need the widest key to fit each of ceil(n / 2) columns', () => {
  const columns = editor().run('sticksGridColumns');
  const widths = Array.from({ length: 12 }, (_, i) => [101, 137, 110][i % 3]);
  assert.equal(columns(widths, 8, 862), 6);
  assert.equal(columns(widths, 8, 861), null);
  assert.equal(columns(widths.slice(0, 11), 8, 862), 6);
  assert.equal(columns([120, 120], 8, 400), null);
});

test('whole-key page capacity uses the visible port, gaps and rem-clamped widest key', () => {
  const capacity = editor().run('sticksPerPage');
  assert.equal(capacity([], 8, 400, 16), 0);
  assert.equal(capacity([101, 137, 110, 101], 8, 427, 16), 3);
  assert.equal(capacity([101, 137, 110, 101], 8, 426, 16), 2);
  assert.equal(capacity([200, 90], 8, 328, 16), 2);
  assert.equal(capacity([30, 60, 70], 8, 183, 16), 1);
  assert.equal(capacity([160, 90], 8, 75, 16), 1);
});

test('layout recovers arrow space and measures natural widths again after wrapping or paging', () => {
  const { get, run } = editor();
  const box = get('member-sticks'), prev = get('sticks-prev'), next = get('sticks-next');
  let available = 967;
  const gap = 8, arrowSpace = 72;
  box.computedStyle = { columnGap: gap + 'px' };
  box.getBoundingClientRect = () => ({ width: available - (prev.hidden ? 0 : arrowSpace) });
  box.scrollLeft = 0;
  box.scrollTo = ({ left }) => { box.scrollLeft = left; };
  const widths = [101, 137, 110];
  box.children = Array.from({ length: 12 }, (_, i) => ({
    get computedStyle() {
      assert.equal(box.dataset.layout, undefined);
      return { width: widths[i % 3] + 'px' };
    },
    style: new Map(),
  }));
  for (const key of box.children) key.style.setProperty = key.style.set;
  const layout = run('layoutMemberSticks');
  const sync = () => layout(box, prev, next, prev.hidden ? 0 : arrowSpace);
  sync();
  assert.equal(box.dataset.layout, 'grid');
  assert.equal(prev.hidden && next.hidden, true);
  assert.equal(box.style.get('--stick-columns'), '6');
  available = 479;
  sync();
  assert.equal(box.dataset.layout, 'pages');
  assert.equal(box.dataset.pageSize, '2');
  assert.equal(box.style.get('--stick-width'), 'calc((100% - 8px) / 2)');
  assert.equal(prev.hidden || next.hidden, false);
  sync();
  assert.equal(box.dataset.pageSize, '2');
  available = 755; // Fits in two lines only with the arrows folded, too narrow for six even columns.
  sync();
  assert.equal(box.dataset.layout, 'wrap');
  assert.equal(box.children[1].style.get('--stick-natural'), '137px');
  box.children.push(box.children[0]);
  sync();
  assert.equal(box.dataset.layout, 'pages');
  box.children.length = 4;
  sync();
  assert.equal(box.dataset.layout, undefined);
  assert.equal(prev.hidden && next.hidden, true);
});

test('equal-width pages align at both ends and Tab reveals the page containing the key', () => {
  const { box, run } = recordingKeys(400, Array(11).fill(94));
  // Four 94px keys and three 8px gaps fill the port, with three new keys on the final page.
  box.dataset.layout = 'pages';
  box.dataset.pageSize = '4';
  box.clientWidth = 400;
  box.scrollWidth = 1114;
  box.computedStyle = { columnGap: '8px' };
  box.children = box.querySelectorAll('.stick');
  box.getBoundingClientRect = () => ({ left: 0, right: 400, width: 400 });
  box.scrollTo = ({ left }) => box.scrollBy({ left: left - box.scrollLeft });
  const page = run('pageSticks'), focus = run('syncStickEdge');
  page(box, true);
  assert.equal(box.scrollLeft, 408);
  page(box, true);
  assert.equal(box.scrollLeft, 714);
  page(box, false);
  assert.equal(box.scrollLeft, 408);
  page(box, false);
  assert.equal(box.scrollLeft, 0);
  box.scrollLeft = 310; // The browser has partly scrolled the port before focusin.
  focus(box, box.children[5]);
  assert.equal(box.scrollLeft, 408);
  focus(box, box.children[10]);
  assert.equal(box.scrollLeft, 714);
  focus(box, box.children[8]);
  assert.equal(box.scrollLeft, 714);
});

test('MIX on a blank draft shows the timed toast only when the toolbar is clipped or on a phone', () => {
  for (const [clipPath, phone, expected] of [['inset(50%)', false, true], ['none', false, false], ['none', true, true]]) {
    const { get, run, root } = editor();
    if (phone) root.dataset.phone = 'tall';
    get('status').clipPath = clipPath;
    get('status').classList = { remove() {}, toggle() {} };
    const toast = get('phone-toast');
    run(`let expire, wait;
      const clearTimeout = () => {}, setTimeout = (f, ms) => { expire = f; wait = ms; return 1; };
      state.ed = { chart: { members: [] } };
      press({id:'mix'})`);
    assert.equal(get('status').textContent, '先填写歌曲时长或选择本地音频，再打点。');
    assert.equal(toast.hidden, !expected);
    if (expected) {
      assert.equal(toast.textContent, get('status').textContent);
      assert.equal(toast.getAttribute('aria-hidden'), 'true');
      assert.equal(run('wait === BRIEF_SHOWN'), true);
      run('expire()');
      assert.equal(toast.hidden, true);
    }
    run("status('已完成。', true, { kind: 'done' }); status('稍后处理。', true, { brief: true });");
    assert.equal(toast.hidden, true);
    run("status('已完成，注意核对。', true)");
    assert.equal(toast.hidden, !expected);
  }
});

test('desktop selection keeps the tag and keyboard focus, with pre-roll only when paused and free', () => {
  const { run, get, document, transport, root } = editor();
  const tags = [get('undo'), get('redo')];
  tags.forEach((tag, i) => { tag.dataset.event = String(i); });
  get('timeline').querySelectorAll = () => tags;
  run(`state.ed = { chart: { events: [{ start: 1.5 }, { start: 8 }], offset: 1 } };
    let seeks = [], selectedPanel;
    seek = time => seeks.push(time);
    renderSelected = () => { selectedPanel = state.selected; };
    showTab('members');`);
  const select = run('select');
  tags[1].focus();
  select(1);
  select(1);
  assert.equal(run('state.selected'), 1);
  assert.equal(run('seeks.join()'), '6,6');
  assert.equal(get('panel-selected').hidden, false);
  assert.equal(document.activeElement, tags[1]);
  assert.equal(tags[1].getAttribute('aria-pressed'), 'true');
  select(0);
  assert.equal(run('seeks.at(-1)'), 0);
  run("showTab('members'); seeks = [];");
  transport.paused = false;
  select(1);
  assert.equal(run('selectedPanel'), 1);
  assert.equal(tags[0].getAttribute('aria-pressed'), 'false');
  assert.equal(tags[1].getAttribute('aria-pressed'), 'true');
  assert.equal(get('panel-members').hidden, false);
  assert.equal(run('seeks.length'), 0);
  transport.paused = true;
  run("state.held.set('mix', {})");
  select(0);
  assert.equal(run('seeks.length'), 0);
  assert.equal(get('panel-members').hidden, false);
  // Phone making still toggles selection and keeps its segment during a hold.
  root.dataset.phone = 'tall';
  root.dataset.phSeg = 'sticks';
  select(0);
  assert.equal(run('state.selected'), null);
  select(0);
  assert.equal(root.dataset.phSeg, 'sticks');
  assert.equal(run('seeks.length'), 0);
  // Watching uses the event start itself and leaves the selection alone.
  delete root.dataset.phone;
  root.dataset.mode = 'watch';
  select(1);
  assert.equal(run('seeks.join()'), '7');
  assert.equal(run('state.selected'), 0);
});

test('key edges, focus and pages use complete rectangles including an exact-fit seventh badge', () => {
  const { run, shown, box } = recordingKeys(720);
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6, 7]);
  run("pageSticks($('member-sticks'), true)");
  assert.deepEqual(shown(), [6, 7, 8, 9, 10, 11, 12]);
  run("pageSticks($('member-sticks'), false)");
  assert.equal(box.scrollLeft, 0);
  const partial = recordingKeys(704);
  assert.deepEqual(partial.shown(), [1, 2, 3, 4, 5, 6]);
  partial.run("syncStickEdge($('member-sticks'), $('member-sticks').querySelectorAll('.stick')[6])");
  assert.deepEqual(partial.shown(), [7, 8, 9, 10, 11, 12]);
  partial.box.scrollLeft = 25;
  assert.deepEqual(partial.shown(), [2, 3, 4, 5, 6, 7]);
});

test('paging and keyboard focus reveal full keys with a mix of short and long member names', () => {
  const { run, shown } = recordingKeys(304, [88, 132, 160, 104, 150, 88]);
  assert.deepEqual(shown(), [1, 2]);
  run("pageSticks($('member-sticks'), true)");
  assert.deepEqual(shown(), [3, 4]);
  run("pageSticks($('member-sticks'), true)");
  assert.deepEqual(shown(), [5, 6]);
  run("pageSticks($('member-sticks'), false)");
  assert.deepEqual(shown(), [3, 4]);
  run("syncStickEdge($('member-sticks'), $('member-sticks').querySelectorAll('.stick')[1])");
  assert.deepEqual(shown(), [2, 3]);
});

test('mode selection updates both radios, focus and the sole Tab stop without passing arrows to seek', () => {
  const { get, video, key, root, document } = editor();
  video('youtube');
  assert.equal(get('mode-switch').getAttribute('role'), 'radiogroup');
  assert.equal(get('mode-edit').getAttribute('aria-checked'), 'true');
  for (const [from, arrow, to] of [['edit', 'ArrowRight', 'watch'], ['watch', 'ArrowLeft', 'edit']]) {
    const event = key('mode-' + from, arrow);
    assert.ok(event.defaultPrevented && event.cancelBubble);
    assert.equal(root.dataset.mode, to);
    assert.equal(document.activeElement, get('mode-' + to));
    assert.equal(document.activeElement.getAttribute('aria-checked'), 'true');
    assert.equal(document.activeElement.tabIndex, 0);
    assert.equal(get('mode-' + from).getAttribute('aria-checked'), 'false');
    assert.equal(get('mode-' + from).tabIndex, -1);
  }
  assert.equal(key('mode-edit', 'Tab').defaultPrevented, false);
  get('mode-watch').click();
  assert.equal(root.dataset.mode, 'watch');
});

test('timing disclosure tracks the signed start and mode preference, Escape folds and restores focus', () => {
  const { get, run, video, key, document, transport } = editor();
  video('youtube');
  const toggle = get('timing-toggle'), bar = get(toggle.getAttribute('aria-controls'));
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(get('timing-caption').textContent, '收起');
  get('mode-watch').click();
  assert.equal(toggle.nextElementSibling, get('more-button'));
  assert.equal(get('timing-bar').hidden, true);
  assert.equal(bar.hidden, true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(get('timing-caption').textContent, '对时 0:02.0');
  assert.equal(toggle.getAttribute('aria-label'), '对时，起点 0:02.0，已收起');
  transport.videoOffset = -0.1;
  run('syncTiming()');
  assert.equal(toggle.getAttribute('aria-label'), '对时，起点 −0:00.1，已收起');
  // Space and Enter activate the native disclosure button.
  assert.match(html, /<button type="button" id="timing-toggle"/);
  toggle.click();
  assert.equal(bar.hidden, false);
  assert.equal(toggle.getAttribute('aria-label'), '对时，起点 −0:00.1，已展开');
  get('mode-edit').click();
  get('mode-watch').click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  const event = key('timing-bar', 'Escape');
  assert.ok(event.defaultPrevented && event.cancelBubble);
  assert.equal(bar.hidden, true);
  assert.equal(document.activeElement, toggle);
  video('bilibili');
  assert.equal(bar.hidden, false);
  assert.equal(get('timing-caption').textContent, '对时 −0:01.0');
  toggle.click();
  run('syncTiming()');
  assert.equal(bar.hidden, true);
  video('external');
  assert.equal(toggle.hidden, true);
  assert.equal(bar.hidden, false);
});

const viewports = [[600, 900], [1280, 720], [1512, 827], [1920, 970], [2560, 1330], [3840, 2050]];

test('six viewports reserve chrome, readable lyrics and panel space in both modes and timing states', () => {
  for (const [width, height] of viewports) {
    const { get, run, video, root, work, dock, top } = editor({ width, height });
    video('youtube');
    for (const mode of ['edit', 'watch']) {
      get('mode-' + mode).click();
      const sizes = [];
      for (const open of [false, true, false]) {
        if (get('video-timing').hidden === open) get('timing-toggle').click();
        run('sizeVideo()');
        const bench = root.dataset.layout === 'bench', watch = mode === 'watch';
        assert.equal(bench, width !== 600);
        const w = parseFloat(get('video-panel').style.get('--video-w')), h = w * 9 / 16;
        const lyrics = bench ? root.clientWidth - parseFloat(work.style.get('--left-w')) - (watch ? 16 : 14) : root.clientWidth;
        assert.ok(w >= 356 && w <= (watch ? 1152 : 960) && h >= 200);
        assert.ok(lyrics >= 384);
        const compactEdit = !watch && bench && height <= 864;
        const chrome = top + (compactEdit ? 12 : 24) + dock.offsetHeight + 10 + (get('timing-bar').hidden ? 0 : 8 + get('timing-bar').offsetHeight);
        const alongside = compactEdit && width >= 1152 && height <= 736;
        const content = height - chrome - h - (alongside ? 10 + 2 + 8 : compactEdit ? 10 + 36 + 28 + 3 + 8 : 18 + 44 + 36 + 3 + 28);
        if (bench && !watch) {
          assert.ok(content >= 208 - .01);
        } else if (bench) assert.ok(chrome + h <= height + .01);
        else if (watch) {
          const lines = parseFloat(root.style.get('--watch-lyrics-h'));
          assert.ok(lines >= 96);
          assert.ok(chrome + h + 6 + 12 + lines <= height + 0.01);
        }
        sizes.push(w);
        if (process.env.CHEERBOOK_LAYOUT_TABLE && sizes.length <= 2)
          console.log([width, height, mode, open, Math.round(w), Math.round(h), Math.round(lyrics), !watch && bench ? Math.round(content) : ''].join(' '));
      }
      assert.equal(sizes[0], sizes[2]);
      if (mode === 'watch' && (width === 1280 || width === 1512)) {
        assert.ok(sizes[0] > sizes[1], 'the folded toolbar gives its space back to the video');
        assert.equal(get('timing-bar').offsetHeight, 0);
      }
      if (mode === 'watch' && width === 1920) assert.equal(Math.round(sizes[1]), 1112);
    }
  }
});

test('paging follows label widths even when twelve shorter names would fit the same dock', () => {
  const { run } = editor();
  for (const [width] of viewports) {
    const row = Math.min(1920, width) - (width <= 640 ? 16 + 22 : 32 + 26);
    const compact = row <= 720;
    const kinds = 3 * 84 + 2 * 8;
    const viewport = compact ? row : row - kinds - 116 - 2 * 16;
    for (const names of [Array(12).fill(88), Array.from({ length: 12 }, (_, i) => 128 + i % 3 * 16)]) {
      const members = names.reduce((sum, key) => sum + key, 11 * 8);
      const content = compact ? members + kinds + 116 + 3 * 8 : members;
      const expectPages = width < 1920 || names[0] > 88;
      for (const arrows of [0, 2 * (28 + 8)]) {
        assert.equal(run(`needsStickPages(${viewport - arrows}, ${Math.max(content, viewport - arrows)}, ${arrows})`), expectPages);
      }
    }
  }
});

test('sharing distinguishes a local video, a changed start, a full list and an av link', () => {
  const { get, run, transport } = editor();
  run(source('dom.js').match(/export function formatTime\(seconds\) \{[\s\S]*?\n\}/)[0].replace('export ', ''));
  run(`state.ed = {chart:{videos:[]}};
    state.video = {mode:'youtube', link:VD.parseVideoLink('https://youtu.be/abcdefghijk')};
    renderFileVideoRow();`);
  const prompt = get('share-video-prompt'), attach = get('share-video-attach');
  assert.equal(prompt.hidden, false);
  assert.equal(get('share-video-detail').textContent, 'YouTube · 歌曲起点在视频 0:02.0');
  run("state.skippedShareVideos.add($('share-video-prompt').dataset.key); renderFileVideoRow()");
  assert.equal(prompt.hidden, true);
  assert.equal(get('video-local-hint').hidden, false);
  transport.videoOffset = -2;
  run('renderFileVideoRow()');
  assert.equal(prompt.hidden, false);
  assert.equal(get('share-video-detail').textContent, 'YouTube · 视频从歌曲 0:02.0 开始');
  run("chart().videos = ['12345678901','12345678902','12345678903','12345678904'].map(id => ({platform:'youtube',id,start:0})); renderFileVideoRow()");
  assert.equal(attach.hidden, true);
  assert.match(get('share-video-question').textContent, /4 个视频/);
  run("chart().videos[0] = VD.fileEntry(state.video.link, 0); renderFileVideoRow()");
  assert.equal(attach.hidden, false);
  assert.equal(attach.textContent, '更新附带起点');
  run("chart().videos[0].start = -2; renderFileVideoRow()");
  assert.equal(prompt.hidden, true);
  assert.equal(get('video-local-hint').hidden, true);
  run("state.video = {mode:'bilibili',link:VD.parseVideoLink('https://www.bilibili.com/video/av1234/')}; renderFileVideoRow()");
  assert.equal(attach.hidden, true);
  assert.match(get('share-video-question').textContent, /BV 号/);
  run("state.video = null; renderFileVideoRow()");
  assert.equal(prompt.hidden, true);
});

test('narrow player exception, larger text, short windows and bench hysteresis', () => {
  for (const available of [200, 284, 355, 356, 400]) {
    const { get, run, video, root } = editor({ width: available + 16, height: 650, rem: 32 });
    video('youtube');
    get('mode-watch').click();
    run('sizeVideo()');
    assert.equal(root.dataset.layout, 'page');
    const w = parseFloat(get('video-panel').style.get('--video-w'));
    if (available < 356) assert.equal(w, available);
    else assert.ok(w >= 356 && w <= available);
    assert.equal(Math.max(200, w * 9 / 16), available >= 356 ? w * 9 / 16 : 200);
  }
  const { run, root, video } = editor({ width: 1280, height: 720 });
  video('youtube');
  run('sizeVideo()');
  assert.equal(root.dataset.layout, 'bench');
  run('window.innerHeight = 510; sizeVideo()');
  assert.equal(root.dataset.layout, 'page');
  assert.equal(run("fitsBench(900, 510, 900, 500, 'bench')"), true);
  assert.equal(run("fitsBench(915, 516, 900, 500, 'page')"), false);
  assert.equal(run("fitsBench(916, 515, 900, 500, 'page')"), false);
  assert.equal(run("fitsBench(916, 516, 900, 500, 'page')"), true);
});

test('divider gestures persist ratios once, migrate old preferences, clamp temporarily and reset', () => {
  const { get, run, video, root, storage, key } = editor({ width: 1920, height: 970 });
  storage.set('cheerbook.editor.split.v1', 56);
  storage.set('cheerbook.editor.video-height.v1', 250);
  const writes = [];
  storage.set = (k, v) => { writes.push(k); Map.prototype.set.call(storage, k, v); };
  video('youtube');
  run("wireDivider('x'); wireDivider('y'); sizeVideo()");
  assert.equal(run('splitPrefs.x.ratio'), .56);
  assert.equal(get('vsplitter').getAttribute('aria-valuenow'), '250');
  assert.deepEqual(writes, ['cheerbook.editor.video-ratio.v2']);
  writes.length = 0;
  const handle = get('splitter');
  key('splitter', 'End'); key('splitter', 'ArrowLeft');
  assert.deepEqual(writes, []);
  handle.dispatchEvent(Object.assign(new Event('keyup'), { key: 'ArrowLeft' }));
  assert.deepEqual(writes, ['cheerbook.editor.column-ratio.v2']);
  const preferred = run('splitPrefs.x.ratio'), shown = handle.getAttribute('aria-valuenow');
  const original = root.clientWidth;
  root.clientWidth = 850;
  run('sizeVideo()');
  assert.equal(handle.getAttribute('aria-valuenow'), handle.getAttribute('aria-valuemax'));
  assert.equal(run('splitPrefs.x.ratio'), preferred);
  root.clientWidth = original;
  run('sizeVideo()');
  assert.equal(handle.getAttribute('aria-valuenow'), shown);
  assert.equal(writes.length, 1);
  const vertical = get('vsplitter');
  vertical.setPointerCapture = () => {};
  const drag = (type, clientY) => vertical.dispatchEvent(Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId: 1, clientY }));
  drag('pointerdown', 200); drag('pointermove', 240); drag('pointermove', 256);
  assert.equal(writes.length, 1);
  drag('lostpointercapture', 256);
  assert.equal(writes.length, 2);
  const y = vertical.getAttribute('aria-valuenow');
  run('window.innerHeight = 720; sizeVideo()');
  assert.ok(Number(vertical.getAttribute('aria-valuenow')) < Number(y));
  run('window.innerHeight = 970; sizeVideo()');
  assert.equal(vertical.getAttribute('aria-valuenow'), y);
  assert.equal(writes.length, 2);
  key('vsplitter', 'Enter');
  vertical.dispatchEvent(Object.assign(new Event('keyup'), { key: 'Enter' }));
  handle.dispatchEvent(new Event('dblclick'));
  assert.equal(storage.get('cheerbook.editor.video-ratio.v2'), 'auto');
  assert.equal(run('splitPrefs.y.ratio'), null);
  assert.equal(storage.get('cheerbook.editor.column-ratio.v2'), .46);
});

test('a legacy video height survives a refresh in a shorter window', () => {
  const first = editor({ width: 1920, height: 970 });
  first.storage.set('cheerbook.editor.video-height.v1', 250);
  first.video('youtube');
  first.run('sizeVideo(); window.innerHeight = 720; sizeVideo()');
  const fresh = editor({ width: 1920, height: 720 });
  for (const [key, value] of first.storage) fresh.storage.set(key, value);
  fresh.video('youtube');
  fresh.run('sizeVideo()');
  assert.equal(fresh.get('vsplitter').getAttribute('aria-valuenow'), first.get('vsplitter').getAttribute('aria-valuenow'));
  fresh.run('window.innerHeight = 970; sizeVideo()');
  assert.equal(fresh.get('vsplitter').getAttribute('aria-valuenow'), '250');
});

test('a dialog focuses its text field as it opens on a computer, never on a phone', () => {
  for (const phone of [false, true]) {
    const { get, run, root, document } = editor();
    if (phone) root.dataset.phone = 'tall';
    get('paste-dialog').showModal = () => {};
    get('paste-result').textContent = 'x';
    document.activeElement = null;
    run('openPasteDialog()');
    assert.equal(document.activeElement, phone ? null : get('paste-text'));
  }
});

test('a closed video retains the same link and alignment, including after dismissing the offer', () => {
  const { get, run, video, transport } = editor();
  video('youtube');
  run(`state.ed = { chart: { song: { duration: 120 } } };
    state.video.marked = true;
    clear = clearVideoFrame = () => {}; renderVideo = frame = syncSource = status = () => {};`);
  transport.kind = 'video';
  transport.useSilent = () => { transport.kind = 'silent'; };
  run('closeVideo({ keepWordTap: true })');
  assert.equal(run('state.video'), null);
  assert.equal(run('state.videoOffer.link.platform'), 'youtube');
  assert.equal(run('state.videoOffer.offset'), 2);
  assert.equal(run('state.videoOffer.marked'), true);
  assert.equal(get('video-offer').hidden, false);
  run('collapseVideoOffers(true)');
  assert.equal(get('video-offer-shortcut').hidden, false);
  assert.equal(get('toolbar-video-options').hidden, false);
  assert.equal(run('document.activeElement.id'), 'toolbar-video-options');
  assert.equal(get('video-offer').hidden, true);
  run('collapseVideoOffers(false)');
  assert.equal(get('video-offer').hidden, false);
  assert.equal(get('video-offer-shortcut').hidden, true);
  assert.equal(get('toolbar-video-options').hidden, true);
  assert.equal(run('document.activeElement.id'), 'video-offer-load');
  run("root.dataset.phone = 'tall'; collapseVideoOffers(true)");
  assert.equal(run('document.activeElement.id'), 'video-show-options');
  assert.equal(transport.kind, 'silent');
});

test('closing an undersized player keeps word taps and resumes the running silent clock', () => {
  for (const playing of [true, false]) {
    const { run, video, root, transport } = editor();
    video('youtube');
    run(`state.wordTap = { presses: [1, 2] }; clear = clearVideoFrame = () => {}; renderVideo = frame = syncSource = renderVideoOffer = status = () => {};
      state.ed = { chart: {song:{duration:120}} };`);
    transport.kind = 'video';
    transport.paused = !playing;
    transport.pause = () => { transport.paused = true; };
    transport.useSilent = () => { transport.kind = 'silent'; };
    transport.play = async () => { transport.paused = false; };
    root.clientWidth = 199;
    run('sizeVideo()');
    assert.equal(run('state.video'), null);
    assert.equal(run('state.wordTap.presses.join()'), '1,2');
    assert.equal(transport.kind, 'silent');
    assert.equal(transport.paused, !playing);
  }
});

test('top, timing and beat menus fit outside the player in a single column', () => {
  const { get, run } = editor({ width: 390, height: 720 });
  const frame = { left: 16, right: 374, top: 120, bottom: 322, width: 358 };
  get('video-frame').getBoundingClientRect = () => frame;
  for (const [menuId, buttonId, y, up] of [
    ['more-menu', 'more-button', 84, false], ['video-more', 'video-more-button', 330, false],
    ['beat-menu', 'beat-button', 680, true], ['rate-menu', 'rate', 680, true],
  ]) {
    get(buttonId).getBoundingClientRect = () => ({ right: 250, top: y, bottom: y + 32 });
    run(`wireMenu($('${menuId}'), $('${buttonId}'), { up: ${up} });`);
    const menu = get(menuId);
    menu.offsetHeight = 380;
    menu.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'open' }));
    const height = parseFloat(menu.style.maxHeight);
    const top = up ? 720 - parseFloat(menu.style.bottom) - height : parseFloat(menu.style.top);
    const bottom = top + height;
    assert.ok(height >= 120 && top >= 0 && bottom <= 720, menuId);
    assert.ok(top >= frame.bottom || bottom <= frame.top, menuId);
  }
});

test('video menu chooses a full side or upper placement and clips to a safe strip on a phone', () => {
  const { run } = editor();
  const rect = (left, top, right, bottom) => ({ width: right - left, left, top, right, bottom });
  const cases = [
    // Only the right of the frame has room for the complete menu.
    [1280, 720, rect(260, 388, 290, 420), rect(95, 110, 470, 382), rect(16, 592, 1264, 710), 280],
    // The frame is horizontally separate; the menu fits above its button.
    [1280, 720, rect(780, 442, 810, 475), rect(70, 110, 500, 405), rect(16, 585, 1264, 710), 340],
    [390, 720, rect(280, 335, 310, 365), rect(16, 110, 374, 324), rect(8, 595, 382, 710), 380],
  ];
  for (const [width, height, anchor, frame, dock, wanted] of cases) {
    const args = [anchor, frame, dock, { width, height }, 288, wanted].map(x => JSON.stringify(x)).join(',');
    const placement = run('videoMenuPosition(' + args + ')');
    assert.ok(placement);
    const box = rect(placement.left, placement.top, placement.left + 288, placement.top + Math.min(wanted, placement.height));
    assert.ok(box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height);
    for (const obstacle of [frame, dock]) assert.ok(box.left >= obstacle.right || box.right <= obstacle.left || box.top >= obstacle.bottom || box.bottom <= obstacle.top);
    if (width === 390) assert.ok(placement.height < wanted);
    else if (anchor.left < frame.right) assert.ok(box.left >= frame.right && placement.height >= wanted);
    else assert.ok(box.bottom <= anchor.top && placement.height >= wanted);
  }
});

test('menu navigation skips hidden and disabled choices, cycles, leaves Tab alone and restores the opener on Escape', () => {
  const { get, run, key, document } = editor();
  const menu = get('more-menu');
  const choices = ['pick-audio', 'open-video', 'open-lyrics', 'save-local', 'open-more'].map(get);
  for (const choice of choices) choice.checkVisibility = () => true;
  choices[1].disabled = true;
  choices[3].checkVisibility = () => false;
  menu.querySelectorAll = () => choices;
  run("wireMenu($('more-menu'), $('more-button'))");
  choices[0].focus();
  for (const [pressed, index] of [['ArrowDown', 2], ['End', 4], ['ArrowDown', 0], ['ArrowUp', 4], ['Home', 0]]) {
    const event = key('more-menu', pressed);
    assert.ok(event.defaultPrevented && event.cancelBubble);
    assert.equal(document.activeElement, choices[index]);
  }
  assert.equal(key('more-menu', 'Tab').defaultPrevented, false);
  let closed = false;
  menu.hidePopover = () => { closed = true; };
  const escape = key('more-menu', 'Escape');
  assert.ok(escape.cancelBubble && escape.defaultPrevented && closed);
  assert.equal(document.activeElement, get('more-button'));
});

test('playback rate tracks the player and exposes one checked radio choice', () => {
  const { get, run } = editor();
  const choices = ['0.5', '0.75', '1'].map(value => ({ value, setAttribute(name, state) { this[name] = state; } }));
  get('rate-menu').querySelectorAll = () => choices;
  run("showRate('0.75')");
  assert.equal(get('rate').value, '0.75');
  assert.equal(get('rate').getAttribute('aria-label'), '播放速度，0.75×');
  assert.deepEqual(choices.map(c => c['aria-checked']), ['false', 'true', 'false']);
  run("showRate('4')");
  assert.equal(get('rate').value, '0.75');
});

test('landscape watch measures the normal grid again when timing opens, wraps or closes', () => {
  const { root, get, run } = editor({ width: 667, height: 375 });
  Object.assign(root.dataset, { phone: 'wide', mode: 'watch', video: 'frame' });
  root.clientHeight = 375;
  let timingHeight = 80;
  let barRight = false;
  root.removeAttribute = name => { if (name === 'data-ph-bar-right') barRight = false; };
  root.setAttribute = name => { if (name === 'data-ph-bar-right') barRight = true; };
  get('video-frame').getBoundingClientRect = () => ({ height: 225 });
  get('timing-bar').getBoundingClientRect = () => ({ height: timingHeight });
  // Integration measurements: the left stack alone fits (225 + 56 + 52).
  // In the normal grid the expanded timing state produced a 387px scroll height.
  Object.defineProperty(root, 'scrollHeight', { get() {
    assert.equal(barRight, false, 'test fit in the original column');
    assert.equal(root.style.get('--ph-timing-h'), timingHeight + 'px');
    return timingHeight === 80 ? 387 : 375;
  } });
  const measure = () => run("syncPhoneWatchRows($('timing-bar'), $('video-frame'), { getBoundingClientRect: () => ({ height: 52 }) })");
  measure();
  assert.equal(barRight, true);
  measure();
  assert.equal(barRight, true, 'a resize notification after moving the bar leaves it there');
  timingHeight = 44;
  measure();
  assert.equal(barRight, false, 'an open single timing row fits');
  timingHeight = 0;
  measure();
  assert.equal(barRight, false, 'folding timing restores the usual left bar');
});

test('phone blur commits the signed start once, desktop blur and Escape abandon it', () => {
  const { run, get, root, key, transport } = editor();
  const input = get('video-start-edit');
  input.select = () => {};
  run(`wireStartEdit(); status = () => {}; let written = [];
    setStart = value => { written.push(value); transport.videoOffset = value; };`);
  const open = value => { get('video-mark-at').click(); input.value = value; };
  const blur = () => input.dispatchEvent(new Event('blur'));
  open('-1:02.5');
  blur();
  assert.equal(transport.videoOffset, 2);
  root.dataset.phone = 'tall';
  for (const [value, seconds] of [['-1.25', -1.25], ['1:02.4', 62.4]]) {
    open(value);
    blur();
    assert.equal(transport.videoOffset, seconds);
    assert.equal(input.hidden, true);
  }
  open('bad');
  blur();
  assert.equal(transport.videoOffset, 62.4);
  assert.equal(input.hidden, false);
  input.value = '5';
  key('video-start-edit', 'Escape');
  blur();
  assert.equal(transport.videoOffset, 62.4);
  open('-0.5');
  key('video-start-edit', 'Enter');
  blur();
  assert.deepEqual([...run('written')], [-1.25, 62.4, -0.5]);
});

test('a draft from Liveglow goes along with a language switch until it is in; a switch while it is read stops this page', async () => {
  const H = require('../lib/handoff');
  const { newChart, serialize } = require('../lib/editor');
  const chart = JSON.parse(serialize(newChart({ title: '合成曲', artist: '合成组合', duration: 120 }, '')));
  const made = await H.encode({ chart });
  const hash = '#draft=' + made.payload;
  const page = editor({ hash, search: '?cheer=%2Fcheers%2Fa.cheer.json' });
  // The address is cleaned at once, but /locale.js is told what it came with.
  assert.equal(page.run('location.hash'), '');
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(globalThis.__cbArrival)')), { search: '?cheer=%2Fcheers%2Fa.cheer.json', hash });
  // A switch while the draft is being read: this page waits, and leaves it to the page in the other language.
  page.run('globalThis.opened = 0; openParsed = () => { opened++; }; handedOver = () => {}; confirmReplace = () => true;');
  const reading = page.run(`receiveDraftPayload(${JSON.stringify(made.payload)})`);
  page.run('globalThis.__cbRedirecting = true;');
  const later = new Promise(resolve => setTimeout(() => resolve('still waiting'), 50));
  assert.equal(await Promise.race([reading, later]), 'still waiting');
  assert.equal(page.run('opened'), 0);
  // The visitor stayed when asked before leaving: the switch is off and the draft opens after all.
  page.run('calledOff()');
  assert.equal(page.run('globalThis.__cbRedirecting'), false);
  assert.equal(await reading, true);
  assert.equal(page.run('opened'), 1);
  // Not leaving: the draft opens at once, and the address it came with is let go only by start() once it is in.
  assert.equal(await page.run(`receiveDraftPayload(${JSON.stringify(made.payload)})`), true);
  assert.equal(page.run('opened'), 2);
  page.run('arrivalTaken()');
  assert.equal(page.run('globalThis.__cbArrival'), undefined);
  // start() stops after each wait once a switch began, before the draft is taken or the arrival let go.
  const start = source('app.js').slice(source('app.js').indexOf('async function start()'));
  const body = start.slice(0, start.indexOf('\n}\n'));
  const order = ['await Promise.all(', 'if (leaving()) await stayedOn();', 'await receiveHash(incomingHash)', 'if (leaving()) await stayedOn();\n  arrivalTaken();'];
  let at = 0;
  for (const step of order) { at = body.indexOf(step, at); assert.ok(at >= 0, step); }
});

test('without a draft in the address, nothing is kept for a language switch', () => {
  const page = editor({ hash: '#other' });
  assert.equal(page.run('globalThis.__cbArrival'), undefined);
  assert.equal(page.run('location.hash'), '#other');
});

test('the editor asking before leaving calls a language switch off only once the visitor stays', () => {
  const page = editor();
  // Without a switch under way, nothing is called off.
  page.run('globalThis.__cbRedirecting = undefined; calledOff();');
  assert.equal(page.run('globalThis.__cbRedirecting'), undefined);
  // The ask is wired with the rest of the page (wire()): it sets a timer that runs once the browser's question is answered.
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../site/editor/app.js'), 'utf8');
  const ask = source.slice(source.indexOf("window.addEventListener('beforeunload'"));
  assert.match(ask.slice(0, ask.indexOf('\n  });')), /event\.preventDefault\(\);[\s\S]*if \(leaving\(\)\) setTimeout\(calledOff, 0\);/);
});

test('the issues panel gives the checks in the page language, places included', () => {
  const zh = editorMessages();
  const ja = { locale: 'ja', messages: { ...zh.messages, 'messages.issue.notJSON': '合成：読めません', 'messages.place.member': '合成：メンバー {n}', 'messages.place.join': '{place} / {sentence}' } };
  const { run } = editor({ messages: ja });
  const parts = JSON.parse(run(`JSON.stringify(issueParts({ code: 'notJSON', path: 'members[1].name', error: true }, { events: [], credits: {} }))`));
  assert.deepEqual(parts, { index: null, where: '合成：メンバー 2', sentence: '合成：読めません', detail: '' });
  assert.equal(run(`issueText({ code: 'notJSON', path: 'members[1].name' })`), '合成：メンバー 2 / 合成：読めません');
  // A Chinese page keeps the Chinese source sentences.
  assert.equal(editor().run(`issueText({ code: 'notJSON', path: 'members[1].name' })`), '第 2 位成员：这不是有效的应援文件，内容无法读取。');
});

// Restore the raw draft and exercise the share panel's row controls and download state.
function shareVideoPanel(videos, referenced = false) {
  const { get, run, document } = editor();
  const list = get('share-videos-list');
  list.append = (...rows) => {
    if (list.rows?.some(row => row.children.includes(document.activeElement))) document.activeElement = document.body;
    list.rows = rows;
  };
  get('share-dialog').open = true;
  document.querySelector = () => ({ value: 'unsure' });
  get('share-dialog').classList = { toggle() {} };
  get('share-repost').checked = referenced;
  get('share-link').value = 'https://example.com/source';
  get('share-author').value = '合成作者';
  get('share-citations').value = '';
  run(`
    const formatTime = String, clear = node => node;
    const h = (tag, props, ...children) => ({ tag, ...props, children,
      get textContent() { return this.children.join(''); },
      set textContent(text) { this.children = [text]; },
      focus() { document.activeElement = this; },
      addEventListener(type, callback) { this['on' + type] = callback; } });
    const draft = E.newChart({ title: '合成曲', artist: '合成组合', duration: 90 }, '合成作者');
    draft.videos = ${JSON.stringify(videos)};
    if (${referenced}) {
      draft.credits.permission = 'public-only';
      draft.credits.sources = [{ kind: 'video', url: 'https://example.com/source' }];
    }
    storage.set(DRAFT_KEY, { chart: draft });
    state.ed = new E.CheerEditor(readDraft().chart);
    syncSource = renderIssues = renderAll = status = () => {};
    renderShare();
  `);
  const control = (index, tag) => list.rows[index].children.find(child => child?.tag === tag);
  return { get, run, list, document, control, videos: () => JSON.parse(run('JSON.stringify(chart().videos || [])')) };
}

test('share rows retain unplayable draft entries in the order used by the warning', () => {
  const { get, list } = shareVideoPanel([
    { platform: 'niconico', id: 'sm0' }, { platform: 'niconico', id: 'sm9', page: 2 },
  ]);
  assert.equal(get('share-videos').hidden, false);
  assert.equal(list.rows.length, 2);
  assert.match(JSON.stringify(list.rows[0].children), /第 1 个对时视频.*编号不对/);
  assert.match(JSON.stringify(list.rows[1].children), /第 2 个对时视频.*分 P/);
  assert.equal(get('share-submit').disabled, true);
  list.rows[0].children.find(child => child?.tag === 'button').onclick();
  assert.match(JSON.stringify(list.rows[0].children), /第 1 个对时视频.*分 P/);
  list.rows[0].children.find(child => child?.tag === 'button').onclick();
  assert.equal(get('share-videos').hidden, true);
  assert.equal(get('share-submit').disabled, false);
});

test('removing the second share row preserves the first start of the same video', () => {
  const first = { platform: 'niconico', id: 'sm9', start: 12 };
  const { list, run, get } = shareVideoPanel([first, { ...first, start: 25 }]);
  assert.equal(get('share-submit').disabled, true);
  list.rows[1].children.find(child => child?.tag === 'button').onclick();
  assert.deepEqual(JSON.parse(run('JSON.stringify(chart().videos || [])')), [first]);
  assert.equal(get('share-submit').disabled, false);
});

test('share enables the source note download for a public-only draft with an unusable video', () => {
  const { get } = shareVideoPanel([{ platform: 'niconico', id: 'sm9', page: 2 }], true);
  assert.equal(get('share-download').disabled, false);
  assert.equal(get('share-download').textContent, editorMessages().messages['editor.share.downloadNote']);
  assert.equal(get('share-submit').disabled, true);
});

test('share review refreshes rows and the outcome on undo and redo', () => {
  const broken = { platform: 'niconico', id: 'sm0' };
  const kept = { platform: 'youtube', id: 'Synth0Video', start: 3 };
  const { run, get, list, control, videos } = shareVideoPanel([broken, kept]);
  control(0, 'button').onclick();
  run('undo()');
  assert.equal(list.rows.length, 2);
  assert.equal(get('share-submit').disabled, true);
  run('redo()');
  assert.equal(list.rows.length, 1);
  assert.equal(get('share-submit').disabled, false);
  run('undo()');
  control(1, 'button').onclick();
  assert.deepEqual(videos(), [broken]);
});

test('share review discards a stale removal when only the start has changed', () => {
  const entry = { platform: 'niconico', id: 'sm9', start: 12 };
  const { run, control, videos } = shareVideoPanel([entry]);
  const stale = control(0, 'button');
  run('state.ed.edit(draft => { draft.videos[0].start = 25; })');
  stale.onclick();
  assert.deepEqual(videos(), [{ ...entry, start: 25 }]);
  assert.match(control(0, 'span').textContent, /25/);
});

test('share review ignores a stale kind control after redo removes its row', () => {
  const entry = { platform: 'youtube', id: 'Synth0Video', start: 3 };
  const { run, control, videos } = shareVideoPanel([{ platform: 'niconico', id: 'sm0' }, entry]);
  const stale = control(1, 'select');
  control(0, 'button').onclick();
  run('undo(); redo();');
  stale.value = 'mv';
  stale.onchange();
  assert.deepEqual(videos(), [entry]);
});

test('share review preserves the focused select across successive kind changes', () => {
  const { control, document, videos } = shareVideoPanel([{ platform: 'niconico', id: 'sm9' }]);
  const kind = control(0, 'select');
  kind.focus();
  for (const [value, label] of [['mv', 'MV'], ['live', '现场']]) {
    kind.value = value;
    kind.onchange();
    assert.equal(control(0, 'select'), kind);
    assert.equal(document.activeElement, kind);
    assert.equal(videos()[0].kind, value);
    assert.ok(control(0, 'span').textContent.includes(label));
  }
});

test('share review shows the validator warning even when the outcome is a source note', () => {
  const { control } = shareVideoPanel([{ platform: 'niconico', id: 'sm9', page: 2 }], true);
  assert.match(control(0, 'span').textContent, /第 1 个对时视频.*分 P 只用于 Bilibili/);
});

test('share review restores select focus by index when a changed start requires rebuilding rows', () => {
  const { control, document, run, videos } = shareVideoPanel([{ platform: 'niconico', id: 'sm9', start: 12 }]);
  const stale = control(0, 'select');
  stale.focus();
  run('state.ed.edit(draft => { draft.videos[0].start = 25; })');
  stale.value = 'mv';
  stale.onchange();
  assert.deepEqual(videos(), [{ platform: 'niconico', id: 'sm9', start: 25 }]);
  assert.equal(document.activeElement, control(0, 'select'));
});

test('share review names the video and its ordinal on removal and kind controls', () => {
  const { control } = shareVideoPanel([{ platform: 'niconico', id: 'sm0' }, { platform: 'niconico', id: 'sm9' }]);
  assert.match(control(0, 'button')['aria-label'] || '', /移除.*第 1 个视频.*niconico sm0/);
  assert.match(control(1, 'button')['aria-label'] || '', /移除.*第 2 个视频.*niconico sm9/);
  assert.match(control(1, 'select')['aria-label'], /第 2 个视频.*niconico sm9/);
});

// When the page's words did not load, or lack one, the editor fetches the Chinese words and never writes a key
// into the file.
function wordsFallback({ messages, load = 'ok' }) {
  const pending = [];
  const fixture = editor({ messages, missingWords: 'quiet', onScript: script => pending.push(script) });
  const { run, document, get } = fixture;
  const scripts = [];
  // The page asked for the Chinese words while it loaded (a word was missing); they arrive now.
  const answer = script => {
    scripts.push(script.src);
    if (load === 'ok') { run(`globalThis.CB_MESSAGES = ${JSON.stringify(editorMessages())};`); script.onload(); } else script.onerror();
  };
  document.onScript = answer;
  const arrive = () => { for (const script of pending.splice(0)) answer(script); };
  run(`state.ed = new E.CheerEditor(E.newChart({ title: 'Fixture', duration: 100 }, '')); state.watched = false;
    var noteWritten = null;
    var setNoteForTest = text => { noteWritten = text; state.ed.edit(draft => { draft.credits.note = text; }, 'credits:note'); };`);
  get('share-dialog').open = true;
  get('share-note').value = '';
  return { ...fixture, scripts, arrive, pending };
}
const UNHEARD = editorMessages().messages['editor.share.unheardNote'];

test('with no words script, “填入制作说明” waits for the Chinese words and writes them, not the key', async () => {
  const { run, get, scripts, arrive, pending } = wordsFallback({ messages: null });
  assert.equal(pending.length, 1, 'asked for the Chinese words once, while loading');
  assert.equal(run(`fileWord('editor.share.unheardNote')`), null);
  const filled = run(`fillShareNote(setNoteForTest)`);
  assert.equal(get('share-note').value, '', 'nothing written while the words are on their way');
  arrive();
  assert.equal(await filled, true);
  assert.deepEqual(scripts, ['/i18n/editor.zh-Hans.js']);
  assert.equal(get('share-note').value, UNHEARD);
  assert.equal(run(`state.ed.chart.credits.note`), UNHEARD);
  assert.doesNotMatch(run(`JSON.stringify(state.ed.chart)`), /editor\.share\./);
  // Later words come from the Chinese too, and a file is named in them rather than by a key.
  assert.equal(run(`t('editor.share.watchedNote')`), editorMessages().messages['editor.share.watchedNote']);
  assert.doesNotMatch(run(`fileName({ title: '', artist: '' }, fileWord('editor.share.fileSuffix') ?? '')`), /editor\./);
});

for (const change of ['manual input', 'draft replaced', 'composing', 'dialog closed']) {
  test(`late Chinese words leave the share note alone after ${change}`, async () => {
    const { run, get, arrive } = wordsFallback({ messages: null });
    const filled = run('fillShareNote(setNoteForTest)');
    if (change === 'manual input' || change === 'composing') get('share-note').value = '手写说明';
    if (change === 'manual input') run("setNoteForTest('手写说明')");
    if (change === 'draft replaced') run('state.ed = new E.CheerEditor(chart())');
    if (change === 'dialog closed') get('share-dialog').open = false;
    const before = [get('share-note').value, run('chart().credits.note')];
    arrive();
    assert.equal(await filled, false);
    assert.deepEqual([get('share-note').value, run('chart().credits.note')], before);
  });
}

test('a page lacking one word keeps its own words and fills that one from Chinese', async () => {
  const own = { ...editorMessages().messages, 'editor.dialog.cancel': 'Cancel' };
  delete own['editor.share.unheardNote'];
  const { run, scripts, arrive } = wordsFallback({ messages: { locale: 'en', messages: own } });
  const filled = run(`fillShareNote(setNoteForTest)`);
  arrive();
  assert.equal(await filled, true);
  assert.equal(scripts.length, 1);
  assert.equal(run(`state.ed.chart.credits.note`), UNHEARD);
  assert.equal(run(`t('editor.dialog.cancel')`), 'Cancel');
  assert.equal(run(`globalThis.CB_MESSAGES.locale`), 'en', 'the page keeps its words for submission.js');
});

test('when the Chinese words cannot load either, nothing is written', async () => {
  const own = { ...editorMessages().messages };
  delete own['editor.share.unheardNote'];
  const { run, get, arrive } = wordsFallback({ messages: { locale: 'en', messages: own }, load: 'fail' });
  const filled = run(`fillShareNote(setNoteForTest)`);
  arrive();
  assert.equal(await filled, false);
  assert.equal(get('share-note').value, '');
  assert.equal(run(`noteWritten`), null);
  assert.equal(run(`state.ed.chart.credits.note`), undefined);
});

test('suggestion cards and gap rows speak the page language, and say in Chinese what lib/suggest.js says', () => {
  const S = require('../lib/suggest');
  const V = require('../lib/lyricsview');
  const zh = editor();
  zh.run(`state.lyrics = { lines: [{ start: 15.4, text: 'a' }, { start: 30, text: 'b' }, { start: 52.6, text: 'c' }] };`);
  const gaps = [{ kind: 'intro', start: 0, end: 15.4 }, { kind: 'interlude', start: 61.2, end: 75, barStart: 61.2, bars: 8 }, { kind: 'chorusLead', start: 125, end: 133.6 }];
  for (const gap of gaps) {
    const title = S.GAP_TITLES[gap.kind];
    const span = `${Math.trunc(gap.start / 60)}:${String(Math.trunc(gap.start) % 60).padStart(2, '0')}–${Math.trunc(gap.end / 60)}:${String(Math.trunc(gap.end) % 60).padStart(2, '0')}`;
    const expected = `${title} · ${span} · ${gap.bars !== undefined ? `${gap.bars} 小节` : `${Math.round(gap.end - gap.start)} 秒`}`;
    assert.equal(zh.run(`suggestionSummary(${JSON.stringify(gap)})`), expected, 'the Chinese summary as lib/suggest.js writes it');
  }
  const rows = [{ before: 0, start: 0, end: 15.4 }, { before: 2, start: 40, end: 52.6 }, { before: 3, start: 200, end: 210 }, { before: 1 }];
  for (const row of rows) assert.equal(zh.run(`gapLabel(${JSON.stringify(row)})`), V.gapLabel(row, 3));

  const messages = { ...editorMessages().messages, 'editor.mix.gap.intro': 'Intro', 'editor.mix.confidence.gapOnly': 'Gap only',
    'editor.mix.summarySeconds': { one: '{title} · {span} · {count} second', other: '{title} · {span} · {count} seconds' },
    'editor.mix.suggestionLabel': 'Suggestion: {summary}', 'editor.mix.suggestSeconds': { one: '{title} {count} s', other: '{title} {count} s' },
    'editor.timeline.gapSeconds': { one: '{name} · {count} second', other: '{name} · {count} seconds' } };
  const en = editor({ messages: { locale: 'en', messages } });
  en.run(`state.lyrics = { lines: [{ start: 15.4, text: 'a' }, { start: 30, text: 'b' }, { start: 52.6, text: 'c' }] };`);
  // A stand-in for dom.js h(): the card's label and the words it shows.
  en.run(`globalThis.h = (tag, attributes, ...children) => ({ attributes, children: children.flat().filter(c => c !== null && c !== undefined && c !== '') });
    globalThis.textOf = node => typeof node === 'string' ? node : node.children.map(textOf).join(' ');`);
  const card = JSON.parse(en.run(`(() => {
    const node = ghostTag({ suggestion: { id: 'intro-0', gap: { kind: 'intro', title: '前奏', start: 0, end: 15 }, candidates: [], confidence: 'gapOnly', confidenceTitle: '只标空位', summary: '前奏 · 0:00–0:15 · 15 秒' } });
    return JSON.stringify({ label: node.attributes['aria-label'], text: textOf(node) });
  })()`));
  assert.equal(card.label, 'Suggestion: Intro · 0:00–0:15 · 15 seconds');
  assert.doesNotMatch(card.text, /[前奏只标空位秒]/u);
  assert.match(card.text, /Intro 15 s/);
  assert.match(card.text, /Gap only/);
  assert.equal(en.run(`gapLabel({ before: 0, start: 0, end: 15 })`), 'Intro · 15 seconds');
});
