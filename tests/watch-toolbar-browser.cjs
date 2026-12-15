'use strict'; // 用离线播放器检查观看工具栏、菜单与键盘焦点。窄窗口切入手机布局时也要保住焦点。
const {
  assert,
  expectAll,
  engine,
  withSite,
  SONG_B,
  desktop,
  short,
  narrow,
  phone,
  tablet,
  locales,
  colorSchemes,
  common,
  reducedMotion,
  phrase,
  videoLayout,
  assertAccessibleNames,
  clickAndWait,
  visitChart,
  siteContext,
  pageAt,
  withPage,
  steps,
  hidden,
  visible,
  inMode,
  fillIn,
  pressKey,
  focusedOn,
  focusOn,
  refresh,
  textOf,
  isVisible,
  countOf,
  onScreen,
  attrOf,
  waitFor,
  hasClock,
  inspectElement,
  activate,
  afterPaint,
} = require('./browser-page.cjs');
const { chart, untilTitle } = require('./drafts-browser.cjs'),
  { PREFIX } = require('../lib/drafts');
const message = (locale, key) => phrase(locale, 'editor', key);
const songUrl = (origin, song) => origin + '/editor/?cheer=' + encodeURIComponent(song.path);
// The song's line while making, as it was before watching folded it (quick entries only on a wide toolbar).
const MAKING = ['history-actions', 'suggest', 'mode-switch', 'more-button', 'open-share'];
const QUICK_FROM = 62 * 16; // editor.css: @container toolbar (max-width: 62rem) hides .quick-actions
const active = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const focusBack = async (page, message) => {
  // Check restored focus after the dialog's close event.
  await focusedOn(page, 'more-button').catch(() => {});
  assert.equal(await active(page), 'more-button', message);
};
const setMode = async (page, to) => {
  await steps(page, [activate, '#mode-' + to], [inMode, to]);
};
/** The controls a visitor can see on the song's line, by id (or class), in order. */
const onLine = page =>
  page.evaluate(() =>
    [...document.querySelectorAll('.ed-topline :is(button, a[href])')]
      .filter(node => node.checkVisibility({ checkVisibilityCSS: true }) && node.getClientRects().length)
      .map(node => node.id || node.className)
  );
const actions = page =>
  page.evaluate(() =>
    [...document.querySelector('.ed-actions').children]
      .filter(node => node.checkVisibility())
      .map(node => node.id || node.className)
  );
const menuItems = page =>
  page.evaluate(() =>
    [...document.querySelectorAll('#more-menu :is(button, a[href], input)')]
      .filter(node => node.checkVisibility())
      .map(node => node.id || node.getAttribute('href'))
  );
/** Make-only controls drawn on screen, by id or class: none while watching, whatever the layout. */
const editOnlyShown = page =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-edit-only], [data-edit-only] *')]
      .filter(node => node.checkVisibility())
      .map(node => node.id || node.className)
  );
const revealSettled = page =>
  page.waitForFunction(() => !document.querySelector('#watch-reveal').getAnimations({ subtree: true }).length);
async function openMenu(page) {
  await steps(
    page,
    [clickAndWait, '#more-button', '#more-menu:popover-open'],
    [visible, '#more-button[aria-expanded="true"]']
  );
  // Measured where it rests: its opening motion (none with reduced motion) has finished.
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('#more-menu')).opacity === '1' &&
      document
        .querySelector('#more-menu')
        .getAnimations()
        .every(motion => motion.playState === 'finished')
  );
  await revealSettled(page);
}
async function menuClosed(page) {
  await steps(page, [hidden, '#more-menu'], [visible, '#more-button[aria-expanded="false"]'], revealSettled);
}
/** From watching: opens “更多” and presses 编辑 beside it (a real click), until the editor is making. */
async function editFromMenu(page) {
  await steps(page, openMenu, '#mode-edit', [inMode, 'edit']);
}
/** Opens the song's fields, writes `title` as its name and leaves them: by Escape, or by the button `close` names. */
async function renameSong(page, title, close = 'Escape') {
  await steps(page, '#song-summary', [fillIn, '#song-title', title]);
  await (close === 'Escape' ? page.keyboard.press(close) : page.locator(close).click());
}
const open = async (browser, origin, options, url) =>
  pageAt(await siteContext(browser, origin, options, true), url, videoLayout);
async function watching(page) {
  await steps(page, [visible, '#video-frame iframe'], [inMode, 'watch']);
  await hasClock(page); // The timing button names the start after the player replies, open or folded.
}
async function folded(browser, origin, options) {
  const where = `${engine} ${options.viewport.width}x${options.viewport.height} ${options.locale}`;
  await withPage(open(browser, origin, options, songUrl(origin, SONG_B)), async page => {
    await watching(page);
    // 1. The line: the song and one button.
    assert.equal(await attrOf(page, '#editor', 'data-folded'), '', where + ': 电脑上观看时根上标着已折叠');
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button'], where + ': 观看时歌名一行只留歌名与“更多”');
    const more = page.locator('#more-button'),
      name = message(options.locale, 'editor.toolbar.more');
    expectAll.equal(await more.getAttribute('aria-label'), name).equal(await more.getAttribute('title'), name);
    expectAll
      .equal((await more.textContent()).trim(), '', where + ': “更多”不再写字')
      .equal(await more.getAttribute('aria-expanded'), 'false');
    assert.equal(await more.getAttribute('data-noted'), null);
    const mark = await more.evaluate(button => {
      const at = button.getBoundingClientRect(),
        icon = button.querySelector('svg').getBoundingClientRect(),
        x = at.left + at.width / 2,
        y = at.top + at.height / 2;
      const reach = [
        [-21.5, -21.5],
        [21.5, -21.5],
        [-21.5, 21.5],
        [21.5, 21.5],
        [0, 0],
      ].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest('button') === button);
      const style = getComputedStyle(button),
        fill = getComputedStyle(button.querySelector('svg')).fill;
      return {
        width: at.width,
        height: at.height,
        icon: icon.width * icon.height,
        reach,
        fill,
        color: style.color,
        round: style.borderRadius,
      };
    });
    assert.ok(mark.reach, where + ': “更多”的点按范围不小于 44×44');
    expectAll
      .equal(mark.width, mark.height)
      .equal(mark.round, '50%')
      .ok(mark.icon > 0 && mark.fill === mark.color, where + ': 图标用文字颜色画出');
    assert.equal(
      await steps(page, openMenu, [attrOf, more, 'aria-expanded']),
      'true',
      'The pointer must open the menu'
    );
    assert.equal(await countOf(page, '#more-menu #mode-switch'), 0, where + ': 分段在歌名行，菜单中没有分段');
    assert.deepEqual(
      await onLine(page),
      ['song-summary', 'phone-timing', 'mode-edit', 'mode-watch', 'more-button'],
      where + ': 对时和分段恢复到“更多”左侧'
    );
    assert.equal(
      await page.locator('#watch-reveal').evaluate(node => getComputedStyle(node).transitionProperty),
      options.reducedMotion === reducedMotion[1] ? 'none' : 'grid-template-columns',
      where + ': 减少动态时直接展开'
    );
    const items = await menuItems(page);
    assert.deepEqual(
      items.slice(0, 4),
      ['pick-audio', 'open-video', 'open-lyrics', 'open-import'],
      where + ': 载入各项顺序不变'
    );
    for (const id of ['open-video', 'open-lyrics', 'open-import'])
      assert.ok(items.includes(id), where + ': 菜单里有 ' + id);
    assert.ok(
      !items.includes('draft-toggle') && !items.includes('my-drafts'),
      where + ': 没有别的版本时不出现“看原版”'
    );
    assert.ok(items.indexOf('open-video') < items.indexOf('show-band'), where + ': 载入组在显示组前');
    assert.equal(await countOf(page, '#more-menu #phone-timing'), 0);
    assert.ok(
      !items.some(id => ['save-local', 'open-draft', 'open-more', 'open-calltable'].includes(id)),
      where + ': 制作专用的项目观看时不出现'
    );
    assert.deepEqual(await editOnlyShown(page), [], where + ': 标为制作专用的都不显示');
    const layout = await page.evaluate(() => {
      const box = node => node.getBoundingClientRect(),
        menu = box(document.querySelector('#more-menu'));
      const frame = box(document.querySelector('#video-frame')),
        line = id => parseFloat(getComputedStyle(document.querySelector(id)).borderTopWidth);
      return {
        apart:
          menu.right <= frame.left || menu.left >= frame.right || menu.bottom <= frame.top || menu.top >= frame.bottom,
        inside: menu.left >= 0 && menu.top >= 0 && menu.right <= innerWidth && menu.bottom <= innerHeight,
        lines: [line('.menu-display'), line('.menu-links')],
        gap: getComputedStyle(document.querySelector('.draft-menu-group')).display,
        timing: document.querySelector('#phone-timing').textContent,
      };
    });
    assert.ok(layout.apart, where + ': 菜单不盖播放器');
    assert.ok(layout.inside, where + ': 菜单不出窗口');
    assert.ok(
      layout.lines.every(width => width >= 1),
      where + ': 各组之间有分隔线'
    );
    expectAll
      .equal(layout.gap, 'none', where + ': 没有“看原版”时不留空位')
      .match(layout.timing, /\d:\d\d\.\d/, where + ': 对时一项写着当前起点');
    await assertAccessibleNames(page);
    assert.equal(
      await steps(page, [pressKey, 'Escape'], menuClosed, active),
      'more-button',
      'Esc restores focus and hides folded controls'
    );
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    assert.equal(
      await page.getByRole('radiogroup', { name: message(options.locale, 'editor.toolbar.modeSwitch') }).count(),
      0
    );
    assert.ok(
      await page.locator('#watch-reveal').evaluate(node => node.inert),
      where + ': 退出动效期间也移出键盘与读屏路径'
    );
    await steps(page, [pressKey, 'Enter'], [visible, '#more-menu:popover-open'], [focusedOn, 'pick-audio']);
    expectAll
      .equal(await steps(page, [pressKey, 'Shift+Tab'], active), 'more-button')
      .equal(await steps(page, [pressKey, 'Shift+Tab'], active), 'mode-watch');
    assert.equal(await countOf(page, '#more-menu:popover-open'), 1, where + ': 焦点移进分段时菜单保持打开');
    assert.equal(
      await steps(page, [pressKey, 'Escape'], menuClosed, active),
      'more-button',
      where + ': 在左侧一排按 Esc 也回到“更多”'
    );
    assert.deepEqual(await steps(page, [pressKey, 'Space'], [focusedOn, 'pick-audio'], more, menuClosed, onLine), [
      'song-summary',
      'more-button',
    ]);
    await steps(page, [focusOn, more], [pressKey, 'ArrowDown'], [focusedOn, 'pick-audio']);
    const ends = await menuItems(page); // Home and End focus the first and last items without choosing or closing.
    await page.keyboard.press('End');
    assert.equal(
      await page.evaluate(() => document.activeElement.id || document.activeElement.getAttribute('href')),
      ends.at(-1),
      where + ': End 到菜单最后一项'
    );
    assert.equal(await countOf(page, '#more-menu:popover-open'), 1, where + ': 按 End 后菜单还开着');
    assert.equal(await steps(page, [pressKey, 'Home'], active), ends[0], where + ': Home 回到菜单第一项');
    assert.equal(await countOf(page, '#more-menu:popover-open'), 1, where + ': 按 Home 后菜单还开着');
    assert.equal(await attrOf(page, '#editor', 'data-mode'), 'watch', where + ': Home 不切模式');
    await steps(page, [focusOn, '#mode-watch'], [pressKey, 'ArrowLeft'], [inMode, 'edit'], menuClosed);
    assert.equal(await active(page), 'mode-edit', where + ': 回到制作，焦点留在“编辑”上');
    assert.equal(await countOf(page, '.ed-actions > #mode-switch + #phone-edit'), 1, where + ': 切换回到歌名一行原处');
    await steps(page, [setMode, 'watch'], openMenu); // Choosing the toolbar's edit button takes the menu away at once.
    assert.deepEqual(
      await page.evaluate(() => {
        document.querySelector('#mode-edit').click();
        const menu = document.querySelector('#more-menu');
        return {
          open: menu.matches(':popover-open'),
          display: getComputedStyle(menu).display,
          moving: menu.getAnimations().length,
        };
      }),
      { open: false, display: 'none', moving: 0 },
      where + ': 在左侧点“编辑”后菜单立即消失'
    );
    assert.equal(await attrOf(page, '#editor', 'data-mode'), 'edit');
    await visible(page, '#more-button[aria-expanded="false"]');
    // 2. Editing keeps the original row. Both modes share song height and position, with their own spacing below.
    const wide = (await page.evaluate(() => document.querySelector('.ed-toolbar').clientWidth)) > QUICK_FROM;
    assert.deepEqual(
      await actions(page),
      wide ? ['quick-actions', ...MAKING] : MAKING,
      where + ': 制作时歌名一行的项目不变'
    );
    expectAll
      .equal(await countOf(page, '#more-menu #mode-switch'), 0)
      .equal(await countOf(page, '#phone-menu-timing + .menu-display'), 1);
    const place = () =>
      page.evaluate(() =>
        ['#song-summary', '.ed-toolbar'].map(selector => {
          const at = document.querySelector(selector).getBoundingClientRect();
          return [at.left, at.top, at.bottom].map(Math.round).join(',');
        })
      );
    const making = await place();
    // 3. The focus: on a control that watching folds away, it goes to the button that now holds it.
    assert.equal(
      await steps(page, [focusOn, '#mode-edit'], [pressKey, 'ArrowRight'], [inMode, 'watch'], active),
      'more-button',
      where + ': 控件被收起时焦点落到“更多”'
    );
    expectAll
      .deepEqual(await place(), making, where + ': 两种模式之间歌名与这一行的高度不变')
      .deepEqual(await onLine(page), ['song-summary', 'more-button']);
    if (wide) {
      await steps(page, [setMode, 'edit'], [focusOn, page.locator('.quick-actions button').first()]);
      assert.equal(
        await steps(page, [setMode, 'watch'], active),
        'more-button',
        where + ': 焦点在常用入口上时切到观看'
      );
    }

    await steps(page, openMenu, '#phone-timing', menuClosed, [visible, '#video-timing']);
    assert.equal(
      await attrOf(page, '#timing-bar > #timing-toggle', 'aria-expanded'),
      'true',
      'Expand the timing bar on activation'
    );
    expectAll
      .equal(await active(page), 'timing-toggle')
      .deepEqual(await onLine(page), ['song-summary', 'phone-timing', 'mode-edit', 'mode-watch', 'more-button']);
    assert.equal(await textOf(page, '#timing-caption'), message(options.locale, 'editor.timing.fold'));
    assert.equal(
      await steps(page, openMenu, [textOf, '#phone-timing']),
      message(options.locale, 'editor.timing.collapse')
    );
    assert.equal(
      await steps(page, [pressKey, 'Escape'], menuClosed, [isVisible, '#timing-bar']),
      true,
      where + ': 两个都打开时 Esc 先关菜单'
    );
    assert.equal(await isVisible(page, '#mode-watch'), true);
    // The timing bar's own menu holds a make-only 归零 too. Its group shows while watching once a lyric anchors the
    // start (#video-mark-here, stood in for here: this song has no synced lyrics), so 归零 must hide on its own.
    await page.evaluate(() => (document.getElementById('video-mark-here').hidden = false));
    await clickAndWait(page, '#video-more-button', '#video-more:popover-open');
    expectAll
      .equal(await isVisible(page, '#video-mark-here'), true, where + ': 对时菜单那一组观看时可见')
      .deepEqual(await editOnlyShown(page), [], where + ': 对时菜单里制作专用的项目观看时不出现');
    await steps(page, [pressKey, 'Escape'], [hidden, '#video-more']);
    await page.evaluate(() => (document.getElementById('video-mark-here').hidden = true));
    await steps(page, [focusOn, '#video-mark-at'], [pressKey, 'Escape'], [hidden, '#timing-bar']);
    assert.equal(await active(page), 'more-button', where + ': 收起对时后焦点落到“更多”');
    assert.equal(
      await steps(page, openMenu, '#phone-timing', menuClosed, refresh, watching, [isVisible, '#timing-bar']),
      true,
      where + ': 对时从存储恢复'
    );
    assert.equal(
      await page.locator('#watch-reveal').evaluate(node => node.inert),
      false,
      where + ': 恢复对时也展开左侧'
    );
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(await steps(page, '#timing-toggle', [hidden, '#timing-bar'], revealSettled, onLine), [
      'song-summary',
      'more-button',
    ]);
    assert.equal(await active(page), 'more-button');
    // A real outside click closes in WebKit too. Moving focus outside has the same effect.
    assert.deepEqual(
      await steps(page, openMenu, '#song-summary', menuClosed, onLine),
      ['song-summary', 'more-button'],
      where + ': 点在外面收回左侧控件'
    );
    await steps(page, '#song-done', openMenu);
    for (const id of ['more-button', 'mode-watch', 'phone-timing'])
      assert.equal(await steps(page, [pressKey, 'Shift+Tab'], active), id, where + ': 向后 Tab 经过 ' + id);
    assert.deepEqual(await steps(page, [pressKey, 'Shift+Tab'], menuClosed, onLine), ['song-summary', 'more-button']);
    assert.equal(
      await steps(page, openMenu, [pressKey, 'Shift+Tab'], [pressKey, 'Shift+Tab'], active),
      'mode-watch',
      'Retain focus on resize'
    );
    await steps(page, [onScreen, { width: options.viewport.width - 40, height: options.viewport.height }], menuClosed);
    assert.equal(await active(page), 'more-button', where + ': 菜单因窗口变化收起时，焦点从左侧控件交给“更多”');
    await page.setViewportSize(options.viewport);
    await page.waitForFunction(width => document.documentElement.clientWidth === width, options.viewport.width);
    // The three ways to load something, from the menu; and "导出字幕…", which gives the focus back to the button.
    for (const [item, dialog] of [
      ['open-video', 'video-dialog'],
      ['open-lyrics', 'lyrics-dialog'],
      ['open-export', 'export-dialog'],
    ])
      await steps(
        page,
        openMenu,
        [clickAndWait, '#' + item, '#' + dialog + '[open]'],
        [pressKey, 'Escape'],
        [hidden, '#' + dialog]
      );
    await steps(page, [focusBack, where + ': 观看时关掉“导出字幕”后焦点回到“更多”'], openMenu);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-import').click()]);
    assert.equal(chooser.element() && (await chooser.element().getAttribute('id')), 'cheer-file');
    await menuClosed(page);
    // Back to making by the pointer.
    assert.equal(
      await steps(page, editFromMenu, menuClosed, active),
      'mode-edit',
      where + ': 鼠标点左侧“编辑”，进入编辑并保留焦点'
    );
    assert.deepEqual(await actions(page), wide ? ['quick-actions', ...MAKING] : MAKING);
    await steps(page, openMenu, [clickAndWait, '#open-export', '#export-dialog[open]'], [pressKey, 'Escape']); // Menu and shortcuts open the same UI.
    await steps(page, [hidden, '#export-dialog'], [focusBack, where + ': 制作时关掉“导出字幕”后焦点回到“更多”']);
    if (!wide) return;
    await steps(
      page,
      [clickAndWait, '.quick-actions [data-proxy="open-video"]', '#video-dialog[open]'],
      [pressKey, 'Escape'],
      [hidden, '#video-dialog']
    );
  });
}
async function version(browser, origin) {
  // 4. “看原版” shows an existing draft on both the button and the revealed row.
  const source = '/cheers/synthetic/example/source.cheer.json',
    context = await siteContext(browser, origin, common[0]);
  await context.route('**/source.cheer.json', route => route.fulfill({ json: chart('Synthetic Original') }));
  await withPage(pageAt(context, origin + '/editor/', videoLayout), async page => {
    await page.locator('#song-summary .song-title').waitFor({ state: 'attached' });
    await page.evaluate(
      ([key, record]) => localStorage.setItem(key, JSON.stringify(record)),
      [
        PREFIX + 'mine',
        {
          chart: chart('Synthetic Mine'),
          version: 2,
          id: 'mine',
          updatedAt: Date.now(),
          sourcePath: source.slice(1),
          sourceSha256: '1'.repeat(64),
        },
      ]
    );
    await visitChart(page, origin + '/editor/?cheer=' + encodeURIComponent(source), 'Synthetic Mine');
    assert.equal(
      await steps(
        page,
        [setMode, 'edit'],
        [visible, '#draft-toggle:enabled'],
        [countOf, '#song-summary + #draft-toggle']
      ),
      1,
      '制作时“看原版”在歌名旁'
    );
    assert.equal(await attrOf(page, '#more-button', 'data-noted'), null);
    await steps(page, [focusOn, '#draft-toggle'], [onScreen, phone.portrait]); // Move focus before the phone menu hides the original link.
    await page.waitForFunction(
      () => !!document.querySelector('#editor').dataset.phone && !!document.querySelector('#more-menu #draft-toggle')
    );
    assert.equal(await active(page), 'more-button', '焦点在“看原版”上时缩到手机宽度：交给“更多”');
    await page.setViewportSize(common[0].viewport);
    await page.waitForFunction(
      () =>
        !document.querySelector('#editor').dataset.phone && !!document.querySelector('#song-summary + #draft-toggle')
    );
    assert.equal(
      await steps(page, [focusOn, '#draft-toggle'], [setMode, 'watch'], active),
      'more-button',
      '焦点在“看原版”上时切到观看'
    );
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    const more = page.locator('#more-button');
    expectAll
      .equal(await more.getAttribute('data-noted'), '')
      .equal(await more.getAttribute('aria-describedby'), 'draft-toggle');
    assert.notEqual(await more.evaluate(button => getComputedStyle(button, '::after').content), 'none', '按钮上有圆点');
    assert.deepEqual((await steps(page, openMenu, menuItems)).slice(0, 3), ['my-drafts', 'pick-audio', 'open-video']);
    assert.equal(await countOf(page, '#more-menu #draft-toggle'), 0);
    assert.equal(await countOf(page, '#watch-controls > #draft-toggle + #phone-timing + #mode-switch'), 1);
    assert.deepEqual(await onLine(page), ['song-summary', 'draft-toggle', 'mode-edit', 'mode-watch', 'more-button']);
    assert.equal(await textOf(page, '#draft-toggle'), '看原版');
    await steps(page, assertAccessibleNames, '#draft-toggle', [untilTitle, 'Synthetic Original']);
    await page.waitForFunction(
      () =>
        document.querySelector('#editor').dataset.mode === 'watch' &&
        document.querySelector('#more-button').hasAttribute('data-noted')
    );
    assert.equal(await steps(page, openMenu, [textOf, '#watch-controls #draft-toggle']), '回我的草稿');
    await page.keyboard.press('Escape');
  });
}
/** Narrowing a desktop window must transfer focus when a control moves to the phone layout. */ async function names(
  browser,
  origin
) {
  const whole = page =>
    page.evaluate(() =>
      ['.song-title', '.song-artist']
        .map(selector => document.querySelector('#song-summary ' + selector))
        .filter(node => !node || node.scrollWidth > node.clientWidth + 0.5)
        .map(node =>
          node ? node.className + ' ' + node.textContent + ' ' + node.clientWidth + '/' + node.scrollWidth : 'missing'
        )
    );
  for (const viewport of [desktop[0], tablet.landscape, tablet.portrait, phone.portrait]) {
    const small = viewport === phone.portrait,
      where = `${engine} ${viewport.width}x${viewport.height}`;
    await withPage(
      open(browser, origin, { ...common[small ? 2 : 0], viewport, locale: locales[0] }, songUrl(origin, SONG_B)),
      async page => {
        assert.deepEqual(await steps(page, watching, whole), [], where + ': 观看时歌名与艺人显示完整');
        assert.deepEqual(
          await steps(page, [activate, small ? '#phone-edit' : '#mode-edit'], [inMode, 'edit'], whole),
          [],
          where + ': 制作时歌名与艺人显示完整'
        );
      }
    );
  }
}
async function phones(browser, origin) {
  for (const options of [common[2], common[3]]) {
    const where = `${engine} 手机 ${options.viewport.width}x${options.viewport.height}`;
    await withPage(open(browser, origin, options, songUrl(origin, SONG_B)), async page => {
      assert.ok(await steps(page, watching, [attrOf, '#editor', 'data-phone']), where);
      assert.equal(await attrOf(page, '#editor', 'data-folded'), null, where + ': 手机不折叠');
      assert.deepEqual(
        (await actions(page)).filter(id => id !== 'phone-language'),
        ['phone-edit', 'more-button'],
        where + ': 手机观看时歌名一行不变'
      );
      expectAll
        .equal(await countOf(page, '.ed-actions > #mode-switch'), 1, where + ': 手机的切换不进菜单')
        .equal(await countOf(page, '#more-menu #mode-switch'), 0);
      assert.equal(await countOf(page, '#phone-menu-timing + .menu-display'), 1, where + ': 对时一项仍在原处');
      assert.equal(await attrOf(page, '#more-button', 'data-noted'), null);
      const size = await page.locator('#more-button').evaluate(button => {
        const at = button.getBoundingClientRect();
        return [at.width, at.height];
      });
      assert.ok(
        size.every(side => side >= 44),
        where + ': “更多”仍不小于 44×44'
      );
      assert.equal(
        await steps(
          page,
          [clickAndWait, '#more-button', '#more-menu:popover-open'],
          [attrOf, '#more-menu', 'data-sheet']
        ),
        'on',
        where + ': 菜单仍是底部抽屉'
      );
      assert.ok((await menuItems(page)).includes('phone-timing'));
      assert.deepEqual(await editOnlyShown(page), [], where + ': 手机菜单里制作专用的项目观看时不出现');
    });
  }
  await withPage(open(browser, origin, common[0], songUrl(origin, SONG_B)), async page => {
    assert.equal(await steps(page, watching, [countOf, '#watch-controls > #mode-switch']), 1);
    await steps(
      page,
      [focusOn, '#more-button'],
      [pressKey, 'Enter'],
      [focusedOn, 'pick-audio'],
      [pressKey, 'Shift+Tab']
    );
    assert.equal(
      await steps(page, [pressKey, 'Shift+Tab'], active),
      'mode-watch',
      'Follow the active switch back to the phone toolbar'
    );
    await steps(page, [onScreen, phone.portrait], [waitFor, () => !!document.querySelector('#editor').dataset.phone]);
    assert.equal(await steps(page, menuClosed, active), 'more-button', '菜单开着缩到手机宽度：焦点交给“更多”');
    assert.equal(await countOf(page, '.ed-actions > #mode-switch'), 1, '窗口缩到手机宽度时切换回到原处');
    assert.equal(await countOf(page, '#phone-menu-timing + .menu-display'), 1);
    await steps(page, [onScreen, desktop[0]], [waitFor, () => !document.querySelector('#editor').dataset.phone]);
    expectAll
      .equal(await countOf(page, '#watch-controls > #mode-switch'), 1)
      .equal(await countOf(page, '#watch-controls > #phone-timing + #mode-switch'), 1);
    await page.setViewportSize(narrow[0]); // A narrow window that is still a computer's: watching stays on one line.
    await page.waitForFunction(
      width => document.querySelector('.ed-toolbar').clientWidth <= width - 16,
      narrow[0].width
    );
    await afterPaint(page); // Let deferred video layout catch up to the new width.
    const line = await page.evaluate(() => {
      const [song, more, line] = ['#song-summary', '#more-button', '.ed-topline'].map(selector =>
        document.querySelector(selector).getBoundingClientRect()
      );
      return {
        level: Math.abs((song.top + song.bottom) / 2 - (more.top + more.bottom) / 2),
        height: line.height,
        right: line.right - more.right,
      };
    });
    assert.ok(
      line.level <= 4 && line.height <= 48 && line.right <= 1,
      '窄窗口观看时歌名与“更多”同在一行：' + JSON.stringify(line)
    );
    assert.deepEqual(await onLine(page), ['song-summary', 'more-button']);
    const fitsViewport = () =>
      page.evaluate(() => document.scrollingElement.scrollWidth <= document.documentElement.clientWidth);
    assert.ok(await fitsViewport(), '收起的控件不撑宽页面');
    await steps(
      page,
      [
        inspectElement,
        '#song-summary .song-title',
        title => {
          title.textContent = '合成长歌名'.repeat(15);
        },
      ],
      openMenu
    );
    assert.deepEqual(
      await page.evaluate(() => {
        const title = document.querySelector('.song-title'),
          box = selector => document.querySelector(selector).getBoundingClientRect();
        return {
          height: box('.ed-topline').height,
          right: box('.ed-topline').right - box('#more-button').right,
          ellipsis: getComputedStyle(title).textOverflow === 'ellipsis' && title.scrollWidth > title.clientWidth,
          fits:
            box('#song-summary').right <= box('#phone-timing').left &&
            box('#mode-switch').right <= box('#more-button').left,
        };
      }),
      { height: line.height, right: line.right, ellipsis: true, fits: true },
      '窄桌面展开时歌名截短、按钮不重叠且行高不变'
    );
    assert.ok(await fitsViewport(), '展开的控件与长歌名不撑宽页面');
  });
}
/** Forced colours (Windows high contrast): the mark is drawn in the button's text colour. */ async function forcedColors(
  browser,
  origin
) {
  await withPage(
    open(browser, origin, { ...common[0], forcedColors: 'active' }, songUrl(origin, SONG_B)),
    async page => {
      await watching(page);
      const seen = await page.locator('#more-button').evaluate(button => {
        const probe = Object.assign(document.createElement('span'), {
          style: 'color: ButtonText; background: ButtonFace',
        });
        button.after(probe);
        const wanted = getComputedStyle(probe).color,
          face = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return {
          fill: getComputedStyle(button.querySelector('svg')).fill,
          wanted,
          face,
          forced: matchMedia('(forced-colors: active)').matches,
        };
      });
      assert.ok(seen.forced, '强制颜色模式已生效');
      expectAll.equal(seen.fill, seen.wanted, '强制颜色模式下图标用按钮文字色').notEqual(seen.fill, seen.face);
    }
  );
}
async function main(browser, origin) {
  for (const options of [
    common[0],
    common[1],
    { ...common[0], viewport: desktop[1], locale: locales[1] },
    { ...common[0], viewport: short[0], locale: locales[3], colorScheme: colorSchemes[1] },
  ])
    await folded(browser, origin, options);
  await version(browser, origin);
  await names(browser, origin);
  await phones(browser, origin);
  if (engine === 'chromium') await forcedColors(browser, origin); // WebKit has no forced-colours mode to emulate.
  console.log('watch toolbar (' + engine + '): ok');
}
module.exports = { openMenu, setMode, editFromMenu, renameSong };
if (require.main === module) withSite(main);
