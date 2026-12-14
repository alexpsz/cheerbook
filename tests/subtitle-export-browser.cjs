'use strict'; // 离线检查字幕文件、复制与失败后的替代操作。合成歌词仅用于检查导出中是否泄露歌词。
const {
  scriptErrors,
  score,
  assert,
  expectAll,
  engine,
  siteChecks,
  SONG_A,
  desktop,
  short,
  phone,
  common,
  colorSchemes,
  withoutEngineErrors,
  watchPageErrors,
  assertAccessibleNames,
  siteContext,
  seedDraft,
  withPage,
  steps,
  visit,
  visible,
  hidden,
  pressKey,
  focusedOn,
  innerText,
  exportResult,
  waitFor,
  readFrom,
  focusOn,
  textOf,
} = require('./browser-page.cjs');
const fs = require('node:fs'),
  { shareId } = require('../lib/library');
const TAB = engine === 'webkit' ? 'Alt+Tab' : 'Tab'; // Safari 默认只让 Tab 走文本框，Option+Tab 才走遍每个控件（系统设置“键盘导航”打开后 Tab 也可以）。
const LYRIC = '合成参考歌词这段只在本地校对';
const draftChart = () =>
  score(
    { title: '歌词之歌', artist: '合成组合', duration: 90 },
    '合成作者',
    {
      members: [
        { id: 'm1', name: 'アルファ', color: '#E4007F' },
        { id: 'm2', name: 'ベータ', color: '#00A0E9' },
      ],
      events: [
        { start: 1, end: 4, kind: 'part', members: ['m1', 'm2'] },
        { start: 1, end: 3, kind: 'call', echo: true },
        { start: 5, end: 7, kind: 'mix', text: 'タイガー！ファイヤー！', steps: [0, 1] },
        { start: 8, end: 9, kind: 'call', text: '{name}！', members: ['m1'] },
        { start: 10, end: 11, kind: 'note', text: '举灯' },
      ],
    },
    { sources: [{ kind: 'self' }], license: 'CC0-1.0' }
  );
async function newPage(browser, origin, options = {}, { clipboard = 'ok' } = {}) {
  const context = await siteContext(browser, origin, { viewport: desktop[0], locale: 'zh-CN', ...options }, true);
  await context.addInitScript(mode => {
    // Both engines record writes and simulate denial the same way.
    if (window !== window.top || mode === 'real') return;
    window.__copied = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: text =>
          mode === 'ok' ? (window.__copied.push(text), Promise.resolve()) : Promise.reject(new Error('refused')),
      },
    });
  }, clipboard);
  const page = await context.newPage(),
    thrown = scriptErrors(page);
  return { context, page, assertNoErrors: watchPageErrors(page), thrown };
}
/** Puts a local draft in the browser before the editor starts, opened for editing. */
const withDraft = (context, chart, lyricsText = '') =>
  seedDraft(context, { chart, lyricsText, lyricsOwned: true }, { mode: 'edit' });
/** The export dialog over `chart` as this browser's draft. */ async function draftDialog(
  { context, page },
  origin,
  chart
) {
  await withDraft(context, chart);
  await steps(page, [visit, origin + '/editor/'], openDialog);
}
/** The library cheer's video (the song's 0 s at 2 s of it) is loaded and its start is known to the page. */ async function videoReady(
  page
) {
  await page.locator('#video-frame iframe[data-video="Synth0Video"]').waitFor({ timeout: 8000 });
  await page.waitForFunction(() => document.querySelector('#video-mark-at')?.textContent === '0:02.0');
}
async function openDialog(page, { keyboard = false } = {}) {
  const more = page.locator('#more-button'),
    item = page.locator('#open-export');
  if (keyboard) {
    await steps(page, [focusOn, more], [pressKey, 'Enter'], [visible, item], [focusOn, item], [pressKey, 'Enter']);
  } else {
    await more.click();
    await item.click();
  }
  await steps(page, [visible, '#export-dialog[open]'], [hidden, '#more-menu']);
}
/** Presses a download button and gives back `{ name, text }` of what the browser saved. */ async function saved(
  page,
  button
) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator(button).click()]),
    file = await download.path();
  return { name: download.suggestedFilename(), text: fs.readFileSync(file, 'utf8') };
}
const dialogues = ass => ass.split('\r\n').filter(line => line.startsWith('Dialogue: ')),
  status = page => innerText(page, '#export-status');
async function insideWindow(page, where) {
  const box = await page.evaluate(() => {
    const dialog = document.querySelector('#export-dialog'),
      rect = dialog.getBoundingClientRect(),
      scroller = dialog.querySelector('.dialog-scroll');
    const body = dialog.querySelector('.dialog-body'),
      wide = [dialog, body, scroller].some(node => node.scrollWidth > node.clientWidth + 1);
    const close = dialog.querySelector('[data-close]').getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: innerWidth,
      height: innerHeight,
      wide,
      closeInside: close.top >= rect.top && close.bottom <= Math.min(innerHeight, rect.bottom) + 1 && close.height > 0,
    };
  });
  assert.ok(
    box.left >= -1 && box.top >= -1 && box.right <= box.width + 1 && box.bottom <= box.height + 1,
    `${where}：对话框超出窗口 ${JSON.stringify(box)}`
  );
  assert.ok(!box.wide, `${where}：对话框里有横向溢出`);
  assert.ok(box.closeInside, `${where}：“关闭”不在对话框和窗口里 ${JSON.stringify(box)}`);
}
/** Where the dialog's buttons are, to the pixel. */
const buttonBoxes = page =>
  page.evaluate(() =>
    [...document.querySelectorAll('#export-dialog button')]
      .filter(node => node.getClientRects().length)
      .map(node => {
        const box = node.getBoundingClientRect();
        return [
          node.id || 'close',
          Math.round(box.left),
          Math.round(box.top),
          Math.round(box.width),
          Math.round(box.height),
        ].join(' ');
      })
  );
/** Copies the timestamps and checks what the page then says: no button has moved, and the words are on screen. */
async function steadyStatus(page, where) {
  await page.locator('#export-stamps-copy').scrollIntoViewIfNeeded();
  const before = await buttonBoxes(page);
  assert.deepEqual(
    await steps(page, '#export-stamps-copy', exportResult, buttonBoxes),
    before,
    `${where}：复制之后按钮挪了位置`
  );
  const seen = await page.evaluate(() => {
    const status = document.querySelector('#export-status'),
      box = status.getBoundingClientRect(),
      dialog = document.querySelector('#export-dialog').getBoundingClientRect();
    const top = document.elementFromPoint(box.left + Math.min(box.width, 24) / 2, box.top + box.height / 2);
    return {
      box: [box.left, box.top, box.right, box.bottom].map(Math.round),
      window: [innerWidth, innerHeight],
      inside:
        box.height > 0 &&
        box.width > 0 &&
        box.top >= Math.max(0, dialog.top) &&
        box.bottom <= Math.min(innerHeight, dialog.bottom) + 1 &&
        box.left >= 0 &&
        box.right <= innerWidth + 1,
      onTop: top === status || status.contains(top),
      clipped: status.scrollHeight > status.clientHeight + 1,
    };
  });
  assert.ok(seen.inside && seen.onTop && !seen.clipped, `${where}：“已复制”不在看得见的地方 ${JSON.stringify(seen)}`);
}
async function desktopKeyboard(browser, origin) {
  // 1. 桌面全键盘操作社区谱面。歌曲从已加载视频的第 2 秒开始。
  await withPage(newPage(browser, origin), async page => {
    await steps(page, [visit, origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path))], videoReady);
    await steps(page, [waitFor, () => !document.querySelector('#copy-link').hidden], [openDialog, { keyboard: true }]);
    await steps(page, [insideWindow, '桌面'], assertAccessibleNames);

    assert.ok(await page.locator('#export-clock').isVisible(), '视频已加载时应显示时间基准选项');
    assert.ok(await page.getByRole('radio', { name: '视频时间' }).isChecked());
    assert.match(await innerText(page, '#export-clock-note'), /^歌曲起点在视频 0:02\.0，/);
    assert.ok(await page.locator('#export-parts-row').isHidden(), '没有演唱段落时不出现“带上谁在唱”');
    assert.equal(
      await page.evaluate(() => document.activeElement.closest('dialog')?.id),
      'export-dialog',
      '焦点在对话框里'
    );

    const ass = await saved(page, '#export-ass');
    expectAll.equal(ass.name, '合成组合 - 合成之歌.ass').ok(ass.text.startsWith('\uFEFF[Script Info]\r\n'));
    assert.deepEqual(
      dialogues(ass.text).map(line => line.split(',').slice(1, 4).join(',')),
      ['0:00:03.00,0:00:05.00,Note', '0:00:12.00,0:00:16.00,Mix', '0:00:22.00,0:00:24.00,Call']
    );
    expectAll
      .match(dialogues(ass.text)[2], /\{\\1c&H[0-9A-F]{6}&\\k200\}アルファ！$/)
      .equal(await status(page), '已下载 合成组合 - 合成之歌.ass。');
    const link = origin + '/s/' + shareId(SONG_A.path.slice(1)) + '/',
      credit = `应援时间轴：合成作者 · CC BY 4.0 · CheerBook ${link}`;
    assert.equal(await innerText(page, '#export-credit-text'), credit, '署名要有作者、许可和短链接');
    assert.equal(await innerText(page, '#export-credit-note'), '这份应援按 CC BY 4.0 授权：公开使用时请带上这段署名。');
    assert.equal(ass.text.split('\r\n')[1], '; ' + credit);
    await steps(page, [focusOn, page.getByRole('radio', { name: '视频时间' })], [pressKey, 'ArrowRight']);
    assert.ok(await page.getByRole('radio', { name: '歌曲时间' }).isChecked(), '方向键应选中歌曲时间');
    expectAll
      .equal(await innerText(page, '#export-clock-note'), '从歌曲开头算 0 秒。')
      .equal(await status(page), '', '换了时间基准，“已下载”不再留着');
    const srt = await saved(page, '#export-srt');
    assert.equal(srt.name, '合成组合 - 合成之歌.srt');
    assert.equal(
      srt.text,
      [
        '1',
        '00:00:01,000 --> 00:00:03,000',
        '举灯',
        '',
        '2',
        '00:00:10,000 --> 00:00:14,000',
        'タイガー！ファイヤー！',
        '',
        '3',
        '00:00:20,000 --> 00:00:22,000',
        'アルファ！',
        '',
      ].join('\r\n')
    );
    const stamps = await saved(page, '#export-stamps');
    expectAll
      .equal(stamps.name, '合成组合 - 合成之歌.txt')
      .equal(stamps.text, '0:01 举灯\n0:10 タイガー！ファイヤー！\n0:20 アルファ！\n');
    await page.getByRole('button', { name: '复制 时间点列表' }).press('Enter');
    assert.equal(
      await steps(page, [waitFor, () => window.__copied.length === 1], status),
      '已复制。',
      '复制时间点列表和署名后显示成功提示'
    );
    await page.getByRole('button', { name: '复制 署名' }).press('Enter');
    assert.deepEqual(
      await steps(page, [waitFor, () => window.__copied.length === 2], [readFrom, () => window.__copied]),
      [stamps.text, credit]
    );

    const reached = new Set(); // Tab 走不到对话框后面的页面（走完一圈会经过浏览器自己的界面，此时页面里没有焦点）；每个控件都走得到。
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press(TAB);
      const at = await page.evaluate(() => {
        const el = document.activeElement;
        return el === document.body
          ? 'body'
          : el.closest('dialog')?.id === 'export-dialog'
            ? el.id || el.value || 'close'
            : 'outside:' + el.id;
      });
      assert.ok(!at.startsWith('outside:'), 'Tab 走到了对话框外：' + at);
      reached.add(at);
    }
    for (const id of ['export-ass', 'export-srt', 'export-stamps-copy', 'export-stamps', 'export-credit-copy', 'close'])
      assert.ok(reached.has(id), 'Tab 走不到 ' + id);
    await steps(page, [pressKey, 'Escape'], [hidden, '#export-dialog'], [focusedOn, 'more-button']); // Esc 关闭，焦点回到打开它的“更多”。

    await openDialog(page);
    assert.ok(await page.getByRole('radio', { name: '歌曲时间' }).isChecked(), '同一次访问再打开仍应使用歌曲时间');
    assert.equal(await status(page), '', '上一次的提示不会留到下一次');
    await steps(page, page.getByRole('button', { name: '关闭' }), [focusedOn, 'more-button']);
  });
}
async function neverLyrics(browser, origin) {
  // 2. 即使已加载本地歌词，任何输出也不含歌词。
  await withPage(newPage(browser, origin), async (page, opened) => {
    await withDraft(opened.context, draftChart(), `[00:01.00]${LYRIC}\n[00:05.00]第二句${LYRIC}`);
    await page.goto(origin + '/editor/');
    await steps(
      page,
      [waitFor, text => document.querySelector('#editor').textContent.includes(text), LYRIC],
      openDialog
    ); // 歌词确实已经加载到编辑器里。
    assert.ok(await page.locator('#export-clock').isHidden(), '未加载视频时只显示歌曲时间');
    assert.equal(await innerText(page, '#export-clock-note'), '从歌曲开头算 0 秒。先加载视频，就可以按视频时间导出。');
    assert.ok(!(await innerText(page, '#export-dialog')).includes(LYRIC), '对话框里没有歌词');
    await page.getByRole('checkbox', { name: '带上谁在唱' }).check();
    const outputs = [
      await saved(page, '#export-ass'),
      await saved(page, '#export-srt'),
      await saved(page, '#export-stamps'),
    ];
    await steps(
      page,
      page.getByRole('button', { name: '复制 时间点列表' }),
      page.getByRole('button', { name: '复制 署名' })
    );
    const copied = await steps(page, [waitFor, () => window.__copied.length === 2], [readFrom, () => window.__copied]);
    [...outputs.map(output => output.text), ...copied].forEach(text =>
      assert.ok(!text.includes(LYRIC) && !text.includes('第二句'), '导出里出现了歌词：' + text.slice(0, 200))
    );
    const [ass, srt, stamps] = outputs.map(output => output.text);
    assert.equal(outputs[0].name, '合成组合 - 歌词之歌.ass');
    assert.deepEqual(
      dialogues(ass).map(line => line.split(',').slice(3, 5).join(',') + '|' + line.split(',').slice(9).join(',')),
      [
        'Call,|跟唱',
        String.raw`Part,アルファ・ベータ|{\1c&H7F00E4&}アルファ・{\1c&HE9A000&}ベータ`,
        String.raw`Mix,|{\k100}タイガー！{\k100}ファイヤー！`,
        String.raw`Call,アルファ|{\1c&H7F00E4&\k100}アルファ！`,
        'Note,|举灯',
      ]
    );
    assert.deepEqual(
      srt.split('\r\n').filter((line, at) => at % 4 === 2),
      ['跟唱', '♪ アルファ・ベータ', 'タイガー！ファイヤー！', 'アルファ！', '举灯']
    );
    assert.equal(stamps, '0:01 跟唱\n0:05 タイガー！ファイヤー！\n0:08 アルファ！\n0:10 举灯\n');
    assert.equal(copied[1], '应援时间轴：合成作者 · CC0 · CheerBook', '本机草稿没有短链接，CC0 允许不署名');
    assert.equal(await innerText(page, '#export-credit-note'), '这份应援按 CC0 发布：可以不署名。');
  });
}
async function clipboardRefused(browser, origin) {
  // 3. 浏览器拒绝写入剪贴板。
  await withPage(newPage(browser, origin, {}, { clipboard: 'refused' }), async (page, opened) => {
    const chart = draftChart();
    chart.credits = {
      authors: [{ name: '合成作者' }],
      permission: 'public-only',
      sources: [{ kind: 'video', url: 'https://example.com/original' }],
    };
    await draftDialog(opened, origin, chart);
    assert.equal(
      await steps(page, page.getByRole('button', { name: '复制 时间点列表' }), exportResult, status),
      '没能复制，请改用下载。'
    );
    await page.getByRole('button', { name: '复制 署名' }).click();
    await page.waitForFunction(() => document.querySelector('#export-status').textContent.includes('已选中'));
    expectAll
      .equal(await status(page), '没能复制，已选中这段文字，请手动复制。')
      .equal(await page.evaluate(() => getSelection().toString()), '应援时间轴：合成作者 · CheerBook');
    assert.equal(
      await innerText(page, '#export-credit-note'),
      '这份应援没有标明可以转载：公开使用前请先征得原作者同意。',
      '仅限本机的应援须先征得原作者同意'
    );
  });
}
/** 4. 空白草稿：没有东西可导出。 */ async function nothingToExport(browser, origin) {
  await withPage(newPage(browser, origin), async (page, opened) => {
    await draftDialog(opened, origin, {
      ...draftChart(),
      events: [],
      credits: { authors: [], permission: 'original', sources: [{ kind: 'self' }] },
    });
    for (const id of ['#export-ass', '#export-srt', '#export-stamps', '#export-stamps-copy'])
      assert.ok(await page.locator(id).isDisabled(), id + ' 应不可用');
    expectAll
      .match(await innerText(page, '#export-clock-note'), /还没有可以导出的应援。$/)
      .ok(await page.locator('#export-credit').isHidden(), '没有作者时不出现署名');
    await assertAccessibleNames(page);
  });
}
/** 5. 窗口、配色、语言与减少动态。 */ async function matrix(browser, origin) {
  const titles = { 'zh-Hans': '导出字幕', ja: '字幕を書き出す', en: 'Export subtitles', ko: '자막 내보내기' };
  const zh = (viewport, colorScheme, touch) => ({
      ...common[0],
      viewport,
      colorScheme,
      isMobile: touch,
      hasTouch: touch,
    }),
    [light, dark] = colorSchemes;
  const cases = [
    ...common,
    zh(desktop[0], dark, false),
    zh(phone.portrait, light, true),
    zh(phone.portrait, dark, true),
    zh(phone.landscape, light, true),
  ];
  for (const { viewport, colorScheme, locale, reducedMotion, isMobile = false, hasTouch = false } of cases) {
    const where = `${viewport.width}×${viewport.height} ${colorScheme} ${locale}`;
    const {
      context,
      page,
      assertNoErrors: clean,
      thrown,
    } = await newPage(browser, origin, { viewport, colorScheme, locale, reducedMotion, isMobile, hasTouch });
    try {
      await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path)));
      assert.equal(await steps(page, videoReady, openDialog, [innerText, '#export-title']), titles[locale], where);
      await steps(page, [insideWindow, where], assertAccessibleNames);
      if (viewport.width <= 844) {
        // 手指按得到：每个按钮至少 44 像素高。
        const small = await page.evaluate(() =>
          [...document.querySelectorAll('#export-dialog button, #export-dialog label.ph-pill')]
            .filter(node => node.getClientRects().length && node.getBoundingClientRect().height < 43.5)
            .map(node => node.id || node.textContent.trim())
        );
        assert.deepEqual(small, [], where + '：有按钮太矮');
      }
      await steps(page, [steadyStatus, where], [pressKey, 'Escape'], [hidden, '#export-dialog']);
      // 只允许 WebKit 横屏打开“更多”时已知的那条报错，其他报错仍然算失败。
      if (engine === 'webkit' && viewport === phone.landscape)
        assert.deepEqual(withoutEngineErrors(thrown, engine), [], where);
      else clean();
    } finally {
      await context.close();
    }
  }
}
/** 5. 浏览器自己的剪贴板（只在 Chromium：Playwright 的 WebKit 不能授予剪贴板权限）。 */ async function realClipboard(
  browser,
  origin
) {
  await withPage(
    newPage(browser, origin, { permissions: ['clipboard-read', 'clipboard-write'] }, { clipboard: 'real' }),
    async (page, opened) => {
      await draftDialog(opened, origin, draftChart());
      assert.equal(
        await steps(page, page.getByRole('button', { name: '复制 时间点列表' }), exportResult, status),
        '已复制。'
      );
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        '0:01 跟唱\n0:05 タイガー！ファイヤー！\n0:08 アルファ！\n0:10 举灯\n'
      );
      await page.getByRole('button', { name: '复制 署名' }).click();
      await page.waitForFunction(
        shown => navigator.clipboard.readText().then(text => text === shown),
        await page.locator('#export-credit-text').innerText()
      );
    }
  );
}
/** 6. 没填歌名、从没投稿的本机草稿。 */ async function localDraft(browser, origin) {
  await withPage(newPage(browser, origin), async (page, opened) => {
    const chart = {
      ...draftChart(),
      song: { title: '', artist: '', duration: 90 },
      credits: { authors: [{ name: '合成作者' }], permission: 'original', sources: [{ kind: 'self' }] },
    };
    await withDraft(opened.context, chart);
    await steps(page, [visit, origin + '/editor/'], '#more-button');
    const [kept] = await Promise.all([page.waitForEvent('download'), page.locator('#save-local').click()]);
    const base = kept.suggestedFilename().replace(/\.cheer\.json$/, '');
    assert.equal(base, '应援', '本机草稿导出文件应使用保存时的名字');
    await openDialog(page);
    const failures = [];
    const check = (name, run) => {
      try {
        run();
      } catch (error) {
        failures.push(name + '：' + error.message.split('\n').slice(0, 3).join(' '));
      }
    };
    const ass = await saved(page, '#export-ass'),
      said = await status(page);
    check('ASS 的文件名', () => assert.equal(ass.name, base + '.ass'));
    check('下载后的提示', () => assert.equal(said, `已下载 ${base}.ass。`));
    const srt = await saved(page, '#export-srt'),
      stamps = await saved(page, '#export-stamps');
    check('SRT 与时间点列表的文件名', () => assert.deepEqual([srt.name, stamps.name], [base + '.srt', base + '.txt']));
    const credit = await innerText(page, '#export-credit-text'); // 没投稿、也没写许可：署名照写，不说任何许可；ASS 文件头里也没有。
    check('署名', () => assert.equal(credit, '应援时间轴：合成作者 · CheerBook'));
    const noteHidden = await page.locator('#export-credit-note').isHidden(),
      note = await textOf(page, '#export-credit-note');
    check('许可那句不出现', () => assert.deepEqual([noteHidden, note], [true, '']));
    check('ASS 文件头', () => assert.equal(ass.text.split('\r\n')[1], '; 应援时间轴：合成作者 · CheerBook'));
    check('ASS 里没有许可', () => assert.ok(!/CC BY|CC0/.test(ass.text)));
    assert.deepEqual(failures, [], failures.join('\n'));
  });
}
async function shortWindows(browser, origin) {
  // 7. 矮窗口固定标题和底栏，中间可滚动，能点到“关闭”。无作者时列表下方只留底栏的线。
  for (const viewport of short) {
    const where = `${viewport.width}×${viewport.height}`;
    await withPage(newPage(browser, origin, { viewport }), async page => {
      await steps(page, [visit, origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path))], videoReady);
      await steps(
        page,
        [waitFor, () => !document.querySelector('#copy-link').hidden],
        openDialog,
        [insideWindow, where],
        [steadyStatus, where]
      );
    });
  }
  await withPage(newPage(browser, origin), async (page, opened) => {
    await draftDialog(opened, origin, {
      ...draftChart(),
      credits: { authors: [], permission: 'original', sources: [{ kind: 'self' }] },
    });
    assert.ok(await page.locator('#export-credit').isHidden());
    const lines = await page.evaluate(() => {
      const last = getComputedStyle(document.querySelector('#export-list li:last-child')),
        foot = getComputedStyle(document.querySelector('#export-dialog .dialog-row.end'));
      return [parseFloat(last.borderBottomWidth), parseFloat(foot.borderTopWidth)];
    });
    assert.deepEqual([lines[0], lines[1] > 0], [0, true], '没有署名时列表和底栏之间只有一条线');
  });
}
siteChecks(
  [desktopKeyboard, 'desktop, keyboard only: three files, copy, focus returns: ok'],
  [neverLyrics, 'with lyrics loaded, no export carries a lyric line: ok'],
  [clipboardRefused, 'a refused clipboard falls back to download or selection: ok'],
  [nothingToExport, 'an empty draft has nothing to export and says so: ok'],
  ...(engine === 'webkit' ? [] : [[realClipboard, "the browser's own clipboard takes the copies (Chromium only): ok"]]),
  [localDraft, "an untitled local draft: the editor's own file name, and no licence claimed: ok"],
  [shortWindows, 'short computer windows: the close button is in reach; one line under the list: ok'],
  [matrix, 'window sizes, colour schemes, languages: ok']
);
