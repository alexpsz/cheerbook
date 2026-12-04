'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { encode } = require('../lib/handoff');
const path = require('node:path');
const { build, serve, SONG_A, SONG_B, youtube } = require('./cover-morph-browser.cjs');
const { shareId } = require('../lib/library');
const { desktop, phone, locales, colorSchemes, reducedMotion } = require('./browser-matrix.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.BROWSER || 'chromium';
const draftKey = 'cheerbook.editor.draft.v2.fixture';
const shortLink = song => '/s/' + shareId(song.path.slice(1)) + '/';
const shots = process.env.VIDEO_SHOTS && path.resolve('.local/shots');

async function player(page, id) {
  const frame = page.locator('#video-frame iframe[data-video="' + id + '"]');
  await frame.waitFor({ timeout: 8000 });
  await page.locator('#video-status.visually-hidden').waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('button', { name: /^(加载视频|暂不加载)$/ }).count(), 0);
  assert.equal(await page.locator('#editor a[href*="youtube.com/t/terms"]:visible, #editor a[href*="policies.google"]:visible').count(), 0);
  assert.equal(await page.locator('#play').getAttribute('data-playing'), 'false');
  return frame;
}

async function videoMenu(page) {
  const button = page.locator('#video-more-button');
  if (await button.isVisible()) await button.click();
  else await page.locator('#more-button').click();
  const menu = page.locator('.menu:popover-open #video-alternatives');
  await menu.waitFor();
  return menu;
}

async function expandVideoTiming(page) {
  if (await page.locator('#video-more-button').isVisible()) return;
  const toggle = page.locator('#timing-toggle');
  if (await toggle.isVisible()) await toggle.click();
  else {
    await page.locator('#more-button').click();
    await page.locator('#phone-timing').click();
  }
}

async function review(browser, origin, viewport, chart) {
  const mobile = viewport === phone.portrait;
  const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile,
    locale: locales[0], colorScheme: colorSchemes[0], reducedMotion: reducedMotion[1] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await youtube(context);
  await context.route('https://player.bilibili.com/**', route => route.fulfill({ contentType: 'text/html', body: '<body>Bilibili</body>' }));
  const shot = async name => {
    if (shots) await page.screenshot({ path: path.join(shots, (mobile ? 'phone-' : 'desktop-') + name + '.png') });
  };
  try {
    await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path)));
    const frame = await player(page, 'Synth0Video');
    assert.equal(await frame.getAttribute('data-start'), '2');
    assert.equal(await page.locator('#video-mark-at').textContent(), '0:02.0');
    for (const colorScheme of colorSchemes) {
      await page.emulateMedia({ colorScheme });
      await page.goto(origin + shortLink(SONG_A));
      await player(page, 'Synth0Video');
      await shot('short-' + colorScheme);
      if (colorScheme === colorSchemes[0]) {
        await expandVideoTiming(page);
        await page.locator('#video-more-button').press('Enter');
        await page.locator('#video-more:popover-open').getByText('视频由投稿者提供，未经核对。', { exact: true }).waitFor();
        await shot('video-menu');
        await page.keyboard.press('Escape');
      }
    }
    await page.reload();
    await player(page, 'Synth0Video');
    await page.goto(origin + '/editor/');
    await player(page, 'Synth0Video');

    const alternatives = await videoMenu(page);
    await alternatives.getByRole('button', { name: /Bilibili/ }).waitFor();
    await shot('switch');
    await alternatives.getByRole('button', { name: /Bilibili/ }).click();
    const bili = page.locator('iframe[src*="player.bilibili.com"]');
    await bili.waitFor();
    assert.equal(new URL(await bili.getAttribute('src')).searchParams.has('t'), false);
    assert.match(await page.locator('#timing-toggle').getAttribute('aria-label'), /−0:01.0/);
    await page.reload();
    await bili.waitFor();
    assert.equal(await page.locator('#video-panel').getAttribute('data-platform'), 'bilibili');

    await page.locator('#video-more-button').click();
    await page.locator('#video-close').click();
    await page.waitForFunction(() => document.activeElement?.id === 'more-button');
    assert.equal(await page.locator('#video-frame iframe').count(), 0);
    await page.locator('#more-button').press('Enter');
    await page.locator('#source-videos').getByRole('button', { name: /Bilibili/ }).click();
    await bili.waitFor();

    // The cover's normal choice is now Bilibili. Selecting the other entry by name overrides it.
    await page.goto(origin + '/');
    const tile = page.locator('.tile').filter({ has: page.locator('button[data-share-link="' + shortLink(SONG_A) + '"]') });
    await tile.locator('details.more summary').click();
    await tile.locator('.also a[data-video="0"]').click();
    await player(page, 'Synth0Video');

    // A history-only chart, with a positive fractional start. Each player takes whole seconds,
    // while the chart clock and the browser's saved alignment keep the fraction.
    for (const platform of ['youtube', 'bilibili', 'niconico']) {
      await page.goto(origin + '/privacy/');
      if (platform === 'niconico') {
        await context.route('https://embed.nicovideo.jp/watch/**', route => route.fulfill({ contentType: 'text/html',
          body: '<script>parent.postMessage({eventName:"loadComplete", playerId:new URLSearchParams(location.search).get("playerId"),data:{videoInfo:{watchId:"sm12345",lengthInSeconds:150}}}, "*")</script>' }));
      }
      const id = platform === 'youtube' ? 'Synth0Video' : 'sm12345';
      const link = platform === 'bilibili' ? { ok: true, platform, bvid: 'BV1Fa4y1z7Qx', aid: null, page: 2, start: null }
        : { ok: true, platform, id, start: null };
      await page.evaluate(({ key, chart, link }) => {
        sessionStorage.removeItem('cheerbook.editor.document.v2');
        localStorage.setItem(key, JSON.stringify({ chart: { ...chart, videos: [] }, version: 2, id: 'fixture', updatedAt: 1 }));
        localStorage.setItem('cheerbook.editor.videos.v1', JSON.stringify({ [[chart.song.artist, chart.song.title].join('\n')]:
          { link, custom: true, offset: 4.5, start: 4, songStart: 4.5, marked: true } }));
      }, { key: draftKey, chart, link });
      await page.goto(origin + '/editor/');
      if (platform === 'youtube') assert.equal(await (await player(page, id)).getAttribute('data-start'), '4');
      else {
        const frame = page.locator('#video-frame iframe');
        await frame.waitFor();
        const param = platform === 'bilibili' ? 't' : 'from';
        assert.equal(new URL(await frame.getAttribute('src')).searchParams.get(param), '4');
      }
      await page.waitForFunction(() => document.querySelector('#timing-toggle').getAttribute('aria-label')?.includes('0:04.5'));
      assert.equal(await page.locator('#play').getAttribute('data-playing'), 'false');
    }

    // A matching source opens the local draft. An unrelated draft leaves the library choice alone.
    for (const keep of [false, true]) {
      await page.goto(origin + '/privacy/');
      await page.evaluate(({ key, chart, sourcePath }) => {
        sessionStorage.removeItem('cheerbook.editor.document.v2');
        localStorage.setItem(key, JSON.stringify({ chart, sourcePath, version: 2, id: 'fixture', updatedAt: 1 }));
        localStorage.removeItem('cheerbook.editor.videos.v1');
      }, { key: draftKey, chart, sourcePath: keep ? SONG_B.path.slice(1) : null });
      const opened = playerRequests(page);
      await page.goto(origin + shortLink(SONG_B));
      await player(page, keep ? 'Synth0Video' : 'SynthCover1');
      assert.deepEqual(opened.map(url => url.pathname), ['/iframe_api', keep ? '/embed/Synth0Video' : '/embed/SynthCover1'], 'only the final chart requested a player');
    }

    await youtube(context, route => route.fulfill({ contentType: 'text/javascript', body:
      'window.YT = {Player: class {constructor(m,o){queueMicrotask(()=>o.events.onError({data:101}))} destroy(){}}}; onYouTubeIframeAPIReady();' }));
    await page.goto(origin + '/editor/');
    const failure = page.locator('#video-panel[data-failure="embedDisabled"]');
    await failure.waitFor();
    assert.equal(await failure.locator('#video-status').innerText(), '上传者禁止嵌入播放。');
    const original = failure.getByRole('link', { name: '原站打开' });
    assert.match(await original.getAttribute('href'), /youtube\.com\/watch\?v=Synth0Video/);
    await shot('failure');
    await page.locator('#play').click();
    await page.waitForFunction(() => Number(document.querySelector('#seek').value) > 0);
    await page.locator('#play').click();
    await (await videoMenu(page)).getByRole('button', { name: /Bilibili/ }).click();
    await bili.waitFor();
    await page.goto(origin + '/privacy/');
    await page.locator('#privacy-third').waitFor({ state: 'attached' });
    await shot('privacy');
    assert.deepEqual(errors.filter(e => !/^ResizeObserver loop completed with undelivered notifications\.$/.test(e)), []);
    console.log(engine, viewport, '直接打开、短链接、刷新、草稿、替换、切换与失败回退通过');
  } finally { await context.close(); }
}

// Twelve seconds of synthetic mono PCM, accepted by the editor's ordinary audio file input.
function silentWave() {
  const size = 12 * 8000 * 2, wav = Buffer.alloc(44 + size);
  wav.write('RIFF');
  wav.writeUInt32LE(36 + size, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(size, 40);
  return wav;
}

async function audioChoice(browser, origin, viewport, chart) {
  const mobile = viewport === phone.portrait;
  const context = await browser.newContext({ viewport, locale: locales[0], isMobile: mobile, hasTouch: mobile, reducedMotion: reducedMotion[1] });
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await youtube(context);
    const page = await context.newPage();
    const requests = playerRequests(page);
    await page.goto(origin + '/privacy/');
    const lyricsText = '[00:02.00]合成歌词';
    await page.evaluate(({ key, chart, lyricsText }) => localStorage.setItem(key, JSON.stringify({
      chart: { ...chart, videos: [] }, lyricsText, lyricsOwned: true, version: 2, id: 'fixture', updatedAt: 1,
    })), { key: draftKey, chart, lyricsText });
    await page.goto(origin + '/editor/');
    await page.locator('#audio-file').setInputFiles({ name: '合成.wav', mimeType: 'audio/wav', buffer: silentWave() });
    await page.waitForFunction(() => document.querySelector('#source').textContent === '本地音频');
    const panel = page.locator('#notice'), change = panel.getByRole('button', { name: '改用视频', exact: true });
    assert.equal(await change.isVisible(), false);
    const open = data => page.locator('#cheer-file').setInputFiles({
      name: '合成.cheer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
    });
    for (const action of ['继续用音频', '关闭这条提示', '改用视频']) {
      if (action === '关闭这条提示') {
        await page.locator('#more-button').click();
        await page.locator('#my-drafts').click();
        await page.locator('.draft-open[aria-current="true"]').click();
      } else await open(chart);
      await change.waitFor({ timeout: 5000 });
      assert.match(await panel.innerText(), /这份应援带了视频。改用视频播放？已做的内容不会变。/);
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.deepEqual(requests, []);
      if (action === '改用视频') break;
      await panel.getByRole('button', { name: action, exact: true }).click();
      await panel.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#source').textContent(), '本地音频');
      await page.locator('#more-button').click();
      assert.ok(await page.locator('#source-videos button').filter({ hasText: 'YouTube' }).isVisible());
      await page.keyboard.press('Escape');
      assert.equal(await panel.isVisible(), false);
    }
    if (shots) await page.screenshot({ path: path.join(shots, (mobile ? 'phone' : 'desktop') + '-audio-choice.png') });
    // Read an actual draft after each switch. The leave handler flushes the editor's pending save before reload.
    const content = () => page.evaluate(() => {
      window.dispatchEvent(new Event('beforeunload'));
      const { id } = JSON.parse(sessionStorage.getItem('cheerbook.editor.document.v2'));
      const { chart, lyricsText } = JSON.parse(localStorage.getItem('cheerbook.editor.draft.v2.' + id));
      return { chart, lyricsText };
    });
    const before = await content();
    assert.equal(before.chart.videos.length, 2);
    assert.equal(before.chart.members.length, 2);
    assert.equal(before.chart.events.length, 3);
    assert.equal(before.lyricsText, lyricsText);
    await change.click();
    await player(page, 'Synth0Video');
    assert.equal(await panel.isVisible(), false);
    assert.deepEqual(await content(), before);
    assert.equal(await page.locator('#source').textContent(), 'YouTube');
    console.log(engine, viewport, '音频提示、继续、关闭、改用视频及整谱和歌词一致通过');
  } finally { await context.close(); }
}

// Track actual third-party player requests, including the script that starts YouTube.
function playerRequests(page) {
  const urls = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (['www.youtube.com', 'player.bilibili.com', 'embed.nicovideo.jp'].includes(url.hostname)) urls.push(url);
  });
  return urls;
}

let work, out, chart, server, browser, origin;
test.before(async () => {
  ({ work, out } = build());
  chart = JSON.parse(fs.readFileSync(path.join(out, SONG_A.path)));
  server = await serve(out);
  origin = 'http://127.0.0.1:' + server.address().port;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  browser = await pw[engine].launch(engine === 'chromium' ? { channel: 'chrome' } : {});
});
test.after(async () => {
  await browser?.close();
  server?.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

async function editorPage(t) {
  const context = await browser.newContext({ viewport: desktop[0], locale: locales[0], reducedMotion: reducedMotion[1] });
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await youtube(context);
  await context.route('https://player.bilibili.com/**', route => route.fulfill({ contentType: 'text/html', body: '<body>Bilibili</body>' }));
  await context.route('https://embed.nicovideo.jp/watch/**', route => route.fulfill({ contentType: 'text/html', body: '<body>niconico</body>' }));
  const page = await context.newPage();
  await page.goto(origin + '/privacy/');
  return page;
}
async function seed(page, data, custom = null) {
  await page.evaluate(({ key, data, custom }) => {
    localStorage.setItem(key, JSON.stringify({ chart: data, version: 2, id: 'fixture', updatedAt: 1 }));
    const records = custom ? { [[data.song.artist, data.song.title].join('\n')]: custom } : {};
    localStorage.setItem('cheerbook.editor.videos.v1', JSON.stringify(records));
  }, { key: draftKey, data, custom });
}
const customVideo = { link: require('../lib/video').parseVideoLink('https://www.youtube.com/watch?v=SynthCover1'), custom: true, marked: true, offset: 5 };

test('首页直接请求当前 YouTube 封面，图片失败或换到 Bilibili 时显示占位', async t => {
  const page = await editorPage(t);
  const requested = [];
  let rejectImages = false;
  await page.route('https://i.ytimg.com/**', route => {
    requested.push(new URL(route.request().url()).pathname);
    return rejectImages ? route.abort() : route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="teal"/></svg>' });
  });
  await page.goto(origin + '/');
  const tile = page.locator('.tile').filter({ has: page.locator('button[data-share-link="' + shortLink(SONG_A) + '"]') });
  const cover = tile.locator('a.cover');
  assert.equal(await page.getByRole('switch').count(), 0, '首次打开首页就显示封面');
  await cover.locator('img.thumb').waitFor();
  await tile.locator('.has-thumb').waitFor();
  assert.ok(requested.some(url => url.startsWith('/vi/Synth0Video/')));
  assert.equal(await cover.locator('img').getAttribute('referrerpolicy'), 'no-referrer');
  // Simulate the browsing history changing in another tab while the home page is open.
  await page.evaluate(({ key, record }) => {
    const store = 'cheerbook.editor.videos.v1';
    localStorage.setItem(store, JSON.stringify({ [key]: record }));
    window.dispatchEvent(new StorageEvent('storage', { key: store }));
  }, { key: SONG_A.path.slice(1), record: { custom: false, link: require('../lib/video').linkFromFile(chart.videos[1]) } });
  await tile.locator('a.cover[data-video="1"]').waitFor();
  assert.equal(await cover.locator('img.thumb').count(), 0);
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

for (const handoff of ['paste', 'paste-cancel', 'draft']) {
  test('交接只请求最终视频 ' + handoff, async t => {
    const page = await editorPage(t);
    const urls = playerRequests(page);
    await seed(page, chart);
    const next = JSON.parse(fs.readFileSync(path.join(out, SONG_B.path)));
    const hash = handoff === 'draft' ? 'draft=' + (await encode({ chart: next })).payload : 'paste';
    await page.goto(origin + '/editor/#' + hash);
    if (hash === 'paste') {
      await page.locator('#paste-dialog[open]').waitFor();
      await page.locator('#paste-load').click();
      await page.locator('#paste-result:not(:empty)').waitFor();
      assert.deepEqual(urls.map(url => url.pathname), [], '等待有效粘贴或取消期间不请求播放器');
      if (handoff === 'paste-cancel') await page.locator('#paste-dialog [data-close]').click();
      else {
        await page.locator('#paste-text').fill(JSON.stringify(next));
        await page.locator('#paste-load').click();
      }
    }
    const id = handoff === 'paste-cancel' ? 'Synth0Video' : 'SynthCover1';
    await player(page, id);
    assert.deepEqual(urls.map(url => url.pathname), ['/iframe_api', '/embed/' + id]);
  });
}

test('附件来源提示随播放器菜单和手贴链接切换', async t => {
  const page = await editorPage(t);
  await page.goto(origin + shortLink(SONG_A));
  await player(page, 'Synth0Video');
  const label = '视频由投稿者提供，未经核对。';
  assert.equal(await page.getByText(label, { exact: true }).isVisible(), false);
  const menu = await videoMenu(page);
  await menu.getByText(label, { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#more-button').click();
  await page.locator('#open-video').click();
  await page.locator('#video-link').fill('https://www.youtube.com/watch?v=Synth0Video');
  await page.locator('#video-load').click();
  await player(page, 'Synth0Video');
  await videoMenu(page);
  assert.equal(await page.getByText(label, { exact: true }).isVisible(), false);
});

test('播放器放不下时保留无声提示，恢复宽度后加载', async t => {
  const page = await editorPage(t);
  await page.goto(origin + '/editor/');
  const minWidth = await page.locator('#video-frame').evaluate(el => parseFloat(getComputedStyle(el).minWidth));
  await page.setViewportSize({ ...desktop[0], width: minWidth - 1 });
  const urls = playerRequests(page);
  await page.goto(origin + shortLink(SONG_A));
  await page.locator('#editor[data-mode="watch"][data-ready="true"]').waitFor({ state: 'attached' });
  assert.deepEqual(urls, []);
  assert.ok(await page.locator('#notice-silent').isVisible(), '播放器放不下时应保留无声提示');
  await page.setViewportSize(desktop[0]);
  await player(page, 'Synth0Video');
  assert.equal(await page.locator('#notice').isVisible(), false);
  assert.deepEqual(urls.map(url => url.pathname), ['/iframe_api', '/embed/Synth0Video']);
  await page.setViewportSize({ ...desktop[0], width: minWidth - 1 });
  await page.locator('#video-frame iframe').waitFor({ state: 'detached' });
  assert.ok(await page.locator('#notice-silent').isVisible(), '已加载的播放器缩窄后也应看到无声提示');
  await page.setViewportSize(desktop[0]);
  await player(page, 'Synth0Video');
});

test('本地音频遇到只有历史视频的谱时也显示改用视频提示', async t => {
  const page = await editorPage(t);
  const incoming = { ...chart, videos: [] };
  await seed(page, incoming, customVideo);
  // Start with another chart so the history belongs only to the chart imported below.
  await page.evaluate(key => localStorage.removeItem(key), draftKey);
  const urls = playerRequests(page);
  await page.goto(origin + '/editor/');
  await page.locator('#audio-file').setInputFiles({ name: '合成.wav', mimeType: 'audio/wav', buffer: silentWave() });
  await page.waitForFunction(() => document.querySelector('#source').textContent === '本地音频');
  await page.locator('#cheer-file').setInputFiles({ name: '合成.cheer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(incoming)) });
  await page.waitForFunction(title => document.querySelector('#song-title').value === title, chart.song.title);
  assert.ok(await page.locator('#notice-use-video').isVisible(), '历史视频也应提示一步切换');
  assert.deepEqual(urls, []);
  await page.locator('#notice-use-video').click();
  assert.equal(await (await player(page, 'SynthCover1')).getAttribute('data-start'), '5');
});

test('跨平台请求计数和手动对时', async t => {
  const page = await editorPage(t);
  const urls = playerRequests(page);
  for (const entry of [chart.videos[1], { platform: 'niconico', id: 'sm12345' }]) {
    await seed(page, { ...chart, videos: [entry] });
    await page.goto(origin + '/editor/');
    const frame = page.locator('#video-frame iframe');
    await frame.waitFor();
    await frame.contentFrame().locator('body').waitFor({ state: 'attached' });
    if (entry.platform === 'bilibili') {
      assert.equal(await page.locator('#video-panel').getAttribute('data-sync'), 'off');
      assert.equal(await page.locator('#video-panel').getAttribute('data-failure'), null);
      assert.equal(await page.locator('#video-panel').getAttribute('data-platform'), 'bilibili');
    }
    await page.goto(origin + '/privacy/');
  }
  assert.deepEqual(urls.map(url => url.hostname), ['player.bilibili.com', 'embed.nicovideo.jp']);
});

test('附件与自选视频共存时优先自选，主动关闭后调整窗口和切换模式都不重开', async t => {
  const page = await editorPage(t);
  const urls = playerRequests(page);
  await seed(page, chart, customVideo);
  await page.goto(origin + '/editor/');
  assert.equal(await (await player(page, 'SynthCover1')).getAttribute('data-start'), '5');
  await expandVideoTiming(page);
  await page.locator('#video-more-button').click();
  await page.locator('#video-close').click();
  await page.setViewportSize(desktop[1]);
  await page.locator('#mode-watch').click();
  await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch');
  await page.setViewportSize(desktop[0]);
  await page.locator('#mode-edit').click();
  await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
  assert.equal(await page.locator('#video-frame iframe').count(), 0);
  assert.deepEqual(urls.map(url => url.pathname), ['/iframe_api', '/embed/SynthCover1']);
});

for (const viewport of [desktop[0], phone.portrait]) {
  test('音频切换 ' + viewport.width, () => audioChoice(browser, origin, viewport, chart));
  test('直接加载与失败回退 ' + viewport.width, () => review(browser, origin, viewport, chart));
}
