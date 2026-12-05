// 观看时歌名一行只留歌名与“更多”图标按钮的真实浏览器验收（不进入 npm test）。用合成数据自建网站，
// YouTube 播放器由测试替身代答（不联网）。依次核对：
// 1. 电脑观看：歌名一行可见的控件只有歌名与“更多”；按钮有读屏名称、aria-expanded、44px 的点按范围；
//    分段、对时和版本在“更多”左边展开；载入各项进入下拉菜单，组间有分隔线，菜单不盖播放器；
// 2. 电脑制作：歌名一行的项目与改动前一致；两种模式之间歌名的位置与这一行的高度不变；
// 3. 焦点与按键：控件被收起时焦点落到“更多”，回到制作时焦点留在“编辑”上，收起对时后焦点落到“更多”；
//    菜单里 Home / End 到首尾项，Shift+Tab 到左边；点左边的“编辑”后菜单立即消失；
//    “导出字幕…”在观看和制作的菜单里都能开，关掉后焦点回到“更多”；
// 4. “看原版”：有本地修改时在左侧一排并在按钮上有圆点，没有时菜单里不留空位；
// 5. 手机与窄窗口：手机的收纳方式不变；窄窗口观看时仍是一行；窗口缩到手机宽度时，被搬走的控件上的
//    焦点交给“更多”。
// 用法：PLAYWRIGHT_PATH=/path/to/playwright-core [BROWSER=chromium|webkit] node tests/watch-toolbar-browser.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube, SONG_B } = require('./cover-morph-browser.cjs');
const { desktop, short, narrow, phone, tablet, locales, colorSchemes, common, reducedMotion, engineOwnErrors, watchPageErrors, assertAccessibleNames } = require('./browser-matrix.cjs');
const { chart, localOnly, untilTitle } = require('./drafts-browser.cjs');
const { PREFIX } = require('../lib/drafts');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.BROWSER || 'chromium';

// Chinese is the source (a string); a translation is kept with the source it was made from ({ src, text }).
const message = (locale, key) => { const entry = require('../i18n/' + locale + '/editor.json').messages[key]; return entry.text ?? entry; };
const songUrl = (origin, song) => origin + '/editor/?cheer=' + encodeURIComponent(song.path);
// The song's line while making, as it was before watching folded it (quick entries only on a wide toolbar).
const MAKING = ['history-actions', 'suggest', 'mode-switch', 'more-button', 'open-share'];
const QUICK_FROM = 62 * 16; // editor.css: @container toolbar (max-width: 62rem) hides .quick-actions

// WebKit reports a ResizeObserver loop while the editor lays out a video on a phone held sideways (it does
// before this change too; tests/cover-morph-browser.cjs notes the same); nothing else may be reported.
const watchErrors = page => watchPageErrors(page, { ignore: engineOwnErrors(engine) });
const active = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
// A dialog hands the focus back when its close event arrives, a moment after it is gone from the screen:
// wait for that, then say where the focus is (the wait running out is not the failure; the focus is).
const focusBack = async (page, message) => {
  await page.waitForFunction(() => document.activeElement?.id === 'more-button').catch(() => {});
  assert.equal(await active(page), 'more-button', message);
};
const setMode = async (page, to) => {
  await page.locator('#mode-' + to).evaluate(button => button.click());
  await page.waitForFunction(to => document.querySelector('#editor').dataset.mode === to, to);
};
/** The controls a visitor can see on the song's line, by id (or class), in order. */
const onLine = page => page.evaluate(() => [...document.querySelectorAll('.ed-topline :is(button, a[href])')]
  .filter(node => node.checkVisibility({ checkVisibilityCSS: true }) && node.getClientRects().length).map(node => node.id || node.className));
const actions = page => page.evaluate(() => [...document.querySelector('.ed-actions').children]
  .filter(node => node.checkVisibility()).map(node => node.id || node.className));
const menuItems = page => page.evaluate(() => [...document.querySelectorAll('#more-menu :is(button, a[href], input)')]
  .filter(node => node.checkVisibility()).map(node => node.id || node.getAttribute('href')));
const revealSettled = page => page.waitForFunction(() => !document.querySelector('#watch-reveal').getAnimations({ subtree: true }).length);
async function openMenu(page) {
  await page.locator('#more-button').click();
  await page.locator('#more-menu:popover-open').waitFor();
  await page.locator('#more-button[aria-expanded="true"]').waitFor();
  // Measured where it rests: its opening motion (none with reduced motion) has finished.
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#more-menu')).opacity === '1'
    && document.querySelector('#more-menu').getAnimations().every(motion => motion.playState === 'finished'));
  await revealSettled(page);
}
async function menuClosed(page) {
  await page.locator('#more-menu').waitFor({ state: 'hidden' });
  await page.locator('#more-button[aria-expanded="false"]').waitFor();
  await revealSettled(page);
}

async function open(browser, origin, options, url) {
  const context = await browser.newContext(options);
  await localOnly(context, origin);
  await youtube(context);
  const page = await context.newPage();
  const assertNoErrors = watchErrors(page);
  page.setDefaultTimeout(8000);
  await page.goto(url);
  return { context, page, assertNoErrors };
}

async function watching(page) {
  await page.locator('#video-frame iframe').waitFor();
  await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch');
  // The player has answered: the song's start in the video is known (the timing button's name tells it, open or folded).
  await page.waitForFunction(() => /\d:\d\d\.\d/.test(document.querySelector('#timing-toggle').getAttribute('aria-label')));
}

async function folded(browser, origin, options) {
  const where = `${engine} ${options.viewport.width}x${options.viewport.height} ${options.locale}`;
  const { context, page, assertNoErrors } = await open(browser, origin, options, songUrl(origin, SONG_B));
  try {
    await watching(page);
    // 1. The line: the song and one button.
    assert.equal(await page.locator('#editor').getAttribute('data-folded'), '', where + ': 电脑上观看时根上标着已折叠');
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button'], where + ': 观看时歌名一行只留歌名与“更多”');
    const more = page.locator('#more-button');
    const name = message(options.locale, 'editor.toolbar.more');
    assert.equal(await more.getAttribute('aria-label'), name);
    assert.equal(await more.getAttribute('title'), name);
    assert.equal((await more.textContent()).trim(), '', where + ': “更多”不再写字');
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    assert.equal(await more.getAttribute('data-noted'), null);
    const mark = await more.evaluate(button => {
      const at = button.getBoundingClientRect(), icon = button.querySelector('svg').getBoundingClientRect();
      const x = at.left + at.width / 2, y = at.top + at.height / 2;
      const reach = [[-21.5, -21.5], [21.5, -21.5], [-21.5, 21.5], [21.5, 21.5], [0, 0]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest('button') === button);
      const style = getComputedStyle(button), fill = getComputedStyle(button.querySelector('svg')).fill;
      return { width: at.width, height: at.height, icon: icon.width * icon.height, reach, fill, color: style.color, round: style.borderRadius };
    });
    assert.ok(mark.reach, where + ': “更多”的点按范围不小于 44×44');
    assert.equal(mark.width, mark.height);
    assert.equal(mark.round, '50%');
    assert.ok(mark.icon > 0 && mark.fill === mark.color, where + ': 图标用文字颜色画出');

    // The menu and the controls beside its trigger, opened by the pointer; clear of the player.
    await openMenu(page);
    assert.equal(await more.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#more-menu #mode-switch').count(), 0, where + ': 分段在歌名行，菜单中没有分段');
    assert.deepEqual(await onLine(page), ['song-summary', 'phone-timing', 'mode-edit', 'mode-watch', 'more-button'], where + ': 对时和分段恢复到“更多”左侧');
    assert.equal(await page.locator('#watch-reveal').evaluate(node => getComputedStyle(node).transitionProperty),
      options.reducedMotion === reducedMotion[1] ? 'none' : 'grid-template-columns', where + ': 减少动态时直接展开');
    const items = await menuItems(page);
    assert.deepEqual(items.slice(0, 4), ['pick-audio', 'open-video', 'open-lyrics', 'open-import'], where + ': 载入各项顺序不变');
    for (const id of ['open-video', 'open-lyrics', 'open-import']) assert.ok(items.includes(id), where + ': 菜单里有 ' + id);
    assert.ok(!items.includes('draft-toggle') && !items.includes('my-drafts'), where + ': 没有别的版本时不出现“看原版”');
    assert.ok(items.indexOf('open-video') < items.indexOf('show-band'), where + ': 载入组在显示组前');
    assert.equal(await page.locator('#more-menu #phone-timing').count(), 0);
    assert.ok(!items.some(id => ['save-local', 'open-draft', 'open-more', 'open-calltable'].includes(id)), where + ': 制作专用的项目观看时不出现');
    const layout = await page.evaluate(() => {
      const box = node => node.getBoundingClientRect();
      const menu = box(document.querySelector('#more-menu')), frame = box(document.querySelector('#video-frame'));
      const line = id => parseFloat(getComputedStyle(document.querySelector(id)).borderTopWidth);
      return {
        apart: menu.right <= frame.left || menu.left >= frame.right || menu.bottom <= frame.top || menu.top >= frame.bottom,
        inside: menu.left >= 0 && menu.top >= 0 && menu.right <= innerWidth && menu.bottom <= innerHeight,
        lines: [line('.menu-display'), line('.menu-links')],
        gap: getComputedStyle(document.querySelector('.draft-menu-group')).display,
        timing: document.querySelector('#phone-timing').textContent,
      };
    });
    assert.ok(layout.apart, where + ': 菜单不盖播放器');
    assert.ok(layout.inside, where + ': 菜单不出窗口');
    assert.ok(layout.lines.every(width => width >= 1), where + ': 各组之间有分隔线');
    assert.equal(layout.gap, 'none', where + ': 没有“看原版”时不留空位');
    assert.match(layout.timing, /\d:\d\d\.\d/, where + ': 对时一项写着当前起点');
    await assertAccessibleNames(page);

    // Esc returns focus and removes the folded controls from the accessibility tree.
    await page.keyboard.press('Escape');
    await menuClosed(page);
    assert.equal(await active(page), 'more-button');
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.getByRole('radiogroup', { name: message(options.locale, 'editor.toolbar.modeSwitch') }).count(), 0);
    assert.ok(await page.locator('#watch-reveal').evaluate(node => node.inert), where + ': 退出动效期间也移出键盘与读屏路径');
    await page.keyboard.press('Enter');
    await page.locator('#more-menu:popover-open').waitFor();
    await page.waitForFunction(() => document.activeElement?.id === 'pick-audio');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await active(page), 'more-button');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await active(page), 'mode-watch');
    assert.equal(await page.locator('#more-menu:popover-open').count(), 1, where + ': 焦点移进分段时菜单保持打开');
    await page.keyboard.press('Escape');
    await menuClosed(page);
    assert.equal(await active(page), 'more-button', where + ': 在左侧一排按 Esc 也回到“更多”');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.activeElement?.id === 'pick-audio');
    await more.click();
    await menuClosed(page);
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    await more.focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.activeElement?.id === 'pick-audio');
    // Home and End are the menu's, as on every item of it: its first and last entry, nothing chosen, nothing closed.
    const ends = await menuItems(page);
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement.id || document.activeElement.getAttribute('href')), ends.at(-1), where + ': End 到菜单最后一项');
    assert.equal(await page.locator('#more-menu:popover-open').count(), 1, where + ': 按 End 后菜单还开着');
    await page.keyboard.press('Home');
    assert.equal(await active(page), ends[0], where + ': Home 回到菜单第一项');
    assert.equal(await page.locator('#more-menu:popover-open').count(), 1, where + ': 按 Home 后菜单还开着');
    assert.equal(await page.locator('#editor').getAttribute('data-mode'), 'watch', where + ': Home 不切模式');
    await page.locator('#mode-watch').focus();
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
    await menuClosed(page);
    assert.equal(await active(page), 'mode-edit', where + ': 回到制作，焦点留在“编辑”上');
    assert.equal(await page.locator('.ed-actions > #mode-switch + #phone-edit').count(), 1, where + ': 切换回到歌名一行原处');
    // Choosing the toolbar's edit button takes the menu away at once.
    await setMode(page, 'watch');
    await openMenu(page);
    const gone = await page.evaluate(() => {
      document.querySelector('#mode-edit').click();
      const menu = document.querySelector('#more-menu');
      return { open: menu.matches(':popover-open'), display: getComputedStyle(menu).display, moving: menu.getAnimations().length };
    });
    assert.deepEqual(gone, { open: false, display: 'none', moving: 0 }, where + ': 在左侧点“编辑”后菜单立即消失');
    assert.equal(await page.locator('#editor').getAttribute('data-mode'), 'edit');
    await page.locator('#more-button[aria-expanded="false"]').waitFor();

    // 2. Making: the line as before; the song's line is as tall and the song sits where it did in both modes
    // (what is under the line keeps each mode's own spacing, as before).
    const wide = await page.evaluate(() => document.querySelector('.ed-toolbar').clientWidth) > QUICK_FROM;
    assert.deepEqual(await actions(page), wide ? ['quick-actions', ...MAKING] : MAKING, where + ': 制作时歌名一行的项目不变');
    assert.equal(await page.locator('#more-menu #mode-switch').count(), 0);
    assert.equal(await page.locator('#phone-menu-timing + .menu-display').count(), 1);
    const place = () => page.evaluate(() => ['#song-summary', '.ed-toolbar'].map(selector => {
      const at = document.querySelector(selector).getBoundingClientRect();
      return [at.left, at.top, at.bottom].map(Math.round).join(',');
    }));
    const making = await place();
    // 3. The focus: on a control that watching folds away, it goes to the button that now holds it.
    await page.locator('#mode-edit').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch');
    assert.equal(await active(page), 'more-button', where + ': 控件被收起时焦点落到“更多”');
    assert.deepEqual(await place(), making, where + ': 两种模式之间歌名与这一行的高度不变');
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    if (wide) {
      await setMode(page, 'edit');
      await page.locator('.quick-actions button').first().focus();
      await setMode(page, 'watch');
      assert.equal(await active(page), 'more-button', where + ': 焦点在常用入口上时切到观看');
    }

    // Timing: the entry beside the trigger opens the bar and keeps the row exposed; Esc folds it away.
    await openMenu(page);
    await page.locator('#phone-timing').click();
    await menuClosed(page);
    await page.locator('#video-timing').waitFor();
    assert.equal(await page.locator('#timing-bar > #timing-toggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await active(page), 'timing-toggle');
    assert.deepEqual(await onLine(page), ['song-summary', 'phone-timing', 'mode-edit', 'mode-watch', 'more-button']);
    assert.equal(await page.locator('#timing-caption').textContent(), message(options.locale, 'editor.timing.fold'));
    await openMenu(page);
    assert.equal(await page.locator('#phone-timing').textContent(), message(options.locale, 'editor.timing.collapse'));
    await page.keyboard.press('Escape');
    await menuClosed(page);
    assert.equal(await page.locator('#timing-bar').isVisible(), true, where + ': 两个都打开时 Esc 先关菜单');
    assert.equal(await page.locator('#mode-watch').isVisible(), true);
    await page.locator('#video-mark-at').focus();
    await page.keyboard.press('Escape');
    await page.locator('#timing-bar').waitFor({ state: 'hidden' });
    assert.equal(await active(page), 'more-button', where + ': 收起对时后焦点落到“更多”');
    await openMenu(page);
    await page.locator('#phone-timing').click();
    await menuClosed(page);
    await page.reload();
    await watching(page);
    assert.equal(await page.locator('#timing-bar').isVisible(), true, where + ': 对时从存储恢复');
    assert.equal(await page.locator('#watch-reveal').evaluate(node => node.inert), false, where + ': 恢复对时也展开左侧');
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    await page.locator('#timing-toggle').click();
    await page.locator('#timing-bar').waitFor({ state: 'hidden' });
    await revealSettled(page);
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    assert.equal(await active(page), 'more-button');

    // A real outside click closes in WebKit too. Moving focus outside has the same effect.
    await openMenu(page);
    await page.locator('#song-summary').click();
    await menuClosed(page);
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button'], where + ': 点在外面收回左侧控件');
    await page.locator('#song-done').click();
    await openMenu(page);
    for (const id of ['more-button', 'mode-watch', 'phone-timing']) {
      await page.keyboard.press('Shift+Tab');
      assert.equal(await active(page), id, where + ': 向后 Tab 经过 ' + id);
    }
    await page.keyboard.press('Shift+Tab');
    await menuClosed(page);
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    // The focus on the revealed row, the menu closed by the window changing size (still a computer's): the
    // row folds away, and the focus goes to "⋯", the way back to it, not to the top of the page.
    await openMenu(page);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await active(page), 'mode-watch');
    await page.setViewportSize({ width: options.viewport.width - 40, height: options.viewport.height });
    await menuClosed(page);
    assert.equal(await active(page), 'more-button', where + ': 菜单因窗口变化收起时，焦点从左侧控件交给“更多”');
    await page.setViewportSize(options.viewport);
    await page.waitForFunction(width => document.documentElement.clientWidth === width, options.viewport.width);

    // The three ways to load something, from the menu; and "导出字幕…", which gives the focus back to the button.
    for (const [item, dialog] of [['open-video', 'video-dialog'], ['open-lyrics', 'lyrics-dialog'], ['open-export', 'export-dialog']]) {
      await openMenu(page);
      await page.locator('#' + item).click();
      await page.locator('#' + dialog + '[open]').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#' + dialog).waitFor({ state: 'hidden' });
    }
    await focusBack(page, where + ': 观看时关掉“导出字幕”后焦点回到“更多”');
    await openMenu(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-import').click()]);
    assert.equal(chooser.element() && await chooser.element().getAttribute('id'), 'cheer-file');
    await menuClosed(page);

    // Back to making by the pointer.
    await openMenu(page);
    await page.locator('#mode-edit').click();
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
    await menuClosed(page);
    assert.equal(await active(page), 'mode-edit', where + ': 鼠标点左侧“编辑”，进入编辑并保留焦点');
    assert.deepEqual(await actions(page), wide ? ['quick-actions', ...MAKING] : MAKING);
    // Making: "导出字幕…" is in the menu too, and the line's shortcuts open what the menu's entries open.
    await openMenu(page);
    await page.locator('#open-export').click();
    await page.locator('#export-dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#export-dialog').waitFor({ state: 'hidden' });
    await focusBack(page, where + ': 制作时关掉“导出字幕”后焦点回到“更多”');
    if (wide) {
      await page.locator('.quick-actions [data-proxy="open-video"]').click();
      await page.locator('#video-dialog[open]').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#video-dialog').waitFor({ state: 'hidden' });
    }
    assertNoErrors();
  } finally { await context.close(); }
}

// 4. "看原版": a song with a local draft of it says so on the button and in the revealed row.
async function version(browser, origin) {
  const source = '/cheers/synthetic/example/source.cheer.json';
  const context = await browser.newContext(common[0]);
  try {
    await localOnly(context, origin);
    await context.route('**/source.cheer.json', route => route.fulfill({ json: chart('Synthetic Original') }));
    const page = await context.newPage();
    const assertNoErrors = watchErrors(page);
    page.setDefaultTimeout(8000);
    await page.goto(origin + '/editor/');
    await page.locator('#song-summary .song-title').waitFor({ state: 'attached' });
    await page.evaluate(([key, record]) => localStorage.setItem(key, JSON.stringify(record)), [PREFIX + 'mine',
      { chart: chart('Synthetic Mine'), version: 2, id: 'mine', updatedAt: Date.now(), sourcePath: source.slice(1), sourceSha256: '1'.repeat(64) }]);
    await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(source));
    await untilTitle(page, 'Synthetic Mine');
    await setMode(page, 'edit');
    await page.locator('#draft-toggle:enabled').waitFor();
    assert.equal(await page.locator('#song-summary + #draft-toggle').count(), 1, '制作时“看原版”在歌名旁');
    assert.equal(await page.locator('#more-button').getAttribute('data-noted'), null);
    // Narrowed to a phone while it holds the focus, "看原版" goes from the line into the closed menu:
    // the focus goes to the button that holds it now, not to the top of the page.
    await page.locator('#draft-toggle').focus();
    await page.setViewportSize(phone.portrait);
    await page.waitForFunction(() => !!document.querySelector('#editor').dataset.phone && !!document.querySelector('#more-menu #draft-toggle'));
    assert.equal(await active(page), 'more-button', '焦点在“看原版”上时缩到手机宽度：交给“更多”');
    await page.setViewportSize(common[0].viewport);
    await page.waitForFunction(() => !document.querySelector('#editor').dataset.phone && !!document.querySelector('#song-summary + #draft-toggle'));
    await page.locator('#draft-toggle').focus();
    await setMode(page, 'watch');
    assert.equal(await active(page), 'more-button', '焦点在“看原版”上时切到观看');
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    const more = page.locator('#more-button');
    assert.equal(await more.getAttribute('data-noted'), '');
    assert.equal(await more.getAttribute('aria-describedby'), 'draft-toggle');
    assert.notEqual(await more.evaluate(button => getComputedStyle(button, '::after').content), 'none', '按钮上有圆点');
    await openMenu(page);
    const items = await menuItems(page);
    assert.deepEqual(items.slice(0, 3), ['my-drafts', 'pick-audio', 'open-video']);
    assert.equal(await page.locator('#more-menu #draft-toggle').count(), 0);
    assert.equal(await page.locator('#watch-controls > #draft-toggle + #phone-timing + #mode-switch').count(), 1);
    assert.deepEqual(await onLine(page), ['song-summary', 'draft-toggle', 'mode-edit', 'mode-watch', 'more-button']);
    assert.equal(await page.locator('#draft-toggle').textContent(), '看原版');
    await assertAccessibleNames(page);
    await page.locator('#draft-toggle').click();
    await untilTitle(page, 'Synthetic Original');
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelector('#more-button').hasAttribute('data-noted'));
    await openMenu(page);
    assert.equal(await page.locator('#watch-controls #draft-toggle').textContent(), '回我的草稿');
    await page.keyboard.press('Escape');
    assertNoErrors();
  } finally { await context.close(); }
}

// 5. A phone keeps its own arrangement, and a computer's window made as narrow as a phone takes it over and gives it back.
// The song's name and its artist show whole while the line has room for both, in both modes and on every
// size (a title shorter than its floor once squeezed the artist to "合…").
async function names(browser, origin) {
  const whole = page => page.evaluate(() => ['.song-title', '.song-artist'].map(selector => document.querySelector('#song-summary ' + selector))
    .filter(node => !node || node.scrollWidth > node.clientWidth + 0.5).map(node => node ? node.className + ' ' + node.textContent + ' ' + node.clientWidth + '/' + node.scrollWidth : 'missing'));
  for (const viewport of [desktop[0], tablet.landscape, tablet.portrait, phone.portrait]) {
    const small = viewport === phone.portrait;
    const where = `${engine} ${viewport.width}x${viewport.height}`;
    const { context, page, assertNoErrors } = await open(browser, origin, { ...common[small ? 2 : 0], viewport, locale: locales[0] }, songUrl(origin, SONG_B));
    try {
      await watching(page);
      assert.deepEqual(await whole(page), [], where + ': 观看时歌名与艺人显示完整');
      await page.locator(small ? '#phone-edit' : '#mode-edit').evaluate(button => button.click());
      await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
      assert.deepEqual(await whole(page), [], where + ': 制作时歌名与艺人显示完整');
      assertNoErrors();
    } finally {
      await context.close();
    }
  }
}

async function phones(browser, origin) {
  for (const options of [common[2], common[3]]) {
    const where = `${engine} 手机 ${options.viewport.width}x${options.viewport.height}`;
    const { context, page, assertNoErrors } = await open(browser, origin, options, songUrl(origin, SONG_B));
    try {
      await watching(page);
      assert.ok(await page.locator('#editor').getAttribute('data-phone'), where);
      assert.equal(await page.locator('#editor').getAttribute('data-folded'), null, where + ': 手机不折叠');
      const line = await actions(page);
      assert.deepEqual(line.filter(id => id !== 'phone-language'), ['phone-edit', 'more-button'], where + ': 手机观看时歌名一行不变');
      assert.equal(await page.locator('.ed-actions > #mode-switch').count(), 1, where + ': 手机的切换不进菜单');
      assert.equal(await page.locator('#more-menu #mode-switch').count(), 0);
      assert.equal(await page.locator('#phone-menu-timing + .menu-display').count(), 1, where + ': 对时一项仍在原处');
      assert.equal(await page.locator('#more-button').getAttribute('data-noted'), null);
      const size = await page.locator('#more-button').evaluate(button => { const at = button.getBoundingClientRect(); return [at.width, at.height]; });
      assert.ok(size.every(side => side >= 44), where + ': “更多”仍不小于 44×44');
      await page.locator('#more-button').click();
      await page.locator('#more-menu:popover-open').waitFor();
      assert.equal(await page.locator('#more-menu').getAttribute('data-sheet'), 'on', where + ': 菜单仍是底部抽屉');
      assert.ok((await menuItems(page)).includes('phone-timing'));
      assertNoErrors();
    } finally { await context.close(); }
  }
  const { context, page, assertNoErrors } = await open(browser, origin, common[0], songUrl(origin, SONG_B));
  try {
    await watching(page);
    assert.equal(await page.locator('#watch-controls > #mode-switch').count(), 1);
    // The menu open, the focus on the revealed switch: narrowed to a phone, the switch goes back to a line that
    // does not show it there, and the focus goes to the button, not to the top of the page.
    await page.locator('#more-button').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'pick-audio');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await active(page), 'mode-watch');
    await page.setViewportSize(phone.portrait);
    await page.waitForFunction(() => !!document.querySelector('#editor').dataset.phone);
    await menuClosed(page);
    assert.equal(await active(page), 'more-button', '菜单开着缩到手机宽度：焦点交给“更多”');
    assert.equal(await page.locator('.ed-actions > #mode-switch').count(), 1, '窗口缩到手机宽度时切换回到原处');
    assert.equal(await page.locator('#phone-menu-timing + .menu-display').count(), 1);
    await page.setViewportSize(desktop[0]);
    await page.waitForFunction(() => !document.querySelector('#editor').dataset.phone);
    assert.equal(await page.locator('#watch-controls > #mode-switch').count(), 1);
    assert.equal(await page.locator('#watch-controls > #phone-timing + #mode-switch').count(), 1);
    // A narrow window that is still a computer's: watching stays on one line.
    await page.setViewportSize(narrow[0]);
    await page.waitForFunction(width => document.querySelector('.ed-toolbar').clientWidth <= width - 16, narrow[0].width);
    // The player follows the new width a frame later (app.js commits sizeVideo in the frame after its
    // ResizeObserver): measured before that, the old width is still there for one frame.
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const line = await page.evaluate(() => {
      const [song, more, line] = ['#song-summary', '#more-button', '.ed-topline'].map(selector => document.querySelector(selector).getBoundingClientRect());
      return { level: Math.abs((song.top + song.bottom) / 2 - (more.top + more.bottom) / 2), height: line.height, right: line.right - more.right };
    });
    assert.ok(line.level <= 4 && line.height <= 48 && line.right <= 1, '窄窗口观看时歌名与“更多”同在一行：' + JSON.stringify(line));
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    const fitsViewport = () => page.evaluate(() => document.scrollingElement.scrollWidth <= document.documentElement.clientWidth);
    assert.ok(await fitsViewport(), '收起的控件不撑宽页面');
    await page.locator('#song-summary .song-title').evaluate(title => { title.textContent = '合成长歌名'.repeat(15); });
    await openMenu(page);
    const expanded = await page.evaluate(() => {
      const title = document.querySelector('.song-title');
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      return {
        height: box('.ed-topline').height, right: box('.ed-topline').right - box('#more-button').right,
        ellipsis: getComputedStyle(title).textOverflow === 'ellipsis' && title.scrollWidth > title.clientWidth,
        fits: box('#song-summary').right <= box('#phone-timing').left && box('#mode-switch').right <= box('#more-button').left,
      };
    });
    assert.deepEqual(expanded, { height: line.height, right: line.right, ellipsis: true, fits: true }, '窄桌面展开时歌名截短、按钮不重叠且行高不变');
    assert.ok(await fitsViewport(), '展开的控件与长歌名不撑宽页面');
    assertNoErrors();
  } finally { await context.close(); }
}

// Forced colours (Windows high contrast): the mark is drawn in the button's text colour.
async function forcedColors(browser, origin) {
  const { context, page, assertNoErrors } = await open(browser, origin, { ...common[0], forcedColors: 'active' }, songUrl(origin, SONG_B));
  try {
    await watching(page);
    const seen = await page.locator('#more-button').evaluate(button => {
      const probe = Object.assign(document.createElement('span'), { style: 'color: ButtonText; background: ButtonFace' });
      button.after(probe);
      const wanted = getComputedStyle(probe).color, face = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { fill: getComputedStyle(button.querySelector('svg')).fill, wanted, face, forced: matchMedia('(forced-colors: active)').matches };
    });
    assert.ok(seen.forced, '强制颜色模式已生效');
    assert.equal(seen.fill, seen.wanted, '强制颜色模式下图标用按钮文字色');
    assert.notEqual(seen.fill, seen.face);
    assertNoErrors();
  } finally { await context.close(); }
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = engine === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    for (const options of [common[0], common[1], { ...common[0], viewport: desktop[1], locale: locales[1] }, { ...common[0], viewport: short[0], locale: locales[3], colorScheme: colorSchemes[1] }]) {
      await folded(browser, origin, options);
    }
    await version(browser, origin);
    await names(browser, origin);
    await phones(browser, origin);
    // WebKit has no forced-colours mode to emulate.
    if (engine === 'chromium') await forcedColors(browser, origin);
    console.log('watch toolbar (' + engine + '): ok');
  } finally {
    await browser?.close(); server?.close(); fs.rmSync(work, { recursive: true, force: true });
  }
}
module.exports = { openMenu };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
