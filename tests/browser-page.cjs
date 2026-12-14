'use strict'; // Serve the synthetic site for every browser regression. PLAYWRIGHT_PATH selects playwright-core.
const http = require('node:http'),
  { assert, expectAll, score, builtSite, SNAPSHOT, headerPolicies, fs, path, textAt } = require('./helpers.cjs');
const matrix = require('./browser-matrix.cjs'),
  engine = process.env.BROWSER || 'chromium';
const silentChart = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');
const SONG_A = { path: '/cheers/合成组合/合成之歌/合成作者.cheer.json', title: '合成之歌' },
  SONG_B = { path: '/cheers/合成组合/封面之歌/合成作者.cheer.json', title: '封面之歌' };
/** The synthetic site: the snapshot library plus a second song whose default video is YouTube. */ function build() {
  const text = JSON.stringify(
    score({ title: SONG_B.title, artist: '合成组合', duration: 150 }, '合成作者', {
      events: [{ start: 1, end: 3, kind: 'note', text: '举灯' }],
      videos: [{ platform: 'youtube', id: 'SynthCover1', kind: 'mv' }],
    }),
    null,
    2
  );
  const { root: work, out } = builtSite({ [SONG_B.path.slice(1)]: text }, { fixture: SNAPSHOT });
  return { work, out };
}
/** A static server with the pages' CSP from _headers; pages may be kept for Back (no `no-store`). */ function serve(
  site
) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.xml': 'application/xml',
  };
  const policies = new Map(headerPolicies(textAt(site, '_headers'))),
    server = http.createServer((req, res) => {
      const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (pathname === '/api/submissions/config') {
        // A synthetic site key enables the submission path without contacting the service.
        res.writeHead(200, { 'Content-Type': mime['.json'] });
        res.end(JSON.stringify({ siteKey: 'fixture' }));
        return;
      }
      let file = path.join(site, pathname);
      if (pathname.endsWith('/')) file = path.join(file, 'index.html');
      if (!file.startsWith(site) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        res.end();
        return;
      }
      const ext = path.extname(file),
        headers = { 'Content-Type': mime[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
      if (ext === '.html')
        headers['Content-Security-Policy'] =
          policies.get(pathname) || (pathname.startsWith('/embed/') && policies.get('/embed/*')) || policies.get('/*');
      res.writeHead(200, headers);
      fs.createReadStream(file).pipe(res);
    });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}
/** Keep the temporary site, server and browser alive for the same run. */ async function openSite({
  make = build,
  chromiumOptions,
} = {}) {
  const shared = make === build && process.env.CHEERBOOK_FIXTURE_SITE,
    site = shared ? { out: shared } : make();
  site.close = async () => {
    await site.browser?.close();
    site.server?.close();
    if (site.work) fs.rmSync(site.work, { recursive: true, force: true });
  };
  try {
    site.server = await serve(site.out);
    site.origin = 'http://127.0.0.1:' + site.server.address().port;
    site.browser = await matrix.launchBrowser(
      require(process.env.PLAYWRIGHT_PATH || 'playwright-core'),
      engine,
      chromiumOptions
    );
    return site;
  } catch (error) {
    await site.close();
    throw error;
  }
}
/** Runs one regression, `check(browser, origin, site)`, on openSite(options) and cleans up; a failure fails the run. */
function withSite(check, options) {
  return openSite(options)
    .then(async site => {
      try {
        await check(site.browser, site.origin, site);
      } finally {
        await site.close();
      }
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
}
const selectedCase = name => process.argv.length <= 2 || process.argv.includes(name, 2);
const namedCases = (cases, check) =>
  withSite(async (browser, origin) => {
    for (const [name, run] of Object.entries(cases)) if (selectedCase(name)) await check(browser, origin, run, name);
  });
const siteChecks = (...checks) =>
  withSite(async (browser, origin) => {
    // Report success only after all variants pass.
    for (const [run, message, variants] of checks) {
      if (variants) for (const variant of variants) await run(browser, origin, variant);
      else await run(browser, origin);
      if (message) console.log(message);
    }
  });
/** YouTube stub starts paused after ready ms. Use expose to control time through testPlayer. */
const fakeApi = ({ ready = 300, duration = 150, expose = false } = {}) => `(() => {
  const PlayerState = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 };
  class Player {
    constructor(mount, options) {
      const frame = document.createElement('iframe');
      frame.title = 'stand-in player';
      frame.style.cssText = 'width:100%;height:100%;border:0';
      frame.dataset.video = options.videoId;
      frame.dataset.start = options.playerVars.start || 0;
      frame.src = 'https://www.youtube.com/embed/' + options.videoId;
      mount.replaceWith(frame);
      this.time = (options.playerVars && options.playerVars.start) || 0;${expose ? '\n      window.testPlayer = this;' : ''}
      const ready = () => options.events.onReady({ target: this });
      if (window.holdPlayerFor === options.videoId) window.releasePlayer = ready;
      else setTimeout(ready, ${ready});
    }
    getCurrentTime() { return this.time; } getPlayerState() { return PlayerState.PAUSED; } getPlaybackRate() { return 1; }
    getDuration() { return ${duration}; } playVideo() {} pauseVideo() {} seekTo(time) { this.time = time; } setPlaybackRate() {} destroy() {}
  }
  window.YT = { Player, PlayerState };
  if (typeof window.onYouTubeIframeAPIReady === 'function') window.onYouTubeIframeAPIReady();
})();`;
const FAKE_API = fakeApi();
/** `seconds` of silent mono PCM, taken by the editor's ordinary audio file input. */ function silentWave(seconds) {
  const size = seconds * 8000 * 2,
    wav = Buffer.alloc(44 + size);
  wav.write('RIFF');
  wav.writeUInt32LE(36 + size, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(size, 40);
  return wav;
}
const loadAudio = (page, seconds, name = 'synthetic.wav') =>
  page.locator('#audio-file').setInputFiles({ name, mimeType: 'audio/wav', buffer: silentWave(seconds) });
/** Every request to YouTube: the player script by `api(route)` (default: the stand-in), anything else refused. */
async function youtube(context, api = route => route.fulfill({ contentType: 'text/javascript', body: FAKE_API })) {
  await context.route(/^https:\/\/([a-z0-9-]+\.)*(youtube\.com|ytimg\.com|youtube-nocookie\.com)\//, route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://i.ytimg.com' && /^\/vi\/[\w-]{11}\/(?:mq|hq|sd|maxres)default\.jpg$/.test(url.pathname))
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="teal"/></svg>',
      });
    if (url.href === 'https://www.youtube.com/iframe_api') return api(route);
    if (url.origin === 'https://www.youtube.com' && /^\/embed\/[\w-]{11}$/.test(url.pathname))
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body:
          '<body style="background:#161616;color:white;display:grid;place-items:center;font:16px system-ui">YouTube · ' +
          url.pathname.slice(7) +
          '</body>',
      });
    return route.abort();
  });
}
const localOnly = (context, origin) =>
  context.route('**/*', route => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
function refuseStorage({ key, prefix, match, methods = ['setItem'], error = 'Error', message = '', once, control }) {
  // Change faults on one wrapper.
  if (once && sessionStorage.refusedOnce) return;
  if (once) sessionStorage.refusedOnce = '1';
  if (control) {
    const installed = Object.hasOwn(window, control);
    window[control] = error;
    if (installed) return;
  }
  for (const method of methods) {
    const use = Storage.prototype[method];
    Storage.prototype[method] = function (name, value) {
      const reason = control ? window[control] : error;
      if (reason && (prefix ? name.startsWith(prefix) : name === key) && (!match || value.includes(match)))
        throw reason === 'Error' ? Error() : new DOMException(message, reason);
      return use.apply(this, arguments);
    };
  }
}
/** Hold a matching request until the test releases it, even if several arrive before release. */
async function holdRoute(page, url, respond = route => route.continue()) {
  const arrived = Promise.withResolvers(),
    gate = Promise.withResolvers();
  await page.route(url, async route => {
    arrived.resolve();
    await gate.promise;
    await respond(route);
  });
  return { waiting: arrived.promise, release: gate.resolve };
}
/** Limit requests to the test origin and the optional simulated player. */ async function siteContext(
  browser,
  origin,
  options,
  video
) {
  const context = await browser.newContext(options);
  try {
    await localOnly(context, origin);
    if (video) await youtube(context, ...(video === true ? [] : [video]));
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}
const untilTitle = (page, value) =>
  page.waitForFunction(v => document.querySelector('#song-summary .song-title')?.textContent === v, value);
/** In order, click each selector or locator, or call the supplied action with the page. Return the last result. */
async function steps(page, ...actions) {
  let result;
  for (const action of actions) {
    const [run, ...args] = Array.isArray(action)
      ? action
      : typeof action === 'function'
        ? [action]
        : [clickThrough, action];
    result = await run(page, ...args);
  }
  return result;
}
const pageHash = page => new URL(page.url()).hash,
  pageURL = page => page.url(),
  draftId = page => new URL(page.url()).searchParams.get('draft');
const element = (page, target) => (typeof target === 'string' ? page.locator(target) : target);
const onElement =
  method =>
  (page, target, ...args) =>
    element(page, target)[method](...args);
const countOf = onElement('count'),
  isVisible = onElement('isVisible'),
  enabled = onElement('isEnabled'),
  innerText = onElement('innerText');
const textOf = onElement('textContent'),
  inputValue = onElement('inputValue'),
  attrOf = onElement('getAttribute');
const inspectElement = onElement('evaluate'),
  pressOn = onElement('press'),
  focusOn = onElement('focus'),
  fillIn = onElement('fill');
const activate = (page, selector) => inspectElement(page, selector, button => button.click());
async function visible(page, target, ...options) {
  const node = element(page, target);
  await node.waitFor(...options);
  return node;
}
const canSubmit = page => page.waitForFunction(() => !document.querySelector('#share-submit').disabled);
const editorReady = page => page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
const exportResult = page => page.waitForFunction(() => document.querySelector('#export-status').textContent !== '');
const hasClock = page =>
  page.waitForFunction(() => /\d:\d\d\.\d/.test(document.querySelector('#timing-toggle').getAttribute('aria-label')));
const inLanguage = (page, lang) => page.waitForFunction(value => document.documentElement.lang === value, lang);
const setSeek = (page, time) =>
  page.evaluate(time => {
    const node = document.querySelector('#seek');
    node.value = String(time);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, time);
/** Wait for a full paint between applying a change and measuring the page. */
const afterPaint = page =>
  page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const onScreen = (page, viewport) => page.setViewportSize(viewport),
  readFrom = (page, ...args) => page.evaluate(...args);
const untilURL = (page, condition) => page.waitForURL(condition),
  waitFor = (page, ...args) => page.waitForFunction(...args);
const pressKey = (page, key) => page.keyboard.press(key);
const inputText = (page, text) => page.keyboard.insertText(text),
  selectValue = onElement('selectOption');
const hidden = (page, selector) => visible(page, selector, { state: 'hidden' }),
  attached = (page, selector) => visible(page, selector, { state: 'attached' });
const visit = (page, url) => page.goto(url),
  refresh = page => page.reload();
const inMode = (page, mode) =>
  page.waitForFunction(mode => document.querySelector('#editor').dataset.mode === mode, mode);
const focusedOn = (page, id) => page.waitForFunction(id => document.activeElement?.id === id, id);
const visitChart = (page, url, title) => steps(page, [visit, url], [untilTitle, title]),
  reloadChart = (page, title) => steps(page, refresh, [untilTitle, title]);
async function clickThrough(page, ...selectors) {
  for (const target of selectors) await element(page, target).click();
}
const clickAndWait = (page, trigger, target) => steps(page, trigger, [visible, target]);
async function closeLyricsDialog(page, button = '[data-close]') {
  const dialog = page.locator('#lyrics-dialog');
  await dialog.locator(button).click();
  await dialog.waitFor({ state: 'hidden' });
}
/** Every request to this site's API answered with an empty object. */
const emptyApi = (context, origin) =>
  context.route(
    url => url.origin === origin && url.pathname.startsWith('/api/'),
    route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  );
const draftKey = 'cheerbook.editor.draft.v2.fixture'; // Playwright sends this into the page. Init scripts must ignore nested player frames.
function storeDraft({ key, record, mode, local = {} }) {
  if (window !== window.top) return;
  localStorage.setItem(key, JSON.stringify({ ...record, version: 2, id: 'fixture', updatedAt: 1 }));
  for (const [key, value] of Object.entries(local)) {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  }
  if (mode) sessionStorage.setItem('cheerbook.editor.mode.v1', mode);
}
// Persistent setup repeats on navigation. A one-off write lets the editor change or remove the draft.
const seedDraft = (context, record, settings) =>
  context.addInitScript(storeDraft, { key: draftKey, record, ...settings });
const writeDraft = (page, record, settings) => page.evaluate(storeDraft, { key: draftKey, record, ...settings });
const videoLayout = { ignore: matrix.engineOwnErrors(engine) };
/** Start watching errors before navigation. Closing the returned handle closes its whole context. */
async function pageAt(context, url, options) {
  const page = await context.newPage(),
    assertNoErrors = matrix.watchPageErrors(page, options);
  page.setDefaultTimeout(8000);
  if (url) await page.goto(url);
  return {
    context,
    page,
    assertNoErrors,
    close: async () => {
      await context.close();
      assertNoErrors();
    },
  };
}
async function draftPage(
  browser,
  origin,
  options,
  { path = '/editor/', video, record = { chart: silentChart }, mode = 'edit' } = {}
) {
  const context = await siteContext(browser, origin, options, video);
  await seedDraft(context, record, { mode });
  return pageAt(context, origin + path);
}
const focused = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.nodeName);
/** Check page errors after the scenario and close its context even on failure. */ async function withPage(
  opened,
  check
) {
  const at = await opened;
  try {
    const result = await check(at.page, at);
    at.assertNoErrors();
    return result;
  } finally {
    await at.context.close();
  }
}
module.exports = {
  ...matrix,
  assert,
  expectAll,
  score,
  engine,
  build,
  serve,
  openSite,
  withSite,
  selectedCase,
  namedCases,
  siteChecks,
  youtube,
  silentWave,
  loadAudio,
  SONG_A,
  SONG_B,
  silentChart,
  FAKE_API,
  fakeApi,
  pageHash,
  pageURL,
  countOf,
  draftId,
  innerText,
  inputValue,
  isVisible,
  textOf,
  attrOf,
  canSubmit,
  editorReady,
  enabled,
  exportResult,
  hasClock,
  inLanguage,
  afterPaint,
  setSeek,
  onScreen,
  pressOn,
  inspectElement,
  activate,
  readFrom,
  untilURL,
  waitFor,
  steps,
  pressKey,
  inputText,
  selectValue,
  focusOn,
  fillIn,
  visible,
  hidden,
  attached,
  visit,
  refresh,
  inMode,
  focusedOn,
  clickThrough,
  clickAndWait,
  untilTitle,
  visitChart,
  reloadChart,
  localOnly,
  holdRoute,
  refuseStorage,
  siteContext,
  closeLyricsDialog,
  emptyApi,
  draftKey,
  seedDraft,
  writeDraft,
  pageAt,
  draftPage,
  focused,
  withPage,
  videoLayout,
};
