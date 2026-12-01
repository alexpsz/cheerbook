'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = name => fs.readFileSync(path.join(__dirname, '../site/editor', name), 'utf8');
const html = source('page.html');

// Run the page's handlers against the controls declared in its HTML. No player, network or timer.
function editor({ width = 1280, height = 720, rem = 16 } = {}) {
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
    lib: { video: require('../lib/video'), lyricsview: require('../lib/lyricsview'), handoff: require('../lib/handoff') },
    document, window: viewport,
    Audio: class {}, createTransport: () => transport, location: { hash: '' },
    matchMedia: () => ({ matches: false }),
    getComputedStyle(node) {
      if (node === document.documentElement) return { fontSize: rem + 'px' };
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
  return { get, run, video, key, root, document, transport, work, dock, storage, top };
}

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

test('a closed video retains the same link and alignment, including after dismissing the offer', () => {
  const { get, run, video, transport } = editor();
  video('youtube');
  run(`state.ed = { chart: { song: { duration: 120 } } };
    state.video.marked = true;
    clear = () => {}; renderVideo = frame = syncSource = status = () => {};`);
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
  assert.equal(get('video-offer').hidden, true);
  run('collapseVideoOffers(false)');
  assert.equal(get('video-offer').hidden, false);
  assert.equal(get('video-offer-shortcut').hidden, true);
  assert.equal(transport.kind, 'silent');
});

test('closing an undersized player keeps word taps and resumes the running silent clock', () => {
  for (const playing of [true, false]) {
    const { run, video, root, transport } = editor();
    video('youtube');
    run(`state.wordTap = { presses: [1, 2] }; clear = () => {}; renderVideo = frame = syncSource = renderVideoOffer = status = () => {};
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
