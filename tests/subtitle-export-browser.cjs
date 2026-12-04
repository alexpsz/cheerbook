// “导出字幕…”的真实浏览器回归，离线、只用合成数据：
// 1. 桌面：全键盘从“更多”打开；加载了视频时默认按视频时间，可切到歌曲时间；三种文件都能下载，
//    时间点列表和署名能复制；Esc 关闭后焦点回到“更多”。
// 2. 加载了本地歌词：三种输出和复制的内容里没有任何一句歌词，跟唱只写“跟唱”。
// 3. 剪贴板被拒：时间点列表提示改用下载，署名被选中等手动复制。
// 4. 空白草稿：没有可导出的内容时按钮不可用，并说明原因。
// 5. tests/browser-matrix.cjs 的四组窗口、配色、语言、减少动态：对话框在窗口内、不横向溢出、控件都有读屏名称；
//    复制之后按钮一个都不挪位置，“已复制”就在窗口里看得见（手机竖屏、横屏都查）。
// 6. 没填歌名的本机草稿：文件名和“保存到本机”同一个叫法；没投稿、没写许可的不说任何许可。
// 7. 矮的电脑窗口：“关闭”在对话框里够得着。
// 用法：PLAYWRIGHT_PATH=/path/to/playwright-core [BROWSER=chromium|webkit] node tests/subtitle-export-browser.cjs
// 想留截图时加 EXPORT_SHOTS=目录。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, serve, youtube, SONG_A } = require('./cover-morph-browser.cjs');
const { desktop, short, phone, common, watchPageErrors, assertAccessibleNames } = require('./browser-matrix.cjs');
const { shareId } = require('../lib/library');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.BROWSER || 'chromium';
const shots = process.env.EXPORT_SHOTS && path.resolve(process.env.EXPORT_SHOTS);
// Safari 默认只让 Tab 走文本框，Option+Tab 才走遍每个控件（系统设置“键盘导航”打开后 Tab 也可以）。
const TAB = engine === 'webkit' ? 'Alt+Tab' : 'Tab';

const LYRIC = '合成参考歌词这段只在本地校对';
const draftKey = 'cheerbook.editor.draft.v2.fixture';
const draftChart = () => ({
  format: 'liveglow-cheer', version: 1, song: { title: '歌词之歌', artist: '合成组合', duration: 90 },
  members: [{ id: 'm1', name: 'アルファ', color: '#E4007F' }, { id: 'm2', name: 'ベータ', color: '#00A0E9' }],
  events: [
    { start: 1, end: 4, kind: 'part', members: ['m1', 'm2'] },
    { start: 1, end: 3, kind: 'call', echo: true },
    { start: 5, end: 7, kind: 'mix', text: 'タイガー！ファイヤー！', steps: [0, 1] },
    { start: 8, end: 9, kind: 'call', text: '{name}！', members: ['m1'] },
    { start: 10, end: 11, kind: 'note', text: '举灯' },
  ],
  credits: { authors: [{ name: '合成作者' }], permission: 'original', sources: [{ kind: 'self' }], license: 'CC0-1.0' },
});

async function newPage(browser, origin, options = {}, { clipboard = 'ok' } = {}) {
  const context = await browser.newContext({ viewport: desktop[0], locale: 'zh-CN', ...options });
  await context.route('**/*', route => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
  await youtube(context);
  // The clipboard is the page's own stand-in, so both engines answer alike: it keeps what was written, or refuses.
  // 'real' leaves the browser's own clipboard in place.
  await context.addInitScript(mode => {
    if (window !== window.top || mode === 'real') return;
    window.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: text => (mode === 'ok' ? (window.__copied.push(text), Promise.resolve()) : Promise.reject(new Error('refused'))),
    } });
  }, clipboard);
  const page = await context.newPage();
  const thrown = [];
  page.on('pageerror', error => thrown.push(error.message));
  return { context, page, clean: watchPageErrors(page), thrown };
}

/** Puts a local draft in the browser before the editor starts, opened for editing. */
async function withDraft(context, chart, lyricsText = '') {
  await context.addInitScript(({ key, record }) => {
    if (window !== window.top) return;
    localStorage.setItem(key, JSON.stringify(record));
    sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
  }, { key: draftKey, record: { chart, lyricsText, lyricsOwned: true, version: 2, id: 'fixture', updatedAt: 1 } });
}

/** The library cheer's video (the song's 0 s at 2 s of it) is loaded and its start is known to the page. */
async function videoReady(page) {
  await page.locator('#video-frame iframe[data-video="Synth0Video"]').waitFor({ timeout: 8000 });
  await page.waitForFunction(() => document.querySelector('#video-mark-at')?.textContent === '0:02.0');
}

async function openDialog(page, { keyboard = false } = {}) {
  const more = page.locator('#more-button'), item = page.locator('#open-export');
  if (keyboard) {
    await more.focus();
    await page.keyboard.press('Enter');
    await item.waitFor();
    await item.focus();
    await page.keyboard.press('Enter');
  } else {
    await more.click();
    await item.click();
  }
  await page.locator('#export-dialog[open]').waitFor();
  await page.locator('#more-menu').waitFor({ state: 'hidden' });
}

/** Presses a download button and gives back `{ name, text }` of what the browser saved. */
async function saved(page, button) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator(button).click()]);
  const file = await download.path();
  return { name: download.suggestedFilename(), text: fs.readFileSync(file, 'utf8') };
}

const dialogues = ass => ass.split('\r\n').filter(line => line.startsWith('Dialogue: '));
const status = page => page.locator('#export-status').innerText();

async function insideWindow(page, where) {
  const box = await page.evaluate(() => {
    const dialog = document.querySelector('#export-dialog'), rect = dialog.getBoundingClientRect();
    const scroller = dialog.querySelector('.dialog-scroll'), body = dialog.querySelector('.dialog-body');
    const wide = [dialog, body, scroller].some(node => node.scrollWidth > node.clientWidth + 1);
    const close = dialog.querySelector('[data-close]').getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: innerWidth, height: innerHeight, wide,
      closeInside: close.top >= rect.top && close.bottom <= Math.min(innerHeight, rect.bottom) + 1 && close.height > 0 };
  });
  assert.ok(box.left >= -1 && box.top >= -1 && box.right <= box.width + 1 && box.bottom <= box.height + 1, `${where}：对话框超出窗口 ${JSON.stringify(box)}`);
  assert.ok(!box.wide, `${where}：对话框里有横向溢出`);
  assert.ok(box.closeInside, `${where}：“关闭”不在对话框和窗口里 ${JSON.stringify(box)}`);
}

/** Where the dialog's buttons are, to the pixel. */
const buttonBoxes = page => page.evaluate(() => [...document.querySelectorAll('#export-dialog button')].filter(node => node.getClientRects().length)
  .map(node => { const box = node.getBoundingClientRect(); return [node.id || 'close', Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)].join(' '); }));

/** Copies the timestamps and checks what the page then says: no button has moved, and the words are on screen. */
async function steadyStatus(page, where) {
  await page.locator('#export-stamps-copy').scrollIntoViewIfNeeded();
  const before = await buttonBoxes(page);
  await page.locator('#export-stamps-copy').click();
  await page.waitForFunction(() => document.querySelector('#export-status').textContent !== '');
  assert.deepEqual(await buttonBoxes(page), before, `${where}：复制之后按钮挪了位置`);
  const seen = await page.evaluate(() => {
    const status = document.querySelector('#export-status'), box = status.getBoundingClientRect();
    const dialog = document.querySelector('#export-dialog').getBoundingClientRect();
    const top = document.elementFromPoint(box.left + Math.min(box.width, 24) / 2, box.top + box.height / 2);
    return { box: [box.left, box.top, box.right, box.bottom].map(Math.round), window: [innerWidth, innerHeight],
      inside: box.height > 0 && box.width > 0 && box.top >= Math.max(0, dialog.top) && box.bottom <= Math.min(innerHeight, dialog.bottom) + 1 && box.left >= 0 && box.right <= innerWidth + 1,
      onTop: top === status || status.contains(top), clipped: status.scrollHeight > status.clientHeight + 1 };
  });
  assert.ok(seen.inside && seen.onTop && !seen.clipped, `${where}：“已复制”不在看得见的地方 ${JSON.stringify(seen)}`);
}

// 1. 桌面，全键盘：社区库里的应援，带一个已加载的视频（歌曲 0 秒在视频 2 秒处）。
async function desktopKeyboard(browser, origin) {
  const { context, page, clean } = await newPage(browser, origin);
  try {
    await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path)));
    await videoReady(page);
    await page.waitForFunction(() => !document.querySelector('#copy-link').hidden);
    await openDialog(page, { keyboard: true });
    await insideWindow(page, '桌面');
    await assertAccessibleNames(page);

    // 视频已加载：默认按视频时间，并写明歌曲在视频里的起点。
    assert.ok(await page.locator('#export-clock').isVisible());
    assert.ok(await page.getByRole('radio', { name: '视频时间' }).isChecked());
    assert.match(await page.locator('#export-clock-note').innerText(), /^歌曲起点在视频 0:02\.0，/);
    assert.ok(await page.locator('#export-parts-row').isHidden(), '没有演唱段落时不出现“带上谁在唱”');
    assert.equal(await page.evaluate(() => document.activeElement.closest('dialog')?.id), 'export-dialog', '焦点在对话框里');

    const ass = await saved(page, '#export-ass');
    assert.equal(ass.name, '合成组合 - 合成之歌.ass');
    assert.ok(ass.text.startsWith('\uFEFF[Script Info]\r\n'));
    assert.deepEqual(dialogues(ass.text).map(line => line.split(',').slice(1, 4).join(',')),
      ['0:00:03.00,0:00:05.00,Note', '0:00:12.00,0:00:16.00,Mix', '0:00:22.00,0:00:24.00,Call']);
    assert.match(dialogues(ass.text)[2], /\{\\1c&H[0-9A-F]{6}&\\k200\}アルファ！$/);
    assert.equal(await status(page), '已下载 合成组合 - 合成之歌.ass。');
    // 署名：作者、许可和这份应援的短链接，也写在 ASS 文件开头。
    const link = origin + '/s/' + shareId(SONG_A.path.slice(1)) + '/';
    const credit = `应援时间轴：合成作者 · CC BY 4.0 · CheerBook ${link}`;
    assert.equal(await page.locator('#export-credit-text').innerText(), credit);
    assert.equal(await page.locator('#export-credit-note').innerText(), '这份应援按 CC BY 4.0 授权：公开使用时请带上这段署名。');
    assert.equal(ass.text.split('\r\n')[1], '; ' + credit);

    // 用键盘切到歌曲时间：方向键换单选，时间回到歌曲自己的钟。
    await page.getByRole('radio', { name: '视频时间' }).focus();
    await page.keyboard.press('ArrowRight');
    assert.ok(await page.getByRole('radio', { name: '歌曲时间' }).isChecked());
    assert.equal(await page.locator('#export-clock-note').innerText(), '从歌曲开头算 0 秒。');
    assert.equal(await status(page), '', '换了时间基准，“已下载”不再留着');
    const srt = await saved(page, '#export-srt');
    assert.equal(srt.name, '合成组合 - 合成之歌.srt');
    assert.equal(srt.text, ['1', '00:00:01,000 --> 00:00:03,000', '举灯', '', '2', '00:00:10,000 --> 00:00:14,000', 'タイガー！ファイヤー！', '',
      '3', '00:00:20,000 --> 00:00:22,000', 'アルファ！', ''].join('\r\n'));
    const stamps = await saved(page, '#export-stamps');
    assert.equal(stamps.name, '合成组合 - 合成之歌.txt');
    assert.equal(stamps.text, '0:01 举灯\n0:10 タイガー！ファイヤー！\n0:20 アルファ！\n');

    // 复制：时间点列表与署名。
    await page.getByRole('button', { name: '复制 时间点列表' }).press('Enter');
    await page.waitForFunction(() => window.__copied.length === 1);
    assert.equal(await status(page), '已复制。');
    await page.getByRole('button', { name: '复制 署名' }).press('Enter');
    await page.waitForFunction(() => window.__copied.length === 2);
    assert.deepEqual(await page.evaluate(() => window.__copied), [stamps.text, credit]);

    // Tab 走不到对话框后面的页面（走完一圈会经过浏览器自己的界面，此时页面里没有焦点）；每个控件都走得到。
    const reached = new Set();
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press(TAB);
      const at = await page.evaluate(() => { const el = document.activeElement; return el === document.body ? 'body' : el.closest('dialog')?.id === 'export-dialog' ? el.id || el.value || 'close' : 'outside:' + el.id; });
      assert.ok(!at.startsWith('outside:'), 'Tab 走到了对话框外：' + at);
      reached.add(at);
    }
    for (const id of ['export-ass', 'export-srt', 'export-stamps-copy', 'export-stamps', 'export-credit-copy', 'close']) assert.ok(reached.has(id), 'Tab 走不到 ' + id);
    // Esc 关闭，焦点回到打开它的“更多”。
    await page.keyboard.press('Escape');
    await page.locator('#export-dialog').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.id === 'more-button');

    // 这次访问里选过的钟会记着；再打开仍是歌曲时间。
    await openDialog(page);
    assert.ok(await page.getByRole('radio', { name: '歌曲时间' }).isChecked());
    assert.equal(await status(page), '', '上一次的提示不会留到下一次');
    await page.getByRole('button', { name: '关闭' }).click();
    await page.waitForFunction(() => document.activeElement?.id === 'more-button');
    clean();
  } finally { await context.close(); }
}

// 2. 加载了本地歌词：任何输出里都没有歌词。
async function neverLyrics(browser, origin) {
  const { context, page, clean } = await newPage(browser, origin);
  try {
    await withDraft(context, draftChart(), `[00:01.00]${LYRIC}\n[00:05.00]第二句${LYRIC}`);
    await page.goto(origin + '/editor/');
    // 歌词确实已经加载到编辑器里。
    await page.waitForFunction(text => document.querySelector('#editor').textContent.includes(text), LYRIC);
    await openDialog(page);
    // 没有加载视频：只能按歌曲时间，不出现切换。
    assert.ok(await page.locator('#export-clock').isHidden());
    assert.equal(await page.locator('#export-clock-note').innerText(), '从歌曲开头算 0 秒。先加载视频，就可以按视频时间导出。');
    assert.ok(!(await page.locator('#export-dialog').innerText()).includes(LYRIC), '对话框里没有歌词');
    await page.getByRole('checkbox', { name: '带上谁在唱' }).check();
    const outputs = [await saved(page, '#export-ass'), await saved(page, '#export-srt'), await saved(page, '#export-stamps')];
    await page.getByRole('button', { name: '复制 时间点列表' }).click();
    await page.getByRole('button', { name: '复制 署名' }).click();
    await page.waitForFunction(() => window.__copied.length === 2);
    const copied = await page.evaluate(() => window.__copied);
    for (const text of [...outputs.map(output => output.text), ...copied]) {
      assert.ok(!text.includes(LYRIC) && !text.includes('第二句'), '导出里出现了歌词：' + text.slice(0, 200));
    }
    const [ass, srt, stamps] = outputs.map(output => output.text);
    assert.equal(outputs[0].name, '合成组合 - 歌词之歌.ass');
    assert.deepEqual(dialogues(ass).map(line => line.split(',').slice(3, 5).join(',') + '|' + line.split(',').slice(9).join(',')), [
      'Call,|跟唱',
      String.raw`Part,アルファ・ベータ|{\1c&H7F00E4&}アルファ・{\1c&HE9A000&}ベータ`,
      String.raw`Mix,|{\k100}タイガー！{\k100}ファイヤー！`,
      String.raw`Call,アルファ|{\1c&H7F00E4&\k100}アルファ！`,
      'Note,|举灯',
    ]);
    assert.deepEqual(srt.split('\r\n').filter((line, at) => at % 4 === 2), ['跟唱', '♪ アルファ・ベータ', 'タイガー！ファイヤー！', 'アルファ！', '举灯']);
    assert.equal(stamps, '0:01 跟唱\n0:05 タイガー！ファイヤー！\n0:08 アルファ！\n0:10 举灯\n');
    // 本机草稿没有短链接；CC0 可以不署名。
    assert.equal(copied[1], '应援时间轴：合成作者 · CC0 · CheerBook');
    assert.equal(await page.locator('#export-credit-note').innerText(), '这份应援按 CC0 发布：可以不署名。');
    clean();
  } finally { await context.close(); }
}

// 3. 浏览器不让写剪贴板。
async function clipboardRefused(browser, origin) {
  const { context, page, clean } = await newPage(browser, origin, {}, { clipboard: 'refused' });
  try {
    const chart = draftChart();
    chart.credits = { authors: [{ name: '合成作者' }], permission: 'public-only', sources: [{ kind: 'video', url: 'https://example.com/original' }] };
    await withDraft(context, chart);
    await page.goto(origin + '/editor/');
    await openDialog(page);
    await page.getByRole('button', { name: '复制 时间点列表' }).click();
    await page.waitForFunction(() => document.querySelector('#export-status').textContent !== '');
    assert.equal(await status(page), '没能复制，请改用下载。');
    await page.getByRole('button', { name: '复制 署名' }).click();
    await page.waitForFunction(() => document.querySelector('#export-status').textContent.includes('已选中'));
    assert.equal(await status(page), '没能复制，已选中这段文字，请手动复制。');
    assert.equal(await page.evaluate(() => getSelection().toString()), '应援时间轴：合成作者 · CheerBook');
    // 只能在本机使用的应援：提醒先征得原作者同意。
    assert.equal(await page.locator('#export-credit-note').innerText(), '这份应援没有标明可以转载：公开使用前请先征得原作者同意。');
    clean();
  } finally { await context.close(); }
}

// 4. 空白草稿：没有东西可导出。
async function nothingToExport(browser, origin) {
  const { context, page, clean } = await newPage(browser, origin);
  try {
    const chart = { ...draftChart(), events: [], credits: { authors: [], permission: 'original', sources: [{ kind: 'self' }] } };
    await withDraft(context, chart);
    await page.goto(origin + '/editor/');
    await openDialog(page);
    for (const id of ['#export-ass', '#export-srt', '#export-stamps', '#export-stamps-copy']) assert.ok(await page.locator(id).isDisabled(), id + ' 应不可用');
    assert.match(await page.locator('#export-clock-note').innerText(), /还没有可以导出的应援。$/);
    assert.ok(await page.locator('#export-credit').isHidden(), '没有作者时不出现署名');
    await assertAccessibleNames(page);
    clean();
  } finally { await context.close(); }
}

// 5. 窗口、配色、语言与减少动态。
async function matrix(browser, origin) {
  const titles = { 'zh-Hans': '导出字幕', ja: '字幕を書き出す', en: 'Export subtitles', ko: '자막 내보내기' };
  const zh = (viewport, colorScheme, touch) => ({ viewport, colorScheme, locale: 'zh-Hans', reducedMotion: 'no-preference', isMobile: touch, hasTouch: touch });
  const cases = [...common, zh(desktop[0], 'dark', false), zh(phone.portrait, 'light', true), zh(phone.portrait, 'dark', true), zh(phone.landscape, 'light', true)];
  for (const { viewport, colorScheme, locale, reducedMotion, isMobile = false, hasTouch = false } of cases) {
    const where = `${viewport.width}×${viewport.height} ${colorScheme} ${locale}`;
    const { context, page, clean, thrown } = await newPage(browser, origin, { viewport, colorScheme, locale, reducedMotion, isMobile, hasTouch });
    try {
      await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path)));
      await videoReady(page);
      await openDialog(page);
      assert.equal(await page.locator('#export-title').innerText(), titles[locale], where);
      await insideWindow(page, where);
      await assertAccessibleNames(page);
      if (viewport.width <= 844) {
        // 手指按得到：每个按钮至少 44 像素高。
        const small = await page.evaluate(() => [...document.querySelectorAll('#export-dialog button, #export-dialog label.ph-pill')]
          .filter(node => node.getClientRects().length && node.getBoundingClientRect().height < 43.5).map(node => node.id || node.textContent.trim()));
        assert.deepEqual(small, [], where + '：有按钮太矮');
      }
      const shot = `${viewport.width <= 844 ? 'phone' : 'desktop'}-${viewport.width}x${viewport.height}-${colorScheme}.png`;
      if (shots && locale === 'zh-Hans') await page.screenshot({ path: path.join(shots, 'export-fixture-' + shot) });
      await steadyStatus(page, where);
      if (shots && locale === 'zh-Hans') await page.screenshot({ path: path.join(shots, 'export-copied-' + shot) });
      await page.keyboard.press('Escape');
      await page.locator('#export-dialog').waitFor({ state: 'hidden' });
      // 已有的问题，与这个对话框无关：WebKit 横屏手机上只要打开“更多”菜单就会报这一条（不开任何对话框也报）。
      // 只在这一种情况放过这一条，别的错误照常算失败。
      const known = 'ResizeObserver loop completed with undelivered notifications.';
      if (engine === 'webkit' && viewport === phone.landscape) assert.deepEqual(thrown.filter(message => message !== known), [], where);
      else clean();
    } finally { await context.close(); }
  }
}

// 5. 浏览器自己的剪贴板（只在 Chromium：Playwright 的 WebKit 不能授予剪贴板权限）。
async function realClipboard(browser, origin) {
  const { context, page, clean } = await newPage(browser, origin, { permissions: ['clipboard-read', 'clipboard-write'] }, { clipboard: 'real' });
  try {
    await withDraft(context, draftChart());
    await page.goto(origin + '/editor/');
    await openDialog(page);
    await page.getByRole('button', { name: '复制 时间点列表' }).click();
    await page.waitForFunction(() => document.querySelector('#export-status').textContent !== '');
    assert.equal(await status(page), '已复制。');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '0:01 跟唱\n0:05 タイガー！ファイヤー！\n0:08 アルファ！\n0:10 举灯\n');
    await page.getByRole('button', { name: '复制 署名' }).click();
    await page.waitForFunction(shown => navigator.clipboard.readText().then(text => text === shown), await page.locator('#export-credit-text').innerText());
    clean();
  } finally { await context.close(); }
}

// 6. 没填歌名、从没投稿的本机草稿。
async function localDraft(browser, origin) {
  const { context, page, clean } = await newPage(browser, origin);
  try {
    const chart = { ...draftChart(), song: { title: '', artist: '', duration: 90 }, credits: { authors: [{ name: '合成作者' }], permission: 'original', sources: [{ kind: 'self' }] } };
    await withDraft(context, chart);
    await page.goto(origin + '/editor/');
    // “保存到本机”给这份草稿起的名字。
    await page.locator('#more-button').click();
    const [kept] = await Promise.all([page.waitForEvent('download'), page.locator('#save-local').click()]);
    const base = kept.suggestedFilename().replace(/\.cheer\.json$/, '');
    assert.equal(base, '应援');
    await openDialog(page);
    const failures = [];
    const check = (name, run) => { try { run(); } catch (error) { failures.push(name + '：' + error.message.split('\n').slice(0, 3).join(' ')); } };
    const ass = await saved(page, '#export-ass');
    const said = await status(page);
    check('ASS 的文件名', () => assert.equal(ass.name, base + '.ass'));
    check('下载后的提示', () => assert.equal(said, `已下载 ${base}.ass。`));
    const srt = await saved(page, '#export-srt'), stamps = await saved(page, '#export-stamps');
    check('SRT 与时间点列表的文件名', () => assert.deepEqual([srt.name, stamps.name], [base + '.srt', base + '.txt']));
    // 没投稿、也没写许可：署名照写，不说任何许可；ASS 文件头里也没有。
    const credit = await page.locator('#export-credit-text').innerText();
    check('署名', () => assert.equal(credit, '应援时间轴：合成作者 · CheerBook'));
    const noteHidden = await page.locator('#export-credit-note').isHidden(), note = await page.locator('#export-credit-note').textContent();
    check('许可那句不出现', () => assert.deepEqual([noteHidden, note], [true, '']));
    check('ASS 文件头', () => assert.equal(ass.text.split('\r\n')[1], '; 应援时间轴：合成作者 · CheerBook'));
    check('ASS 里没有许可', () => assert.ok(!/CC BY|CC0/.test(ass.text)));
    assert.deepEqual(failures, [], failures.join('\n'));
    clean();
  } finally { await context.close(); }
}

// 7. 矮的电脑窗口：标题和底栏不动，中间滚动，“关闭”够得着；没有作者时列表下面只有底栏那一条线。
async function shortWindows(browser, origin) {
  for (const viewport of short) {
    const where = `${viewport.width}×${viewport.height}`;
    const { context, page, clean } = await newPage(browser, origin, { viewport });
    try {
      await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path)));
      await videoReady(page);
      await page.waitForFunction(() => !document.querySelector('#copy-link').hidden);
      await openDialog(page);
      await insideWindow(page, where);
      await steadyStatus(page, where);
      if (shots) await page.screenshot({ path: path.join(shots, `export-short-${viewport.width}x${viewport.height}.png`) });
      clean();
    } finally { await context.close(); }
  }
  const { context, page, clean } = await newPage(browser, origin);
  try {
    await withDraft(context, { ...draftChart(), credits: { authors: [], permission: 'original', sources: [{ kind: 'self' }] } });
    await page.goto(origin + '/editor/');
    await openDialog(page);
    assert.ok(await page.locator('#export-credit').isHidden());
    const lines = await page.evaluate(() => {
      const last = getComputedStyle(document.querySelector('#export-list li:last-child')), foot = getComputedStyle(document.querySelector('#export-dialog .dialog-row.end'));
      return [parseFloat(last.borderBottomWidth), parseFloat(foot.borderTopWidth)];
    });
    assert.deepEqual([lines[0], lines[1] > 0], [0, true], '没有署名时列表和底栏之间只有一条线');
    if (shots) await page.screenshot({ path: path.join(shots, 'export-no-author-desktop.png') });
    clean();
  } finally { await context.close(); }
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = engine === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    if (shots) fs.mkdirSync(shots, { recursive: true });
    await desktopKeyboard(browser, origin);
    console.log('desktop, keyboard only: three files, copy, focus returns: ok');
    await neverLyrics(browser, origin);
    console.log('with lyrics loaded, no export carries a lyric line: ok');
    await clipboardRefused(browser, origin);
    console.log('a refused clipboard falls back to download or selection: ok');
    await nothingToExport(browser, origin);
    console.log('an empty draft has nothing to export and says so: ok');
    if (engine !== 'webkit') {
      await realClipboard(browser, origin);
      console.log('the browser\'s own clipboard takes the copies (Chromium only): ok');
    }
    await localDraft(browser, origin);
    console.log('an untitled local draft: the editor\'s own file name, and no licence claimed: ok');
    await shortWindows(browser, origin);
    console.log('short computer windows: the close button is in reach; one line under the list: ok');
    await matrix(browser, origin);
    console.log('window sizes, colour schemes, languages: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
