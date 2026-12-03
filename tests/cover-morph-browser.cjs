// 封面变形的真实浏览器验收（不进入 npm test）：用键盘 Enter 打开卡片，核对编辑器首帧与首页封面配对成功，
// 后退后立即改点另一张，断言最终打开的歌曲、浏览历史与残留过渡名；再在“减少动态”下确认不留封面、不画遮层。
// node tools/build-site.js 后，在 _site 上启动任一保留 _headers CSP 的本地服务器，然后：
// PLAYWRIGHT_PATH=/path/to/playwright-core [BROWSER=chromium|webkit] [SITE=http://127.0.0.1:8787] node tests/cover-morph-browser.cjs
// chromium 用本机 Chrome（channel: chrome）；webkit 用 playwright 自带的 WebKit，版本须与 playwright-core 对应。
'use strict';
const assert = require('node:assert/strict');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.BROWSER || 'chromium';
const site = process.env.SITE || 'http://127.0.0.1:8787';

async function launch() {
  return engine === 'webkit' ? pw.webkit.launch() : pw.chromium.launch({ channel: 'chrome' });
}

/** What the editor saw as it was revealed: the transition, whether it paired the cover, the cover itself. */
async function watchReveal(page) {
  await page.addInitScript(() => {
    if (location.pathname !== '/editor/') return;
    window.__reveal = null;
    addEventListener('pagereveal', event => {
      const cover = document.getElementById('video-cover');
      const named = cover ? getComputedStyle(cover).viewTransitionName : null;
      const record = window.__reveal = { transition: !!event.viewTransition, cover: !!cover, named, paired: null };
      // `ready` settles once the browser has paired old and new and started animating; a skipped one rejects.
      event.viewTransition?.ready.then(() => { record.paired = true; }, () => { record.paired = false; });
    });
  });
}

async function openByEnter(page, index) {
  const tile = page.locator('.tile:has(a.cover[data-video])').nth(index);
  const cover = tile.locator('a.cover');
  const title = (await tile.locator('h3').textContent()).trim();
  await cover.focus();
  await page.keyboard.press('Enter');
  return title;
}

async function main() {
  const browser = await launch();
  const errors = [];
  try {
    // 1. Enter on a cover: the first frame of the editor pairs with the home page's cover.
    const context = await browser.newContext({ viewport: { width: 1512, height: 827 } });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await watchReveal(page);
    await page.goto(site + '/');
    const startLength = await page.evaluate(() => history.length);
    const first = await openByEnter(page, 1);
    await page.waitForURL(/\/editor\//);
    await page.waitForFunction(() => window.__reveal && window.__reveal.paired !== null, null, { timeout: 5000 });
    const reveal = await page.evaluate(() => window.__reveal);
    assert.deepEqual(reveal, { transition: true, cover: true, named: 'cb-cover', paired: true }, 'first frame pairs with the clicked cover');
    await page.waitForFunction(title => document.getElementById('song-summary-text')?.textContent.includes(title), first, { timeout: 10000 });
    // The transition's name does not outlive it.
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-cover-morph'), null, { timeout: 5000 });

    // 2. Back, then at once Enter on another card: the second one is what opens, by its own transition.
    await page.goBack();
    await page.waitForURL(site + '/');
    const named = await page.evaluate(() => [...document.querySelectorAll('a.cover')].filter(cover => cover.style.viewTransitionName).length);
    assert.equal(named, 0, 'no transition name left on the home page after Back');
    const second = await openByEnter(page, 2);
    await page.waitForURL(/\/editor\//);
    await page.waitForFunction(title => document.getElementById('song-summary-text')?.textContent.includes(title), second, { timeout: 10000 });
    assert.notEqual(first, second);
    const after = await page.evaluate(() => ({ reveal: window.__reveal, length: history.length, note: sessionStorage.getItem('cheerbook.cover.v1') }));
    assert.equal(after.reveal.transition, true);
    assert.equal(after.reveal.cover, true);
    assert.equal(after.length, startLength + 1, 'Back then a new link replaces the forward entry: home and one editor');
    assert.equal(after.note, null, 'the note is used once');
    await page.goBack();
    await page.waitForURL(site + '/');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('a.cover')].filter(cover => cover.style.viewTransitionName).length), 0);
    await context.close();

    // 3. Less motion: Enter still opens the video, with no cover note and nothing drawn over the player.
    const calm = await browser.newContext({ viewport: { width: 1512, height: 827 }, reducedMotion: 'reduce' });
    const still = await calm.newPage();
    still.on('pageerror', error => errors.push(error.message));
    await watchReveal(still);
    await still.goto(site + '/');
    // First held on the home page (the page's own listener runs first, in the capture phase): what did the click leave?
    await still.evaluate(() => {
      window.__hold = event => { event.preventDefault(); window.__left = { note: sessionStorage.getItem('cheerbook.cover.v1'), play: sessionStorage.getItem('cheerbook.play.v1') }; };
      addEventListener('click', window.__hold);
    });
    await openByEnter(still, 1);
    const left = await still.evaluate(() => { removeEventListener('click', window.__hold); return window.__left; });
    assert.equal(left.note, null, 'no cover note under reduced motion');
    assert.notEqual(left.play, null, 'the choice to play the video is still passed on');
    await openByEnter(still, 1);
    await still.waitForURL(/\/editor\//);
    const calmReveal = await still.evaluate(() => window.__reveal);
    assert.equal(calmReveal.transition, false);
    assert.equal(calmReveal.cover, false);
    await calm.close();
  } finally {
    await browser.close();
  }
  // WebKit reports a ResizeObserver loop when the editor lays out a video a home-page click loads, before this line
  // too: harmless, and not this check's concern.
  assert.deepEqual(errors.filter(message => !/^ResizeObserver loop completed with undelivered notifications\.$/.test(message)), [], 'no page errors');
  console.log(`封面变形真实浏览器验收通过（${engine}）。`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
