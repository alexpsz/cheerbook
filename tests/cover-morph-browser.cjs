// 封面变形的真实浏览器验收（不进入 npm test）。用合成数据自建网站：tests/fixtures/snapshot 的合成库，
// 再加一首路径不同、默认视频为 YouTube 的合成歌曲；在本机起一个按 _headers 加 CSP 的服务器；
// YouTube 的播放器脚本由测试替身代答（不联网，也不向第三方请求任何东西）。依次核对：
// 1. 键盘 Enter 打开卡片：首页 pageswap 时被点卡片的实际过渡名，与编辑器首帧的封面名配对，并按 cheer 路径断言歌曲；
// 2. 后退由往返缓存恢复（pageshow.persisted），不留过渡名；立即改点另一张，最终打开的是它，历史只多一条；
// 3. 封面上的“重试”：API 脚本请求失败才给重试；Enter 重试后焦点仍在同一个封面节点；请求仍在进行时
//    显示“正在连接 YouTube…”而不给重试；脚本到达后播放器接手，焦点交给播放器；
// 4. “减少动态”：不留封面记录、不画遮层、没有过渡。
// 5. 编辑器首帧被扣住太久（把 /editor/app.js 拖 5 秒），浏览器在 pagereveal 之前就放弃过渡：页面不报未处理的拒绝；
// 6. 首页脚本还没到就点封面：编辑器一端的过渡同样被浏览器放弃，也不报。
// 用法：PLAYWRIGHT_PATH=/path/to/playwright-core [BROWSER=chromium|webkit] node tests/cover-morph-browser.cjs
// 两个引擎都用 playwright-core 自带的浏览器（tests/browser-matrix.cjs 的 launchBrowser）；chromium 另去掉 Playwright 默认关闭往返缓存的参数。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buildSite } = require('../tools/build-site');
const { withoutEngineErrors, launchBrowser } = require('./browser-matrix.cjs');
const { makeRepo } = require('./helpers.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.BROWSER || 'chromium';

const ROOT = path.join(__dirname, '..');
const SONG_A = { path: '/cheers/合成组合/合成之歌/合成作者.cheer.json', title: '合成之歌' };
const SONG_B = { path: '/cheers/合成组合/封面之歌/合成作者.cheer.json', title: '封面之歌' };

/** The synthetic site: the snapshot library plus a second song whose default video is YouTube. */
function build() {
  const work = makeRepo({});
  fs.cpSync(path.join(ROOT, 'tests', 'fixtures', 'snapshot'), work, { recursive: true });
  const second = path.join(work, 'cheers', '合成组合', '封面之歌');
  fs.mkdirSync(second, { recursive: true });
  fs.writeFileSync(path.join(second, '合成作者.cheer.json'), JSON.stringify({
    format: 'liveglow-cheer', version: 1,
    song: { title: SONG_B.title, artist: '合成组合', duration: 150 },
    events: [{ start: 1, end: 3, kind: 'note', text: '举灯' }],
    videos: [{ platform: 'youtube', id: 'SynthCover1', kind: 'mv' }],
    credits: { authors: [{ name: '合成作者' }], permission: 'original' },
  }, null, 2));
  const out = path.join(work, '_site');
  buildSite(work, out);
  return { work, out };
}

/** A static server with the pages' CSP from _headers; pages may be kept for Back (no `no-store`). */
function serve(site) {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.xml': 'application/xml' };
  const policies = new Map();
  for (const block of fs.readFileSync(path.join(site, '_headers'), 'utf8').trim().split(/\n\s*\n/)) {
    const csp = /^\s+Content-Security-Policy: (.+)$/m.exec(block);
    if (csp) policies.set(block.split('\n')[0].trim(), csp[1]);
  }
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    // The share dialog reads the submission service's settings as it opens. A site key makes 投稿 usable, as on
    // the live site, so a screen of the dialog shows it as visitors do; nothing here loads the real challenge.
    if (pathname === '/api/submissions/config') {
      res.writeHead(200, { 'Content-Type': mime['.json'] });
      res.end(JSON.stringify({ siteKey: 'fixture' }));
      return;
    }
    let file = path.join(site, pathname);
    if (pathname.endsWith('/')) file = path.join(file, 'index.html');
    if (!file.startsWith(site) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    const ext = path.extname(file);
    const headers = { 'Content-Type': mime[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (ext === '.html') headers['Content-Security-Policy'] = policies.get(pathname) || (pathname.startsWith('/embed/') && policies.get('/embed/*')) || policies.get('/*');
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** The site `make` builds (default: the synthetic one) served here, and this run's browser: what `make` returned
 *  ({ work, out, … }) with { browser, origin, close }. */
async function openSite({ make = build, chromiumOptions } = {}) {
  const site = { ...make(), async close() { await site.browser?.close(); site.server?.close(); fs.rmSync(site.work, { recursive: true, force: true }); } };
  try {
    site.server = await serve(site.out);
    site.origin = 'http://127.0.0.1:' + site.server.address().port;
    site.browser = await launchBrowser(pw, process.env.BROWSER, chromiumOptions);
    return site;
  } catch (error) {
    await site.close();
    throw error;
  }
}
/** Runs one regression, `check(browser, origin, site)`, on openSite(options) and cleans up; a failure fails the run. */
function withSite(check, options) {
  return openSite(options).then(async site => { try { await check(site.browser, site.origin, site); } finally { await site.close(); } })
    .catch(error => { console.error(error); process.exitCode = 1; });
}

// A stand-in for YouTube's IFrame Player API: an empty frame, ready `ready` ms after, paused, `duration` s long.
// With `expose` the player is the page's `testPlayer`, so a test sets the video's time (`testPlayer.time`).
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
      setTimeout(() => options.events.onReady({ target: this }), ${ready});
    }
    getCurrentTime() { return this.time; } getPlayerState() { return PlayerState.PAUSED; } getPlaybackRate() { return 1; }
    getDuration() { return ${duration}; } playVideo() {} pauseVideo() {} seekTo(time) { this.time = time; } setPlaybackRate() {} destroy() {}
  }
  window.YT = { Player, PlayerState };
  if (typeof window.onYouTubeIframeAPIReady === 'function') window.onYouTubeIframeAPIReady();
})();`;
const FAKE_API = fakeApi();

// `seconds` of silent mono PCM, taken by the editor's ordinary audio file input.
function silentWave(seconds) {
  const size = seconds * 8000 * 2, wav = Buffer.alloc(44 + size);
  wav.write('RIFF'); wav.writeUInt32LE(36 + size, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(size, 40);
  return wav;
}

/** Every request to YouTube: the player script by `api(route)` (default: the stand-in), anything else refused. */
async function youtube(context, api = route => route.fulfill({ contentType: 'text/javascript', body: FAKE_API })) {
  await context.route(/^https:\/\/([a-z0-9-]+\.)*(youtube\.com|ytimg\.com|youtube-nocookie\.com)\//, route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://i.ytimg.com' && /^\/vi\/[\w-]{11}\/(?:mq|hq|sd|maxres)default\.jpg$/.test(url.pathname)) {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="teal"/></svg>' });
    }
    if (url.href === 'https://www.youtube.com/iframe_api') return api(route);
    if (url.origin === 'https://www.youtube.com' && /^\/embed\/[\w-]{11}$/.test(url.pathname)) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<body style="background:#161616;color:white;display:grid;place-items:center;font:16px system-ui">YouTube · ' + url.pathname.slice(7) + '</body>' });
    }
    return route.abort();
  });
}

/** On the home page: the transition names on its covers as it is left, and whether Back brought it from the cache. */
async function watch(page) {
  await page.addInitScript(() => {
    if (location.pathname === '/') {
      addEventListener('pageswap', event => {
        const named = [...document.querySelectorAll('a.cover')].filter(cover => getComputedStyle(cover).viewTransitionName === 'cb-cover');
        sessionStorage.setItem('test.swap', JSON.stringify({ transition: !!event.viewTransition, named: named.map(cover => decodeURIComponent(new URL(cover.href).searchParams.get('cheer'))) }));
      });
      addEventListener('pageshow', event => { sessionStorage.setItem('test.show', JSON.stringify({ persisted: event.persisted })); });
    }
    if (location.pathname === '/editor/') {
      window.__reveal = null;
      addEventListener('pagereveal', event => {
        const cover = document.getElementById('video-cover');
        const record = window.__reveal = { transition: !!event.viewTransition, cover: !!cover, named: cover ? getComputedStyle(cover).viewTransitionName : null, paired: null };
        // `ready` settles once old and new are paired and animating; a skipped transition rejects it.
        event.viewTransition?.ready.then(() => { record.paired = true; }, () => { record.paired = false; });
      });
    }
  });
}

/** The cheer a cover link opens, as the library path (the link carries it encoded). */
const cheerOf = href => decodeURIComponent(new URL(href, 'http://x').searchParams.get('cheer'));

/** Focuses the visible cover of `song`'s card and presses Enter. */
async function openByEnter(page, song) {
  const links = page.locator('a.cover[data-video]:visible');
  const hrefs = await links.evaluateAll(all => all.map(link => link.getAttribute('href')));
  const index = hrefs.findIndex(href => cheerOf(href) === song.path);
  assert.ok(index >= 0, `a card with a video for ${song.path}`);
  await links.nth(index).focus();
  await page.keyboard.press('Enter');
}

/** The editor has opened `song`, by its path in the address, and shows it. */
async function opened(page, song) {
  await page.waitForURL(url => url.pathname === '/editor/' && cheerOf(url.href) === song.path);
  await page.waitForFunction(title => document.getElementById('song-summary-text')?.textContent.includes(title), song.title, { timeout: 10000 });
}

const namesLeft = page => page.evaluate(() => [...document.querySelectorAll('a.cover')].filter(cover => getComputedStyle(cover).viewTransitionName !== 'none').length);

async function main(browser, site) {
  const errors = [];
  const results = [];
  const newPage = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1512, height: 827 }, ...options });
    await context.route('**/*', route => new URL(route.request().url()).origin === site ? route.continue() : route.abort());
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await watch(page);
    return { context, page };
  };
  // 1. Enter on a cover: the card the home page named as it left is the one the editor's first frame shows.
  {
    const { context, page } = await newPage();
    await youtube(context);
    await page.goto(site + '/');
    const startLength = await page.evaluate(() => history.length);
    await openByEnter(page, SONG_A);
    await opened(page, SONG_A);
    await page.waitForFunction(() => window.__reveal && window.__reveal.paired !== null, null, { timeout: 5000 });
    const swap = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test.swap')));
    const reveal = await page.evaluate(() => window.__reveal);
    assert.deepEqual(swap, { transition: true, named: [SONG_A.path] }, 'the home page named exactly the clicked card as it left');
    assert.deepEqual(reveal, { transition: true, cover: true, named: 'cb-cover', paired: true }, 'the first frame has the same name and pairs');
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-cover-morph') && !document.getElementById('video-cover'), null, { timeout: 5000 });
    results.push('1 首页 pageswap 命名被点卡片，与编辑器首帧配对；cheer 路径正确');

    // 2. Back from the cache, then at once Enter on another card: that one opens, by its own transition.
    await page.evaluate(() => sessionStorage.removeItem('test.show'));
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForURL(site + '/', { waitUntil: 'commit' });
    await page.waitForFunction(() => sessionStorage.getItem('test.show') !== null);
    const show = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test.show')));
    // Playwright's own WebKit never keeps a page for Back (and has no switch for it): there the page loads again,
    // and the rest still holds; Chrome must restore it from the cache.
    if (engine !== 'webkit') assert.equal(show.persisted, true, 'Back restored the home page from the back/forward cache');
    assert.equal(await namesLeft(page), 0, 'no transition name left on the home page after Back');
    await openByEnter(page, SONG_B);
    await opened(page, SONG_B);
    await page.waitForFunction(() => window.__reveal && window.__reveal.paired !== null, null, { timeout: 5000 });
    const again = await page.evaluate(() => ({ swap: JSON.parse(sessionStorage.getItem('test.swap')), reveal: window.__reveal, length: history.length, note: sessionStorage.getItem('cheerbook.cover.v1') }));
    assert.deepEqual(again.swap, { transition: true, named: [SONG_B.path] }, 'only the second card was named');
    assert.equal(again.reveal.paired, true);
    assert.equal(again.length, startLength + 1, 'Back then a new link replaces the forward entry: home and one editor');
    assert.equal(again.note, null, 'the note is used once');
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForURL(site + '/', { waitUntil: 'commit' });
    assert.equal(await namesLeft(page), 0);
    results.push(`2 后退${show.persisted ? '由往返缓存恢复（persisted: true）' : '重新加载（persisted: false，Playwright 的 WebKit 不保留往返缓存）'}，无残留名；改点另一张打开的是它，历史只多一条`);
    await context.close();
  }

  // 3. The cover's retry: offered after the script failed; the focused cover node stays; while connecting, no retry.
  {
    const { context, page } = await newPage();
    let calls = 0, held = null;
    await youtube(context, route => {
      calls += 1;
      if (calls === 1) return route.abort();
      held = route; // the second request stays out until released below
      return undefined;
    });
    await page.goto(site + '/');
    await openByEnter(page, SONG_A);
    await opened(page, SONG_A);
    const retry = page.locator('#video-cover .video-cover-problem button');
    await retry.waitFor({ timeout: 8000 });
    await retry.focus();
    await page.evaluate(() => { window.__coverNode = document.getElementById('video-cover'); });
    await page.keyboard.press('Enter');
    for (let i = 0; !held && i < 50; i++) await page.waitForTimeout(100);
    const during = await page.evaluate(() => ({ same: document.activeElement === window.__coverNode, connected: window.__coverNode.isConnected, label: window.__coverNode.getAttribute('aria-label') }));
    assert.deepEqual(during, { same: true, connected: true, label: '正在连接 YouTube…' }, 'focus stays on the same cover node while the video loads again');
    assert.ok(held, 'the retry asked for the player script again');
    // Nothing ready after the wait, but the script is still on its way: connecting, and no retry offered.
    await page.waitForSelector('#video-cover .video-cover-problem[data-kind="connecting"]', { timeout: 8000 });
    const connecting = await page.evaluate(() => {
      const box = document.querySelector('#video-cover .video-cover-problem');
      return { text: box.querySelector('p').textContent, buttons: box.querySelectorAll('button').length, links: box.querySelectorAll('a').length, same: document.getElementById('video-cover') === window.__coverNode };
    });
    assert.deepEqual(connecting, { text: '正在连接 YouTube…', buttons: 0, links: 1, same: true });
    // The script arrives: the player takes over, and focus goes to it.
    await held.fulfill({ contentType: 'text/javascript', body: FAKE_API });
    await page.waitForFunction(() => !document.getElementById('video-cover'), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'IFRAME', 'focus handed to the player');
    results.push('3 失败才给重试；Enter 重试焦点留在同一封面节点；连接中显示“正在连接 YouTube…”无重试；脚本到达后焦点交给播放器');
    await context.close();
  }

  // 4. Less motion: Enter still opens the video, with no cover note and nothing drawn over the player.
  {
    const { context, page } = await newPage({ reducedMotion: 'reduce' });
    await youtube(context);
    await page.goto(site + '/');
    // First held on the home page (the page's own listener runs first, in the capture phase): what did the click leave?
    await page.evaluate(() => {
      window.__hold = event => { event.preventDefault(); window.__left = { note: sessionStorage.getItem('cheerbook.cover.v1'), play: sessionStorage.getItem('cheerbook.play.v1') }; };
      addEventListener('click', window.__hold);
    });
    await openByEnter(page, SONG_A);
    const left = await page.evaluate(() => { removeEventListener('click', window.__hold); return window.__left; });
    assert.equal(left.note, null, 'no cover note under reduced motion');
    assert.equal(left.play, null, 'an ordinary cover needs no session record under reduced motion');
    await openByEnter(page, SONG_A);
    await opened(page, SONG_A);
    const reveal = await page.evaluate(() => window.__reveal);
    assert.equal(reveal.transition, false);
    assert.equal(reveal.cover, false);
    results.push('4 减少动态：无封面记录、无遮层、无过渡');
    await context.close();
  }

  // 5. The first frame is held longer than the browser waits: it gives the transition up before `pagereveal`,
  // which then carries none. The rejection of that transition's `ready` must not surface as a page error.
  {
    const { context, page } = await newPage();
    await youtube(context);
    await page.goto(site + '/');
    const before = errors.length;
    await context.route(url => url.origin === site && url.pathname === '/editor/app.js', async route => {
      await new Promise(resolve => setTimeout(resolve, 5000));
      await route.continue();
    });
    await openByEnter(page, SONG_A);
    await page.waitForFunction(() => location.pathname === '/editor/' && window.__reveal, null, { timeout: 30000 });
    await opened(page, SONG_A);
    // Chrome gives up after about four seconds; this proves the path was taken, not passed by.
    if (engine !== 'webkit') assert.equal((await page.evaluate(() => window.__reveal)).transition, false, 'the browser gave the transition up first');
    assert.deepEqual(errors.slice(before), [], 'a transition given up before the first frame is not reported');
    results.push('5 首帧被扣住到浏览器放弃过渡：不报未处理的拒绝');
    await context.close();
  }

  // 6. A cover pressed before the home page's script arrived: nothing skipped or named that transition, and
  // the browser drops it on the editor's side.
  {
    const { context, page } = await newPage();
    await youtube(context);
    await context.route(url => url.origin === site && url.pathname === '/browse.js', () => {});
    const before = errors.length;
    await page.goto(site + '/', { waitUntil: 'commit' });
    await page.locator('a.cover[data-video]:visible').first().waitFor();
    await openByEnter(page, SONG_A);
    await opened(page, SONG_A);
    await page.waitForFunction(() => window.__reveal, null, { timeout: 10000 });
    // The rejection follows the reveal by a moment.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 300))));
    assert.deepEqual(errors.slice(before), [], 'a transition the home page never prepared is not reported');
    results.push('6 首页脚本未到就点封面：不报未处理的拒绝');
    await context.close();
  }
  // WebKit reports a ResizeObserver loop when the editor lays out a video a home-page click loads, before this
  // feature too: harmless, and not this check's concern.
  assert.deepEqual(withoutEngineErrors(errors, engine), [], 'no page errors');
  for (const line of results) console.log(line);
  console.log(`封面变形真实浏览器验收通过（${engine}）。`);
}

module.exports = { build, serve, openSite, withSite, youtube, silentWave, openByEnter, SONG_A, SONG_B, FAKE_API, fakeApi };
if (require.main === module) withSite(main, { chromiumOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });
