// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Every menu opens against the control that opened it, at the window sizes makers actually use, is cut
// between two rows where it has to scroll (and, cut above its button, still ends by it), and each local
// draft can be reopened from the same menu. On a phone the video's own menu and the passing notice are
// solid.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube } = require('./cover-morph-browser.cjs');
const { watchHref } = require('../tools/build-pages');
const { MAX_FILE_VIDEOS } = require('../lib/video');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const { desktop, short, phone, watchPageErrors, assertAccessibleNames } = require('./browser-matrix.cjs');
const MENUS = [['#more-button', '#more-menu'], ['#video-more-button', '#video-more'], ['#beat-button', '#beat-menu'],
  ['#rate', '#rate-menu'], ['[data-locale-menu] summary', '[data-locale-menu] ul']];

const chartFile = (title, text) => ({
  name: title + '.cheer.json', mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({
    format: 'liveglow-cheer', version: 1, song: { title, artist: 'Synthetic Group', duration: 90 },
    events: [{ start: 1, end: 2, kind: 'note', text }], credits: { authors: [{ name: 'Synthetic Maker' }], permission: 'original' },
  })),
});

async function importChart(page, title, text) {
  await page.locator('#more-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-import').click()]);
  await chooser.setFiles(chartFile(title, text));
  await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, title);
}

async function menusStayByTheirButtons(page, where) {
  for (const [button, menu] of MENUS) {
    const control = page.locator(button).first();
    if (!await control.isVisible().catch(() => false)) continue;
    await control.click();
    await page.waitForFunction(menu => {
      const el = document.querySelector(menu);
      return el.matches(':popover-open') || el.closest('details')?.open;
    }, menu, { timeout: 3000 }).catch(() => assert.fail(`${where}: ${menu} did not open`));
    await page.waitForTimeout(300);
    const at = await page.evaluate(([button, menu]) => {
      const el = document.querySelector(menu);
      if (!(el.matches(':popover-open') || el.closest('details')?.open)) return null;
      const b = document.querySelector(button).getBoundingClientRect(), m = el.getBoundingClientRect();
      const dx = Math.max(0, m.left - b.right, b.left - m.right), dy = Math.max(0, m.top - b.bottom, b.top - m.bottom);
      return { gap: Math.hypot(dx, dy), inside: m.left >= 0 && m.top >= 0 && m.right <= innerWidth && m.bottom <= innerHeight };
    }, [button, menu]);
    assert.ok(at, `${where}: ${menu} closed itself`);
    assert.ok(at.gap <= 12, `${where}: ${menu} opened ${Math.round(at.gap)}px from its button`);
    assert.ok(at.inside, `${where}: ${menu} runs off the window`);
    if (menu.startsWith('#')) await assertCutBetweenRows(page, menu, where);
    await assertAccessibleNames(page);
    await page.keyboard.press('Escape');
    assert.ok(!await page.evaluate(menu => document.querySelector(menu).closest('details')?.open, menu), `${where}: ${menu} stays open after Escape`);
    await page.waitForTimeout(150);
  }
}

// A menu too tall for the room by its button scrolls, and its visible part ends between two rows, never
// through a line of text. Returns whether it had to scroll.
async function assertCutBetweenRows(page, menu, where) {
  const at = await page.evaluate(menu => {
    const el = document.querySelector(menu), box = el.getBoundingClientRect();
    const edge = box.bottom - parseFloat(getComputedStyle(el).borderBottomWidth);
    const rows = () => [...el.querySelectorAll(':scope > .menu-group > *')].filter(row => row.checkVisibility()).map(row => {
      const r = row.getBoundingClientRect();
      return { text: row.textContent.trim().slice(0, 16), top: r.top, bottom: r.bottom };
    });
    const before = rows();
    el.scrollTop = el.scrollHeight;
    const last = rows().at(-1);
    el.scrollTop = 0;
    return { scrolls: el.scrollHeight > el.clientHeight + 1, crossed: before.filter(row => row.top < edge - 1 && row.bottom > edge + 1).map(row => row.text), lastShown: !last || last.bottom <= edge + 1, edge };
  }, menu);
  assert.deepEqual(at.crossed, [], `${where}: ${menu} is cut through a row at ${Math.round(at.edge)}px`);
  assert.ok(at.lastShown, `${where}: ${menu} scrolled to its end shows its last row whole`);
  return at.scrolls;
}

// A surface is solid where text lies over the page's own controls: no frost, an opaque paper.
async function assertSolid(page, selector, where) {
  const look = await page.locator(selector).evaluate(el => { const style = getComputedStyle(el); return { blur: style.backdropFilter || style.webkitBackdropFilter || 'none', paper: style.backgroundColor }; });
  const alpha = /rgba?\((?:[^,]+,){3}\s*([\d.]+)\)/.exec(look.paper)?.[1];
  assert.ok(look.blur === 'none' && (alpha === undefined || Number(alpha) === 1), `${where}: ${selector} is solid (${JSON.stringify(look)})`);
}

// A phone making a cheer from the library, its video loaded: the video's own menu (centered under its
// timing row) holds more than fits there, and it and the passing notice are solid.
// Every row of a phone's menu reads alike, links (原站打开, 隐私说明) and buttons (关闭视频) the same: the size,
// weight and height of a row of "⋯".
const rowLooks = (page, selector) => page.locator(selector).evaluate(menu => [...menu.querySelectorAll('.menu-group > :is(button, a)')]
  .filter(row => row.checkVisibility()).map(row => { const style = getComputedStyle(row); return { row: row.id || row.textContent.trim(), look: [style.fontSize, style.fontWeight, style.minHeight].join(' ') }; }));
async function assertRowsAlike(page, selector, look, where) {
  const odd = (await rowLooks(page, selector)).filter(row => row.look !== look);
  assert.deepEqual(odd, [], `${where}: every row of ${selector} reads like a row of “⋯” (${look})`);
}

async function phoneVideoMenu(browser, origin) {
  for (const colorScheme of ['light', 'dark']) {
    const where = `phone ${colorScheme}`;
    const context = await browser.newContext({ viewport: phone.portrait, colorScheme, locale: 'zh-CN', isMobile: !process.env.BROWSER || process.env.BROWSER === 'chromium', hasTouch: true });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await youtube(context);
    // The most videos a cheer may carry: the video's menu then holds more rows than a phone has room for, and
    // the cut below is checked (with fewer it fits, now that the menu holds no explanations).
    await context.route(url => decodeURIComponent(url.pathname).endsWith('/合成之歌/合成作者.cheer.json'), async route => {
      const response = await route.fetch(), chart = await response.json();
      chart.videos.push({ platform: 'youtube', id: 'SynthCover1', kind: 'performance' }, { platform: 'youtube', id: 'Synth1Video', kind: 'audio' });
      assert.equal(chart.videos.length, MAX_FILE_VIDEOS);
      await route.fulfill({ response, json: chart });
    });
    await context.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.resolve() } }));
    const page = await context.newPage();
    const assertNoErrors = watchPageErrors(page);
    page.setDefaultTimeout(8000);
    await page.goto(origin + watchHref('cheers/合成组合/合成之歌/合成作者.cheer.json', 'zh-Hans'));
    await page.locator('#video-frame iframe[data-video]').waitFor({ state: 'attached' });
    await page.waitForFunction(() => /\d:\d\d\.\d/.test(document.querySelector('#timing-toggle').getAttribute('aria-label')));
    await page.locator('#more-button').click();
    await page.locator('#more-menu:popover-open').waitFor();
    const look = (await rowLooks(page, '#more-menu')).find(row => row.row === 'copy-link').look;
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('more-menu').matches(':popover-open'));
    // A phone opens the timing bar (where the video's menu is) from "⋯".
    if (!await page.locator('#video-more-button').isVisible()) {
      await page.locator('#more-button').click();
      await page.locator('#phone-timing').click();
      await page.locator('#video-more-button').waitFor();
    }
    await page.locator('#video-more-button').click();
    await page.locator('#video-more:popover-open').waitFor();
    await assertRowsAlike(page, '#video-more', look, where + ' watching');
    await page.locator('#video-more-button').click();
    await page.waitForFunction(() => !document.getElementById('video-more').matches(':popover-open') && !document.getAnimations().some(animation => animation.effect?.target?.id === 'video-more'));
    await page.locator('#phone-edit').click();
    await page.waitForFunction(() => document.getElementById('editor').dataset.mode === 'edit');
    await page.locator('#video-more-button').click();
    await page.locator('#video-more:popover-open').waitFor();
    await page.waitForFunction(() => !document.getAnimations().some(animation => animation.effect?.target?.id === 'video-more'));
    await assertRowsAlike(page, '#video-more', look, where + ' making');
    assert.ok(await assertCutBetweenRows(page, '#video-more', where), `${where}: the video's menu has more than fits (this checks the cut)`);
    await assertSolid(page, '#video-more', where);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('video-more').matches(':popover-open') && !document.getAnimations().some(animation => animation.effect?.target?.id === 'video-more'));
    await page.locator('#more-button').click();
    await page.locator('#copy-link').click();
    await page.locator('#phone-toast:not([hidden])').waitFor();
    await assertSolid(page, '#phone-toast', where);
    await context.close();
    assertNoErrors();
  }
}

// A short window making a cheer with its videos loaded: the video's menu holds more than the room above its
// button, so it is cut to whole rows there and still ends by its button, like every other menu.
async function shortVideoMenu(browser, origin) {
  for (const viewport of short) {
    const where = `${viewport.width}x${viewport.height} with videos`;
    const context = await browser.newContext({ viewport, locale: 'zh-CN' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await youtube(context);
    const page = await context.newPage();
    const assertNoErrors = watchPageErrors(page);
    page.setDefaultTimeout(8000);
    await page.goto(origin + watchHref('cheers/合成组合/合成之歌/合成作者.cheer.json', 'zh-Hans'));
    await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
    await page.locator('#video-frame iframe[data-video]').waitFor({ state: 'attached' });
    // The player has answered (the timing button names the song's start in the video): the rows under the
    // player have their final contents, so the button stays where the menu is placed against it.
    await page.waitForFunction(() => /\d:\d\d\.\d/.test(document.querySelector('#timing-toggle').getAttribute('aria-label')));
    await page.locator('#mode-edit').evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById('editor').dataset.mode === 'edit');
    // The player follows the new layout a frame later (app.js commits sizeVideo in the frame after its ResizeObserver).
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.locator('#video-more-button').click();
    await page.locator('#video-more:popover-open').waitFor();
    await page.waitForFunction(() => !document.getAnimations().some(animation => animation.effect?.target?.id === 'video-more'));
    const at = await page.evaluate(() => {
      const b = document.getElementById('video-more-button').getBoundingClientRect(), m = document.getElementById('video-more').getBoundingClientRect();
      const f = document.getElementById('video-frame').getBoundingClientRect();
      return {
        gap: Math.max(0, m.top - b.bottom, b.top - m.bottom), above: m.bottom <= b.top,
        inside: m.left >= 0 && m.top >= 0 && m.right <= innerWidth && m.bottom <= innerHeight,
        overPlayer: f.width > 0 && m.left < f.right && m.right > f.left && m.top < f.bottom && m.bottom > f.top,
      };
    });
    assert.ok(at.above, `${where}: the video's menu opens above its button (this checks a menu cut above it)`);
    assert.ok(at.gap <= 12, `${where}: #video-more opened ${Math.round(at.gap)}px from its button`);
    assert.ok(at.inside, `${where}: #video-more runs off the window`);
    assert.ok(!at.overPlayer, `${where}: #video-more lies over the player`);
    assert.ok(await assertCutBetweenRows(page, '#video-more', where), `${where}: the video's menu has more than fits (this checks the cut)`);
    await context.close();
    assertNoErrors();
  }
}

async function drafts(page) {
  await page.locator('#more-button').click();
  await page.locator('#my-drafts').click();
  await page.locator('#drafts-dialog[open]').waitFor();
  await page.locator('#more-menu').waitFor({ state: 'hidden' });
  await assertAccessibleNames(page);
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    for (const { width, height } of [...desktop, ...short]) {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const assertNoErrors = watchPageErrors(page);
      page.setDefaultTimeout(8000);
      const asked = [];
      page.on('dialog', dialog => { asked.push(dialog.message()); return dialog.accept(); });
      await page.goto(origin + '/editor/');
      await importChart(page, 'Synthetic Song A', 'first draft');
      for (const mode of ['#mode-edit', '#mode-watch']) {
        await page.locator(mode).evaluate(button => button.click());
        await page.waitForTimeout(400);
        await menusStayByTheirButtons(page, `${width}x${height} ${mode}`);
      }
      if (width !== desktop[0].width || height !== desktop[0].height) { await context.close(); assertNoErrors(); continue; }

      await page.locator('#mode-edit').evaluate(button => button.click());
      await page.locator('#song-summary').click();
      await page.locator('#song-title').fill('Synthetic Song A edited');
      await page.keyboard.press('Escape');
      await importChart(page, 'Synthetic Song B', 'second draft');
      assert.equal(asked.length, 0);
      await drafts(page);
      assert.equal(await page.locator('#draft-list li').count(), 2);
      await page.locator('.draft-open').filter({ hasText: 'Song A edited' }).click();
      await page.waitForFunction(() => document.querySelector('#song-summary .song-title')?.textContent === 'Synthetic Song A edited');
      await drafts(page);
      await page.locator('.draft-open').filter({ hasText: 'Song B' }).click();
      await page.waitForFunction(() => document.querySelector('#song-summary .song-title')?.textContent === 'Synthetic Song B');
      assert.equal(asked.length, 0, 'reopening either saved draft asks nothing');
      await drafts(page);
      await page.locator('.draft-open').filter({ hasText: 'Song A edited' }).click();
      await page.waitForFunction(() => document.querySelector('#song-summary .song-title')?.textContent === 'Synthetic Song A edited');
      await drafts(page);
      const row = page.locator('#draft-list li').filter({ hasText: 'Song B' });
      await row.locator('.danger').click();
      assert.equal(await row.locator('.danger').innerText(), '确认删除');
      await row.locator('.danger').click();
      await row.waitFor({ state: 'detached' });
      assert.equal(await page.locator('#draft-list li').count(), 1);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#more-button').evaluate(el => el === document.activeElement), true);
      assert.equal(asked.length, 0);
      await context.close();
      assertNoErrors();
    }
    await phoneVideoMenu(browser, origin);
    await shortVideoMenu(browser, origin);
    console.log('menu placement and local draft list: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
