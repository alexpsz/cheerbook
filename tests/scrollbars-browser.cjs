// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Scroll bars that take room (Windows; a Mac set to always show them): the boxes that scroll inside a page get
// thin bars, except the rows of sticks, which show none; a document page keeps the room of its own scroll bar
// whether it scrolls or not, so it never shifts sideways, while the full-window editor and the embedded viewer
// keep their whole width; and the empty editor's list has nothing to scroll, so its message shows at its top.
// The headless browsers draw no scroll bars (overlay or hidden), so the bars are checked by the style that
// decides them, and the empty list by its sizes.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube, SONG_A } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, locales, watchPageErrors, launchBrowser } = require('./browser-matrix.cjs');

// Every box of these pages that scrolls by itself (overflow auto or scroll in their style sheets).
const SCROLLERS = {
  '/editor/': ['.ed-lyrics', '.tab-panels', '.issues-bar', '.issues-bar .issues', '.menu', '.candidates', '.callnames', '.dialog-scroll'],
  '/editor/mix/': ['.mf-output', '.mf-table-wrap', '.mf-file'],
  '/embed/合成组合/合成之歌/合成作者/': ['.viewer-events'],
};
const NO_BAR = ['.member-sticks', '.sticks'];
const DOCUMENTS = ['/', '/mix/', '/guide/', '/editor/mix/', '/privacy/', '/songs/合成组合/合成之歌/', '/authors/合成作者/', '/404.html'];
const WHOLE_WIDTH = ['/editor/', '/embed/合成组合/合成之歌/合成作者/'];

async function open(browser, origin, pathname) {
  const context = await browser.newContext({ viewport: desktop[0], locale: locales[0] });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await youtube(context);
  const page = await context.newPage();
  const assertNoErrors = watchPageErrors(page);
  page.setDefaultTimeout(8000);
  await page.goto(origin + pathname);
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-locale-pending'));
  return { context, page, assertNoErrors };
}

const barStyle = (page, selectors) => page.evaluate(selectors => Object.fromEntries(selectors.map(selector => {
  const nodes = [...document.querySelectorAll(selector)];
  return [selector, nodes.length ? [...new Set(nodes.map(node => getComputedStyle(node).scrollbarWidth))] : null];
})), selectors);

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await launchBrowser(pw, process.env.BROWSER);

    const seen = { bars: {}, gutters: {}, emptyList: null }, wanted = { bars: {}, gutters: {}, emptyList: { scrolls: false, messageShows: true } };
    for (const [pathname, selectors] of Object.entries(SCROLLERS)) {
      const { context, page, assertNoErrors } = await open(browser, origin, pathname);
      const sticks = pathname === '/editor/' ? NO_BAR : [];
      seen.bars[pathname] = await barStyle(page, [...selectors, ...sticks]);
      wanted.bars[pathname] = Object.fromEntries([...selectors.map(selector => [selector, ['thin']]), ...sticks.map(selector => [selector, ['none']])]);
      await context.close();
      assertNoErrors();
    }
    for (const pathname of [...DOCUMENTS, ...WHOLE_WIDTH]) {
      const { context, page, assertNoErrors } = await open(browser, origin, pathname);
      seen.gutters[pathname] = await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter);
      wanted.gutters[pathname] = DOCUMENTS.includes(pathname) ? 'stable' : 'auto';
      await context.close();
      assertNoErrors();
    }
    // The empty editor: the list keeps no room for following lines it does not have.
    const { context, page, assertNoErrors } = await open(browser, origin, '/editor/');
    await page.locator('#timeline-empty').waitFor();
    const empty = await page.evaluate(() => {
      const box = document.querySelector('.ed-lyrics'), message = document.querySelector('#timeline-empty').getBoundingClientRect(), pane = box.getBoundingClientRect();
      return { scrolls: box.scrollHeight > box.clientHeight + 1, top: message.top, bottom: message.bottom, paneTop: pane.top, paneBottom: pane.top + box.clientTop + box.clientHeight };
    });
    seen.emptyList = { scrolls: empty.scrolls, messageShows: empty.top >= empty.paneTop && empty.bottom <= empty.paneBottom };
    await context.close();
    assertNoErrors();
    assert.deepEqual(seen, wanted, 'thin scroll bars inside pages (the sticks none); a document page keeps the room of its scroll bar, '
      + 'the editor and the embedded viewer their whole width; the empty list has nothing to scroll and shows its message: ' + JSON.stringify(empty));
    console.log('boxes that scroll inside a page: thin scroll bars, the sticks none: ok');
    console.log('a document page keeps the room of its scroll bar, the editor and the viewer their whole width: ok');
    // With a file the list still scrolls, so its first and last lines can reach the following line.
    const opened = await open(browser, origin, '/editor/?cheer=' + encodeURIComponent(SONG_A.path));
    await opened.page.waitForFunction(() => document.querySelector('#editor')?.inert === false && document.querySelector('#timeline .row'));
    assert.ok(await opened.page.evaluate(() => { const box = document.querySelector('.ed-lyrics'); return box.scrollHeight > box.clientHeight; }), 'a list with rows keeps its room to follow');
    await opened.context.close();
    opened.assertNoErrors();
    console.log('the empty editor: its message shows in the list, nothing to scroll: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
