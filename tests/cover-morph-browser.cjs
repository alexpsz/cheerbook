'use strict'; // 用合成歌曲和模拟播放器离线检查首页封面转场。在 Chromium 开启往返缓存，覆盖脚本迟到和转场取消时的返回操作。
const {
  scriptErrors,
  assert,
  expectAll,
  build,
  serve,
  openSite,
  withSite,
  youtube,
  silentWave,
  SONG_A,
  SONG_B,
  FAKE_API,
  fakeApi,
  siteContext,
  withoutEngineErrors,
  desktop,
  reducedMotion,
  engine,
  steps,
  visit,
  readFrom,
  focusOn,
  pressKey,
} = require('./browser-page.cjs');
/** On the home page: the transition names on its covers as it is left, and whether Back brought it from the cache. */ async function watch(
  page
) {
  await page.addInitScript(() => {
    if (location.pathname === '/') {
      addEventListener('pageswap', event => {
        const named = [...document.querySelectorAll('a.cover')].filter(
          cover => getComputedStyle(cover).viewTransitionName === 'cb-cover'
        );
        sessionStorage.setItem(
          'test.swap',
          JSON.stringify({
            transition: !!event.viewTransition,
            named: named.map(cover => decodeURIComponent(new URL(cover.href).searchParams.get('cheer'))),
          })
        );
      });
      addEventListener('pageshow', event => {
        sessionStorage.setItem('test.show', JSON.stringify({ persisted: event.persisted }));
      });
    }
    if (location.pathname !== '/editor/') return;
    window.__reveal = null;
    addEventListener('pagereveal', event => {
      const cover = document.getElementById('video-cover');
      const record = (window.__reveal = {
        transition: !!event.viewTransition,
        cover: !!cover,
        named: cover ? getComputedStyle(cover).viewTransitionName : null,
        paired: null,
      });
      event.viewTransition?.ready.then(
        () => {
          record.paired = true;
        },
        () => {
          record.paired = false;
        }
      ); // Pairing resolves ready. Skipping rejects.
    });
  });
}
/** The cheer a cover link opens, as the library path (the link carries it encoded). */
const cheerOf = href => decodeURIComponent(new URL(href, 'http://x').searchParams.get('cheer'));
/** Focuses the visible cover of `song`'s card and presses Enter. */ async function openByEnter(page, song) {
  const links = page.locator('a.cover[data-video]:visible'),
    hrefs = await links.evaluateAll(all => all.map(link => link.getAttribute('href')));
  const index = hrefs.findIndex(href => cheerOf(href) === song.path);
  assert.ok(index >= 0, `a card with a video for ${song.path}`);
  await steps(page, [focusOn, links.nth(index)], [pressKey, 'Enter']);
}
async function openCover(page, song) {
  await steps(page, [openByEnter, song], [opened, song]);
}
/** The editor has opened `song`, by its path in the address, and shows it. */ async function opened(page, song) {
  await page.waitForURL(url => url.pathname === '/editor/' && cheerOf(url.href) === song.path);
  await page.waitForFunction(
    title => document.getElementById('song-summary-text')?.textContent.includes(title),
    song.title,
    { timeout: 10000 }
  );
}
const namesLeft = page =>
  page.evaluate(
    () =>
      [...document.querySelectorAll('a.cover')].filter(cover => getComputedStyle(cover).viewTransitionName !== 'none')
        .length
  );
async function main(browser, site) {
  const errors = [],
    results = [],
    newPage = async (options = {}, video = true) => {
      const context = await siteContext(browser, site, { viewport: desktop[0], ...options }, video),
        page = await context.newPage();
      scriptErrors(page, errors);
      await watch(page);
      return { context, page };
    };
  {
    // 1. Enter must carry the home card through to the editor's first frame.
    const { context, page } = await newPage(),
      startLength = await steps(page, [visit, site + '/'], [readFrom, () => history.length]);
    await openCover(page, SONG_A);
    await page.waitForFunction(() => window.__reveal && window.__reveal.paired !== null, null, { timeout: 5000 });
    const swap = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test.swap'))),
      reveal = await page.evaluate(() => window.__reveal);
    assert.deepEqual(
      swap,
      { transition: true, named: [SONG_A.path] },
      'the home page named exactly the clicked card as it left'
    );
    assert.deepEqual(
      reveal,
      { transition: true, cover: true, named: 'cb-cover', paired: true },
      'the first frame has the same name and pairs'
    );
    await page.waitForFunction(
      () => !document.documentElement.hasAttribute('data-cover-morph') && !document.getElementById('video-cover'),
      null,
      { timeout: 5000 }
    );
    results.push('1 首页 pageswap 命名被点卡片，与编辑器首帧配对；cheer 路径正确');

    await page.evaluate(() => sessionStorage.removeItem('test.show')); // 2. After a cached Back, the next card gets its own transition.
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForURL(site + '/', { waitUntil: 'commit' });
    await page.waitForFunction(() => sessionStorage.getItem('test.show') !== null);
    const show = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test.show')));
    // Playwright WebKit cannot restore this page from the back/forward cache. Expect a reload there.
    if (engine !== 'webkit')
      assert.equal(show.persisted, true, 'Back restored the home page from the back/forward cache');
    assert.equal(await namesLeft(page), 0, 'no transition name left on the home page after Back');
    await openCover(page, SONG_B);
    await page.waitForFunction(() => window.__reveal && window.__reveal.paired !== null, null, { timeout: 5000 });
    const again = await page.evaluate(() => ({
      swap: JSON.parse(sessionStorage.getItem('test.swap')),
      reveal: window.__reveal,
      length: history.length,
      note: sessionStorage.getItem('cheerbook.cover.v1'),
    }));
    expectAll
      .deepEqual(again.swap, { transition: true, named: [SONG_B.path] }, 'only the second card was named')
      .equal(again.reveal.paired, true);
    assert.equal(again.length, startLength + 1, 'Back then a new link replaces the forward entry: home and one editor');
    assert.equal(again.note, null, 'the note is used once');
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForURL(site + '/', { waitUntil: 'commit' });
    assert.equal(await namesLeft(page), 0);
    results.push(
      `2 后退${show.persisted ? '由往返缓存恢复（persisted: true）' : '重新加载（persisted: false，Playwright 的 WebKit 不保留往返缓存）'}，无残留名；改点另一张打开的是它，历史只多一条`
    );
    await context.close();
  }
  {
    // 3. Retry must keep focus on the same cover after failure and stay unavailable while connecting.
    let calls = 0,
      held = null;
    const { context, page } = await newPage({}, route => {
      calls += 1;
      if (calls === 1) return route.abort();
      held = route; // the second request stays out until released below
      return undefined;
    });
    await steps(page, [visit, site + '/'], [openCover, SONG_A]);
    const retry = page.locator('#video-cover .video-cover-problem button');
    await retry.waitFor({ timeout: 8000 });
    await steps(
      page,
      [focusOn, retry],
      [
        readFrom,
        () => {
          window.__coverNode = document.getElementById('video-cover');
        },
      ],
      [pressKey, 'Enter']
    );
    for (let i = 0; !held && i < 50; i++) await page.waitForTimeout(100);
    const during = await page.evaluate(() => ({
      same: document.activeElement === window.__coverNode,
      connected: window.__coverNode.isConnected,
      label: window.__coverNode.getAttribute('aria-label'),
    }));
    assert.deepEqual(
      during,
      { same: true, connected: true, label: '正在连接 YouTube…' },
      'focus stays on the same cover node while the video loads again'
    );
    assert.ok(held, 'the retry asked for the player script again');
    await page.waitForSelector('#video-cover .video-cover-problem[data-kind="connecting"]', { timeout: 8000 });
    const connecting = await page.evaluate(() => {
      const box = document.querySelector('#video-cover .video-cover-problem');
      return {
        text: box.querySelector('p').textContent,
        buttons: box.querySelectorAll('button').length,
        links: box.querySelectorAll('a').length,
        same: document.getElementById('video-cover') === window.__coverNode,
      };
    });
    assert.deepEqual(
      connecting,
      { text: '正在连接 YouTube…', buttons: 0, links: 1, same: true },
      'Show connecting without Retry during script load'
    );
    await held.fulfill({ contentType: 'text/javascript', body: FAKE_API }); // Hand focus to the player as it loads.
    await page.waitForFunction(() => !document.getElementById('video-cover'), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'IFRAME', 'focus handed to the player');
    results.push(
      '3 失败才给重试；Enter 重试焦点留在同一封面节点；连接中显示“正在连接 YouTube…”无重试；脚本到达后焦点交给播放器'
    );
    await context.close();
  }
  {
    // 4. Reduced motion skips the cover handoff and overlay, but Enter still opens the video.
    const { context, page } = await newPage({ reducedMotion: reducedMotion[1] });
    await page.goto(site + '/');
    await page.evaluate(() => {
      // Inspect the click after the home page's capture listener ran.
      window.__hold = event => {
        event.preventDefault();
        window.__left = {
          note: sessionStorage.getItem('cheerbook.cover.v1'),
          play: sessionStorage.getItem('cheerbook.play.v1'),
        };
      };
      addEventListener('click', window.__hold);
    });
    await openByEnter(page, SONG_A);
    const left = await page.evaluate(() => {
      removeEventListener('click', window.__hold);
      return window.__left;
    });
    expectAll
      .equal(left.note, null, 'no cover note under reduced motion')
      .equal(left.play, null, 'an ordinary cover needs no session record under reduced motion');
    const reveal = await steps(page, [openCover, SONG_A], [readFrom, () => window.__reveal]);
    expectAll.equal(reveal.transition, false).equal(reveal.cover, false);
    results.push('4 减少动态：无封面记录、无遮层、无过渡');
    await context.close();
  }
  {
    // Hold the first frame until the transition times out.
    const { context, page } = await newPage();
    await page.goto(site + '/');
    const before = errors.length;
    await context.route(
      url => url.origin === site && url.pathname === '/editor/app.js',
      async route => {
        await new Promise(resolve => setTimeout(resolve, 5000));
        await route.continue();
      }
    );
    await openByEnter(page, SONG_A);
    await page.waitForFunction(() => location.pathname === '/editor/' && window.__reveal, null, { timeout: 30000 });
    await opened(page, SONG_A);
    // Chrome gives up after about four seconds; this proves the path was taken, not passed by.
    if (engine !== 'webkit')
      assert.equal(
        (await page.evaluate(() => window.__reveal)).transition,
        false,
        'the browser gave the transition up first'
      );
    assert.deepEqual(errors.slice(before), [], 'a transition given up before the first frame is not reported');
    results.push('5 首帧被扣住到浏览器放弃过渡：不报未处理的拒绝');
    await context.close();
  }
  {
    // Click before the home script prepares the transition.
    const { context, page } = await newPage();
    await context.route(
      url => url.origin === site && url.pathname === '/browse.js',
      () => {}
    );
    const before = errors.length;
    await page.goto(site + '/', { waitUntil: 'commit' });
    await page.locator('a.cover[data-video]:visible').first().waitFor();
    await openCover(page, SONG_A);
    await page.waitForFunction(() => window.__reveal, null, { timeout: 10000 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 300)))); // Reject just after the reveal.
    assert.deepEqual(errors.slice(before), [], 'a transition the home page never prepared is not reported');
    results.push('6 首页脚本未到就点封面：不报未处理的拒绝');
    await context.close();
  }
  assert.deepEqual(withoutEngineErrors(errors, engine), [], 'no page errors'); // Exempt WebKit's layout warning only after cover navigation.
  for (const line of results) console.log(line);
  console.log(`封面变形真实浏览器验收通过（${engine}）。`);
}
module.exports = {
  build,
  serve,
  openSite,
  withSite,
  youtube,
  silentWave,
  openByEnter,
  SONG_A,
  SONG_B,
  FAKE_API,
  fakeApi,
};
if (require.main === module)
  withSite(main, { chromiumOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });
