// “复制链接”与短链接（/s/<id>/）的真实浏览器验收（不进入 npm test）。合成数据自建网站，本机服务器按 _headers 加 CSP，
// 不向任何外部地址发请求。依次核对：
// 1. 作品页的“复制链接”复制的是本站地址加 /s/<id>/，按钮短暂显示“已复制”后恢复；手机宽度下触控高度不小于 44px；
// 2. 浏览器拒绝写剪贴板时，链接出现在只读框里并被选中；
// 3. 首页卡片“…”里的“复制链接”同样可用；
// 4. 打开 /s/<id>/ 直接进入观看页，打开的是那份应援，处于观看模式；
// 5. 观看页“更多”里的“复制链接”：社区库的应援才有；改动后消失，撤销或改回原样后回来；刷新后仍在；新建后消失；
// 6. 观看页里浏览器拒绝写剪贴板时，链接出现在对话框的只读框里并被选中（电脑与手机宽度）；
// 7. 第一次读 index.json 失败时，稍后会再读一次，“复制链接”随后出现；
// 8. 刚“保存到本机”、“已保存”还显示着时再存一份有问题的文件，问题提示立刻显示，不排在“已保存”后面。
// 用法：PLAYWRIGHT_PATH=/path/to/playwright-core [BROWSER=chromium|webkit] node tests/share-link-browser.cjs
// chromium 给剪贴板权限后读真实剪贴板；webkit 没有这项权限，用替身记录 writeText 收到的文字。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, SONG_A, youtube, FAKE_API } = require('./cover-morph-browser.cjs');
const { withoutEngineErrors } = require('./browser-matrix.cjs');
const { openMenu } = require('./watch-toolbar-browser.cjs');
const { shareId } = require('../lib/library');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.BROWSER || 'chromium';
const message = (ns, key) => require('../i18n/zh-Hans/' + ns + '.json').messages[key];

const SHARE = `/s/${shareId(SONG_A.path.slice(1))}/`;
const SONG_PAGE = '/songs/合成组合/合成之歌/';

async function newContext(browser, origin, { phone = false, refuse = false, player } = {}) {
  const context = await browser.newContext({ locale: 'zh-CN', ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: engine === 'chromium', hasTouch: true } : { viewport: { width: 1280, height: 800 } }) });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    return route.continue();
  });
  await youtube(context, player);
  if (refuse) {
    await context.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('refused')) } }));
  } else if (engine === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  } else {
    await context.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: text => { window.__copied = text; return Promise.resolve(); } } }));
  }
  return context;
}
const copied = page => page.evaluate(() => (typeof window.__copied === 'string' ? window.__copied : navigator.clipboard.readText()));
function watch(page, errors) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
}

async function songPage(browser, origin, phone) {
  const context = await newContext(browser, origin, { phone });
  const page = await context.newPage();
  const errors = [];
  watch(page, errors);
  await page.goto(origin + encodeURI(SONG_PAGE));
  const button = page.locator('button.share-copy').first();
  await button.waitFor();
  assert.equal(await button.getAttribute('data-share-link'), SHARE);
  assert.equal((await button.innerText()).trim(), message('pages', 'pages.action.copyLink'));
  const box = await button.boundingBox();
  assert.ok(box.height >= 44, `touch target ${box.height}px`);
  // Reachable and run from the keyboard, as a real button.
  // While it says "已复制" the button keeps its width, so the links after it stay where they are.
  const place = () => page.evaluate(() => {
    const copy = document.querySelector('button.share-copy');
    return { width: copy.getBoundingClientRect().width, next: copy.parentElement.querySelector('a[download]').getBoundingClientRect().left };
  });
  const idle = await place();
  await button.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(text => document.querySelector('button.share-copy').innerText.trim() === text, message('pages', 'pages.action.copied'));
  assert.deepEqual(await place(), idle);
  assert.equal(await copied(page), origin + SHARE);
  assert.equal(await page.locator('[data-share-status]').first().textContent(), message('pages', 'pages.action.copied'));
  await page.waitForFunction(text => document.querySelector('button.share-copy').innerText.trim() === text, message('pages', 'pages.action.copyLink'));
  assert.equal(await page.locator('[data-share-status]').first().textContent(), '');
  assert.deepEqual(errors, []);
  await context.close();
}

async function refused(browser, origin) {
  const context = await newContext(browser, origin, { refuse: true });
  const page = await context.newPage();
  await page.goto(origin + encodeURI(SONG_PAGE));
  await page.locator('button.share-copy').first().click();
  const field = page.locator('.share-manual input');
  await field.waitFor();
  assert.equal(await field.inputValue(), origin + SHARE);
  assert.equal(await field.getAttribute('readonly'), '');
  assert.equal((await page.locator('.share-manual span').innerText()).trim(), message('pages', 'pages.action.copyFailed'));
  assert.equal(await field.evaluate(input => input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length), true);
  await context.close();
}

async function homeCard(browser, origin) {
  const context = await newContext(browser, origin);
  const page = await context.newPage();
  const errors = [];
  watch(page, errors);
  await page.goto(origin + '/');
  const tile = page.locator('li.tile', { has: page.locator(`button[data-share-link="${SHARE}"]`) });
  await tile.locator('details.more > summary').click();
  const button = tile.locator('button.share-copy');
  await button.click();
  await page.waitForFunction(([link, text]) => document.querySelector(`button[data-share-link="${link}"]`).innerText.trim() === text, [SHARE, message('pages', 'pages.action.copied')]);
  assert.equal(await copied(page), origin + SHARE);
  assert.equal(await tile.locator('details.more').evaluate(details => details.open), true);
  assert.deepEqual(errors, []);
  await context.close();
}

async function viewer(browser, origin, phone) {
  // The player script is held back until the link has been copied: the player then reports that it has
  // loaded while "已复制" is showing.
  let letPlayerLoad;
  const playerHeld = new Promise(done => { letPlayerLoad = done; });
  const context = await newContext(browser, origin, { phone, player: route => playerHeld.then(() => route.fulfill({ contentType: 'text/javascript', body: FAKE_API })) });
  const page = await context.newPage();
  const errors = [];
  watch(page, errors);
  // The short link lands in the viewer, with that chart open, watching.
  await page.goto(origin + SHARE);
  await page.waitForURL(url => url.pathname === '/editor/' && url.searchParams.has('cheer'));
  await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title && document.getElementById('editor').dataset.mode === 'watch', SONG_A.title);
  const item = page.locator('#copy-link');
  const openMenu = async () => { await page.locator('#more-button').click(); await page.locator('#more-menu:popover-open').waitFor(); };
  await page.waitForFunction(() => !document.getElementById('copy-link').hidden);
  await openMenu();
  assert.equal(await item.isVisible(), true);
  assert.equal((await item.innerText()).trim(), message('editor', 'editor.menu.copyLink'));
  if (phone) {
    // Measured where it rests: in the middle of its slide up, the sheet's moving box reads 43.99994.
    await page.waitForFunction(() => document.getElementById('more-menu').getAnimations().every(motion => motion.playState === 'finished'));
    assert.ok((await item.boundingBox()).height >= 44);
  }
  const said = message('editor', 'editor.status.share.linkCopied');
  const line = () => page.locator('#status').textContent();
  await item.click();
  await page.waitForFunction(text => document.getElementById('status').textContent === text, said);
  assert.equal(await copied(page), origin + SHARE);
  if (phone) assert.equal(await page.locator('#phone-toast:not([hidden])').textContent(), said);
  // The player loads now, with its start already in place: "已复制" stays its few seconds, and nothing
  // about the video loading is said after it.
  letPlayerLoad();
  // Loaded: the video's own status line steps aside, in the same moment as the player reports it.
  await page.locator('#video-frame iframe[data-video]').waitFor({ state: 'attached' });
  await page.locator('#video-status.visually-hidden').waitFor({ state: 'attached' });
  assert.equal(await line(), said, 'a report from the player does not cover "已复制"');
  await page.waitForFunction(text => document.getElementById('status').textContent !== text, said, { timeout: 6000 });
  assert.equal(await line(), '', 'after "已复制" the status line is empty: the video needs nothing from the watcher');
  // (The menu closes with a short animation.)
  await page.waitForFunction(() => !document.getElementById('more-menu').matches(':popover-open'));
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('cheerbook.editor.draft.v2.'))), false);
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('copy-link').hidden);
  if (!phone) {
    // An edit: the link would not show what is on screen, so it goes; undoing the edit brings it back.
    await page.locator('#mode-edit').evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById('editor').dataset.mode === 'edit');
    await openMenu();
    assert.equal(await item.isVisible(), true, 'offered while editing too');
    await page.keyboard.press('Escape');
    await page.locator('#song-summary').click();
    await page.locator('#song-title').fill('合成之歌（改）');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('copy-link').hidden);
    await openMenu();
    assert.equal(await item.isVisible(), false);
    await page.keyboard.press('Escape');
    // Undone, the chart is the published one again; done again, it is not.
    await page.locator('#undo').click();
    await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, SONG_A.title);
    assert.equal(await item.evaluate(node => node.hidden), false);
    await page.locator('#redo').click();
    await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, '合成之歌（改）');
    assert.equal(await item.evaluate(node => node.hidden), true);
    // Edited, it stays without a link after a reload.
    await page.waitForFunction(() => Object.keys(localStorage).some(k => k.startsWith('cheerbook.editor.draft.v2.') && JSON.parse(localStorage[k]).chart.song.title === '合成之歌（改）'));
    const indexed = page.waitForResponse(reply => new URL(reply.url()).pathname === '/index.json');
    await page.reload();
    await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, '合成之歌（改）');
    await (await indexed).finished();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await item.evaluate(node => node.hidden), true);
    // Opened from the library afresh (replacing the edited draft), then changed and typed back to what the
    // published file says, not undone: it is that file again.
    page.on('dialog', dialog => dialog.accept());
    await page.goto(origin + SHARE);
    await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title && !document.getElementById('copy-link').hidden, SONG_A.title);
    await page.locator('#mode-edit').evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById('editor').dataset.mode === 'edit');
    for (const title of ['合成之歌（再改）', SONG_A.title]) {
      await page.locator('#song-summary').click();
      await page.locator('#song-title').fill(title);
      await page.keyboard.press('Escape');
      await page.waitForFunction(([shown, hidden]) => document.querySelector('#song-summary .song-title')?.textContent === shown && document.getElementById('copy-link').hidden === hidden, [title, title !== SONG_A.title]);
    }
    // A chart that is not from the library has none: the link is there until the new chart replaces this one.
    await page.locator('#new-chart').evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById('copy-link').hidden);
  }
  // WebKit reports a ResizeObserver loop while the editor lays itself out (as tests/cover-morph-browser.cjs notes); nothing else may be reported.
  assert.deepEqual(withoutEngineErrors(errors, engine), []);
  await context.close();
}

/**
 * Saved, then saved again with a problem while "已保存" still shows: the warning answers the click just made
 * and shows at once. Only reports nobody asked for wait behind a confirmation.
 */
async function savedThenWarned(browser, origin) {
  const context = await newContext(browser, origin);
  const page = await context.newPage();
  const errors = [];
  watch(page, errors);
  page.setDefaultTimeout(8000);
  await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(SONG_A.path));
  await page.locator('#video-frame iframe[data-video]').waitFor({ state: 'attached' });
  // Its start already in place, the loaded video leaves the line empty.
  await page.waitForFunction(() => document.getElementById('status').textContent === '');
  await page.locator('#mode-edit').evaluate(button => button.click());
  await page.waitForFunction(() => document.getElementById('editor').dataset.mode === 'edit');
  const save = async () => {
    await page.locator('#more-button').click();
    await Promise.all([page.waitForEvent('download'), page.locator('#save-local').click()]);
  };
  const status = () => page.locator('#status').textContent();
  await save();
  assert.equal(await status(), message('editor', 'editor.status.file.saved'));
  await page.locator('#song-summary').click();
  await page.locator('#song-title').fill('');
  await page.keyboard.press('Escape');
  assert.equal(await status(), message('editor', 'editor.status.file.saved'), 'the confirmation still shows (this checks a warning arriving under it)');
  await save();
  const warning = message('editor', 'editor.status.file.savedWithIssues').split('{issues}')[0];
  assert.ok((await status()).startsWith(warning), 'the warning about the file just saved shows at once: ' + await status());
  assert.deepEqual(withoutEngineErrors(errors, engine), []);
  await context.close();
}

/** The viewer when the browser refuses the clipboard: the link stays on screen in a dialog's field, selected. */
async function viewerRefused(browser, origin, phone) {
  const context = await newContext(browser, origin, { phone, refuse: true });
  const page = await context.newPage();
  await page.goto(origin + SHARE);
  await page.waitForFunction(() => document.getElementById('copy-link') && !document.getElementById('copy-link').hidden);
  await page.locator('#more-button').click();
  await page.locator('#more-menu:popover-open').waitFor();
  await page.locator('#copy-link').click();
  const field = page.locator('#link-dialog[open] #link-field');
  await field.waitFor();
  assert.equal(await field.inputValue(), origin + SHARE);
  assert.equal(await field.getAttribute('readonly'), '');
  assert.equal((await page.locator('#link-dialog label > span').innerText()).trim(), message('editor', 'editor.link.manual'));
  assert.equal(await field.evaluate(input => input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length), true);
  // A dialog stays until it is closed (unlike the phone's notice), and closes with its button.
  assert.equal(await field.isVisible(), true);
  const box = await field.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, 'the field fits the screen');
  await page.locator('#link-dialog button[data-close]').click();
  await page.waitForFunction(() => !document.getElementById('link-dialog').open);
  await context.close();
}

/** The index could not be read the first time: it is read again a little later, and the link is offered then. */
async function indexRetry(browser, origin) {
  const context = await newContext(browser, origin);
  const page = await context.newPage();
  let asked = 0;
  await page.route('**/index.json', route => (++asked === 1 ? route.abort() : route.fallback()));
  const refused = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === '/index.json');
  await page.goto(origin + SHARE);
  await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, SONG_A.title);
  await refused;
  assert.equal(asked, 1);
  assert.equal(await page.locator('#copy-link').evaluate(node => node.hidden), true);
  // It asks again by itself, still watching, once the wait is over.
  await page.waitForFunction(() => !document.getElementById('copy-link').hidden);
  assert.equal(asked, 2);
  await context.close();
}

async function publishedDespiteLocalCopies(browser, origin) {
  const context = await newContext(browser, origin);
  try {
    const page = await context.newPage();
    await page.goto(origin + '/privacy/');
    const sourcePath = SONG_A.path.slice(1);
    const saved = await page.evaluate(({path, chart}) => {
      return [1, 2].map(i => {
        const id = 'private-' + i;
        const text = JSON.stringify({ version: 2, id, updatedAt: i, sourcePath: path,
          chart: { ...chart, song: { ...chart.song, title: 'Private ' + i } } });
        localStorage.setItem('cheerbook.editor.draft.v2.' + id, text);
        return text;
      });
    }, {path:sourcePath, chart:require('./drafts-browser.cjs').chart('Source')});
    await page.goto(origin + SHARE);
    await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
    assert.equal(await page.locator('#song-title').inputValue(), SONG_A.title);
    assert.equal(new URL(page.url()).searchParams.has('from'), false);
    assert.deepEqual(await page.evaluate(() => [1,2].map(i => localStorage.getItem('cheerbook.editor.draft.v2.private-' + i))), saved);
    // A shared link opens to watch, where “更多” reveals “回我的草稿” beside it.
    await openMenu(page);
    await page.locator('#draft-toggle').click();
    await page.waitForFunction(() => document.querySelector('#song-title')?.value === 'Private 2');
    assert.equal(new URL(page.url()).searchParams.get('draft'), 'private-2');
  } finally { await context.close(); }
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = engine === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    await publishedDespiteLocalCopies(browser, origin);
    await songPage(browser, origin, false);
    await songPage(browser, origin, true);
    console.log('song page copies the short link: ok');
    await refused(browser, origin);
    console.log('refused clipboard shows the link to copy by hand: ok');
    await homeCard(browser, origin);
    console.log('home card copies the short link: ok');
    await viewer(browser, origin, false);
    await viewer(browser, origin, true);
    console.log('short link opens the viewer; menu item follows the chart: ok');
    await viewerRefused(browser, origin, false);
    await viewerRefused(browser, origin, true);
    console.log('viewer with a refused clipboard shows the link to copy by hand: ok');
    await indexRetry(browser, origin);
    console.log('a failed read of the index is tried again: ok');
    await savedThenWarned(browser, origin);
    console.log('a warning about a file just saved is not held behind "已保存": ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
