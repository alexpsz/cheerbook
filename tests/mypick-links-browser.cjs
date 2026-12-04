// CheerBook 到 MyPick 的两处链接的真实浏览器验收（不进入 npm test）。合成数据自建网站，本机服务器按
// _headers 加 CSP；对外站的请求一律拦下并记下地址，不真的连 MyPick。按 tests/browser-matrix.cjs 的四种常用组合
// （窗口、配色、语言、减少动态）依次核对：
// 1. 首页“关于与帮助”点开后有一句说明和三个 MyPick 链接，文字是该语言的词条，页面不出现横向滚动；
//    触屏下每个链接的点按高度不小于 44px；控件都有读屏名称；
// 2. 点一个链接：在新标签页打开对应站点的首页，原来的页面留在原地；
// 3. 三团歌曲的歌曲页标题下有“在 MyPick 看这首歌的资料”，点开是该团歌曲目录带歌名搜索；别的艺人的歌曲页没有；
// 4. 全程页面没有报错（含 CSP 拦截）。
// 用法：PLAYWRIGHT_PATH=/path/to/playwright-core [BROWSER=chromium|webkit] node tests/mypick-links-browser.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSite } = require('../tools/build-site');
const { serve } = require('./cover-morph-browser.cjs');
const matrix = require('./browser-matrix.cjs');
const M = require('../tools/mypick');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.BROWSER || 'chromium';

const ROOT = path.join(__dirname, '..');
const TITLE = '合成 曲目';
const word = (locale, namespace, key) => {
  const value = require(`../i18n/${locale}/${namespace}.json`).messages[key];
  return typeof value === 'string' ? value : value.text;
};

function build() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-mypick-'));
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(ROOT, dir), path.join(work, dir), { recursive: true });
  const chart = song => ({ format: 'liveglow-cheer', version: 1, song, events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }], credits: { authors: [{ name: '合成作者' }], permission: 'original' } });
  for (const [folder, song] of [[`nearly-equal-joy/${TITLE}`, { title: TITLE, artist: 'nearly-equal-joy', duration: 120 }], ['合成组合/别的歌', { title: '别的歌', artist: '合成组合', duration: 90 }]]) {
    fs.mkdirSync(path.join(work, 'cheers', folder), { recursive: true });
    fs.writeFileSync(path.join(work, 'cheers', folder, '合成作者.cheer.json'), JSON.stringify(chart(song), null, 2));
  }
  const out = path.join(work, '_site');
  buildSite(work, out);
  const index = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
  const page = folder => index.cheers.find(entry => entry.path.startsWith(`cheers/${folder}/`)).songPage;
  return { work, out, groupSong: page('nearly-equal-joy'), otherSong: page('合成组合') };
}

/** Clicks `link` and returns the outside address the new tab asked for; the page that was clicked stays put. */
async function opensInNewTab(context, page, link, origin, outside) {
  const before = page.url();
  outside.length = 0;
  const [popup, request] = await Promise.all([
    context.waitForEvent('page'),
    context.waitForEvent('request', asked => new URL(asked.url()).origin !== origin),
    link.click(),
  ]);
  assert.notEqual(request.frame().page(), page, '外站地址应由新标签页请求，不是原页面');
  await popup.close();
  assert.equal(page.url(), before, '原页面不应离开');
  assert.deepEqual([...new Set([...outside, request.url()])], [request.url()], '新标签页应只请求一个外站地址');
  return request.url();
}

async function review(browser, origin, site, combo) {
  const { viewport, colorScheme, locale, reducedMotion, isMobile = false, hasTouch = false } = combo;
  const label = `${viewport.width}×${viewport.height} ${colorScheme} ${locale}`;
  const context = await browser.newContext({ viewport, colorScheme, locale, reducedMotion, hasTouch, ...(engine === 'chromium' ? { isMobile } : {}) });
  const outside = [];
  try {
    await context.route(url => url.origin !== origin, route => { outside.push(route.request().url()); return route.abort(); });
    const page = await context.newPage();
    const noErrors = matrix.watchPageErrors(page);
    const ready = () => page.waitForFunction(lang => document.documentElement.lang === lang && !document.documentElement.hasAttribute('data-locale-pending'), locale);
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), label + '：页面出现了横向滚动');

    // 1. 首页的帮助区。
    await page.goto(origin + '/');
    await ready();
    const sister = page.locator('.home-help nav.help-sister');
    assert.equal(await sister.isVisible(), false, label + '：帮助区收起时不应看到 MyPick 链接');
    await page.locator('.home-help summary').click();
    await sister.waitFor({ state: 'visible' });
    const links = sister.locator('a');
    assert.deepEqual(await links.evaluateAll(list => list.map(a => [a.textContent, a.href, a.target, a.rel])),
      M.siteList().map(entry => ['MyPick ' + entry.name, entry.url, '_blank', 'noopener noreferrer']), label);
    assert.equal((await page.locator('.home-help .help-notes p').last().innerText()).trim(), word(locale, 'site', 'site.home.mypick'), label);
    for (const link of await links.all()) {
      const box = await link.boundingBox();
      if (hasTouch) assert.ok(box.height >= 44, `${label}：${await link.textContent()} 的点按高度只有 ${box.height}px`);
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `${label}：${await link.textContent()} 超出了窗口`);
    }
    await fits();
    await matrix.assertAccessibleNames(page);
    // 2. 新标签页打开，原页面不动。
    const first = M.siteList()[0];
    assert.equal(await opensInNewTab(context, page, links.first(), origin, outside), first.url, label);

    // 3. 三团歌曲的歌曲页。
    await page.goto(origin + site.groupSong);
    await ready();
    const related = page.locator('.hero .related a');
    assert.equal((await related.innerText()).trim(), word(locale, 'pages', 'pages.song.mypick'), label);
    assert.equal((await page.locator('.hero .related .meta').innerText()).trim(), word(locale, 'pages', 'pages.song.mypickNote'), label);
    const expected = M.songSearchURL('nearly-equal-joy', TITLE);
    assert.deepEqual(await related.evaluate(a => [a.href, a.target, a.rel]), [expected, '_blank', 'noopener noreferrer'], label);
    const box = await related.boundingBox();
    if (hasTouch) assert.ok(box.height >= 44, `${label}：歌曲页链接的点按高度只有 ${box.height}px`);
    // 链接排在艺人名之下、应援列表之上。
    const byline = await page.locator('.hero .byline').boundingBox(), versions = await page.locator('#versions').boundingBox();
    assert.ok(box.y >= byline.y + byline.height - 1 && box.y + box.height <= versions.y + 1, label + '：链接应在艺人名与应援列表之间');
    await fits();
    await matrix.assertAccessibleNames(page);
    const asked = new URL(await opensInNewTab(context, page, related, origin, outside));
    assert.equal(asked.origin + asked.pathname, 'https://mypick-nearly-equal-joy.kozueginko.com/songs/', label);
    assert.equal(asked.searchParams.get('q'), TITLE, label);

    // 别的艺人的歌曲页没有这个链接。
    await page.goto(origin + site.otherSong);
    await ready();
    assert.equal(await page.locator('.hero .related').count(), 0, label);
    assert.equal(await page.locator('a[href*="mypick"]').count(), 0, label);
    noErrors();
  } finally {
    await context.close();
  }
}

async function run() {
  const site = build();
  const server = await serve(site.out);
  let browser;
  try {
    browser = engine === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const combo of matrix.common) {
      await review(browser, origin, site, combo);
      console.log('通过', `${combo.viewport.width}×${combo.viewport.height}`, combo.colorScheme, combo.locale);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(site.work, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
