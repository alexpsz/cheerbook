'use strict'; // On rotation keep player and list tops aligned, spare height below. On desktop match the header to actual video width.
const {
  assert,
  expectAll,
  withSite,
  SONG_B,
  desktop,
  tablet,
  phone,
  safari,
  shortPhoneLandscape,
  safariInsets,
  videoLayout,
  clickThrough,
  siteContext,
  seedDraft,
  pageAt,
  withPage,
  steps,
  onScreen,
  hasClock,
  waitFor,
  visible,
  afterPaint,
  setSeek,
  readFrom,
  attrOf,
} = require('./browser-page.cjs');
const { openMenu } = require('./watch-toolbar-browser.cjs'),
  { CHART } = require('./watch-list-browser.cjs');
const measure = page =>
  page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const video = box('#video-frame'),
      list = box('.ed-lyrics'),
      work = box('#workarea');
    return {
      layout: document.querySelector('#editor').dataset.layout,
      video: video.width,
      list: list.width,
      listHeight: list.height,
      work: work.width,
      below: list.top >= video.bottom,
      beside: list.left >= video.right,
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
const laidOut = (page, layout) =>
  page.waitForFunction(layout => document.querySelector('#editor').dataset.layout === layout, layout);
/** Headless browsers have no safe areas: the page's own style sheet is served with them written in. */
const withInsets = (context, { side = 0, bottom = 0 }) =>
  context.route(
    url => url.pathname === '/editor/editor.css',
    async route => {
      const response = await route.fetch(),
        body = (await response.text())
          .replace(/env\(safe-area-inset-(left|right)\)/g, side + 'px')
          .replace(/env\(safe-area-inset-bottom\)/g, bottom + 'px')
          .replace(/env\(safe-area-inset-top\)/g, '0px');
      await route.fulfill({ response, body });
    }
  );
/** The editor on a phone of `viewport` with safe-area `insets`, opening `chart` as its draft (and `cues` as its cue settings). */
async function phonePage(browser, origin, viewport, insets, chart, { cues, mode } = {}) {
  const context = await siteContext(
    browser,
    origin,
    { viewport, locale: 'zh-CN', isMobile: true, hasTouch: true },
    true
  );
  if (insets) await withInsets(context, insets);
  await seedDraft(context, { chart }, { mode, local: cues ? { 'cheerbook.editor.cues.v1': cues } : {} });
  return pageAt(context, origin + '/editor/', videoLayout);
}
const WITH_VIDEO = { ...CHART, videos: [{ platform: 'youtube', id: 'Synth0Video', start: 2 }] };
/** The library's song with a video, opened to watch in a window of `options`, once its player is in place. */
async function songPage(browser, origin, options) {
  const opened = await pageAt(
    await siteContext(browser, origin, { locale: 'zh-CN', ...options }, true),
    origin + '/editor/?cheer=' + encodeURIComponent(SONG_B.path)
  );
  await opened.page.waitForFunction(
    () =>
      document.querySelector('#editor')?.inert === false && document.querySelector('#editor').dataset.mode === 'watch'
  );
  await opened.page.locator('#video-frame iframe').waitFor();
  return opened;
}
const landscapeVideo = page =>
  steps(
    page,
    [
      waitFor,
      () =>
        document.querySelector('#editor')?.inert === false &&
        document.querySelector('#editor').matches('[data-phone="wide"][data-mode="watch"][data-video="frame"]'),
    ],
    [visible, '#video-frame iframe'],
    hasClock
  );
async function phoneSideways(browser, origin, viewport, insets, where) {
  const { page, close } = await phonePage(browser, origin, viewport, insets, WITH_VIDEO);
  await steps(page, landscapeVideo, afterPaint);
  assert.equal(
    await attrOf(page, '#editor', 'data-ph-bar-right'),
    null,
    `${where}: the bar stays along the foot, never in the right column`
  );
  const bar = () =>
    page.evaluate(() => {
      const at = selector => document.querySelector(selector).getBoundingClientRect(),
        node = document.querySelector('.transport'),
        style = getComputedStyle(node);
      return {
        bar: at('.transport').toJSON(),
        video: at('#video-frame').toJSON(),
        list: at('.ed-lyrics').toJSON(),
        seek: at('#seek').width,
        width: innerWidth,
        height: innerHeight,
        loop: at('#line-loop').toJSON(),
        rate: at('#rate').toJSON(),
        band: document.querySelector('.band').checkVisibility() ? at('.band').toJSON() : null,
        frosted: (style.backdropFilter || style.webkitBackdropFilter || 'none') !== 'none',
        line: parseFloat(style.borderTopWidth),
        sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
  const at = await bar();
  assert.ok(
    at.bar.left <= 0.5 && at.bar.right >= at.width - 0.5 && at.bar.bottom >= at.height - 0.5,
    `${where}: the bar runs along the whole foot: ` + JSON.stringify(at.bar)
  );
  assert.ok(
    at.bar.top >= at.video.bottom - 0.5,
    `${where}: the bar is under the player, never over it (${at.bar.top} / ${at.video.bottom})`
  );
  assert.ok(at.video.height >= 199.5, `${where}: the player keeps the height its platform needs (${at.video.height})`);
  // What is shouted now still shows: by default it is the only place the cheers show while watching.
  const apart = (a, b) =>
    a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5 || a.right <= b.left + 0.5 || b.right <= a.left + 0.5;
  assert.ok(
    at.band && at.band.bottom <= at.bar.top + 0.5,
    `${where}: what is shouted now shows, clear above the bar (${at.band?.bottom} / ${at.bar.top})`
  );
  assert.ok(
    apart(at.band, at.video) && apart(at.band, at.list),
    `${where}: what is shouted now covers neither the player nor the list: ` +
      JSON.stringify({ band: at.band, video: at.video, list: at.list })
  );
  const side = insets?.side || 0;
  assert.ok(
    at.loop.left >= side - 0.5 && at.rate.right <= at.width - side + 0.5,
    `${where}: the bar's keys stay clear of the safe areas (${at.loop.left}–${at.rate.right} of ${at.width})`
  );
  assert.ok(at.seek >= at.width / 2, `${where}: the progress takes the bar's room (${at.seek} of ${at.width})`);
  assert.ok(at.frosted && at.line >= 1, `${where}: the bar is frosted with a line above it, as upright`);
  assert.ok(
    at.list.bottom >= at.bar.top - 0.5 && !at.sideways,
    `${where}: the list runs on under the bar (${at.list.bottom} / ${at.bar.top})`
  );
  const last = await page.evaluate(() => {
    // Its last row scrolls clear of the bar.
    const box = document.querySelector('.ed-lyrics');
    box.scrollTop = box.scrollHeight;
    return document.querySelector('#timeline > li:last-child').getBoundingClientRect().bottom;
  });
  assert.ok(last <= at.bar.top + 0.5, `${where}: the last row scrolls clear of the bar (${last} / ${at.bar.top})`);
  const underWay = async (time, nth) => {
    // Keep the current row above the bar. For taller rows keep the first line visible.
    await steps(
      page,
      [setSeek, time],
      [
        waitFor,
        nth => document.querySelector(`#timeline > li:nth-last-child(${nth})`).classList.contains('focus'),
        nth,
      ],
      afterPaint
    );
    return page.evaluate(() => ({
      row: document.querySelector('#timeline > li.focus').getBoundingClientRect().toJSON(),
      top: document.querySelector('.ed-lyrics').getBoundingClientRect().top,
    }));
  };
  const plain = await underWay(CHART.events.at(-2).start + 1, 2);
  assert.ok(
    plain.row.top >= plain.top - 0.5 && plain.row.bottom <= at.bar.top + 0.5,
    `${where}: the row under way shows whole, clear of the bar (${plain.row.top}–${plain.row.bottom} / ${plain.top}–${at.bar.top})`
  );
  const tall = await underWay(CHART.events.at(-1).start + 1, 1),
    whole = tall.row.top >= tall.top - 0.5 && tall.row.bottom <= at.bar.top + 0.5;
  assert.ok(
    tall.row.height <= at.bar.top - tall.top ? whole : Math.abs(tall.row.top - tall.top) <= 0.5,
    `${where}: the long row under way shows whole above the bar, or from its first line when taller than that room (${tall.row.top}–${tall.row.bottom} / ${tall.top}–${at.bar.top})`
  );
  await close();
  console.log(`watching on a phone held sideways, ${where}: the bar along the whole foot: ok`);
}
/** The cheers only under the lyrics: no room is kept for the band, and switching it back on finds it room again. */
async function phoneSidewaysBandOff(browser, origin) {
  const { page, close } = await phonePage(browser, origin, safari.tabs, safariInsets, WITH_VIDEO, {
    cues: { band: false, below: true },
  });
  await landscapeVideo(page);
  const look = () =>
    page.evaluate(() => {
      const at = selector => document.querySelector(selector).getBoundingClientRect(),
        editor = document.querySelector('#editor');
      return {
        top: at('.ed-toolbar').bottom,
        list: at('.ed-lyrics').top,
        bar: at('.transport').toJSON(),
        width: innerWidth,
        height: innerHeight,
        band: document.querySelector('.band').checkVisibility() ? at('.band').toJSON() : null,
        bandRight: editor.hasAttribute('data-ph-band-right'),
        barRight: editor.hasAttribute('data-ph-bar-right'),
      };
    });
  const off = await steps(page, afterPaint, look);
  assert.ok(!off.band && !off.barRight, 'band off: the bar stays along the foot: ' + JSON.stringify(off));
  assert.ok(
    off.list - off.top <= 8,
    `band off: the lyrics start right under the title row, no room kept for the band (${off.top} → ${off.list})`
  );
  const on = await steps(page, [readFrom, () => document.querySelector('#show-band').click()], afterPaint, look);
  assert.ok(
    on.band && on.bandRight && !on.barRight,
    'band on again: what is shouted now heads the lyrics, the bar keeps the foot: ' + JSON.stringify(on)
  );
  assert.ok(
    on.band.bottom <= on.bar.top + 0.5 && on.bar.left <= 0.5 && on.bar.right >= on.width - 0.5,
    'band on again: the band clear above the bar, the bar along the whole foot: ' + JSON.stringify(on)
  );
  await close();
  console.log('watching on a phone held sideways in Safari, the band switched off and on: ok');
}
async function phoneNotched(browser, origin) {
  const INSET = 47;
  for (const video of [true, false]) {
    const { page, close } = await phonePage(
      browser,
      origin,
      phone.landscape,
      { side: INSET },
      video ? WITH_VIDEO : CHART
    );
    await page.waitForFunction(video => {
      const root = document.querySelector('#editor');
      return (
        root?.inert === false &&
        root.matches('[data-phone="wide"][data-mode="watch"]') &&
        (root.dataset.video === 'frame') === video
      );
    }, video);
    if (video) await visible(page, '#video-frame iframe');
    await afterPaint(page);
    const where = video ? 'with a player' : 'without one';
    assert.equal(
      await attrOf(page, '#editor', 'data-ph-bar-right'),
      null,
      `notched, ${where}: the bar runs along the foot`
    );
    const at = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      return { bar: box('.transport'), loop: box('#line-loop'), rate: box('#rate'), width: innerWidth };
    });
    assert.ok(
      at.bar.left <= 0.5 && at.bar.right >= at.width - 0.5,
      `notched, ${where}: the bar's material reaches both screen edges (${at.bar.left}–${at.bar.right} of ${at.width})`
    );
    assert.ok(
      at.loop.left >= INSET - 0.5 && at.loop.left <= INSET + 12,
      `notched, ${where}: the first key sits just clear of the left safe area (${at.loop.left})`
    );
    assert.ok(
      at.rate.right <= at.width - INSET + 0.5 && at.rate.right >= at.width - INSET - 12,
      `notched, ${where}: the last key sits just clear of the right safe area (${at.rate.right} of ${at.width})`
    );
    await close();
  }
  console.log('a phone with a notch held sideways: the bar edge to edge, its keys clear: ok');
}
/** Align the player and list at the top. A narrow column leaves room below the player. */ async function playerLevelWithList(
  browser,
  origin,
  viewport
) {
  const where = `${viewport.width}×${viewport.height}`;
  const { page, close } = await songPage(browser, origin, { viewport, hasTouch: viewport === tablet.landscape });
  await steps(page, [laidOut, 'bench'], afterPaint);
  const at = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    return {
      video: box('#video-frame'),
      list: box('.ed-lyrics'),
      column: box('.ed-left'),
      header: box('header.site .wrap'),
      page: box('main > .wrap'),
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  assert.ok(
    at.video.bottom <= at.column.bottom + 1,
    `${where}: the player stays in its column (${at.video.bottom} / ${at.column.bottom})`
  );
  assert.equal(at.sideways, false, `${where}: nothing runs off the side`);
  assert.ok(
    Math.abs(at.header.left - at.page.left) <= 1 && Math.abs(at.header.right - at.page.right) <= 1,
    `${where}: the header lines up with the page (${at.header.left}–${at.header.right} / ${at.page.left}–${at.page.right})`
  );
  if (viewport.width >= 1920) {
    assert.ok(Math.abs(at.list.width - 45 * 16) <= 1, `${where}: the list keeps its width (${at.list.width})`);
    assert.ok(
      Math.abs(at.video.right + 16 - at.list.left) <= 1 || Math.abs(at.video.bottom - at.list.bottom) <= 1,
      `${where}: the player takes the rest of the row (${at.video.right} / ${at.list.left}) or its full height (${at.video.bottom} / ${at.list.bottom})`
    );
    if (viewport.width === 2560)
      assert.ok(
        at.list.bottom - at.video.bottom <= 16,
        `${where}: no band of blank under the player (${at.video.bottom} / ${at.list.bottom})`
      );
  }
  await close();
  return Math.abs(at.video.top - at.list.top) <= 1
    ? null
    : `${where}: the player starts at ${at.video.top}, the list at ${at.list.top}`;
}
withSite(async (browser, origin) => {
  const members = [
    ...CHART.members,
    ...Array.from({ length: 12 - CHART.members.length }, (_, i) => ({
      id: 'm' + i,
      name: '成员' + (i + 1),
      color: '#675534',
    })),
  ];
  await withPage(
    phonePage(browser, origin, shortPhoneLandscape, null, { ...CHART, members }, { mode: 'edit' }),
    async page => {
      await page.locator('#member-sticks .stick').nth(11).waitFor();
      const keys = await page.locator('#sticks .stick:visible').evaluateAll(buttons => {
        const area = document.querySelector('#stick-row').getBoundingClientRect();
        return buttons.map(button => {
          const { top, bottom, height } = button.getBoundingClientRect();
          return {
            id: button.dataset.stick,
            fits: height >= 44 && top >= area.top && bottom <= Math.min(area.bottom, innerHeight),
          };
        });
      });
      expectAll.equal(keys.length, 16).deepEqual(
        keys.filter(key => !key.fits),
        [],
        '横屏时十二个成员键和四个打点键都应完整可见'
      );
    }
  );
  await withPage(
    songPage(browser, origin, { viewport: phone.portrait, hasTouch: true, isMobile: true }),
    async page => {
      await clickThrough(page, '#phone-edit', '#ph-tab-members');
      const timeline = page.locator('.ed-lyrics.group'),
        height = element => element.getBoundingClientRect().height;
      expectAll
        .equal(await timeline.evaluate(height), 0, '成员面板展开时，时间轴应让出高度')
        .ok((await page.locator('#side-tabs').evaluate(height)) > 0);
      await steps(page, '#ph-fold', [waitFor, () => document.querySelector('#editor').dataset.sticks === 'collapsed']);
      assert.ok((await timeline.evaluate(height)) > 0, '收起成员面板后，时间轴应恢复高度');
    }
  );
  await phoneSideways(browser, origin, phone.landscape, null, 'sideways');
  await phoneSideways(browser, origin, safari.toolbar, safariInsets, 'sideways in Safari, toolbar showing');
  await phoneSideways(browser, origin, safari.tabs, safariInsets, 'sideways in Safari, toolbar and tab bar showing');
  await phoneSidewaysBandOff(browser, origin);
  await phoneNotched(browser, origin);
  const apart = [];
  for (const viewport of [...desktop, tablet.landscape])
    apart.push(await playerLevelWithList(browser, origin, viewport));
  assert.deepEqual(apart.filter(Boolean), [], 'the player starts level with the list');
  console.log('watching beside the list on computers and a tablet held sideways: the player level with the list: ok');
  const { page, close } = await songPage(browser, origin, { viewport: tablet.portrait, hasTouch: true });
  const upright = await steps(page, [laidOut, 'page'], measure);
  assert.ok(upright.below && !upright.sideways, 'upright: the list is under the player');
  assert.ok(
    upright.video >= upright.work - 1,
    `upright: the player takes the whole width (${upright.video} of ${upright.work})`
  );
  assert.ok(upright.listHeight >= 256, `upright: the list keeps its room (${upright.listHeight})`);

  const sideways = await steps(page, [onScreen, tablet.landscape], [laidOut, 'bench'], measure);
  assert.ok(sideways.beside && !sideways.sideways, 'sideways: the list is beside the player');
  assert.ok(sideways.list >= 384, `sideways: the list keeps its width (${sideways.list})`);

  await steps(page, [onScreen, tablet.portrait], [laidOut, 'page']);
  assert.ok((await measure(page)).video >= upright.work - 1, 'upright again: the whole width again');
  await steps(page, openMenu, '#mode-edit', [laidOut, 'bench']); // Editing keeps its two columns at the same size.
  await close();
  console.log('watching on a tablet, upright and sideways: ok');
});
