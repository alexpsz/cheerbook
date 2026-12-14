'use strict';
const {
  scriptErrors,
  assert,
  expectAll,
  engine,
  openSite,
  SONG_A,
  SONG_B,
  youtube,
  loadAudio,
  writeDraft,
  draftKey,
  clickThrough,
  clickAndWait,
  siteContext,
  desktop,
  short,
  phone,
  locales,
  colorSchemes,
  reducedMotion,
  withoutEngineErrors,
  steps,
  refresh,
  visit,
  focusedOn,
  attached,
  visible,
  pressKey,
  fillIn,
  inMode,
  isVisible,
  textOf,
  countOf,
  pressOn,
  onScreen,
  waitFor,
  readFrom,
  canSubmit,
  enabled,
  hasClock,
  inspectElement,
  activate,
  untilURL,
  attrOf,
  selectValue,
} = require('./browser-page.cjs');
const { cue, suite, test, jsonAt } = require('./helpers.cjs'),
  { encode } = require('../lib/handoff');
const { setMode } = require('./watch-toolbar-browser.cjs'),
  { shareId } = require('../lib/library');
const videoKey = 'cheerbook.editor.videos.v1',
  shortLink = song => '/s/' + shareId(song.path.slice(1)) + '/';
async function player(page, id) {
  const frame = page.locator('#video-frame iframe[data-video="' + id + '"]');
  await frame.waitFor({ timeout: 8000 });
  await attached(page, '#video-status.visually-hidden');
  assert.equal(await page.getByRole('button', { name: /^(加载视频|暂不加载)$/ }).count(), 0);
  assert.equal(
    await countOf(page, '#editor a[href*="youtube.com/t/terms"]:visible, #editor a[href*="policies.google"]:visible'),
    0
  );
  assert.equal(await attrOf(page, '#play', 'data-playing'), 'false');
  return frame;
}
const savedDraft = page =>
  page.evaluate(key => {
    dispatchEvent(new Event('beforeunload'));
    return JSON.parse(localStorage[key]);
  }, draftKey);
async function videoMenu(page) {
  const button = page.locator('#video-more-button');
  if (await button.isVisible()) await button.click();
  else await page.locator('#more-button').click();
  return visible(page, '.menu:popover-open #video-alternatives');
}
async function expandVideoTiming(page) {
  if (await isVisible(page, '#video-more-button')) return;
  const toggle = page.locator('#timing-toggle');
  if (await toggle.isVisible()) await toggle.click();
  else await clickThrough(page, '#more-button', '#phone-timing');
}
async function review(viewport) {
  const mobile = viewport === phone.portrait,
    context = await siteContext(
      browser,
      origin,
      {
        viewport,
        hasTouch: mobile,
        isMobile: mobile,
        locale: locales[0],
        colorScheme: colorSchemes[0],
        reducedMotion: reducedMotion[1],
      },
      true
    );
  const page = await context.newPage(),
    errors = scriptErrors(page);
  await context.route('https://player.bilibili.com/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<body>Bilibili</body>' })
  );
  try {
    const frame = await steps(
      page,
      [visit, origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path))],
      [player, 'Synth0Video']
    );
    expectAll.equal(await frame.getAttribute('data-start'), '2').equal(await textOf(page, '#video-mark-at'), '0:02.0');
    for (const colorScheme of colorSchemes) {
      await page.emulateMedia({ colorScheme });
      await steps(page, [visit, origin + shortLink(SONG_A)], [player, 'Synth0Video']);
      if (colorScheme === colorSchemes[0])
        await steps(
          page,
          expandVideoTiming,
          [pressOn, '#video-more-button', 'Enter'],
          [visible, '#video-more:popover-open'],
          [pressKey, 'Escape']
        );
    }
    await steps(
      page,
      refresh,
      [player, 'Synth0Video'],
      [visit, origin + '/editor/'],
      [untilURL, url => url.searchParams.has('new')]
    );
    assert.equal(await countOf(page, '#video-frame iframe'), 0, 'viewing the original did not create a draft');
    await steps(page, [visit, origin + shortLink(SONG_A)], [player, 'Synth0Video']);

    const alternatives = await videoMenu(page);
    await alternatives.getByRole('button', { name: /Bilibili/ }).waitFor();
    await alternatives.getByRole('button', { name: /Bilibili/ }).click();
    const bili = await visible(page, 'iframe[src*="player.bilibili.com"]');
    expectAll
      .equal(new URL(await bili.getAttribute('src')).searchParams.has('t'), false)
      .match(await attrOf(page, '#timing-toggle', 'aria-label'), /−0:01.0/);
    assert.equal(await steps(page, refresh, [visible, bili], [attrOf, '#video-panel', 'data-platform']), 'bilibili');
    assert.equal(
      await steps(
        page,
        '#video-more-button',
        '#video-close',
        [focusedOn, 'more-button'],
        [countOf, '#video-frame iframe']
      ),
      0
    );
    await steps(
      page,
      [pressOn, '#more-button', 'Enter'],
      page.locator('#source-videos').getByRole('button', { name: /Bilibili/ })
    );
    await bili.waitFor();

    await page.goto(origin + '/'); // The cover's normal choice is now Bilibili. Selecting the other entry by name overrides it.
    const tile = page
      .locator('.tile')
      .filter({ has: page.locator('button[data-share-link="' + shortLink(SONG_A) + '"]') });
    await steps(page, tile.locator('details.more summary'), tile.locator('.also a[data-video="0"]'), [
      player,
      'Synth0Video',
    ]);

    for (const platform of ['youtube', 'bilibili', 'niconico']) {
      // Keep fractional history even for whole-second players.
      await page.goto(origin + '/privacy/');
      if (platform === 'niconico')
        await context.route('https://embed.nicovideo.jp/watch/**', route =>
          route.fulfill({
            contentType: 'text/html',
            body: '<script>parent.postMessage({eventName:"loadComplete", playerId:new URLSearchParams(location.search).get("playerId"),data:{videoInfo:{watchId:"sm12345",lengthInSeconds:150}}}, "*")</script>',
          })
        );
      const id = platform === 'youtube' ? 'Synth0Video' : 'sm12345';
      const link =
        platform === 'bilibili'
          ? { ok: true, platform, bvid: 'BV1Fa4y1z7Qx', aid: null, page: 2, start: null }
          : { ok: true, platform, id, start: null };
      await openVideos(page, [], {
        custom: { link, custom: true, offset: 4.5, start: 4, songStart: 4.5, marked: true },
      });
      if (platform === 'youtube') assert.equal(await (await player(page, id)).getAttribute('data-start'), '4');
      else {
        const frame = await visible(page, '#video-frame iframe');
        assert.equal(
          new URL(await frame.getAttribute('src')).searchParams.get(platform === 'bilibili' ? 't' : 'from'),
          '4'
        );
      }
      await page.waitForFunction(() =>
        document.querySelector('#timing-toggle').getAttribute('aria-label')?.includes('0:04.5')
      );
      assert.equal(await attrOf(page, '#play', 'data-playing'), 'false');
    }

    for (const keep of [false, true]) {
      // A matching source opens the local draft. An unrelated draft leaves the library choice alone.
      await page.goto(origin + '/privacy/');
      await writeDraft(
        page,
        { chart, sourcePath: keep ? SONG_B.path.slice(1) : null },
        { local: { [videoKey]: undefined } }
      );
      const opened = playerRequests(page);
      await page.goto(origin + '/editor/' + require('../lib/browse').editorSearch(SONG_B.path.slice(1)));
      await player(page, keep ? 'Synth0Video' : 'SynthCover1');
      assert.deepEqual(
        opened.map(url => url.pathname),
        ['/iframe_api', keep ? '/embed/Synth0Video' : '/embed/SynthCover1'],
        'only the final chart requested a player'
      );
    }
    const published = playerRequests(page);
    await steps(page, [visit, origin + shortLink(SONG_B)], [player, 'SynthCover1']);
    assert.deepEqual(
      published.map(url => url.pathname),
      ['/iframe_api', '/embed/SynthCover1'],
      'Play the published cover despite a local draft'
    );

    await youtube(context, route =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'window.YT = {Player: class {constructor(m,o){queueMicrotask(()=>o.events.onError({data:101}))} destroy(){}}}; onYouTubeIframeAPIReady();',
      })
    );
    const failure = await steps(
      page,
      [visit, origin + '/editor/'],
      [visible, '#video-panel[data-failure="embedDisabled"]']
    );
    assert.equal(await failure.locator('#video-status').innerText(), '上传者禁止嵌入播放。');
    assert.match(
      await failure.getByRole('link', { name: '原站打开' }).getAttribute('href'),
      /youtube\.com\/watch\?v=Synth0Video/
    );
    await steps(page, '#play', [waitFor, () => Number(document.querySelector('#seek').value) > 0], '#play');
    await (await videoMenu(page)).getByRole('button', { name: /Bilibili/ }).click();
    await steps(page, [visible, bili], [visit, origin + '/privacy/'], [attached, '#privacy-third']);
    assert.deepEqual(withoutEngineErrors(errors, engine), []);
    console.log(engine, viewport, '直接打开、短链接、刷新、草稿、替换、切换与失败回退通过');
  } finally {
    await context.close();
  }
}
/** Track actual third-party player requests, including the script that starts YouTube. */ function playerRequests(
  page
) {
  const urls = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (['www.youtube.com', 'player.bilibili.com', 'embed.nicovideo.jp'].includes(url.hostname)) urls.push(url);
  });
  return urls;
}
let out, chart, browser, origin, close;
test.before(async () => {
  ({ out, browser, origin, close } = await openSite());
  chart = jsonAt(out, SONG_A.path);
});
test.after(() => close?.());
async function editorPage(t, viewport = desktop[0]) {
  const mobile = Object.values(phone).includes(viewport);
  const context = await siteContext(
    browser,
    origin,
    { viewport, isMobile: mobile, hasTouch: mobile, locale: locales[0], reducedMotion: reducedMotion[1] },
    true
  );
  t.after(() => context.close());
  await context.route('https://player.bilibili.com/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<body>Bilibili</body>' })
  );
  await context.route('https://embed.nicovideo.jp/watch/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<body>niconico</body>' })
  );
  const page = await context.newPage();
  await page.goto(origin + '/privacy/');
  return page;
}
const seed = (page, record, { history = {}, mode, cues } = {}) =>
  writeDraft(page, record, { mode, local: { [videoKey]: history, ...cues } });
async function openVideos(page, videos, { custom, mode, band } = {}) {
  const history = custom && { [[chart.song.artist, chart.song.title].join('\n')]: custom };
  const cues = band === undefined ? {} : { 'cheerbook.editor.cues.v1': { band, below: true } };
  await steps(page, [seed, { chart: { ...chart, videos } }, { history, mode, cues }], [visit, origin + '/editor/']);
}
const customVideo = {
  link: require('../lib/video').parseVideoLink('https://www.youtube.com/watch?v=SynthCover1'),
  custom: true,
  marked: true,
  offset: 5,
};
const twoVideos = [cue.youtube('Synth0Video'), cue.youtube('SynthCover1', 1)];
suite.from('首页直接请求当前 YouTube 封面，图片失败或换到 Bilibili 时显示占位', editorPage, async page => {
  const requested = [];
  let rejectImages = false;
  await page.route('https://i.ytimg.com/**', route => {
    requested.push(new URL(route.request().url()).pathname);
    return rejectImages
      ? route.abort()
      : route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="teal"/></svg>',
        });
  });
  await page.goto(origin + '/');
  const tile = page
      .locator('.tile')
      .filter({ has: page.locator('button[data-share-link="' + shortLink(SONG_A) + '"]') }),
    cover = tile.locator('a.cover');
  assert.equal(await page.getByRole('switch').count(), 0, '首次打开首页就显示封面');
  await cover.locator('img.thumb').waitFor();
  await tile.locator('.has-thumb').waitFor();
  assert.ok(requested.some(url => url.startsWith('/vi/Synth0Video/')));
  assert.equal(await cover.locator('img').getAttribute('referrerpolicy'), 'no-referrer');
  await page.evaluate(
    ({ key, record }) => {
      const store = 'cheerbook.editor.videos.v1';
      localStorage.setItem(store, JSON.stringify({ [key]: record }));
      window.dispatchEvent(new StorageEvent('storage', { key: store }));
    },
    {
      key: SONG_A.path.slice(1),
      record: { custom: false, link: require('../lib/video').linkFromFile(chart.videos[1]) },
    }
  );
  await tile.locator('a.cover[data-video="1"]').waitFor();
  assert.equal(await cover.locator('img.thumb').count(), 0, 'Remove the thumbnail on a cross-tab change to Bilibili');
  assert.ok(await cover.locator('.poster').isVisible());
  rejectImages = true;
  requested.length = 0;
  await page.evaluate(() => localStorage.removeItem('cheerbook.editor.videos.v1'));
  const firstImage = page.waitForRequest(req => req.url().includes('ytimg.com/vi/Synth0Video/'));
  await page.reload();
  await firstImage;
  await cover.locator('img.thumb').waitFor({ state: 'detached' });
  assert.ok(await cover.locator('.poster').isVisible());
  assert.equal(await cover.evaluate(el => el.classList.contains('has-thumb')), false);
});
for (const handoff of ['paste', 'paste-cancel', 'draft'])
  suite.from('交接只请求最终视频 ' + handoff, editorPage, async page => {
    const urls = playerRequests(page);
    await seed(page, { chart });
    const next = jsonAt(out, SONG_B.path),
      hash = handoff === 'draft' ? 'draft=' + (await encode({ chart: next })).payload : 'paste';
    await page.goto(origin + '/editor/#' + hash);
    if (hash === 'paste') {
      await steps(page, [visible, '#paste-dialog[open]'], '#paste-load', [visible, '#paste-result:not(:empty)']);
      assert.deepEqual(
        urls.map(url => url.pathname),
        [],
        '等待有效粘贴或取消期间不请求播放器'
      );
      if (handoff === 'paste-cancel') await page.locator('#paste-dialog [data-close]').click();
      else await steps(page, [fillIn, '#paste-text', JSON.stringify(next)], '#paste-load');
    }
    const id = handoff === 'paste-cancel' ? 'Synth0Video' : 'SynthCover1';
    await player(page, id);
    assert.deepEqual(
      urls.map(url => url.pathname),
      ['/iframe_api', '/embed/' + id]
    );
  });
// Keep the menu focused on actions. Keep the manual Bilibili sync hint and YouTube privacy link.
suite
  .from(
    '视频菜单只放操作：没有来源声明、跟随说明和随文件公开，Bilibili 手动对时只留一句短话',
    editorPage,
    async page => {
      const explained = /未经核对|应援会跟着|随文件公开|加载时填的歌曲起点|不能变速|起点可填负数|本机脚本/,
        manualNote = '暂停或拖动后，点“从头对齐”。';
      for (const entry of [chart.videos[0], chart.videos[1], { platform: 'niconico', id: 'sm12345' }]) {
        await steps(
          page,
          [openVideos, [entry]],
          [visible, '#video-frame iframe'],
          [waitFor, () => document.getElementById('editor').inert === false]
        );
        if (entry.platform === 'youtube') await hasClock(page); // YouTube's player answers before its start and the attached video's row are known.
        // While making, where the attached video's row (取消附带) shows.
        await steps(page, [setMode, 'edit'], expandVideoTiming, [
          clickAndWait,
          '#video-more-button',
          '#video-more:popover-open',
        ]);
        const shown = await page.locator('#video-more').evaluate(menu =>
          [...menu.querySelectorAll('p, span, a, button')]
            .filter(node => node.checkVisibility() && !node.querySelector('p, span, a, button'))
            .map(node => node.textContent.trim())
            .filter(Boolean)
        );
        assert.deepEqual(
          shown.filter(text => explained.test(text)),
          [],
          entry.platform + ' 的视频菜单里没有说明文字：' + shown.join(' | ')
        );
        assert.ok(shown.includes('隐私说明'), entry.platform + ' 保留隐私说明：' + shown.join(' | '));
        const notes = shown.filter(text => text === manualNote);
        assert.equal(
          notes.length,
          entry.platform === 'bilibili' ? 1 : 0,
          entry.platform + ' 的手动对时说明：' + shown.join(' | ')
        );
        assert.ok(manualNote.length <= 16, '手动对时说明不超过 16 个字：' + manualNote.length);
        if (entry.platform === 'youtube')
          assert.ok(shown.includes('取消附带'), '附带的视频可以取消：' + shown.join(' | '));
        // Nothing left of a group whose only line is gone: no empty band with a rule over it.
        const empty = await page
          .locator('#video-more')
          .evaluate(menu =>
            [...menu.querySelectorAll('.menu-group')]
              .filter(
                group =>
                  group.checkVisibility() &&
                  ![...group.children].some(
                    child => child.checkVisibility() && child.getBoundingClientRect().height > 0
                  )
              )
              .map(group => group.id || group.getAttribute('aria-label'))
          );
        assert.deepEqual(empty, [], entry.platform + ' 的视频菜单里没有空着的一组');
        await page.keyboard.press('Escape');
        // A speed the page cannot change is said by the speed itself, on hover and to a screen reader, and only then.
        const rate = await page.locator('#rate').evaluate(button => ({
          disabled: button.disabled,
          said: button.getAttribute('aria-description'),
          hover: button.parentElement.getAttribute('title'),
        }));
        const fixed = '这个视频不能变速';
        assert.deepEqual(
          rate,
          entry.platform === 'youtube'
            ? { disabled: false, said: null, hover: null }
            : { disabled: true, said: fixed, hover: fixed },
          entry.platform + ' 的速度按钮'
        );
        await page.goto(origin + '/privacy/');
      }
    }
  )
  .from('播放器放不下时保留无声提示，恢复宽度后加载', editorPage, async page => {
    const minWidth = await steps(
      page,
      [visit, origin + '/editor/'],
      [inspectElement, '#video-frame', el => parseFloat(getComputedStyle(el).minWidth)]
    );
    await page.setViewportSize({ ...desktop[0], width: minWidth - 1 });
    const urls = playerRequests(page);
    await steps(page, [visit, origin + shortLink(SONG_A)], [attached, '#editor[data-mode="watch"][data-ready="true"]']);
    expectAll.deepEqual(urls, []).ok(await isVisible(page, '#notice-silent'), '播放器放不下时应保留无声提示');
    assert.equal(await steps(page, [onScreen, desktop[0]], [player, 'Synth0Video'], [isVisible, '#notice']), false);
    assert.deepEqual(
      urls.map(url => url.pathname),
      ['/iframe_api', '/embed/Synth0Video']
    );
    await page.setViewportSize({ ...desktop[0], width: minWidth - 1 });
    await page.locator('#video-frame iframe').waitFor({ state: 'detached' });
    assert.ok(await isVisible(page, '#notice-silent'), '已加载的播放器缩窄后也应看到无声提示');
    await steps(page, [onScreen, desktop[0]], [player, 'Synth0Video']);
  })
  .from('恢复的手动节拍用于无声播放和随后选择的本地音频，换文档释放音频', editorPage, async page => {
    const source = { ...chart, videos: [], song: { ...chart.song, duration: 12 }, events: [] };
    await steps(
      page,
      [seed, { chart: source, grid: { bpm: 102, anchor: 1, duration: 12, audioName: '合成.wav' } }],
      [visit, origin + '/editor/?draft=fixture']
    );
    await page.waitForFunction(
      () =>
        !document.querySelector('#metronome').disabled &&
        document.querySelector('#grid-status').textContent.includes('102')
    );
    await loadAudio(page, 12, '合成.wav');
    assert.ok(
      await steps(
        page,
        [waitFor, () => document.querySelector('#source').textContent === '本地音频'],
        [enabled, '#metronome']
      )
    );
    assert.match(await textOf(page, '#grid-status'), /102/);
    await page.locator('#cheer-file').setInputFiles({
      name: 'next.cheer.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(chart)),
    });
    await page.waitForURL(u => u.searchParams.get('draft') && u.searchParams.get('draft') !== 'fixture');
    assert.equal(await steps(page, [player, 'Synth0Video'], [textOf, '#source']), 'YouTube');
  })
  .from('同长的另一个 WAV 使用自己的分析，回到原文件仍有手填节拍', editorPage, async page => {
    await seed(page, { chart: { ...chart, videos: [], events: [] } });
    await page.context().route('**/analysis-worker.js*', route =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'self.onmessage = () => self.postMessage({ok:true,result:{bpm:120,beat:0.5,anchor:0,confidence:1}})',
      })
    );
    await steps(
      page,
      [visit, origin + '/editor/?draft=fixture'],
      [waitFor, () => !document.querySelector('#editor').inert]
    );
    const choose = (page, name) => loadAudio(page, 12, name);
    const beat = (page, bpm) =>
      page.waitForFunction(bpm => document.querySelector('#grid-status').textContent.includes(bpm), String(bpm));
    await steps(page, [choose, 'A.wav'], [beat, 120], [activate, '#grid-set']);
    await steps(page, [fillIn, '#grid-bpm', '102'], [fillIn, '#grid-anchor', '1'], '#grid-dialog button[value=apply]', [
      beat,
      102,
    ]);
    await steps(
      page,
      [choose, 'B.wav'],
      [beat, 120],
      [activate, '#grid-half'],
      [beat, 60],
      [activate, '#grid-set'],
      '#grid-auto'
    );
    assert.deepEqual((await savedDraft(page)).grid, { bpm: 102, anchor: 1, audioName: 'A.wav', duration: 12 });
    await steps(page, [choose, 'A.wav'], [beat, 102]);
  })
  .from('跨平台请求计数和手动对时', editorPage, async page => {
    const urls = playerRequests(page);
    for (const entry of [chart.videos[1], { platform: 'niconico', id: 'sm12345' }]) {
      await openVideos(page, [entry]);
      const frame = await visible(page, '#video-frame iframe');
      await frame.contentFrame().locator('body').waitFor({ state: 'attached' });
      if (entry.platform === 'bilibili') {
        expectAll
          .equal(await attrOf(page, '#video-panel', 'data-sync'), 'off')
          .equal(await attrOf(page, '#video-panel', 'data-failure'), null);
        assert.equal(await attrOf(page, '#video-panel', 'data-platform'), 'bilibili');
      }
      await page.goto(origin + '/privacy/');
    }
    assert.deepEqual(
      urls.map(url => url.hostname),
      ['player.bilibili.com', 'embed.nicovideo.jp']
    );
  })
  .from('附件与自选视频共存时优先自选，主动关闭后调整窗口和切换模式都不重开', editorPage, async page => {
    const urls = playerRequests(page);
    await openVideos(page, chart.videos, { custom: customVideo });
    assert.equal(await (await player(page, 'SynthCover1')).getAttribute('data-start'), '5');
    await steps(page, expandVideoTiming, '#video-more-button', '#video-close');
    await steps(page, [onScreen, desktop[1]], '#mode-watch', [inMode, 'watch'], [onScreen, desktop[0]]);
    assert.equal(
      await steps(page, '#more-button', '#mode-edit', [inMode, 'edit'], [countOf, '#video-frame iframe']),
      0
    ); // Watch switch under More.
    assert.deepEqual(
      urls.map(url => url.pathname),
      ['/iframe_api', '/embed/SynthCover1']
    );
  });
for (const viewport of [desktop[0], phone.portrait]) {
  suite.test('直接加载与失败回退 ' + viewport.width, () => review(viewport));
  suite.test('同一稿从本地音频改用视频保留完整谱与歌词 ' + viewport.width, t => switchSource(t, viewport));
}
async function switchSource(t, viewport) {
  const page = await editorPage(t, viewport),
    lyrics = '[00:02.00]Synthetic line';
  await steps(
    page,
    [seed, { chart, lyricsText: lyrics, lyricsOwned: true }],
    [visit, origin + '/editor/?draft=fixture'],
    [player, 'Synth0Video']
  );
  const original = await savedDraft(page);
  assert.equal(original.lyricsText, lyrics);
  const location = page.url();
  await steps(page, [loadAudio, 12], [waitFor, () => document.querySelector('#source').textContent === '本地音频']);
  const localPlaybackRequests = playerRequests(page),
    before = await savedDraft(page);
  expectAll.equal(before.id, original.id).equal(before.lyricsText, lyrics).ok(before.lyricsOwned);
  expectAll
    .equal(before.chart.videos.length, 2)
    .equal(before.chart.members.length, 2)
    .equal(before.chart.events.length, 3);
  expectAll.equal(await countOf(page, 'dialog[open]'), 0).equal(await countOf(page, '#video-frame iframe'), 0);
  await page.locator('#more-button').click();
  const sources = page.locator('#source-videos');
  assert.ok(await sources.isVisible());
  assert.deepEqual(localPlaybackRequests, []);
  const after = await steps(
    page,
    sources.getByRole('button', { name: /YouTube/ }).first(),
    [player, 'Synth0Video'],
    savedDraft
  );
  expectAll
    .equal(page.url(), location)
    .equal(after.id, before.id)
    .equal(await isVisible(page, '#notice'), false);
  expectAll
    .deepEqual(after.chart, before.chart)
    .equal(after.lyricsText, before.lyricsText)
    .equal(after.lyricsOwned, before.lyricsOwned);
  assert.equal(await textOf(page, '#source'), 'YouTube');
  const reopened = await steps(page, refresh, [player, 'Synth0Video'], savedDraft);
  expectAll.deepEqual(reopened.chart, before.chart).equal(reopened.lyricsText, lyrics);
}
async function renaming(t) {
  // Rename Group / Other during file playback with a different video saved for Group / Star.
  const page = await editorPage(t),
    original = { link: cue.youtube('SynthCover1'), start: 7, offset: 7, marked: true, custom: true, at: 1 };
  const key = videoKey,
    other = { ...chart, song: { ...chart.song, title: 'Other', artist: 'Group' } };
  await seed(page, { chart: other }, { history: { 'Group\nStar': original } });
  await steps(
    page,
    [visit, origin + '/editor/?draft=fixture'],
    [player, 'Synth0Video'],
    [activate, '#mode-edit'],
    '#song-summary'
  );
  const type = async (field, text, { appendTo = '', pause = true } = {}) => {
    const input = page.locator('#song-' + field);
    if (!appendTo) await input.fill('');
    await input.pressSequentially(text);
    if (pause)
      await page.waitForFunction(
        ([key, field, text]) => JSON.parse(localStorage[key]).chart.song[field] === text,
        [draftKey, field, appendTo + text]
      );
  };
  return { page, original, key, type };
}
for (const sync of [false, true])
  suite.from(
    'title typing never overwrites a different song video; sync=' + sync,
    renaming,
    async ({ page, original, key, type }) => {
      await type('title', 'Star 2', { pause: false });
      if (sync) await page.evaluate(() => dispatchEvent(new Event('beforeunload')));
      else await page.locator('#song-title').blur();
      await page.waitForFunction(key => !!JSON.parse(localStorage[key])['Group\nStar 2'], key);
      const history = await page.evaluate(key => JSON.parse(localStorage[key]), key);
      expectAll
        .deepEqual(history['Group\nStar'], original)
        .equal(history['Group\nStar 2'].link.id, 'Synth0Video')
        .equal(history['Group\nStar 2'].offset, 2);
      await page.reload();
      assert.equal(await (await player(page, 'Synth0Video')).getAttribute('data-start'), '2');
      for (const prefix of ['S', 'St', 'Sta']) assert.equal(history['Group\n' + prefix], undefined);
    }
  );
suite
  .from(
    '改歌名停顿时没打完的名字不写进视频记忆，离开歌名和艺人框才按最终名字写',
    renaming,
    async ({ page, original, key, type }) => {
      const history = () => page.evaluate(key => JSON.parse(localStorage[key]), key);
      await type('title', 'Star');
      assert.deepEqual(
        (await history())['Group\nStar'],
        original,
        'Do not replace history after a typing pause on a partial title'
      );
      await type('title', ' 2', { appendTo: 'Star' });
      // On to the artist: the name is still being given, so "Group / Star 2" is not written either.
      assert.equal(
        await steps(page, [pressOn, '#song-title', 'Tab'], [readFrom, () => document.activeElement.id]),
        'song-artist'
      );
      await type('artist', 'Unit');
      assert.deepEqual(Object.keys(await history()).sort(), ['Group\nOther', 'Group\nStar']);
      await page.locator('#song-artist').blur();
      await page.waitForFunction(key => !!JSON.parse(localStorage[key])['Unit\nStar 2'], key);
      const settled = await history();
      expectAll.deepEqual(settled['Group\nStar'], original).equal(settled['Unit\nStar 2'].link.id, 'Synth0Video');
      assert.deepEqual(Object.keys(settled).sort(), ['Group\nOther', 'Group\nStar', 'Unit\nStar 2']);
    }
  )
  .from('关掉首个视频后从分享列表移除它，菜单上同名的剩余选项仍打开对应视频和起点', editorPage, async page => {
    await openVideos(page, [twoVideos[0], { ...twoVideos[1], kind: 'live' }], { mode: 'edit' });
    await steps(page, [player, twoVideos[0].id], '#video-more-button', '#video-close');
    const choices = page.locator('#source-videos button'),
      names = await choices.allTextContents();
    await clickAndWait(page, '#open-share', '#share-dialog[open]');
    await steps(
      page,
      page.locator('#share-videos-list button').first(),
      page.locator('#share-dialog [data-close]').first()
    );
    await page.locator('#more-button').click();
    assert.deepEqual(await choices.allTextContents(), names);
    await choices.last().click();
    const frame = await player(page, twoVideos[1].id);
    assert.equal(await frame.getAttribute('data-start'), String(twoVideos[1].start));
  })
  .from('带两个视频的应援可以从播放条的来源标签换视频，只有一个时标签不可点', editorPage, async page => {
    await openVideos(page, twoVideos);
    const pick = page.locator('#source-pick'),
      frame = page.locator('#video-frame iframe');
    assert.match(await steps(page, [visible, pick], [textOf, pick]), /1\/2$/);
    const beside = await page.evaluate(() => {
      // At the bar's right, just before the speed, on its line.
      const pick = document.querySelector('#source-pick').getBoundingClientRect(),
        rate = document.querySelector('.transport .ed-field.rate').getBoundingClientRect();
      return { gap: rate.left - pick.right, line: pick.top < rate.bottom && pick.bottom > rate.top };
    });
    assert.ok(
      beside.line && beside.gap >= 0 && beside.gap <= 16,
      'the picker sits just before the speed: ' + JSON.stringify(beside)
    );
    expectAll.equal(await isVisible(page, '#source'), false).match(await frame.getAttribute('src'), /Synth0Video/);
    await pick.click();
    const items = page.locator('#source-menu [role="menuitemradio"]');
    assert.deepEqual(await items.evaluateAll(list => list.map(item => item.getAttribute('aria-checked'))), [
      'true',
      'false',
    ]);
    assert.deepEqual(await items.allTextContents(), ['YouTube 1', 'YouTube 2']);
    await steps(page, items.nth(1), [waitFor, () => /2\/2$/.test(document.querySelector('#source-pick').textContent)]);
    assert.match(await frame.getAttribute('src'), /SynthCover1/);
    await steps(
      page,
      [
        openVideos,
        [
          { ...twoVideos[0], kind: 'mv' },
          { ...twoVideos[1], kind: 'live' },
        ],
      ],
      [visible, pick]
    );
    assert.equal(await pick.textContent(), 'YouTube · MV', 'Display the supplied video type alongside the platform');
    await pick.click();
    assert.deepEqual(await items.allTextContents(), ['YouTube · MV', 'YouTube · 现场']);
    const lefts = await items.evaluateAll(list =>
      list.map(item => {
        const range = document.createRange();
        range.selectNodeContents(item);
        return Math.round(range.getBoundingClientRect().left);
      })
    );
    assert.equal(lefts[0], lefts[1], 'names of different lengths start at the same place: ' + lefts);
    await steps(page, items.nth(1), [
      waitFor,
      () => document.querySelector('#source-pick').textContent === 'YouTube · 现场',
    ]);
    assert.match(await frame.getAttribute('src'), /SynthCover1/);
    assert.equal(
      await steps(page, [openVideos, twoVideos.slice(0, 1)], [visible, '#source'], [isVisible, pick]),
      false
    );
    await steps(page, [player, 'Synth0Video'], [clickAndWait, '#video-more-button', '#video-more:popover-open']);
    const source = page.locator('#video-more .video-source');
    assert.deepEqual(
      [await source.count(), await source.isVisible()],
      [1, false],
      'Hide the redundant source in desktop menus'
    );
  });
for (const viewport of [...desktop.slice(0, 3), short[1]]) {
  suite.test(
    `观看时播放条上的视频菜单留在按钮这一侧、不盖播放器，提示条关着也一样 ${viewport.width}x${viewport.height}`,
    async t => {
      const page = await editorPage(t, viewport),
        kinds = ['mv', 'live', 'performance', 'other'];
      const videos = ['Synth0Video', 'SynthCover1', 'SynthThree3', 'SynthFour04'].map((id, at) => ({
        platform: 'youtube',
        id,
        kind: kinds[at],
        ...(at ? { start: at } : {}),
      }));
      const opened = async (count, band) => {
        await page.goto(origin + '/privacy/'); // Leave before seeding. Saving on exit would overwrite the seed.
        await steps(page, [openVideos, videos.slice(0, count), { band }], [visible, '#source-pick'], '#mode-watch');
        await page.waitForFunction(
          band =>
            document.querySelector('#editor').dataset.mode === 'watch' &&
            document.querySelector('#editor').dataset.band === band,
          band ? 'on' : 'off'
        );
        await clickAndWait(page, '#source-pick', '#source-menu:popover-open');
        return page.evaluate(() => {
          const box = node => {
            const r = node.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          };
          const menu = document.querySelector('#source-menu'),
            items = [...menu.querySelectorAll('button')];
          // The menu's layout box: its opening motion scales what getBoundingClientRect reports.
          const placed = {
            left: menu.offsetLeft,
            top: menu.offsetTop,
            right: menu.offsetLeft + menu.offsetWidth,
            bottom: menu.offsetTop + menu.offsetHeight,
          };
          return {
            menu: placed,
            pick: box(document.querySelector('#source-pick')),
            frame: box(document.querySelector('#video-frame')),
            height: innerHeight,
            width: innerWidth,
            scrolls: menu.scrollHeight > menu.clientHeight + 1,
            rows: new Set(items.map(item => Math.round(item.getBoundingClientRect().top))).size,
            checked: items.map(item => item.getAttribute('aria-checked')),
            // The one playing: a check at the row's end (its place kept on the others), no dot before the name.
            check:
              getComputedStyle(items[0], '::after').visibility === 'visible' &&
              items.slice(1).every(item => getComputedStyle(item, '::after').visibility === 'hidden') &&
              getComputedStyle(items[0], '::before').content === 'none',
          };
        });
      };
      const clear = ({ menu, frame }) =>
        !(menu.left < frame.right && menu.right > frame.left && menu.top < frame.bottom && menu.bottom > frame.top);
      for (const count of [2, 4]) {
        const at = await opened(count, false),
          told = JSON.stringify(at);
        assert.ok(clear(at), 'never over the player: ' + told);
        // Its button is below the player at the bar's right: the menu rises beside the player, or stays below it where it lies under it.
        assert.ok(
          at.pick.top >= at.frame.bottom && (at.menu.left >= at.frame.right || at.menu.top >= at.frame.bottom),
          'below the player or beside it, where its button is: ' + told
        );
        assert.ok(
          at.menu.bottom <= at.height && at.menu.right <= at.width && !at.scrolls,
          'whole and inside the window: ' + told
        );
        assert.ok(Math.abs(at.menu.right - at.pick.right) <= 1, "its right edge with the button's: " + told);
        assert.deepEqual(
          [
            at.checked.length,
            at.checked.indexOf('true'),
            at.checked.filter(value => value === 'true').length,
            at.check,
          ],
          [count, 0, 1, true]
        );
      }
      if (!desktop.includes(viewport)) return;
      const band = await opened(2, true),
        told = JSON.stringify(band); // With the band visible, stack above or overlap if space is tight.
      assert.ok(
        clear(band) && (band.menu.left >= band.frame.right || band.menu.top >= band.frame.bottom) && !band.scrolls,
        told
      );
      assert.ok(
        band.rows === 2 && band.menu.top < band.pick.top && band.menu.bottom >= band.pick.top - 7,
        'a column by its button: ' + told
      );
      assert.ok(Math.abs(band.menu.right - band.pick.right) <= 1, told);
    }
  );
}
suite.from('同一平台有没标明类型的视频时，分享对话框在列表下提示一句；标明后消失，不拦分享', editorPage, async page => {
  const hint = page.locator('#share-videos-kind'),
    kinds = page.locator('#share-videos-list select');
  const open = async videos => {
    // Leave the editor first: on its way out it saves the draft it holds, over a seed written while it is open.
    await steps(
      page,
      [visit, origin + '/privacy/'],
      [openVideos, videos, { mode: 'edit' }],
      [clickAndWait, '#open-share', '#share-dialog[open]']
    );
  };
  await open(twoVideos);
  const said = await steps(page, [visible, hint], [textOf, hint]);
  assert.match(said, /类型/);
  expectAll
    .equal(await steps(page, canSubmit, [enabled, '#share-submit']), true, 'a hint, not a check')
    .equal(await enabled(page, '#share-download'), true);
  await kinds.nth(0).selectOption('mv');
  assert.equal(await hint.isVisible(), true, 'Keep the hint while a same-site alternative lacks a type');
  await kinds.nth(1).selectOption('live');
  await hint.waitFor({ state: 'hidden' });
  await steps(page, [selectValue, kinds.nth(1), ''], [visible, hint], [readFrom, () => CBLocale.choose('en')]);
  await page.waitForFunction(before => {
    const text = document.querySelector('#share-videos-kind').textContent;
    return text && text !== before;
  }, said);
  assert.match(await hint.textContent(), /type/);
  await page.evaluate(() => CBLocale.choose('zh-Hans'));
  await open([twoVideos[0], cue.bilibili('BV1Fa4y1z7Qx')]);
  await page.locator('#share-videos-list li').first().waitFor();
  assert.equal(await hint.isVisible(), false, 'Omit hints when the site alone distinguishes videos');
  await open(twoVideos.slice(0, 1));
  await page.locator('#share-videos-list li').first().waitFor();
  assert.equal(await hint.isVisible(), false);
});
for (const viewport of Object.values(phone)) {
  suite.test('手机观看时“⋯”最先列出文件带的全部视频并标出正在放的，点另一个就换 ' + viewport.width, async t => {
    const page = await editorPage(t, viewport);
    await page.addInitScript(() => {
      window.holdPlayerFor = 'Synth0Video';
    }); // Gate readiness to avoid racing the menu with a timer.
    await steps(page, [visit, origin + shortLink(SONG_A)], [waitFor, () => typeof window.releasePlayer === 'function']);
    // Open the menu before the player has settled and its timing controls appear.
    await page.waitForFunction(
      () => document.querySelector('#editor')?.dataset.mode === 'watch' && !document.getElementById('copy-link').hidden
    );
    const sheet = await steps(page, '#more-button', [visible, '#more-menu[data-sheet]:popover-open']);
    const copy = () =>
      page
        .locator('#copy-link')
        .evaluate(node =>
          Math.round(node.getBoundingClientRect().top + document.querySelector('#more-menu').scrollTop)
        );
    await page.waitForFunction(
      () => !document.getAnimations().some(animation => animation.effect?.target?.id === 'more-menu')
    );
    const settling = [await page.evaluate(() => document.querySelector('#editor').dataset.timing), await copy()];
    await steps(page, [readFrom, () => window.releasePlayer()], [player, 'Synth0Video']);
    await page.waitForFunction(() => document.querySelector('#editor').dataset.timing === 'collapsed');
    assert.deepEqual(['open', await copy()], settling, 'opened while settling, and the rows kept their place');
    assert.ok(await sheet.isVisible(), 'the sheet stays open when the video becomes ready');
    assert.equal(await isVisible(page, '#source-pick'), false, 'the dock has no room for the picker here');
    await page.keyboard.press('Escape'); // Closed and opened again, the videos lead the sheet.
    await sheet.waitFor({ state: 'hidden' });
    await page.locator('#more-button').click();
    const rows = page.locator('#video-alternatives button');
    const listed = () =>
      rows.evaluateAll(list =>
        list.map(row => [
          row.textContent,
          row.getAttribute('aria-current'),
          getComputedStyle(row, '::after').visibility === 'visible',
        ])
      );
    await sheet.locator('#video-alternatives').waitFor();
    assert.deepEqual(
      await listed(),
      [
        ['YouTube · MV', 'true', true],
        ['Bilibili P2 · 现场', null, false],
      ],
      'Mark the playing row at its end'
    );
    assert.equal(await attrOf(page, '#video-alternatives', 'aria-label'), '视频');
    await page.waitForFunction(() => document.activeElement?.closest('#more-menu')); // Focus arrives on toggle after opening.
    const placed = await sheet.evaluate(menu => {
      const first = [...menu.querySelectorAll('button, a')].find(item => item.checkVisibility());
      const other = menu.querySelectorAll('#video-alternatives button')[1].getBoundingClientRect();
      return {
        first: first.textContent,
        focus: document.activeElement.textContent,
        scrolled: menu.scrollTop,
        room: Math.round(menu.getBoundingClientRect().bottom - other.bottom),
      };
    });
    expectAll
      .equal(placed.first, 'YouTube · MV', 'which video comes before the materials')
      .equal(placed.focus, 'YouTube · MV');
    expectAll
      .equal(placed.scrolled, 0)
      .ok(placed.room >= 0, 'the video to change to is on the first screen of the sheet: ' + placed.room);
    await steps(page, rows.nth(1), [visible, 'iframe[src*="player.bilibili.com"]']);
    assert.equal(await page.locator('#more-menu').evaluate(menu => menu.matches(':popover-open')), false);
    await videoMenu(page);
    assert.deepEqual(await listed(), [
      ['YouTube · MV', null, false],
      ['Bilibili P2 · 现场', 'true', true],
    ]);
    await page.keyboard.press('Escape'); // A single video still needs an identity even without alternatives to switch to.
    await steps(page, [visit, origin + shortLink(SONG_B)], [player, 'SynthCover1'], videoMenu);
    // On landscape phones the menu must stay open beside the player. Overlapping the video would dismiss it.
    await page.waitForFunction(
      () => !document.getAnimations().some(animation => animation.effect?.target?.classList?.contains('menu'))
    );
    const group = page.locator('#video-alternatives');
    assert.deepEqual(
      await group.evaluate(node => {
        const menu = node.closest('.menu'),
          m = menu.getBoundingClientRect(),
          f = document.querySelector('#video-frame').getBoundingClientRect();
        return {
          open: menu.matches(':popover-open'),
          over: m.left < f.right && m.right > f.left && m.top < f.bottom && m.bottom > f.top,
        };
      }),
      { open: true, over: false },
      'the menu with the videos stays open, off the player'
    );
    assert.deepEqual(
      await group.evaluate(node =>
        [...node.children].filter(child => child.checkVisibility()).map(child => [child.tagName, child.textContent])
      ),
      [['P', 'YouTube · MV']]
    );
  });
}
