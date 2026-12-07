// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Watching with a video on a tablet: held upright the player takes the whole width with the list
// under it; held sideways the player and the list sit side by side. Turning the tablet follows.
// A phone held sideways: the bar runs along the whole foot of the screen, under the player and the list,
// in the same frosted material as upright; the list runs on under it, its last row scrolls clear of it, and
// the row under way stays clear of it. So it does at the heights Safari really leaves an iPhone held
// sideways, toolbar and tab bar showing: what is shouted now moves to the head of the lyrics, the bar never
// moves into the right column. With a notch the bar's material still reaches both screen edges and its keys stay clear
// of the safe areas, with a player and without one.
// Watching on a computer, or a tablet held sideways, the player starts level with the list. On a big monitor the list
// keeps its own width and the player takes the rest, up to the height of its row (the page widens for it, the header
// lined up with it); where the width runs out first (a tablet held sideways, a narrow window) the height to spare
// stays under the player.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube, SONG_B } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, tablet, phone, safari, safariInsets, watchPageErrors, engineOwnErrors, launchBrowser } = require('./browser-matrix.cjs');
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

// Headless browsers have no safe areas: the page's own style sheet is served with them written in.
const withInsets = (context, { side = 0, bottom = 0 }) => context.route(url => url.pathname === '/editor/editor.css', async route => {
  const response = await route.fetch();
  const body = (await response.text())
    .replace(/env\(safe-area-inset-(left|right)\)/g, side + 'px').replace(/env\(safe-area-inset-bottom\)/g, bottom + 'px').replace(/env\(safe-area-inset-top\)/g, '0px');
  await route.fulfill({ response, body });
});

async function phoneSideways(browser, origin, viewport, insets, where) {
  const context = await browser.newContext({ viewport, locale: 'zh-CN', isMobile: true, hasTouch: true });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  if (insets) await withInsets(context, insets);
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
  assert.equal(await page.locator('#editor').getAttribute('data-ph-bar-right'), null, `${where}: the bar stays along the foot, never in the right column`);
  const bar = () => page.evaluate(() => {
    const at = selector => document.querySelector(selector).getBoundingClientRect(), node = document.querySelector('.transport'), style = getComputedStyle(node);
    return {
      bar: at('.transport').toJSON(), video: at('#video-frame').toJSON(), list: at('.ed-lyrics').toJSON(), seek: at('#seek').width, width: innerWidth, height: innerHeight,
      loop: at('#line-loop').toJSON(), rate: at('#rate').toJSON(), band: document.querySelector('.band').checkVisibility() ? at('.band').toJSON() : null,
      frosted: (style.backdropFilter || style.webkitBackdropFilter || 'none') !== 'none', line: parseFloat(style.borderTopWidth),
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  const at = await bar();
  assert.ok(at.bar.left <= 0.5 && at.bar.right >= at.width - 0.5 && at.bar.bottom >= at.height - 0.5, `${where}: the bar runs along the whole foot: ` + JSON.stringify(at.bar));
  assert.ok(at.bar.top >= at.video.bottom - 0.5, `${where}: the bar is under the player, never over it (${at.bar.top} / ${at.video.bottom})`);
  assert.ok(at.video.height >= 199.5, `${where}: the player keeps the height its platform needs (${at.video.height})`);
  // What is shouted now still shows: by default it is the only place the cheers show while watching.
  const apart = (a, b) => a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5 || a.right <= b.left + 0.5 || b.right <= a.left + 0.5;
  assert.ok(at.band && at.band.bottom <= at.bar.top + 0.5, `${where}: what is shouted now shows, clear above the bar (${at.band?.bottom} / ${at.bar.top})`);
  assert.ok(apart(at.band, at.video) && apart(at.band, at.list), `${where}: what is shouted now covers neither the player nor the list: ` + JSON.stringify({ band: at.band, video: at.video, list: at.list }));
  const side = insets?.side || 0;
  assert.ok(at.loop.left >= side - 0.5 && at.rate.right <= at.width - side + 0.5, `${where}: the bar's keys stay clear of the safe areas (${at.loop.left}–${at.rate.right} of ${at.width})`);
  assert.ok(at.seek >= at.width / 2, `${where}: the progress takes the bar's room (${at.seek} of ${at.width})`);
  assert.ok(at.frosted && at.line >= 1, `${where}: the bar is frosted with a line above it, as upright`);
  assert.ok(at.list.bottom >= at.bar.top - 0.5 && !at.sideways, `${where}: the list runs on under the bar (${at.list.bottom} / ${at.bar.top})`);
  // Its last row scrolls clear of the bar.
  const last = await page.evaluate(() => {
    const box = document.querySelector('.ed-lyrics');
    box.scrollTop = box.scrollHeight;
    return document.querySelector('#timeline > li:last-child').getBoundingClientRect().bottom;
  });
  assert.ok(last <= at.bar.top + 0.5, `${where}: the last row scrolls clear of the bar (${last} / ${at.bar.top})`);
  // The row under way stays clear of it: whole when it fits above the bar, a row taller than that from its first line.
  const underWay = async (time, nth) => {
    await page.evaluate(time => { const node = document.querySelector('#seek'); node.value = String(time); node.dispatchEvent(new Event('input', { bubbles: true })); }, time);
    await page.waitForFunction(nth => document.querySelector(`#timeline > li:nth-last-child(${nth})`).classList.contains('focus'), nth);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    return page.evaluate(() => ({ row: document.querySelector('#timeline > li.focus').getBoundingClientRect().toJSON(), top: document.querySelector('.ed-lyrics').getBoundingClientRect().top }));
  };
  const plain = await underWay(CHART.events.at(-2).start + 1, 2);
  assert.ok(plain.row.top >= plain.top - 0.5 && plain.row.bottom <= at.bar.top + 0.5, `${where}: the row under way shows whole, clear of the bar (${plain.row.top}–${plain.row.bottom} / ${plain.top}–${at.bar.top})`);
  const tall = await underWay(CHART.events.at(-1).start + 1, 1);
  const whole = tall.row.top >= tall.top - 0.5 && tall.row.bottom <= at.bar.top + 0.5;
  assert.ok(tall.row.height <= at.bar.top - tall.top ? whole : Math.abs(tall.row.top - tall.top) <= 0.5,
    `${where}: the long row under way shows whole above the bar, or from its first line when taller than that room (${tall.row.top}–${tall.row.bottom} / ${tall.top}–${at.bar.top})`);
  await context.close();
  assertNoErrors();
  console.log(`watching on a phone held sideways, ${where}: the bar along the whole foot: ok`);
}

// The cheers only under the lyrics: no room is kept for the band, and switching it back on finds it room again.
async function phoneSidewaysBandOff(browser, origin) {
  const context = await browser.newContext({ viewport: safari.tabs, locale: 'zh-CN', isMobile: true, hasTouch: true });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await withInsets(context, safariInsets);
  await youtube(context);
  await context.addInitScript(chart => {
    localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
    localStorage.setItem('cheerbook.editor.cues.v1', JSON.stringify({ band: false, below: true }));
  }, { ...CHART, videos: [{ platform: 'youtube', id: 'Synth0Video', start: 2 }] });
  const page = await context.newPage();
  const assertNoErrors = phoneErrors(page);
  page.setDefaultTimeout(8000);
  await page.goto(origin + '/editor/');
  await page.waitForFunction(() => document.querySelector('#editor')?.inert === false && document.querySelector('#editor').matches('[data-phone="wide"][data-mode="watch"][data-video="frame"]'));
  await page.locator('#video-frame iframe').waitFor();
  await page.waitForFunction(() => /\d:\d\d\.\d/.test(document.querySelector('#timing-toggle').getAttribute('aria-label')));
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const look = () => page.evaluate(() => {
    const at = selector => document.querySelector(selector).getBoundingClientRect(), editor = document.querySelector('#editor');
    return {
      top: at('.ed-toolbar').bottom, list: at('.ed-lyrics').top, bar: at('.transport').toJSON(), width: innerWidth, height: innerHeight,
      band: document.querySelector('.band').checkVisibility() ? at('.band').toJSON() : null,
      bandRight: editor.hasAttribute('data-ph-band-right'), barRight: editor.hasAttribute('data-ph-bar-right'),
    };
  });
  await settle();
  const off = await look();
  assert.ok(!off.band && !off.barRight, 'band off: the bar stays along the foot: ' + JSON.stringify(off));
  assert.ok(off.list - off.top <= 8, `band off: the lyrics start right under the title row, no room kept for the band (${off.top} → ${off.list})`);
  await page.evaluate(() => document.querySelector('#show-band').click());
  await settle();
  const on = await look();
  assert.ok(on.band && on.bandRight && !on.barRight, 'band on again: what is shouted now heads the lyrics, the bar keeps the foot: ' + JSON.stringify(on));
  assert.ok(on.band.bottom <= on.bar.top + 0.5 && on.bar.left <= 0.5 && on.bar.right >= on.width - 0.5, 'band on again: the band clear above the bar, the bar along the whole foot: ' + JSON.stringify(on));
  await context.close();
  assertNoErrors();
  console.log('watching on a phone held sideways in Safari, the band switched off and on: ok');
}

async function phoneNotched(browser, origin) {
  const INSET = 47;
  for (const video of [true, false]) {
    const context = await browser.newContext({ viewport: phone.landscape, locale: 'zh-CN', isMobile: true, hasTouch: true });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await withInsets(context, { side: INSET });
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

// Beside the list the player sits at the top of its column, level with the list, at every size a computer has
// and on a tablet held sideways; the height its width leaves over is under it (where the timing controls open),
// never as bands above and below it. From 1920 wide the list keeps its width and the player reaches it, or fills its
// row; on the maintainer's 2560 × 1272 window that leaves no band of blank under the player.
async function playerLevelWithList(browser, origin, viewport) {
  const where = `${viewport.width}×${viewport.height}`;
  const context = await browser.newContext({ viewport, locale: 'zh-CN', hasTouch: viewport === tablet.landscape });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await youtube(context);
  const page = await context.newPage();
  const assertNoErrors = watchPageErrors(page);
  page.setDefaultTimeout(8000);
  await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(SONG_B.path));
  await page.waitForFunction(() => document.querySelector('#editor')?.inert === false && document.querySelector('#editor').dataset.mode === 'watch');
  await page.locator('#video-frame iframe').waitFor();
  await laidOut(page, 'bench');
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const at = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    return {
      video: box('#video-frame'), list: box('.ed-lyrics'), column: box('.ed-left'),
      header: box('header.site .wrap'), page: box('main > .wrap'),
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  assert.ok(at.video.bottom <= at.column.bottom + 1, `${where}: the player stays in its column (${at.video.bottom} / ${at.column.bottom})`);
  assert.equal(at.sideways, false, `${where}: nothing runs off the side`);
  assert.ok(Math.abs(at.header.left - at.page.left) <= 1 && Math.abs(at.header.right - at.page.right) <= 1,
    `${where}: the header lines up with the page (${at.header.left}–${at.header.right} / ${at.page.left}–${at.page.right})`);
  if (viewport.width >= 1920) {
    assert.ok(Math.abs(at.list.width - 45 * 16) <= 1, `${where}: the list keeps its width (${at.list.width})`);
    assert.ok(Math.abs(at.video.right + 16 - at.list.left) <= 1 || Math.abs(at.video.bottom - at.list.bottom) <= 1,
      `${where}: the player takes the rest of the row (${at.video.right} / ${at.list.left}) or its full height (${at.video.bottom} / ${at.list.bottom})`);
    if (viewport.width === 2560) assert.ok(at.list.bottom - at.video.bottom <= 16, `${where}: no band of blank under the player (${at.video.bottom} / ${at.list.bottom})`);
  }
  await context.close();
  assertNoErrors();
  return Math.abs(at.video.top - at.list.top) <= 1 ? null : `${where}: the player starts at ${at.video.top}, the list at ${at.list.top}`;
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await launchBrowser(pw, process.env.BROWSER);
    await phoneSideways(browser, origin, phone.landscape, null, 'sideways');
    await phoneSideways(browser, origin, safari.toolbar, safariInsets, 'sideways in Safari, toolbar showing');
    await phoneSideways(browser, origin, safari.tabs, safariInsets, 'sideways in Safari, toolbar and tab bar showing');
    await phoneSidewaysBandOff(browser, origin);
    await phoneNotched(browser, origin);
    const apart = [];
    for (const viewport of [...desktop, tablet.landscape]) apart.push(await playerLevelWithList(browser, origin, viewport));
    assert.deepEqual(apart.filter(Boolean), [], 'the player starts level with the list');
    console.log('watching beside the list on computers and a tablet held sideways: the player level with the list: ok');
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
