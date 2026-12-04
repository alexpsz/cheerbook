// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Watching a chart with no lyrics loaded, the list of cheers is the whole page: on every layout the
// words of a cheer get most of the row's width. On the phone they once fell into the 52px time
// column (the time was hidden by a rule written for the wide layout) and broke every few characters.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, phone, watchPageErrors } = require('./browser-matrix.cjs');

const chart = {
  format: 'liveglow-cheer', version: 1, song: { title: 'Synthetic Watch Song', artist: 'Synthetic Group', duration: 120 },
  events: [
    { start: 1, end: 3, kind: 'note', text: '合成提示：副歌前把应援棒换成红色，听到鼓点再一起举高' },
    { start: 10, end: 14, kind: 'call', text: '合成甲！合成乙！合成丙！' },
    { start: 22, end: 30, kind: 'mix', text: 'あー！合成タイガー！合成ファイヤー！合成サイバー！' },
  ],
  credits: { authors: [{ name: 'Synthetic Maker' }], permission: 'original' },
};

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    const webkit = process.env.BROWSER === 'webkit';
    browser = webkit ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    for (const viewport of [desktop[0], desktop[2], phone.portrait, phone.landscape]) {
      const mobile = viewport === phone.portrait || viewport === phone.landscape;
      const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile && !webkit });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      // WebKit reports this for its own layout pass on the phone layouts; it is not a page fault.
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const assertNoErrors = webkit ? () => assert.deepEqual(errors.filter(text => !/ResizeObserver loop/.test(text)), []) : watchPageErrors(page);
      page.setDefaultTimeout(8000);
      await page.goto(origin + '/editor/');
      await page.locator('#cheer-file').setInputFiles({ name: 'watch.cheer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(chart)) });
      await page.waitForFunction(() => document.querySelectorAll('#timeline .row').length >= 3);
      await page.locator('#mode-watch').evaluate(button => button.click());
      await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelector('#editor').dataset.lyrics === 'none');
      // Two frames: the mode's styles are applied and laid out before the columns are measured.
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const where = `${viewport.width}x${viewport.height}`;
      const rows = await page.evaluate(() => [...document.querySelectorAll('#timeline .row')].map(row => {
        const body = row.querySelector('.body'), time = row.querySelector('.time');
        return {
          row: row.getBoundingClientRect().width, body: body.getBoundingClientRect().width,
          lines: Math.round(body.getBoundingClientRect().height / parseFloat(getComputedStyle(body).lineHeight || '20')),
          time: time ? getComputedStyle(time).display !== 'none' : false, phone: document.querySelector('#editor').hasAttribute('data-phone'),
        };
      }));
      assert.ok(rows.length >= 3, `${where}: the list shows the cheers`);
      for (const [index, row] of rows.entries()) {
        assert.ok(row.body >= row.row * 0.6, `${where}: row ${index + 1} gives its words ${Math.round(row.body)} of ${Math.round(row.row)}px`);
        // The phone keeps its time column; the wide layout shows no times.
        assert.equal(row.time, row.phone, `${where}: row ${index + 1} ${row.phone ? 'shows' : 'hides'} its time`);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${where}: no sideways scrolling`);
      await context.close();
      assertNoErrors();
    }
    console.log('watch list columns: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
