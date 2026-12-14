'use strict'; // A hidden timestamp once confined phone text to its 52px column. Check the actual available width.
const {
  score,
  assert,
  withSite,
  desktop,
  phone,
  engine,
  collectPageErrors,
  engineOwnErrors,
  siteContext,
  activate,
  steps,
  waitFor,
  afterPaint,
} = require('./browser-page.cjs');
const chart = score({ title: 'Synthetic Watch Song', artist: 'Synthetic Group', duration: 120 }, 'Synthetic Maker', {
  events: [
    { start: 1, end: 3, kind: 'note', text: '合成提示：副歌前把应援棒换成红色，听到鼓点再一起举高' },
    { start: 10, end: 14, kind: 'call', text: '合成甲！合成乙！合成丙！' },
    { start: 22, end: 30, kind: 'mix', text: 'あー！合成タイガー！合成ファイヤー！合成サイバー！' },
  ],
});
withSite(async (browser, origin) => {
  const webkit = engine === 'webkit';
  for (const viewport of [desktop[0], desktop[2], phone.portrait, phone.landscape]) {
    const mobile = viewport === phone.portrait || viewport === phone.landscape;
    const context = await siteContext(browser, origin, { viewport, hasTouch: mobile, isMobile: mobile && !webkit });
    const page = await context.newPage(),
      errors = collectPageErrors(page, { ignore: engineOwnErrors(engine, mobile) });
    page.setDefaultTimeout(8000);
    await page.goto(origin + '/editor/');
    await page.locator('#cheer-file').setInputFiles({
      name: 'watch.cheer.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(chart)),
    });
    await steps(
      page,
      [waitFor, () => document.querySelectorAll('#timeline .row').length >= 3],
      [activate, '#mode-watch']
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#editor').dataset.mode === 'watch' &&
        document.querySelector('#editor').dataset.lyrics === 'none'
    );
    await afterPaint(page); // Wait two frames for mode styles and layout before measuring columns.
    const where = `${viewport.width}x${viewport.height}`;
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('#timeline .row')].map(row => {
        const body = row.querySelector('.body'),
          time = row.querySelector('.time');
        return {
          row: row.getBoundingClientRect().width,
          body: body.getBoundingClientRect().width,
          lines: Math.round(
            body.getBoundingClientRect().height / parseFloat(getComputedStyle(body).lineHeight || '20')
          ),
          time: time ? getComputedStyle(time).display !== 'none' : false,
        };
      })
    );
    assert.ok(rows.length >= 3, `${where}: the list shows the cheers`);
    for (const [index, row] of rows.entries()) {
      assert.ok(
        row.body >= row.row * 0.6,
        `${where}: row ${index + 1} gives its words ${Math.round(row.body)} of ${Math.round(row.row)}px`
      );
      assert.equal(row.time, false, `${where}: row ${index + 1} shows no time column`);
    }
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      `${where}: no sideways scrolling`
    );
    await context.close();
    assert.deepEqual(errors, []);
  }
  console.log('watch list columns: ok');
});
