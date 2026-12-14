'use strict'; // 用合成网站核对首页和歌曲页的 MyPick 链接。记录并拦截外站请求，避免访问真实网站。
const {
  assert,
  expectAll,
  engine,
  withSite,
  common,
  phrase: word,
  watchPageErrors,
  assertAccessibleNames,
  steps,
  visit,
  countOf,
} = require('./browser-page.cjs');
const { builtSite, chart, jsonAt } = require('./helpers.cjs'),
  M = require('../tools/mypick');
const TITLE = '合成 曲目';
function build() {
  const { root: work, out } = builtSite({
    [`cheers/nearly-equal-joy/${TITLE}/合成作者.cheer.json`]: chart(
      { title: TITLE, artist: 'nearly-equal-joy', duration: 120 },
      '合成作者'
    ),
    'cheers/合成组合/别的歌/合成作者.cheer.json': chart(
      { title: '别的歌', artist: '合成组合', duration: 90 },
      '合成作者'
    ),
  });
  const index = jsonAt(out, 'index.json'),
    page = folder => index.cheers.find(entry => entry.path.startsWith(`cheers/${folder}/`)).songPage;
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
  expectAll
    .equal(page.url(), before, '原页面不应离开')
    .deepEqual([...new Set([...outside, request.url()])], [request.url()], '新标签页应只请求一个外站地址');
  return request.url();
}
async function review(browser, origin, site, combo) {
  const { viewport, colorScheme, locale, reducedMotion, isMobile = false, hasTouch = false } = combo;
  const label = `${viewport.width}×${viewport.height} ${colorScheme} ${locale}`;
  const context = await browser.newContext({
    viewport,
    colorScheme,
    locale,
    reducedMotion,
    hasTouch,
    ...(engine === 'chromium' ? { isMobile } : {}),
  });
  const outside = [];
  try {
    await context.route(
      url => url.origin !== origin,
      route => {
        outside.push(route.request().url());
        return route.abort();
      }
    );
    const page = await context.newPage(),
      noErrors = watchPageErrors(page);
    const ready = () =>
      page.waitForFunction(
        lang => document.documentElement.lang === lang && !document.documentElement.hasAttribute('data-locale-pending'),
        locale
      );
    const fits = async () =>
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        label + '：页面出现了横向滚动'
      );

    await steps(page, [visit, origin + '/'], ready); // 1. 首页帮助区。
    const sister = page.locator('.home-help nav.help-sister');
    assert.equal(await sister.isVisible(), false, label + '：帮助区收起时不应看到 MyPick 链接');
    await page.locator('.home-help summary').click();
    await sister.waitFor({ state: 'visible' });
    const links = sister.locator('a');
    assert.deepEqual(
      await links.evaluateAll(list => list.map(a => [a.textContent, a.href, a.target, a.rel])),
      M.siteList().map(entry => ['MyPick ' + entry.name, entry.url, '_blank', 'noopener noreferrer']),
      label
    );
    assert.equal(
      (await page.locator('.home-help .help-notes p').last().innerText()).trim(),
      word(locale, 'site', 'site.home.mypick'),
      label
    );
    for (const link of await links.all()) {
      const box = await link.boundingBox();
      if (hasTouch) assert.ok(box.height >= 44, `${label}：${await link.textContent()} 的点按高度只有 ${box.height}px`);
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `${label}：${await link.textContent()} 超出了窗口`);
    }
    await fits();
    await assertAccessibleNames(page);
    const first = M.siteList()[0]; // 2. 在新标签页打开，原页不动。
    assert.equal(await opensInNewTab(context, page, links.first(), origin, outside), first.url, label);
    await steps(page, [visit, origin + site.groupSong], ready); // 3. 三个组合各一首歌的歌曲页。
    const related = page.locator('.hero .related a');
    assert.equal((await related.innerText()).trim(), word(locale, 'pages', 'pages.song.mypick'), label);
    assert.equal(
      (await page.locator('.hero .related .meta').innerText()).trim(),
      word(locale, 'pages', 'pages.song.mypickNote'),
      label
    );
    const expected = M.songSearchURL('nearly-equal-joy', TITLE);
    assert.deepEqual(
      await related.evaluate(a => [a.href, a.target, a.rel]),
      [expected, '_blank', 'noopener noreferrer'],
      label
    );
    const box = await related.boundingBox();
    if (hasTouch) assert.ok(box.height >= 44, `${label}：歌曲页链接的点按高度只有 ${box.height}px`);
    const byline = await page.locator('.hero .byline').boundingBox(),
      versions = await page.locator('#versions').boundingBox(); // 链接排在艺人名之下、应援列表之上。
    assert.ok(
      box.y >= byline.y + byline.height - 1 && box.y + box.height <= versions.y + 1,
      label + '：链接应在艺人名与应援列表之间'
    );
    await fits();
    await assertAccessibleNames(page);
    const asked = new URL(await opensInNewTab(context, page, related, origin, outside));
    expectAll
      .equal(asked.origin + asked.pathname, 'https://mypick-nearly-equal-joy.kozueginko.com/songs/', label)
      .equal(asked.searchParams.get('q'), TITLE, label);

    await page.goto(origin + site.otherSong); // 别的艺人的歌曲页没有这个链接。
    expectAll
      .equal(await steps(page, ready, [countOf, '.hero .related']), 0, label)
      .equal(await countOf(page, 'a[href*="mypick"]'), 0, label);
    noErrors();
  } finally {
    await context.close();
  }
}
withSite(
  async (browser, origin, site) => {
    for (const combo of common) {
      await review(browser, origin, site, combo);
      console.log('通过', `${combo.viewport.width}×${combo.viewport.height}`, combo.colorScheme, combo.locale);
    }
  },
  { make: build }
);
