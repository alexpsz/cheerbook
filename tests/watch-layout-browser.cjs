// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Watching with a video on a tablet: held upright the player takes the whole width with the list
// under it; held sideways the player and the list sit side by side. Turning the tablet follows.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube, SONG_B } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { tablet, watchPageErrors } = require('./browser-matrix.cjs');
const { openMenu } = require('./watch-toolbar-browser.cjs');

const measure = page => page.evaluate(() => {
  const box = selector => document.querySelector(selector).getBoundingClientRect();
  const video = box('#video-frame'), list = box('.ed-lyrics'), work = box('#workarea');
  return {
    layout: document.querySelector('#editor').dataset.layout, video: video.width, list: list.width, listHeight: list.height, work: work.width,
    below: list.top >= video.bottom, beside: list.left >= video.right,
    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
});
const laidOut = (page, layout) => page.waitForFunction(layout => document.querySelector('#editor').dataset.layout === layout, layout);

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    const context = await browser.newContext({ viewport: tablet.portrait, locale: 'zh-CN', hasTouch: true });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await youtube(context);
    const page = await context.newPage();
    const assertNoErrors = watchPageErrors(page);
    page.setDefaultTimeout(8000);
    await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(SONG_B.path));
    await page.waitForFunction(() => document.querySelector('#editor')?.inert === false && document.querySelector('#editor').dataset.mode === 'watch');
    await page.locator('#video-frame iframe').waitFor();
    await laidOut(page, 'page');
    const upright = await measure(page);
    assert.ok(upright.below && !upright.sideways, 'upright: the list is under the player');
    assert.ok(upright.video >= upright.work - 1, `upright: the player takes the whole width (${upright.video} of ${upright.work})`);
    assert.ok(upright.listHeight >= 256, `upright: the list keeps its room (${upright.listHeight})`);

    await page.setViewportSize(tablet.landscape);
    await laidOut(page, 'bench');
    const sideways = await measure(page);
    assert.ok(sideways.beside && !sideways.sideways, 'sideways: the list is beside the player');
    assert.ok(sideways.list >= 384, `sideways: the list keeps its width (${sideways.list})`);

    await page.setViewportSize(tablet.portrait);
    await laidOut(page, 'page');
    assert.ok((await measure(page)).video >= upright.work - 1, 'upright again: the whole width again');
    // Editing keeps its two columns at the same size.
    await openMenu(page);
    await page.locator('#mode-edit').click();
    await laidOut(page, 'bench');
    await context.close();
    assertNoErrors();
    console.log('watching on a tablet, upright and sideways: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
