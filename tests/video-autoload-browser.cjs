'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { encode } = require('../lib/handoff');
const path = require('node:path');
const { build, serve, SONG_A, SONG_B, youtube } = require('./cover-morph-browser.cjs');
const { shareId } = require('../lib/library');
const { desktop, short, phone, locales, colorSchemes, reducedMotion, withoutEngineErrors, launchBrowser } = require('./browser-matrix.cjs');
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
        await page.locator('#video-more:popover-open').waitFor();
        await shot('video-menu');
        await page.keyboard.press('Escape');
      }
    }
    await page.reload();
    await player(page, 'Synth0Video');
    await page.goto(origin + '/editor/');
    await page.waitForURL(url => url.searchParams.has('new'));
    assert.equal(await page.locator('#video-frame iframe').count(), 0, 'viewing the original did not create a draft');
    await page.goto(origin + shortLink(SONG_A));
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
        localStorage.setItem(key, JSON.stringify({ chart, sourcePath, version: 2, id: 'fixture', updatedAt: 1 }));
        localStorage.removeItem('cheerbook.editor.videos.v1');
      }, { key: draftKey, chart, sourcePath: keep ? SONG_B.path.slice(1) : null });
      const opened = playerRequests(page);
      await page.goto(origin + '/editor/' + require('../lib/browse').editorSearch(SONG_B.path.slice(1)));
      await player(page, keep ? 'Synth0Video' : 'SynthCover1');
      assert.deepEqual(opened.map(url => url.pathname), ['/iframe_api', keep ? '/embed/Synth0Video' : '/embed/SynthCover1'], 'only the final chart requested a player');
    }

    // The same browser still holds the private chart when it follows the public link.
    const published = playerRequests(page);
    await page.goto(origin + shortLink(SONG_B));
    await player(page, 'SynthCover1');
    assert.deepEqual(published.map(url => url.pathname), ['/iframe_api', '/embed/SynthCover1']);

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
    assert.deepEqual(withoutEngineErrors(errors, engine), []);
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
  browser = await launchBrowser(pw, engine);
});
test.after(async () => {
  await browser?.close();
  server?.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

async function editorPage(t, viewport = desktop[0]) {
  const mobile = Object.values(phone).includes(viewport);
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: locales[0], reducedMotion: reducedMotion[1] });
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

// The video's menu holds what can be done, not explanations: no note on who gave the videos, how the
// cheers follow the player or that attaching publishes the video; a Bilibili video timed by hand keeps one
// short line (at most 16 characters, checked here) naming the button that re-syncs. The privacy link stays
// (YouTube's API terms). No group is left standing empty.
test('视频菜单只放操作：没有来源声明、跟随说明和随文件公开，Bilibili 手动对时只留一句短话', async t => {
  const page = await editorPage(t);
  const explained = /未经核对|应援会跟着|随文件公开|加载时填的歌曲起点|不能变速|起点可填负数|本机脚本/;
  const manualNote = '暂停或拖动后，点“从头对齐”。';
  for (const entry of [chart.videos[0], chart.videos[1], { platform: 'niconico', id: 'sm12345' }]) {
    await seed(page, { ...chart, videos: [entry] });
    await page.goto(origin + '/editor/');
    await page.locator('#video-frame iframe').waitFor();
    await page.waitForFunction(() => document.getElementById('editor').inert === false);
    // YouTube's player answers before its start and the attached video's row are known.
    if (entry.platform === 'youtube') await page.waitForFunction(() => /\d:\d\d\.\d/.test(document.querySelector('#timing-toggle').getAttribute('aria-label')));
    // While making, where the attached video's row (取消附带) shows.
    await page.locator('#mode-edit').evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById('editor').dataset.mode === 'edit');
    await expandVideoTiming(page);
    await page.locator('#video-more-button').click();
    await page.locator('#video-more:popover-open').waitFor();
    const shown = await page.locator('#video-more').evaluate(menu => [...menu.querySelectorAll('p, span, a, button')]
      .filter(node => node.checkVisibility() && !node.querySelector('p, span, a, button')).map(node => node.textContent.trim()).filter(Boolean));
    assert.deepEqual(shown.filter(text => explained.test(text)), [], entry.platform + ' 的视频菜单里没有说明文字：' + shown.join(' | '));
    assert.ok(shown.includes('隐私说明'), entry.platform + ' 保留隐私说明：' + shown.join(' | '));
    const notes = shown.filter(text => text === manualNote);
    assert.equal(notes.length, entry.platform === 'bilibili' ? 1 : 0, entry.platform + ' 的手动对时说明：' + shown.join(' | '));
    assert.ok(manualNote.length <= 16, '手动对时说明不超过 16 个字：' + manualNote.length);
    if (entry.platform === 'youtube') assert.ok(shown.includes('取消附带'), '附带的视频可以取消：' + shown.join(' | '));
    // Nothing left of a group whose only line is gone: no empty band with a rule over it.
    const empty = await page.locator('#video-more').evaluate(menu => [...menu.querySelectorAll('.menu-group')]
      .filter(group => group.checkVisibility() && ![...group.children].some(child => child.checkVisibility() && child.getBoundingClientRect().height > 0))
      .map(group => group.id || group.getAttribute('aria-label')));
    assert.deepEqual(empty, [], entry.platform + ' 的视频菜单里没有空着的一组');
    await page.keyboard.press('Escape');
    // A speed the page cannot change is said by the speed itself, on hover and to a screen reader, and only then.
    const rate = await page.locator('#rate').evaluate(button => ({ disabled: button.disabled, said: button.getAttribute('aria-description'), hover: button.parentElement.getAttribute('title') }));
    const fixed = '这个视频不能变速';
    assert.deepEqual(rate, entry.platform === 'youtube' ? { disabled: false, said: null, hover: null } : { disabled: true, said: fixed, hover: fixed }, entry.platform + ' 的速度按钮');
    await page.goto(origin + '/privacy/');
  }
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

test('恢复的手动节拍用于无声播放和随后选择的本地音频，换文档释放音频', async t => {
  const page = await editorPage(t);
  const source = {...chart, videos: [], song: {...chart.song,duration:12},events:[]};
  await seed(page, source);
  await page.evaluate(key => {
    const r = JSON.parse(localStorage[key]);
    r.grid = {bpm:102, anchor:1, duration:12, audioName:'合成.wav'};
    localStorage[key] = JSON.stringify(r);
  }, draftKey);
  await page.goto(origin+'/editor/?draft=fixture');
  await page.waitForFunction(() => !document.querySelector('#metronome').disabled && document.querySelector('#grid-status').textContent.includes('102'));
  await page.locator('#audio-file').setInputFiles({name:'合成.wav',mimeType:'audio/wav',buffer:silentWave()});
  await page.waitForFunction(() => document.querySelector('#source').textContent === '本地音频');
  assert.ok(await page.locator('#metronome').isEnabled());
  assert.match(await page.locator('#grid-status').textContent(), /102/);
  await page.locator('#cheer-file').setInputFiles({name:'next.cheer.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(chart))});
  await page.waitForURL(u => u.searchParams.get('draft') && u.searchParams.get('draft') !== 'fixture');
  await player(page,'Synth0Video');
  assert.equal(await page.locator('#source').textContent(),'YouTube');
});

test('同长的另一个 WAV 使用自己的分析，回到原文件仍有手填节拍', async t => {
  const page = await editorPage(t);
  await seed(page, {...chart, videos:[], events:[]});
  await page.context().route('**/analysis-worker.js*', route => route.fulfill({
    contentType:'text/javascript',
    body:'self.onmessage = () => self.postMessage({ok:true,result:{bpm:120,beat:0.5,anchor:0,confidence:1}})',
  }));
  await page.goto(origin + '/editor/?draft=fixture');
  await page.waitForFunction(() => !document.querySelector('#editor').inert);
  const choose = name => page.locator('#audio-file').setInputFiles({name,mimeType:'audio/wav',buffer:silentWave()});
  const beat = bpm => page.waitForFunction(bpm => document.querySelector('#grid-status').textContent.includes(bpm), String(bpm));
  const click = id => page.locator('#' + id).evaluate(button => button.click());
  await choose('A.wav');
  await beat(120);
  await click('grid-set');
  await page.locator('#grid-bpm').fill('102');
  await page.locator('#grid-anchor').fill('1');
  await page.locator('#grid-dialog button[value=apply]').click();
  await beat(102);
  await choose('B.wav');
  await beat(120);
  await click('grid-half');
  await beat(60);
  await click('grid-set');
  await page.locator('#grid-auto').click();
  const grid = await page.evaluate(key => {
    dispatchEvent(new Event('beforeunload'));
    return JSON.parse(localStorage[key]).grid;
  }, draftKey);
  assert.deepEqual(grid, {bpm:102,anchor:1,audioName:'A.wav',duration:12});
  await choose('A.wav');
  await beat(102);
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
  // Watching, the switch is in the "更多" menu.
  await page.locator('#more-button').click();
  await page.locator('#mode-edit').click();
  await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
  assert.equal(await page.locator('#video-frame iframe').count(), 0);
  assert.deepEqual(urls.map(url => url.pathname), ['/iframe_api', '/embed/SynthCover1']);
});

for (const viewport of [desktop[0], phone.portrait]) {
  test('直接加载与失败回退 ' + viewport.width, () => review(browser, origin, viewport, chart));
  test('同一稿从本地音频改用视频保留完整谱与歌词 ' + viewport.width, t => switchSource(t, viewport));
}

async function switchSource(t, viewport) {
  const page = await editorPage(t, viewport);
  const lyrics = '[00:02.00]Synthetic line';
  await seed(page, chart);
  await page.evaluate(([key, text]) => {
    const draft = JSON.parse(localStorage[key]);
    Object.assign(draft, { lyricsText: text, lyricsOwned: true });
    localStorage[key] = JSON.stringify(draft);
  }, [draftKey, lyrics]);
  await page.goto(origin + '/editor/?draft=fixture');
  await player(page, 'Synth0Video');
  const saved = () => page.evaluate(key => {
    dispatchEvent(new Event('beforeunload'));
    return JSON.parse(localStorage[key]);
  }, draftKey);
  const original = await saved();
  assert.equal(original.lyricsText, lyrics);
  const location = page.url();
  await page.locator('#audio-file').setInputFiles({name:'synthetic.wav',mimeType:'audio/wav',buffer:silentWave()});
  await page.waitForFunction(() => document.querySelector('#source').textContent === '本地音频');
  const localPlaybackRequests = playerRequests(page);
  const before = await saved();
  assert.equal(before.id, original.id);
  assert.equal(before.lyricsText, lyrics);
  assert.ok(before.lyricsOwned);
  assert.equal(before.chart.videos.length, 2);
  assert.equal(before.chart.members.length, 2);
  assert.equal(before.chart.events.length, 3);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await page.locator('#video-frame iframe').count(), 0);
  await page.locator('#more-button').click();
  const sources = page.locator('#source-videos');
  assert.ok(await sources.isVisible());
  assert.deepEqual(localPlaybackRequests, []);
  await sources.getByRole('button', {name:/YouTube/}).first().click();
  await player(page, 'Synth0Video');
  const after = await saved();
  assert.equal(page.url(), location);
  assert.equal(after.id, before.id);
  assert.equal(await page.locator('#notice').isVisible(), false);
  assert.deepEqual(after.chart, before.chart);
  assert.equal(after.lyricsText, before.lyricsText);
  assert.equal(after.lyricsOwned, before.lyricsOwned);
  assert.equal(await page.locator('#source').textContent(), 'YouTube');
  await page.reload();
  await player(page, 'Synth0Video');
  const reopened = await saved();
  assert.deepEqual(reopened.chart, before.chart);
  assert.equal(reopened.lyricsText, lyrics);
}

for (const sync of [false, true]) test('title typing never overwrites a different song video; sync=' + sync, async t => {
  const page = await editorPage(t);
  const original = {link:{platform:'youtube',id:'SynthCover1'},start:7,offset:7,marked:true,custom:true,at:1};
  const key = 'cheerbook.editor.videos.v1';
  await seed(page, {...chart, song:{...chart.song,title:'Other',artist:'Group'}});
  await page.evaluate(([key,original]) => localStorage.setItem(key,JSON.stringify({'Group\nStar':original})), [key,original]);
  await page.goto(origin + '/editor/?draft=fixture');
  await player(page, 'Synth0Video');
  await page.locator('#mode-edit').evaluate(el => el.click());
  await page.locator('#song-summary').click();
  await page.locator('#song-title').fill('');
  await page.locator('#song-title').pressSequentially('Star 2');
  if (sync) await page.evaluate(() => dispatchEvent(new Event('beforeunload')));
  else await page.locator('#song-title').blur();
  await page.waitForFunction(key => !!JSON.parse(localStorage[key])['Group\nStar 2'], key);
  const history = await page.evaluate(key => JSON.parse(localStorage[key]), key);
  assert.deepEqual(history['Group\nStar'], original);
  assert.equal(history['Group\nStar 2'].link.id, 'Synth0Video');
  assert.equal(history['Group\nStar 2'].offset, 2);
  await page.reload();
  assert.equal(await (await player(page, 'Synth0Video')).getAttribute('data-start'), '2');
  for (const prefix of ['S','St','Sta']) assert.equal(history['Group\n' + prefix], undefined);
});

test('改歌名停顿时没打完的名字不写进视频记忆，离开歌名和艺人框才按最终名字写', async t => {
  const page = await editorPage(t);
  const original = {link:{platform:'youtube',id:'SynthCover1'},start:7,offset:7,marked:true,custom:true,at:1};
  const key = 'cheerbook.editor.videos.v1';
  await seed(page, {...chart, song:{...chart.song,title:'Other',artist:'Group'}});
  await page.evaluate(([key,original]) => localStorage.setItem(key,JSON.stringify({'Group\nStar':original})), [key,original]);
  await page.goto(origin + '/editor/?draft=fixture');
  await player(page, 'Synth0Video');
  await page.locator('#mode-edit').evaluate(el => el.click());
  await page.locator('#song-summary').click();
  const history = () => page.evaluate(key => JSON.parse(localStorage[key]), key);
  // A pause in typing: the delayed save has run once the draft itself carries the half-typed name.
  const paused = (field, text) => page.waitForFunction(([key,field,text]) => JSON.parse(localStorage[key]).chart.song[field] === text, [draftKey,field,text]);
  await page.locator('#song-title').fill('');
  await page.locator('#song-title').pressSequentially('Star');
  await paused('title', 'Star');
  assert.deepEqual((await history())['Group\nStar'], original);
  await page.locator('#song-title').pressSequentially(' 2');
  await paused('title', 'Star 2');
  // On to the artist: the name is still being given, so "Group / Star 2" is not written either.
  await page.locator('#song-title').press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'song-artist');
  await page.locator('#song-artist').fill('');
  await page.locator('#song-artist').pressSequentially('Unit');
  await paused('artist', 'Unit');
  assert.deepEqual(Object.keys(await history()).sort(), ['Group\nOther', 'Group\nStar']);
  await page.locator('#song-artist').blur();
  await page.waitForFunction(key => !!JSON.parse(localStorage[key])['Unit\nStar 2'], key);
  const settled = await history();
  assert.deepEqual(settled['Group\nStar'], original);
  assert.equal(settled['Unit\nStar 2'].link.id, 'Synth0Video');
  assert.deepEqual(Object.keys(settled).sort(), ['Group\nOther', 'Group\nStar', 'Unit\nStar 2']);
});

test('带两个视频的应援可以从播放条的来源标签换视频，只有一个时标签不可点', async t => {
  const page = await editorPage(t);
  const two = [{ platform: 'youtube', id: 'Synth0Video' }, { platform: 'youtube', id: 'SynthCover1', start: 1 }];
  await seed(page, { ...chart, videos: two });
  await page.goto(origin + '/editor/');
  const pick = page.locator('#source-pick'), frame = page.locator('#video-frame iframe');
  await pick.waitFor();
  assert.match(await pick.textContent(), /1\/2$/);
  // At the bar's right, just before the speed, on its line.
  const beside = await page.evaluate(() => {
    const pick = document.querySelector('#source-pick').getBoundingClientRect(), rate = document.querySelector('.transport .ed-field.rate').getBoundingClientRect();
    return { gap: rate.left - pick.right, line: pick.top < rate.bottom && pick.bottom > rate.top };
  });
  assert.ok(beside.line && beside.gap >= 0 && beside.gap <= 16, 'the picker sits just before the speed: ' + JSON.stringify(beside));
  assert.equal(await page.locator('#source').isVisible(), false);
  assert.match(await frame.getAttribute('src'), /Synth0Video/);
  await pick.click();
  const items = page.locator('#source-menu [role="menuitemradio"]');
  assert.deepEqual(await items.evaluateAll(list => list.map(item => item.getAttribute('aria-checked'))), ['true', 'false']);
  assert.deepEqual(await items.allTextContents(), ['YouTube 1', 'YouTube 2']);
  await items.nth(1).click();
  await page.waitForFunction(() => /2\/2$/.test(document.querySelector('#source-pick').textContent));
  assert.match(await frame.getAttribute('src'), /SynthCover1/);
  // The type the maker gave each video is what tells them apart; numbers only stand in where it is missing.
  await seed(page, { ...chart, videos: [{ ...two[0], kind: 'mv' }, { ...two[1], kind: 'live' }] });
  await page.goto(origin + '/editor/');
  await pick.waitFor();
  assert.equal(await pick.textContent(), 'YouTube · MV');
  await pick.click();
  assert.deepEqual(await items.allTextContents(), ['YouTube · MV', 'YouTube · 现场']);
  const lefts = await items.evaluateAll(list => list.map(item => {
    const range = document.createRange();
    range.selectNodeContents(item);
    return Math.round(range.getBoundingClientRect().left);
  }));
  assert.equal(lefts[0], lefts[1], 'names of different lengths start at the same place: ' + lefts);
  await items.nth(1).click();
  await page.waitForFunction(() => document.querySelector('#source-pick').textContent === 'YouTube · 现场');
  assert.match(await frame.getAttribute('src'), /SynthCover1/);
  await seed(page, { ...chart, videos: two.slice(0, 1) });
  await page.goto(origin + '/editor/');
  await page.locator('#source').waitFor();
  assert.equal(await pick.isVisible(), false);
  // The dock's label already says which video plays: the menus do not say it again (a phone's do).
  await player(page, 'Synth0Video');
  await page.locator('#video-more-button').click();
  await page.locator('#video-more:popover-open').waitFor();
  const source = page.locator('#video-more .video-source');
  assert.deepEqual([await source.count(), await source.isVisible()], [1, false]);
});

for (const viewport of [...desktop.slice(0, 3), short[1]]) {
  test(`观看时播放条上的视频菜单留在按钮这一侧、不盖播放器，提示条关着也一样 ${viewport.width}x${viewport.height}`, async t => {
    const page = await editorPage(t, viewport);
    const kinds = ['mv', 'live', 'performance', 'other'];
    const videos = ['Synth0Video', 'SynthCover1', 'SynthThree3', 'SynthFour04'].map((id, at) => ({ platform: 'youtube', id, kind: kinds[at], ...(at ? { start: at } : {}) }));
    const opened = async (count, band) => {
      // Leave the editor first: on its way out it saves the draft it holds, over a seed written while it is open.
      await page.goto(origin + '/privacy/');
      await seed(page, { ...chart, videos: videos.slice(0, count) });
      await page.evaluate(band => localStorage.setItem('cheerbook.editor.cues.v1', JSON.stringify({ band, below: true })), band);
      await page.goto(origin + '/editor/');
      await page.locator('#source-pick').waitFor();
      await page.locator('#mode-watch').click();
      await page.waitForFunction(band => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelector('#editor').dataset.band === band, band ? 'on' : 'off');
      await page.locator('#source-pick').click();
      await page.locator('#source-menu:popover-open').waitFor();
      return page.evaluate(() => {
        const box = node => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
        const menu = document.querySelector('#source-menu'), items = [...menu.querySelectorAll('button')];
        // The menu's layout box: its opening motion scales what getBoundingClientRect reports.
        const placed = { left: menu.offsetLeft, top: menu.offsetTop, right: menu.offsetLeft + menu.offsetWidth, bottom: menu.offsetTop + menu.offsetHeight };
        return { menu: placed, pick: box(document.querySelector('#source-pick')), frame: box(document.querySelector('#video-frame')), height: innerHeight, width: innerWidth,
          scrolls: menu.scrollHeight > menu.clientHeight + 1, rows: new Set(items.map(item => Math.round(item.getBoundingClientRect().top))).size,
          checked: items.map(item => item.getAttribute('aria-checked')),
          // The one playing: a check at the row's end (its place kept on the others), no dot before the name.
          check: getComputedStyle(items[0], '::after').visibility === 'visible' && items.slice(1).every(item => getComputedStyle(item, '::after').visibility === 'hidden') && getComputedStyle(items[0], '::before').content === 'none' };
      });
    };
    const clear = ({ menu, frame }) => !(menu.left < frame.right && menu.right > frame.left && menu.top < frame.bottom && menu.bottom > frame.top);
    for (const count of [2, 4]) {
      const at = await opened(count, false), told = JSON.stringify(at);
      assert.ok(clear(at), 'never over the player: ' + told);
      // Its button is below the player at the bar's right: the menu rises beside the player, or stays below it where it lies under it.
      assert.ok(at.pick.top >= at.frame.bottom && (at.menu.left >= at.frame.right || at.menu.top >= at.frame.bottom), 'below the player or beside it, where its button is: ' + told);
      assert.ok(at.menu.bottom <= at.height && at.menu.right <= at.width && !at.scrolls, 'whole and inside the window: ' + told);
      assert.ok(Math.abs(at.menu.right - at.pick.right) <= 1, 'its right edge with the button\'s: ' + told);
      assert.deepEqual([at.checked.length, at.checked.indexOf('true'), at.checked.filter(value => value === 'true').length, at.check], [count, 0, 1, true]);
    }
    if (!desktop.includes(viewport)) return;
    // With the band the names stand in a column, as before: against the button from above, or down over it
    // where the player comes too close for all of the column.
    const band = await opened(2, true), told = JSON.stringify(band);
    assert.ok(clear(band) && (band.menu.left >= band.frame.right || band.menu.top >= band.frame.bottom) && !band.scrolls, told);
    assert.ok(band.rows === 2 && band.menu.top < band.pick.top && band.menu.bottom >= band.pick.top - 7, 'a column by its button: ' + told);
    assert.ok(Math.abs(band.menu.right - band.pick.right) <= 1, told);
  });
}

test('同一平台有没标明类型的视频时，分享对话框在列表下提示一句；标明后消失，不拦分享', async t => {
  const page = await editorPage(t);
  await page.route(origin + '/api/submissions/config', route => route.fulfill({ json: { siteKey: 'fixture' } }));
  const two = [{ platform: 'youtube', id: 'Synth0Video' }, { platform: 'youtube', id: 'SynthCover1', start: 1 }];
  const hint = page.locator('#share-videos-kind'), kinds = page.locator('#share-videos-list select');
  const open = async videos => {
    // Leave the editor first: on its way out it saves the draft it holds, over a seed written while it is open.
    await page.goto(origin + '/privacy/');
    await seed(page, { ...chart, videos });
    await page.evaluate(() => sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit'));
    await page.goto(origin + '/editor/');
    await page.locator('#open-share').click();
    await page.locator('#share-dialog[open]').waitFor();
  };
  await open(two);
  await hint.waitFor();
  const said = await hint.textContent();
  assert.match(said, /类型/);
  await page.waitForFunction(() => !document.querySelector('#share-submit').disabled);
  assert.equal(await page.locator('#share-submit').isEnabled(), true, 'a hint, not a check');
  assert.equal(await page.locator('#share-download').isEnabled(), true);
  // One still without a type beside another on the same site keeps the hint; both typed, it goes; undone, it is back.
  await kinds.nth(0).selectOption('mv');
  assert.equal(await hint.isVisible(), true);
  await kinds.nth(1).selectOption('live');
  await hint.waitFor({ state: 'hidden' });
  await kinds.nth(1).selectOption('');
  await hint.waitFor();
  await page.evaluate(() => CBLocale.choose('en'));
  await page.waitForFunction(before => { const text = document.querySelector('#share-videos-kind').textContent; return text && text !== before; }, said);
  assert.match(await hint.textContent(), /type/);
  // Told apart by the site alone, or the only video: nothing to say.
  await page.evaluate(() => CBLocale.choose('zh-Hans'));
  await open([two[0], { platform: 'bilibili', id: 'BV1Fa4y1z7Qx' }]);
  await page.locator('#share-videos-list li').first().waitFor();
  assert.equal(await hint.isVisible(), false);
  await open(two.slice(0, 1));
  await page.locator('#share-videos-list li').first().waitFor();
  assert.equal(await hint.isVisible(), false);
});

for (const viewport of Object.values(phone)) {
  test('手机观看时“⋯”最先列出文件带的全部视频并标出正在放的，点另一个就换 ' + viewport.width, async t => {
    const page = await editorPage(t, viewport);
    await page.goto(origin + shortLink(SONG_A));
    // Opened at once, while the player is still settling (its timing controls are out until it has, and
    // the videos are with them): nothing arrives in the open sheet to move the rows under the finger.
    await page.waitForFunction(() => document.querySelector('#editor')?.dataset.mode === 'watch' && !document.getElementById('copy-link').hidden);
    await page.locator('#more-button').click();
    const sheet = page.locator('#more-menu[data-sheet]:popover-open');
    await sheet.waitFor();
    const copy = () => page.locator('#copy-link').evaluate(node => Math.round(node.getBoundingClientRect().top + document.querySelector('#more-menu').scrollTop));
    await page.waitForFunction(() => !document.getAnimations().some(animation => animation.effect?.target?.id === 'more-menu'));
    const settling = [await page.evaluate(() => document.querySelector('#editor').dataset.timing), await copy()];
    await player(page, 'Synth0Video');
    await page.waitForFunction(() => document.querySelector('#editor').dataset.timing === 'collapsed');
    assert.deepEqual(['open', await copy()], settling, 'opened while settling, and the rows kept their place');
    assert.equal(await page.locator('#source-pick').isVisible(), false, 'the dock has no room for the picker here');
    // Closed and opened again, the videos lead the sheet.
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    await page.locator('#more-button').click();
    const rows = page.locator('#video-alternatives button');
    // The one playing carries the check at the row's end.
    const listed = () => rows.evaluateAll(list => list.map(row => [row.textContent, row.getAttribute('aria-current'),
      getComputedStyle(row, '::after').visibility === 'visible']));
    await sheet.locator('#video-alternatives').waitFor();
    assert.deepEqual(await listed(), [['YouTube · MV', 'true', true], ['Bilibili P2 · 现场', null, false]]);
    assert.equal(await page.locator('#video-alternatives').getAttribute('aria-label'), '视频');
    // (The menu takes the focus on its `toggle` event, a moment after it is open.)
    await page.waitForFunction(() => document.activeElement?.closest('#more-menu'));
    const placed = await sheet.evaluate(menu => {
      const first = [...menu.querySelectorAll('button, a')].find(item => item.checkVisibility());
      const other = menu.querySelectorAll('#video-alternatives button')[1].getBoundingClientRect();
      return { first: first.textContent, focus: document.activeElement.textContent, scrolled: menu.scrollTop, room: Math.round(menu.getBoundingClientRect().bottom - other.bottom) };
    });
    assert.equal(placed.first, 'YouTube · MV', 'which video comes before the materials');
    assert.equal(placed.focus, 'YouTube · MV');
    assert.equal(placed.scrolled, 0);
    assert.ok(placed.room >= 0, 'the video to change to is on the first screen of the sheet: ' + placed.room);
    await rows.nth(1).click();
    await page.locator('iframe[src*="player.bilibili.com"]').waitFor();
    assert.equal(await page.locator('#more-menu').evaluate(menu => menu.matches(':popover-open')), false);
    await videoMenu(page);
    assert.deepEqual(await listed(), [['YouTube · MV', null, false], ['Bilibili P2 · 现场', 'true', true]]);
    // With one video there is nothing to switch to: the group's row says which video plays, before the note,
    // and it is not a button.
    await page.keyboard.press('Escape');
    await page.goto(origin + shortLink(SONG_B));
    await player(page, 'SynthCover1');
    await videoMenu(page);
    // On its side the phone has the video's own menu beside the player: it opens on the button's side of it
    // and stays open (a menu over the player closes itself, with its closing motion).
    await page.waitForFunction(() => !document.getAnimations().some(animation => animation.effect?.target?.classList?.contains('menu')));
    const group = page.locator('#video-alternatives');
    assert.deepEqual(await group.evaluate(node => {
      const menu = node.closest('.menu'), m = menu.getBoundingClientRect(), f = document.querySelector('#video-frame').getBoundingClientRect();
      return { open: menu.matches(':popover-open'), over: m.left < f.right && m.right > f.left && m.top < f.bottom && m.bottom > f.top };
    }), { open: true, over: false }, 'the menu with the videos stays open, off the player');
    assert.deepEqual(await group.evaluate(node => [...node.children].filter(child => child.checkVisibility()).map(child => [child.tagName, child.textContent])),
      [['P', 'YouTube · MV']]);
  });
}
