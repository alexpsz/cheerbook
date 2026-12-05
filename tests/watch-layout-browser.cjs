// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Watching with a video on a tablet: held upright the player takes the whole width with the list
// under it; held sideways the player and the list sit side by side. Turning the tablet follows.
// A phone held sideways: the bar runs along the whole foot of the screen, under the player and the list,
// in the same frosted material as upright; the list runs on under it, its last row scrolls clear of it, and
// the row under way stays clear of it. With a notch the bar's material still reaches both screen
// edges and its keys stay clear of the safe areas, with a player and without one.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube, SONG_B } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { tablet, phone, watchPageErrors, engineOwnErrors } = require('./browser-matrix.cjs');
const engine = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium';
// WebKit reports a ResizeObserver loop while the editor lays out a video on a phone held sideways (it did
// before this layout too, tests/browser-matrix.cjs); nothing else may be reported.
const phoneErrors = page => watchPageErrors(page, { ignore: engineOwnErrors(engine) });
const { openMenu } = require('./watch-toolbar-browser.cjs');
const { CHART } = require('./watch-list-browser.cjs');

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

async function phoneSideways(browser, origin) {
  const context = await browser.newContext({ viewport: phone.landscape, locale: 'zh-CN', isMobile: true, hasTouch: true });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await youtube(context);
  await context.addInitScript(chart => {
    localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
  }, { ...CHART, videos: [{ platform: 'youtube', id: 'Synth0Video', start: 2 }] });
  const page = await context.newPage();
  const assertNoErrors = phoneErrors(page);
  page.setDefaultTimeout(8000);
  await page.goto(origin + '/editor/');
  await page.waitForFunction(() => document.querySelector('#editor')?.inert === false && document.querySelector('#editor').matches('[data-phone="wide"][data-mode="watch"][data-video="frame"]'));
  await page.locator('#video-frame iframe').waitFor();
  await page.waitForFunction(() => /\d:\d\d\.\d/.test(document.querySelector('#timing-toggle').getAttribute('aria-label')));
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await page.locator('#editor').getAttribute('data-ph-bar-right'), null, 'sideways: the player and the bar both fit on the left (this checks the full-width bar)');
  const bar = () => page.evaluate(() => {
    const at = selector => document.querySelector(selector).getBoundingClientRect(), node = document.querySelector('.transport'), style = getComputedStyle(node);
    return {
      bar: at('.transport').toJSON(), video: at('#video-frame').toJSON(), list: at('.ed-lyrics').toJSON(), seek: at('#seek').width, width: innerWidth, height: innerHeight,
      frosted: (style.backdropFilter || style.webkitBackdropFilter || 'none') !== 'none', line: parseFloat(style.borderTopWidth),
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  const at = await bar();
  assert.ok(at.bar.left <= 0.5 && at.bar.right >= at.width - 0.5 && at.bar.bottom >= at.height - 0.5, 'sideways: the bar runs along the whole foot: ' + JSON.stringify(at.bar));
  assert.ok(at.bar.top >= at.video.bottom - 0.5, `sideways: the bar is under the player, never over it (${at.bar.top} / ${at.video.bottom})`);
  assert.ok(at.seek >= at.width / 2, `sideways: the progress takes the bar's room (${at.seek} of ${at.width})`);
  assert.ok(at.frosted && at.line >= 1, 'sideways: the bar is frosted with a line above it, as upright');
  assert.ok(at.list.bottom >= at.bar.top - 0.5 && !at.sideways, `sideways: the list runs on under the bar (${at.list.bottom} / ${at.bar.top})`);
  // Its last row scrolls clear of the bar.
  const last = await page.evaluate(() => {
    const box = document.querySelector('.ed-lyrics');
    box.scrollTop = box.scrollHeight;
    return document.querySelector('#timeline > li:last-child').getBoundingClientRect().bottom;
  });
  assert.ok(last <= at.bar.top + 0.5, `sideways: the last row scrolls clear of the bar (${last} / ${at.bar.top})`);
  // The row under way stays clear of it.
  const end = CHART.events.at(-1).start + 1;
  await page.evaluate(time => { const node = document.querySelector('#seek'); node.value = String(time); node.dispatchEvent(new Event('input', { bubbles: true })); }, end);
  await page.waitForFunction(() => document.querySelector('#timeline > li:last-child').classList.contains('focus'));
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const focus = await page.evaluate(() => document.querySelector('#timeline > li.focus').getBoundingClientRect().bottom);
  assert.ok(focus <= at.bar.top + 0.5, `sideways: the row under way stays clear of the bar (${focus} / ${at.bar.top})`);
  await context.close();
  assertNoErrors();
  console.log('watching on a phone held sideways: the bar along the whole foot: ok');
}

// Headless browsers have no safe areas: the page's own style sheet is served with a notch's insets written in.
async function phoneNotched(browser, origin) {
  const INSET = 47;
  for (const video of [true, false]) {
    const context = await browser.newContext({ viewport: phone.landscape, locale: 'zh-CN', isMobile: true, hasTouch: true });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.route(url => url.pathname === '/editor/editor.css', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/env\(safe-area-inset-(left|right)\)/g, INSET + 'px') });
    });
    await youtube(context);
    await context.addInitScript(chart => {
      localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
    }, video ? { ...CHART, videos: [{ platform: 'youtube', id: 'Synth0Video', start: 2 }] } : CHART);
    const page = await context.newPage();
    const assertNoErrors = phoneErrors(page);
    page.setDefaultTimeout(8000);
    await page.goto(origin + '/editor/');
    await page.waitForFunction(video => {
      const root = document.querySelector('#editor');
      return root?.inert === false && root.matches('[data-phone="wide"][data-mode="watch"]') && (root.dataset.video === 'frame') === video;
    }, video);
    if (video) await page.locator('#video-frame iframe').waitFor();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const where = video ? 'with a player' : 'without one';
    assert.equal(await page.locator('#editor').getAttribute('data-ph-bar-right'), null, `notched, ${where}: the bar runs along the foot`);
    const at = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      return { bar: box('.transport'), loop: box('#line-loop'), rate: box('#rate'), width: innerWidth };
    });
    assert.ok(at.bar.left <= 0.5 && at.bar.right >= at.width - 0.5, `notched, ${where}: the bar's material reaches both screen edges (${at.bar.left}–${at.bar.right} of ${at.width})`);
    assert.ok(at.loop.left >= INSET - 0.5 && at.loop.left <= INSET + 12, `notched, ${where}: the first key sits just clear of the left safe area (${at.loop.left})`);
    assert.ok(at.rate.right <= at.width - INSET + 0.5 && at.rate.right >= at.width - INSET - 12, `notched, ${where}: the last key sits just clear of the right safe area (${at.rate.right} of ${at.width})`);
    await context.close();
    assertNoErrors();
  }
  console.log('a phone with a notch held sideways: the bar edge to edge, its keys clear: ok');
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    await phoneSideways(browser, origin);
    await phoneNotched(browser, origin);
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
