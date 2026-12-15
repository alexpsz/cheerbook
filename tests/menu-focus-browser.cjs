'use strict'; // Return focus to the menu trigger for keyboard and mouse users, even when Safari skips click focus.
const {
  assert,
  withSite,
  desktop,
  phone,
  clickThrough,
  chineseViewport,
  draftPage,
  focused,
  steps,
  focusOn,
  pressKey,
  hidden,
  editorReady,
  waitFor,
  readFrom,
  siteContext,
  pageAt,
  withPage,
  attrOf,
  visible,
} = require('./browser-page.cjs');
const dialogOpen = (page, id) => page.waitForFunction(id => document.getElementById(id).open, id);
const dialogClosed = page => page.waitForFunction(() => !document.querySelector('dialog[open]'));
async function choose(page, button, item, keyboard) {
  if (keyboard) {
    await steps(page, [focusOn, button], [pressKey, 'Enter']);
    // Wait for toggle to focus the first item before moving focus elsewhere.
    await steps(
      page,
      [waitFor, () => document.activeElement?.closest('.menu:popover-open')],
      [focusOn, item],
      [pressKey, 'Enter']
    );
  } else {
    await clickThrough(page, button, item);
  }
}
/** Each starter on a blank editor's welcome card (on a phone, after 开始制作) goes where it says; 填时长 opens the song line at its length. */
async function starters(browser, origin) {
  for (const viewport of [desktop[0], phone.portrait]) {
    const where = `${viewport.width}x${viewport.height} 欢迎卡片`;
    await withPage(
      pageAt(await siteContext(browser, origin, chineseViewport(viewport)), origin + '/editor/'),
      async page => {
        await editorReady(page);
        if (viewport === phone.portrait) await steps(page, '#phone-empty-make', [visible, '[data-start="video"]']);
        for (const [start, dialog] of [
          ['video', 'video-dialog'],
          ['lyrics', 'lyrics-dialog'],
        ])
          await steps(page, `[data-start="${start}"]`, [dialogOpen, dialog], [pressKey, 'Escape'], dialogClosed);
        await page.locator('[data-start="duration"]').click();
        await page
          .waitForFunction(() => !document.getElementById('song-fields').hidden, null, { timeout: 2000 })
          .catch(() => {});
        assert.equal(await focused(page), 'song-duration', where + ': “填时长”落到时长输入框');
        assert.equal(await attrOf(page, '#song-summary', 'aria-expanded'), 'true', where + ': 歌曲信息随之展开');
      }
    );
  }
}
async function returns(page, where, button, item, dialog, keyboard) {
  await steps(page, [choose, button, item, keyboard], [dialogOpen, dialog], [pressKey, 'Escape'], dialogClosed);
  assert.equal(await focused(page), button.slice(1), `${where}: ${item} → ${dialog} → Esc`);
}
withSite(async (browser, origin) => {
  for (const viewport of [desktop[0], phone.portrait]) {
    const small = viewport === phone.portrait,
      { page, close } = await draftPage(browser, origin, chineseViewport(viewport));
    await editorReady(page);
    const where = `${viewport.width}x${viewport.height}`;
    const more = [
      ['#open-video', 'video-dialog'],
      ['#open-lyrics', 'lyrics-dialog'],
      ['#open-more', 'more-dialog'],
      ['#my-drafts', 'drafts-dialog'],
    ];
    if (small) more.push(['#phone-share', 'share-dialog']);
    for (const keyboard of small ? [false] : [true, false]) {
      for (const [item, dialog] of more)
        await returns(page, `${where} ${keyboard ? 'keyboard' : 'mouse'}`, '#more-button', item, dialog, keyboard);
      if (small) continue;
      // One dialog hands over to the next: the second still returns to the menu's button.
      await steps(page, [choose, '#more-button', '#open-calltable', keyboard], [dialogOpen, 'calltable-dialog']);
      await page.locator('#calltable-dialog').getByRole('button', { name: '加载歌词…' }).click();
      await steps(page, [dialogOpen, 'lyrics-dialog'], [pressKey, 'Escape'], dialogClosed);
      assert.equal(await focused(page), 'more-button', `${where}: calltable → lyrics → Esc`);
      await steps(page, [choose, '#rate', '#rate-menu button[value="0.75"]', keyboard], [hidden, '#rate-menu']); // No dialog. Keep button focus.
      assert.equal(await focused(page), 'rate', `${where}: rate`);
    }
    if (!small) {
      // A toolbar shortcut presses a hidden menu item while the menu is closed: the focus stays put.
      await steps(page, [focusOn, '#song-summary'], [readFrom, () => document.querySelector('#open-video').click()]);
      await steps(page, [dialogOpen, 'video-dialog'], [pressKey, 'Escape'], dialogClosed);
      assert.equal(await focused(page), 'song-summary', `${where}: a click passed on to a hidden menu item`);
      // Closing a dialog and choosing the next action can precede both the close and toggle events.
      for (const [item, dialog] of [
        ['#my-drafts', 'drafts-dialog'],
        ['#open-export', 'export-dialog'],
        ['#open-calltable', 'calltable-dialog'],
      ]) {
        await steps(page, [choose, '#more-button', item, true], [dialogOpen, dialog], [hidden, '#more-menu']);
        await page.evaluate(id => {
          const previous = document.getElementById(id),
            menu = document.getElementById('more-menu');
          const focus = (window.nextMenuFocus = []),
            record = () => focus.push(document.activeElement.id);
          previous.addEventListener('close', record, { once: true });
          menu.addEventListener('toggle', record, { once: true });
          previous.close();
          document.getElementById('more-button').click();
          document.getElementById('open-calltable').focus();
          record();
        }, dialog);
        await page.waitForFunction(() => window.nextMenuFocus.length === 3);
        assert.deepEqual(await page.evaluate(() => window.nextMenuFocus), Array(3).fill('open-calltable'), dialog);
        await steps(page, [pressKey, 'Enter'], [dialogOpen, 'calltable-dialog'], [pressKey, 'Escape'], dialogClosed);
      }
      await page.locator('#rate').click(); // Reopening during the close animation must cancel the old completion handler.
      await page.evaluate(() => {
        const menu = document.getElementById('rate-menu');
        menu.addEventListener(
          'click',
          () => {
            window.closingFrom = performance.now();
          },
          { capture: true, once: true }
        );
        document.getElementById('rate').addEventListener(
          'click',
          () => {
            window.pressedWhileClosing =
              menu.matches(':popover-open') && getComputedStyle(menu).pointerEvents === 'none';
          },
          { capture: true, once: true }
        );
      });
      await clickThrough(page, '#rate-menu button[value="1"]', '#rate');
      await page.waitForFunction(() => {
        // Wait out the first close duration and any remaining motion.
        const menu = document.getElementById('rate-menu'),
          enter = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cb-motion-enter')) || 0;
        return performance.now() > window.closingFrom + enter + 50 && !menu.getAnimations().length;
      });
      assert.ok(
        await page.evaluate(() => document.getElementById('rate-menu').matches(':popover-open')),
        `${where}: reopened while closing`
      );
      assert.notEqual(
        await page.evaluate(() => getComputedStyle(document.getElementById('rate-menu')).pointerEvents),
        'none',
        `${where}: reopened menu takes clicks`
      );
      if (process.env.BROWSER === 'webkit')
        assert.ok(
          await page.evaluate(() => window.pressedWhileClosing),
          `${where}: the press came while Safari played the closing`
        );
      await page.keyboard.press('Escape');
    }
    await close();
  }
  await starters(browser, origin);
  console.log('menu choices return the focus to their button: ok');
});
