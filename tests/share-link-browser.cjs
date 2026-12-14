'use strict'; // 检查短链接复制、公开版访问、索引重试和保存提示优先级。Chromium 读真实剪贴板，WebKit 记录 writeText 参数。
const {
  scriptErrors,
  assert,
  expectAll,
  engine,
  siteChecks,
  SONG_A,
  FAKE_API,
  sharing,
  phone: phones,
  withoutEngineErrors,
  phrase,
  clickAndWait,
  untilTitle,
  visitChart,
  reloadChart,
  siteContext,
  emptyApi,
  steps,
  attached,
  pressKey,
  refresh,
  waitFor,
  visit,
  editorReady,
  inputValue,
  untilURL,
  activate,
  visible,
  attrOf,
  focusOn,
  isVisible,
  inspectElement,
  afterPaint,
  innerText,
  textOf,
} = require('./browser-page.cjs');
const { openMenu, setMode, renameSong } = require('./watch-toolbar-browser.cjs'),
  { shareId } = require('../lib/library');
const message = (ns, key) => phrase('zh-Hans', ns, key);
const SHARE = `/s/${shareId(SONG_A.path.slice(1))}/`,
  SONG_PAGE = '/songs/合成组合/合成之歌/';
async function newContext(browser, origin, { phone = false, refuse = false, player } = {}) {
  const device = phone
    ? { viewport: phones.portrait, isMobile: engine === 'chromium', hasTouch: true }
    : { viewport: sharing.desktop };
  const context = await siteContext(browser, origin, { locale: sharing.locale, ...device }, player ?? true);
  await emptyApi(context, origin);
  if (refuse) {
    await context.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('refused')) },
      })
    );
  } else if (engine === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  } else {
    await context.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: text => {
            window.__copied = text;
            return Promise.resolve();
          },
        },
      })
    );
  }
  return context;
}
const copied = page =>
  page.evaluate(() => (typeof window.__copied === 'string' ? window.__copied : navigator.clipboard.readText()));
/** A page of `context`, and the errors it reports as they come. */ async function watchedPage(context) {
  const page = await context.newPage(),
    errors = scriptErrors(page);
  page.on('console', entry => {
    if (entry.type() === 'error') errors.push(entry.text());
  });
  return { page, errors };
}
async function songPage(browser, origin, phone) {
  const context = await newContext(browser, origin, { phone }),
    { page, errors } = await watchedPage(context);
  await page.goto(origin + encodeURI(SONG_PAGE));
  const button = page.locator('button.share-copy').first();
  assert.equal(await steps(page, [visible, button], [attrOf, button, 'data-share-link']), SHARE);
  assert.equal((await button.innerText()).trim(), message('pages', 'pages.action.copyLink'));
  const box = await button.boundingBox();
  assert.ok(box.height >= 44, `touch target ${box.height}px`);
  const place = () =>
    page.evaluate(() => {
      const copy = document.querySelector('button.share-copy');
      return {
        width: copy.getBoundingClientRect().width,
        next: copy.parentElement.querySelector('a[download]').getBoundingClientRect().left,
      };
    });
  const idle = await place();
  await steps(page, [focusOn, button], [pressKey, 'Enter']);
  await page.waitForFunction(
    text => document.querySelector('button.share-copy').innerText.trim() === text,
    message('pages', 'pages.action.copied')
  );
  expectAll
    .deepEqual(await place(), idle, 'Retain focus and keyboard activation during copy confirmation')
    .equal(await copied(page), origin + SHARE);
  assert.equal(
    await page.locator('[data-share-status]').first().textContent(),
    message('pages', 'pages.action.copied')
  );
  await page.waitForFunction(
    text => document.querySelector('button.share-copy').innerText.trim() === text,
    message('pages', 'pages.action.copyLink')
  );
  assert.equal(await page.locator('[data-share-status]').first().textContent(), '');
  assert.deepEqual(errors, []);
  await context.close();
}
async function refused(browser, origin) {
  const context = await newContext(browser, origin, { refuse: true }),
    page = await context.newPage();
  await steps(page, [visit, origin + encodeURI(SONG_PAGE)], page.locator('button.share-copy').first());
  const field = page.locator('.share-manual input');
  expectAll
    .equal(await steps(page, [visible, field], [inputValue, field]), origin + SHARE)
    .equal(await field.getAttribute('readonly'), '');
  assert.equal((await innerText(page, '.share-manual span')).trim(), message('pages', 'pages.action.copyFailed'));
  assert.equal(
    await field.evaluate(
      input =>
        input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length
    ),
    true
  );
  await context.close();
}
async function homeCard(browser, origin) {
  const context = await newContext(browser, origin),
    { page, errors } = await watchedPage(context);
  await page.goto(origin + '/');
  const tile = page.locator('li.tile', { has: page.locator(`button[data-share-link="${SHARE}"]`) });
  await steps(page, tile.locator('details.more > summary'), tile.locator('button.share-copy'));
  await page.waitForFunction(
    ([link, text]) => document.querySelector(`button[data-share-link="${link}"]`).innerText.trim() === text,
    [SHARE, message('pages', 'pages.action.copied')]
  );
  assert.equal(await copied(page), origin + SHARE);
  assert.equal(await tile.locator('details.more').evaluate(details => details.open), true);
  assert.deepEqual(errors, []);
  await context.close();
}
async function viewer(browser, origin, phone) {
  let letPlayerLoad; // Delay the player until copying succeeds to test competing status messages.
  const playerHeld = new Promise(done => {
    letPlayerLoad = done;
  });
  const context = await newContext(browser, origin, {
    phone,
    player: route => playerHeld.then(() => route.fulfill({ contentType: 'text/javascript', body: FAKE_API })),
  });
  const { page, errors } = await watchedPage(context);
  await steps(
    page,
    [visit, origin + SHARE],
    [untilURL, url => url.pathname === '/editor/' && url.searchParams.has('cheer')]
  );
  await page.waitForFunction(
    title =>
      document.querySelector('#song-summary .song-title')?.textContent === title &&
      document.getElementById('editor').dataset.mode === 'watch',
    SONG_A.title
  );
  const item = page.locator('#copy-link');
  const openMenu = async () => {
    await page.locator('#more-button').click();
    await visible(page, '#more-menu:popover-open');
  };
  await steps(page, [waitFor, () => !document.getElementById('copy-link').hidden], openMenu);
  assert.equal(await item.isVisible(), true, 'Offer the copy command in watch mode');
  assert.equal((await item.innerText()).trim(), message('editor', 'editor.menu.copyLink'));
  if (phone) {
    // Measured where it rests: in the middle of its slide up, the sheet's moving box reads 43.99994.
    await page.waitForFunction(() =>
      document
        .getElementById('more-menu')
        .getAnimations()
        .every(motion => motion.playState === 'finished')
    );
    assert.ok((await item.boundingBox()).height >= 44);
  }
  const said = message('editor', 'editor.status.share.linkCopied'),
    line = () => textOf(page, '#status');
  assert.equal(
    await steps(page, item, [waitFor, text => document.getElementById('status').textContent === text, said], copied),
    origin + SHARE
  );
  if (phone) assert.equal(await textOf(page, '#phone-toast:not([hidden])'), said);
  letPlayerLoad(); // A background player update must not immediately replace the copy confirmation.
  await steps(page, [attached, '#video-frame iframe[data-video]'], [attached, '#video-status.visually-hidden']); // Hide status on the load report.
  assert.equal(await line(), said, 'a report from the player does not cover "已复制"');
  await page.waitForFunction(text => document.getElementById('status').textContent !== text, said, { timeout: 6000 });
  assert.equal(await line(), '', 'after "已复制" the status line is empty: the video needs nothing from the watcher');
  await page.waitForFunction(() => !document.getElementById('more-menu').matches(':popover-open')); // (The menu closes with a short animation.)
  assert.equal(
    await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('cheerbook.editor.draft.v2.'))),
    false
  );
  await steps(page, refresh, [waitFor, () => !document.getElementById('copy-link').hidden]);
  if (!phone) {
    await setMode(page, 'edit'); // An edit: the link would not show what is on screen, so it goes; undoing the edit brings it back.
    assert.equal(await steps(page, openMenu, [isVisible, item]), true, 'offered while editing too');
    await steps(
      page,
      [pressKey, 'Escape'],
      [renameSong, '合成之歌（改）'],
      [waitFor, () => document.getElementById('copy-link').hidden]
    );
    assert.equal(await steps(page, openMenu, [isVisible, item]), false);
    await steps(page, [pressKey, 'Escape'], '#undo', [untilTitle, SONG_A.title]);
    assert.equal(
      await item.evaluate(node => node.hidden),
      false,
      'Undo restores the published chart and redo departs from it'
    );
    assert.equal(
      await steps(page, '#redo', [untilTitle, '合成之歌（改）'], [inspectElement, item, node => node.hidden]),
      true
    );
    await page.waitForFunction(() =>
      Object.keys(localStorage).some(
        k =>
          k.startsWith('cheerbook.editor.draft.v2.') &&
          JSON.parse(localStorage[k]).chart.song.title === '合成之歌（改）'
      )
    );
    const indexed = page.waitForResponse(reply => new URL(reply.url()).pathname === '/index.json');
    await reloadChart(page, '合成之歌（改）');
    await (await indexed).finished();
    assert.equal(
      await steps(page, afterPaint, [inspectElement, item, node => node.hidden]),
      true,
      'Keep edited charts unlinked across reloads'
    );
    page.on('dialog', dialog => dialog.accept()); // Restore the original values by typing after reopening the published version.
    await page.goto(origin + SHARE);
    await page.waitForFunction(
      title =>
        document.querySelector('#song-summary .song-title')?.textContent === title &&
        !document.getElementById('copy-link').hidden,
      SONG_A.title
    );
    await setMode(page, 'edit');
    for (const title of ['合成之歌（再改）', SONG_A.title]) {
      await renameSong(page, title);
      await page.waitForFunction(
        ([shown, hidden]) =>
          document.querySelector('#song-summary .song-title')?.textContent === shown &&
          document.getElementById('copy-link').hidden === hidden,
        [title, title !== SONG_A.title]
      );
    }
    // A chart that is not from the library has none: the link is there until the new chart replaces this one.
    await steps(page, [activate, '#new-chart'], [waitFor, () => document.getElementById('copy-link').hidden]);
  }
  assert.deepEqual(withoutEngineErrors(errors, engine), [], 'Only known layout notifications may be ignored');
  await context.close();
}
/** A warning caused by the latest click must immediately replace an earlier success message. */ async function savedThenWarned(
  browser,
  origin
) {
  const context = await newContext(browser, origin),
    { page, errors } = await watchedPage(context);
  page.setDefaultTimeout(8000);
  await steps(
    page,
    [visit, origin + '/editor/?cheer=' + encodeURIComponent(SONG_A.path)],
    [attached, '#video-frame iframe[data-video]']
  );
  await steps(page, [waitFor, () => document.getElementById('status').textContent === ''], [setMode, 'edit']);
  const save = async () => {
    await page.locator('#more-button').click();
    await Promise.all([page.waitForEvent('download'), page.locator('#save-local').click()]);
  };
  const status = () => textOf(page, '#status');
  await save();
  assert.equal(
    await status(),
    message('editor', 'editor.status.file.saved'),
    'Save confirmation must survive a video with its start set'
  );
  await renameSong(page, '');
  assert.equal(
    await status(),
    message('editor', 'editor.status.file.saved'),
    'the confirmation still shows (this checks a warning arriving under it)'
  );
  await save();
  const warning = message('editor', 'editor.status.file.savedWithIssues').split('{issues}')[0];
  assert.ok(
    (await status()).startsWith(warning),
    'the warning about the file just saved shows at once: ' + (await status())
  );
  assert.deepEqual(withoutEngineErrors(errors, engine), []);
  await context.close();
}
/** The viewer when the browser refuses the clipboard: the link stays on screen in a dialog's field, selected. */
async function viewerRefused(browser, origin, phone) {
  const context = await newContext(browser, origin, { phone, refuse: true }),
    page = await context.newPage();
  await steps(
    page,
    [visit, origin + SHARE],
    [waitFor, () => document.getElementById('copy-link') && !document.getElementById('copy-link').hidden]
  );
  await steps(page, [clickAndWait, '#more-button', '#more-menu:popover-open'], '#copy-link');
  const field = page.locator('#link-dialog[open] #link-field');
  expectAll
    .equal(await steps(page, [visible, field], [inputValue, field]), origin + SHARE)
    .equal(await field.getAttribute('readonly'), '');
  assert.equal((await innerText(page, '#link-dialog label > span')).trim(), message('editor', 'editor.link.manual'));
  assert.equal(
    await field.evaluate(
      input =>
        input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length
    ),
    true
  );
  assert.equal(await field.isVisible(), true, 'Keep the dialog open until explicitly dismissed');
  const box = await field.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, 'the field fits the screen');
  await steps(page, '#link-dialog button[data-close]', [waitFor, () => !document.getElementById('link-dialog').open]);
  await context.close();
}
/** The index could not be read the first time: it is read again a little later, and the link is offered then. */
async function indexRetry(browser, origin) {
  const context = await newContext(browser, origin),
    page = await context.newPage();
  let asked = 0;
  await page.route('**/index.json', route => (++asked === 1 ? route.abort() : route.fallback()));
  const refused = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === '/index.json');
  await visitChart(page, origin + SHARE, SONG_A.title);
  await refused;
  expectAll.equal(asked, 1).equal(await page.locator('#copy-link').evaluate(node => node.hidden), true);
  await page.waitForFunction(() => !document.getElementById('copy-link').hidden);
  assert.equal(asked, 2, 'Retry automatically in watch mode after the delay');
  await context.close();
}
async function publishedDespiteLocalCopies(browser, origin) {
  const context = await newContext(browser, origin);
  try {
    const page = await context.newPage();
    await page.goto(origin + '/privacy/');
    const sourcePath = SONG_A.path.slice(1),
      saved = await page.evaluate(
        ({ path, chart }) =>
          [1, 2].map(i => {
            const id = 'private-' + i;
            const text = JSON.stringify({
              version: 2,
              id,
              updatedAt: i,
              sourcePath: path,
              chart: { ...chart, song: { ...chart.song, title: 'Private ' + i } },
            });
            localStorage.setItem('cheerbook.editor.draft.v2.' + id, text);
            return text;
          }),
        { path: sourcePath, chart: require('./drafts-browser.cjs').chart('Source') }
      );
    assert.equal(await steps(page, [visit, origin + SHARE], editorReady, [inputValue, '#song-title']), SONG_A.title);
    assert.equal(new URL(page.url()).searchParams.has('from'), false);
    assert.deepEqual(
      await page.evaluate(() => [1, 2].map(i => localStorage.getItem('cheerbook.editor.draft.v2.private-' + i))),
      saved
    );
    await steps(page, openMenu, '#draft-toggle', [
      waitFor,
      () => document.querySelector('#song-title')?.value === 'Private 2',
    ]);
    assert.equal(
      new URL(page.url()).searchParams.get('draft'),
      'private-2',
      'Return to the private draft from the shared link'
    );
  } finally {
    await context.close();
  }
}
siteChecks(
  [publishedDespiteLocalCopies],
  [songPage, 'song page copies the short link: ok', [false, true]],
  [refused, 'refused clipboard shows the link to copy by hand: ok'],
  [homeCard, 'home card copies the short link: ok'],
  [viewer, 'short link opens the viewer; menu item follows the chart: ok', [false, true]],
  [viewerRefused, 'viewer with a refused clipboard shows the link to copy by hand: ok', [false, true]],
  [indexRetry, 'a failed read of the index is tried again: ok'],
  [savedThenWarned, 'a warning about a file just saved is not held behind "已保存": ok']
);
