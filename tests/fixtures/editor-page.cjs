'use strict';
const { storageFor, test, vm } = require('../helpers.cjs');
const { editorSource: source, editorAppFiles, editorMessages } = require('./editor-words'),
  { scriptBody } = require('./editor-script.cjs');
const html = source('page.html');
const modules = [
  'groups',
  'drafts',
  'browse',
  'cheer',
  'editor',
  'editor-model',
  'suggest',
  'video',
  'lyrics',
  'lyricsview',
  'watchview',
  'handoff',
  'i18n',
  'messages',
  'paths',
];
const editorModule = require('./editor-module.cjs'),
  { controlsIn } = require('./dom.cjs');
let starts, dom, coverModule;
test.before(async () => {
  [starts, dom, coverModule] = await Promise.all(['videostart', 'dom', 'cover'].map(editorModule));
});
// These tests replace private handlers inside each fresh page. Compile their shared source once.
const controls = new vm.Script(
  '(() => {\n' +
    scriptBody(source('dom.js')) +
    '\nreturn { pageTranslator, h, clear, uploadBytes, onUpload, onSubmit, optionalAttribute }; })()',
  { filename: 'dom.js' }
);
const scripts = ['video-memory.js', ...editorAppFiles().slice(1), 'app.js'].map(name => {
  let code = scriptBody(source(name));
  if (name === 'app.js') code = code.split('let startup = start()')[0];
  return new vm.Script(code, { filename: name });
});
/** Run the page's handlers against the controls declared in its HTML. No player, network or timer. */
function editor({
  width = 1280,
  height = 720,
  rem = 16,
  hash = '',
  search = '',
  messages = editorMessages(),
  missingWords = 'throw',
  onScript = null,
} = {}) {
  const document = controlsIn(html),
    get = document.getElementById;
  // Scripts the page adds (the Chinese words when its own are missing); a test answers through document.onScript.
  Object.assign(document, {
    onScript,
    head: {
      append(script) {
        if (document.onScript) document.onScript(script);
      },
    },
  });
  const pageStyle = document.documentElement.style;
  document.documentElement.clientWidth = width;
  const root = get('editor');
  root.dataset.mode = 'edit';
  const viewport = Object.assign(new EventTarget(), { innerHeight: height, scrollY: 0 });
  const compact = () => root.dataset.mode === 'edit' && width >= 48 * rem && viewport.innerHeight <= 54 * rem;
  const sideRail = () => compact() && width >= 72 * rem && viewport.innerHeight <= 46 * rem;
  const dock = {
    getBoundingClientRect: () => ({
      left: 0,
      right: width,
      width,
      top: viewport.innerHeight - dock.offsetHeight,
      bottom: viewport.innerHeight,
    }),
  };
  Object.defineProperty(dock, 'offsetHeight', {
    get: () => (root.dataset.mode === 'watch' ? 125 : sideRail() ? 113 : 153),
  });
  const main = {},
    pages = {},
    tabList = {
      setAttribute() {},
      get offsetHeight() {
        return sideRail() ? 112 : compact() ? 36 : 44;
      },
    };
  const summary = {
    get offsetHeight() {
      return compact() ? 28 : 36;
    },
  };
  document.querySelector = selector =>
    ({ '.ed-dock': dock, main, '.tab-panels': pages, '.tab-list': tabList, '.issues-bar > summary': summary })[
      selector
    ];
  const work = get('workarea');
  // Match the editor's maximum width and side padding unless the test explicitly rotates the window.
  const wrap = {
    computedStyle: { paddingLeft: width <= 640 ? '8px' : '16px', paddingRight: width <= 640 ? '8px' : '16px' },
  };
  root.closest = selector => (selector === '.wrap' ? wrap : null);
  let turned = null;
  Object.defineProperty(root, 'clientWidth', {
    get: () =>
      turned ??
      Math.min(width, Math.max(1920, parseFloat(pageStyle.get('--watch-page-want')) || 0)) - (width <= 640 ? 16 : 32),
    set: value => {
      turned = value;
    },
  });
  const top = width <= 640 ? 134 : 45 + 8 + 18 * 1.7 + 14; // Header + main inset + title line (18px × 1.7 plus padding/borders).
  work.previousElementSibling = { getClientRects: () => [1], getBoundingClientRect: () => ({ bottom: top }) };
  Object.defineProperty(get('timing-bar'), 'offsetHeight', {
    get: () =>
      get('timing-bar').hidden ? 0 : get('video-timing').hidden ? 34 : root.dataset.mode === 'watch' ? 80 : 42,
  });
  const panel = get('video-panel');
  Object.defineProperty(panel, 'offsetHeight', {
    get() {
      return (
        Math.max(200, (parseFloat(panel.style.get('--video-w')) * 9) / 16) + 8 + get('timing-bar').offsetHeight + 6
      );
    },
  });
  const storage = new Map(),
    transport = { on() {}, videoOffset: 2, paused: true },
    store = storageFor(storage);
  const context = vm.createContext({
    lib: Object.fromEntries(modules.map(name => [name, require('../../lib/' + name)])),
    localStorage: store,
    sessionStorage: { ...store, removeItem: k => storage.delete(k) },
    document,
    Node: root.constructor,
    window: viewport,
    Audio: class {},
    createTransport: () => transport,
    location: { hash, search, pathname: '/editor/' },
    history: {
      replaceState(state, title, url) {
        const [, query = '', fragment = ''] = /^[^?#]*(\?[^#]*)?(#.*)?$/.exec(url);
        Object.assign(context.location, { search: query, hash: fragment });
      },
    },
    URLSearchParams,
    DecompressionStream,
    confirm: () => true,
    matchMedia: () => ({ matches: false }),
    getComputedStyle(node) {
      if (node === document.documentElement) return { fontSize: rem + 'px' };
      if (node === get('status')) return { clipPath: node.clipPath ?? 'none' };
      if (node.computedStyle) return node.computedStyle;
      if (node === tabList) return { flexDirection: sideRail() ? 'column' : 'row' };
      // Use the minimum visible band height or zero when switched off.
      if (node === root)
        return {
          rowGap: compact() ? '6px' : '12px',
          getPropertyValue: name =>
            name === '--ph-band-row'
              ? root.dataset.band === 'off'
                ? '0px'
                : '3.5rem'
              : name === '--watch-player-w' && root.dataset.mode === 'watch'
                ? '72rem'
                : name === '--watch-list-w' && root.dataset.mode === 'watch' && root.dataset.video === 'frame'
                  ? '45rem'
                  : '',
        };
      if (node === work) return { columnGap: root.dataset.mode === 'watch' ? '16px' : '0px' };
      if (node === get('left-column')) return { rowGap: compact() ? '4px' : '10px' };
      if (node === panel) return { rowGap: '8px', paddingBottom: root.dataset.layout === 'page' ? '6px' : '0px' };
      if (node === get('video-frame'))
        return { minHeight: '200px', minWidth: '200px', maxWidth: root.dataset.mode === 'watch' ? 'none' : '960px' };
      if (node === get('side-tabs')) return { borderTopWidth: '1px', borderBottomWidth: '1px' };
      if (node === get('issues-bar')) return { borderTopWidth: '1px' };
      if (node === pages) return { paddingTop: compact() ? '4px' : '14px', paddingBottom: compact() ? '4px' : '14px' };
      if (node === get('splitter')) return { width: '14px' };
      if (node === get('vsplitter'))
        return { height: '10px', marginTop: compact() ? '-4px' : '-6px', marginBottom: compact() ? '-4px' : '-6px' };
      return node === main ? { paddingBottom: '10px' } : { width: '288px' };
    },
    requestAnimationFrame() {},
    storage,
    ...starts,
    debounce: fn => fn,
    setText: dom.setText,
    formatTime: dom.formatTime,
    cover: coverModule.createCover(null),
    CB_MESSAGES: messages, // The Chinese words /i18n/editor.zh-Hans.js gives; a missing one stops the test.
    console: {
      ...console,
      warn(message) {
        if (String(message).startsWith('[i18n]')) {
          if (missingWords === 'throw') throw new Error(message);
          return;
        }
        console.warn(message);
      },
    },
  });
  const run = code => vm.runInContext(code, context);
  Object.assign(context, controls.runInContext(context));
  for (const script of scripts) script.runInContext(context);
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
  function layout({ width, height, mode } = {}) {
    if (mode) get('mode-' + mode).click();
    if (width !== undefined) root.clientWidth = width - (width <= 640 ? 16 : 32);
    if (height !== undefined) viewport.innerHeight = height;
    run('sizeVideo()');
    return root.dataset.layout;
  }
  return { get, run, video, key, root, document, transport, work, dock, storage, top, layout };
}
/** Drive the real recording handlers with independent pointer IDs and a controlled clock. */ function gestureEditor(
  phone = true
) {
  const { run, root, transport, get } = editor();
  if (phone) root.dataset.phone = 'tall';
  let time = 0;
  Object.assign(transport, { ready: true, paused: false, position: () => time });
  run(`
    const formatTime = String, typingTarget = () => false;
    const clearTimeout = () => {}, setTimeout = () => 1;
    const paint = renderSticks;
    let stickRenders = 0;
    renderSticks = () => { stickRenders++; paint(); };
    renderMembers = markCurrentStick;
    changed = renderHeldTags = () => {};
    state.ed = new lib['editor-model'].CheerEditor(E.newChart({ title: 'Fixture', duration: 100 }, ''), { compensation: 0.25 });
    documentDraft.open(null, draftRecord());
    state.ed.addMember('Alpha', '#ABCDEF');
    state.ed.addMember('Beta', '#FEDCBA');
    state.ed.addMember('Gamma', '#ABC123');
    state.ed.edit(chart => { chart.offset = 1; });
    state.member = state.ed.currentMember;
    paint();
  `);
  const buttons = new Map(
    [...get('member-sticks').children, ...get('kind-sticks').children].map(button => [button.dataset.stick, button])
  );
  for (const button of buttons.values())
    Object.assign(button, {
      captures: [],
      setPointerCapture(id) {
        this.captures.push(id);
      },
      getBoundingClientRect: () => ({ left: 0, right: 80, top: 0, bottom: 48 }),
    });
  const ed = run('state.ed'); // Replay in the order supplied, including several events at the same playback time.
  function play(...events) {
    for (const [at, type, target, id, x = 40] of events) {
      time = at;
      const element = id == null ? run('window') : buttons.get(target);
      const fields =
        id == null
          ? { code: target, key: target }
          : { pointerId: id, button: 0, isPrimary: id === 1, clientX: x, clientY: 24 };
      element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
    }
    return ed;
  }
  return { run, root, get, buttons, play, transport, ed };
}
module.exports = { editor, gestureEditor, html };
