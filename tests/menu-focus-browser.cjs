// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// A choice made in a menu hands the focus back to the menu's button, so a dialog the choice opens
// returns there when it closes: by keyboard and by mouse (Safari gives a clicked button no focus).
'use strict';
const assert = require('node:assert/strict');
const { withSite } = require('./cover-morph-browser.cjs');
const { desktop, phone } = require('./browser-matrix.cjs');
const { siteContext, seedDraft, pageAt } = require('./browser-page.cjs');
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

async function main(browser, origin) {
  for (const viewport of [desktop[0], phone.portrait]) {
    const small = viewport === phone.portrait;
    const context = await siteContext(browser, origin, { viewport, locale: 'zh-CN', ...(small ? { isMobile: true, hasTouch: true } : {}) });
    await seedDraft(context, { chart: fixture }, { mode: 'edit' });
    const { page, close } = await pageAt(context, origin + '/editor/');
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
    await close();
  }
  console.log('menu choices return the focus to their button: ok');
}

withSite(main);
