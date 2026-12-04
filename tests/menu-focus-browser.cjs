// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// A choice made in a menu hands the focus back to the menu's button, so a dialog the choice opens
// returns there when it closes: by keyboard and by mouse (Safari gives a clicked button no focus).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, phone, watchPageErrors } = require('./browser-matrix.cjs');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

const focused = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.nodeName);
const dialogOpen = (page, id) => page.waitForFunction(id => document.getElementById(id).open, id);
const dialogClosed = page => page.waitForFunction(() => !document.querySelector('dialog[open]'));

async function choose(page, button, item, keyboard) {
  if (keyboard) {
    await page.locator(button).focus();
    await page.keyboard.press('Enter');
    // The menu takes the focus on its `toggle` event, a moment after it opens: only then is the item focused,
    // or the menu would take the focus back to its first item.
    await page.waitForFunction(() => document.activeElement?.closest('.menu:popover-open'));
    await page.locator(item).focus();
    await page.keyboard.press('Enter');
  } else {
    await page.locator(button).click();
    await page.locator(item).click();
  }
}

async function returns(page, where, button, item, dialog, keyboard) {
  await choose(page, button, item, keyboard);
  await dialogOpen(page, dialog);
  await page.keyboard.press('Escape');
  await dialogClosed(page);
  assert.equal(await focused(page), button.slice(1), `${where}: ${item} → ${dialog} → Esc`);
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    for (const viewport of [desktop[0], phone.portrait]) {
      const small = viewport === phone.portrait;
      const context = await browser.newContext({ viewport, locale: 'zh-CN', ...(small ? { isMobile: true, hasTouch: true } : {}) });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await context.addInitScript(chart => {
        localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
        sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
      }, fixture);
      const page = await context.newPage();
      const assertNoErrors = watchPageErrors(page);
      page.setDefaultTimeout(8000);
      await page.goto(origin + '/editor/');
      await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
      const where = `${viewport.width}x${viewport.height}`;
      const more = [['#open-video', 'video-dialog'], ['#open-lyrics', 'lyrics-dialog'], ['#open-more', 'more-dialog'], ['#my-drafts', 'drafts-dialog']];
      if (small) more.push(['#phone-share', 'share-dialog']);
      for (const keyboard of small ? [false] : [true, false]) {
        for (const [item, dialog] of more) {
          await returns(page, `${where} ${keyboard ? 'keyboard' : 'mouse'}`, '#more-button', item, dialog, keyboard);
        }
        if (small) continue;
        // One dialog hands over to the next: the second still returns to the menu's button.
        await choose(page, '#more-button', '#open-calltable', keyboard);
        await dialogOpen(page, 'calltable-dialog');
        await page.locator('#calltable-dialog').getByRole('button', { name: '加载歌词…' }).click();
        await dialogOpen(page, 'lyrics-dialog');
        await page.keyboard.press('Escape');
        await dialogClosed(page);
        assert.equal(await focused(page), 'more-button', `${where}: calltable → lyrics → Esc`);
        // A choice that opens nothing leaves the focus on the button too.
        await choose(page, '#rate', '#rate-menu button[value="0.75"]', keyboard);
        await page.locator('#rate-menu').waitFor({ state: 'hidden' });
        assert.equal(await focused(page), 'rate', `${where}: rate`);
      }
      // A toolbar shortcut presses a hidden menu item while the menu is closed: the focus stays put.
      if (!small) {
        await page.locator('#song-summary').focus();
        await page.evaluate(() => document.querySelector('#open-video').click());
        await dialogOpen(page, 'video-dialog');
        await page.keyboard.press('Escape');
        await dialogClosed(page);
        assert.equal(await focused(page), 'song-summary', `${where}: a click passed on to a hidden menu item`);
        // Pressing the button again while the menu is still closing reopens it, and it stays open: the
        // closing that was taken back does not hide it or leave it unclickable when its time is up.
        // In Safari the page plays that closing itself (app-motion.js closeMenu); check the press came during it.
        await page.locator('#rate').click();
        await page.evaluate(() => {
          const menu = document.getElementById('rate-menu');
          menu.addEventListener('click', () => { window.closingFrom = performance.now(); }, { capture: true, once: true });
          document.getElementById('rate').addEventListener('click', () => {
            window.pressedWhileClosing = menu.matches(':popover-open') && getComputedStyle(menu).pointerEvents === 'none';
          }, { capture: true, once: true });
        });
        await page.locator('#rate-menu button[value="1"]').click();
        await page.locator('#rate').click();
        // Past the time the first closing would have ended (the motion token), with nothing left playing.
        await page.waitForFunction(() => {
          const menu = document.getElementById('rate-menu');
          const enter = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cb-motion-enter')) || 0;
          return performance.now() > window.closingFrom + enter + 50 && !menu.getAnimations().length;
        });
        assert.ok(await page.evaluate(() => document.getElementById('rate-menu').matches(':popover-open')), `${where}: reopened while closing`);
        assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('rate-menu')).pointerEvents), 'none', `${where}: reopened menu takes clicks`);
        if (process.env.BROWSER === 'webkit') assert.ok(await page.evaluate(() => window.pressedWhileClosing), `${where}: the press came while Safari played the closing`);
        await page.keyboard.press('Escape');
      }
      await context.close();
      assertNoErrors();
    }
    console.log('menu choices return the focus to their button: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
