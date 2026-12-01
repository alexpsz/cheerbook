'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = name => fs.readFileSync(path.join(__dirname, '../site/editor', name), 'utf8');
const html = source('page.html');

// Run the page's handlers against the controls declared in its HTML. No player, network or timer.
function editor({ width = 1280, height = 720 } = {}) {
  const nodes = new Map();
  const document = new EventTarget();
  for (const tag of html.matchAll(/<[\w-]+\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const node = new EventTarget();
    const attributes = new Map([...tag[0].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    Object.assign(node, {
      id: tag[1], dataset: {}, style: new Map(), hidden: /\shidden\b/.test(tag[0]),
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
  document.documentElement = { clientWidth: width };
  const dock = { offsetHeight: 116 };
  document.querySelector = selector => selector === '.ed-dock' ? dock : null;
  const root = get('editor');
  root.dataset.mode = 'edit';
  const work = get('workarea');
  work.clientWidth = width - 32;
  work.previousElementSibling = { getClientRects: () => [1], getBoundingClientRect: () => ({ bottom: 90 }) };
  get('left-column').clientWidth = Math.round(work.clientWidth * 0.34);
  Object.defineProperty(get('timing-bar'), 'offsetHeight', {
    get: () => get('video-timing').hidden ? 30 : 72,
  });

  const panel = get('video-panel');
  Object.defineProperty(panel, 'offsetHeight', {
    get() {
      const requested = parseInt(panel.style.get('--video-w'), 10);
      const playerWidth = Math.min(work.clientWidth, requested || work.clientWidth);
      return Math.max(200, playerWidth * 9 / 16) + 8 + get('timing-bar').offsetHeight + 6;
    },
  });

  const storage = new Map();
  const transport = { on() {}, videoOffset: 2, paused: true };
  const context = vm.createContext({
    lib: { video: require('../lib/video'), lyricsview: require('../lib/lyricsview'), handoff: require('../lib/handoff') },
    document, window: Object.assign(new EventTarget(), { innerHeight: height, scrollY: 0 }),
    Audio: class {}, createTransport: () => transport, location: { hash: '' },
    matchMedia: () => ({ matches: width >= 901 }), getComputedStyle: node => ({
      rowGap: node === root ? '12px' : '8px', paddingBottom: '6px', width: '288px',
      scrollPaddingInlineEnd: node.style.get('scroll-padding-inline-end') || 'auto',
    }),
    requestAnimationFrame() {}, storage,
  });
  const run = code => vm.runInContext(code, context);
  run(source('videostart.js').replace(/^export /gm, ''));
  run('const debounce = fn => fn;');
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
  return { get, run, video, key, root, document, transport, work, dock };
}

test('the pinned recording keys clip a partial seventh member as a whole and reveal it on focus', () => {
  const { get, run } = editor({ width: 1512, height: 827 });
  const box = get('sticks');
  box.scrollLeft = 0;
  box.scrollBy = ({ left }) => { box.scrollLeft += left; };
  // Each key is 96px wide with an 8px gap. The boundary cuts through key 7's top-right badge.
  const members = Array.from({ length: 12 }, (_, i) => {
    const classes = new Set();
    return {
      classes,
      classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
      getBoundingClientRect: () => ({ right: i * 104 + 96 - box.scrollLeft }),
    };
  });
  box.querySelectorAll = () => members;
  box.getBoundingClientRect = () => ({ right: 704 + 288 });
  box.style.set('scroll-padding-inline-end', '288px');
  run("syncStickEdge($('sticks'))");
  assert.deepEqual(members.filter(member => !member.classes.has('clipped')), members.slice(0, 6));
  run("syncStickEdge($('sticks'), $('sticks').querySelectorAll('[data-stick]')[6])");
  assert.equal(box.scrollLeft, 16);
  assert.equal(members[6].classes.has('clipped'), false);
  assert.equal(members[7].classes.has('clipped'), true);
  box.style.delete('scroll-padding-inline-end');
  run("syncStickEdge($('sticks'))");
  assert.ok(members.every(member => !member.classes.has('clipped')));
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

test('watch sizing reserves the entire timing row and dock, including when the row wraps', () => {
  for (const [width, height] of [[1512, 827], [1280, 720], [600, 720], [390, 844]]) {
    const { get, run, video, root, work, dock } = editor({ width, height });
    video('youtube');
    get('mode-watch').click();
    const sizes = [];
    for (const open of [false, true, false]) {
      if (get('video-timing').hidden === open) get('timing-toggle').click();
      run('sizeVideo()');
      const bench = width >= 901;
      assert.equal(root.dataset.layout, bench ? 'bench' : 'page');
      const playerWidth = Math.min(work.clientWidth, parseInt(bench ? work.style.get('--watch-left') : get('video-panel').style.get('--video-w'), 10));
      const playerHeight = Math.max(200, playerWidth * 9 / 16);
      sizes.push(playerWidth);
      assert.ok(playerWidth >= 200);
      assert.ok(90 + 12 + playerHeight + 8 + get('timing-bar').offsetHeight + 12 + dock.offsetHeight + 10 <= height);
      if (!bench) {
        const lyricsHeight = parseFloat(root.style.get('--watch-lyrics-h'));
        assert.ok(lyricsHeight >= 96);
        const dockBottom = 90 + 12 + get('video-panel').offsetHeight + 12 + lyricsHeight + 12 + dock.offsetHeight;
        assert.ok(dockBottom <= height);
      }
    }
    assert.equal(sizes[0], sizes[2]);
    if (width >= 901) assert.ok(sizes[1] < sizes[0]);
  }
});

test('top, timing and beat menus fit outside the player in a single column', () => {
  const { get, run } = editor({ width: 390, height: 720 });
  const frame = { left: 16, right: 374, top: 120, bottom: 322, width: 358 };
  get('video-frame').getBoundingClientRect = () => frame;
  for (const [menuId, buttonId, y, up] of [
    ['more-menu', 'more-button', 84, false], ['video-more', 'video-more-button', 330, false],
    ['beat-menu', 'beat-button', 680, true],
  ]) {
    get(buttonId).getBoundingClientRect = () => ({ right: 250, top: y, bottom: y + 32 });
    run(`wireMenu($('${menuId}'), $('${buttonId}'), { up: ${up} });`);
    const menu = get(menuId);
    menu.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'open' }));
    const height = parseFloat(menu.style.maxHeight);
    const top = up ? 720 - parseFloat(menu.style.bottom) - height : parseFloat(menu.style.top);
    const bottom = top + height;
    assert.ok(height >= 120 && top >= 0 && bottom <= 720, menuId);
    assert.ok(top >= frame.bottom || bottom <= frame.top, menuId);
  }
});
