// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Lyrics are never in a cheer file and are remembered per song in one browser only, so a new device
// watches a community chart without them. Watching one, the list starts with one line, the same on a computer
// and a phone: "没有歌词 [在线查找]". Opening the chart sends nothing to LRCLIB; one click looks the song up
// (title, artist and length only). A sure synced match is used at once and remembered for the song, the focus
// going on to play; anything else opens the lyrics dialog with what was found already in it, with no second
// lookup. Loading lyrics while only watching keeps the published file (?cheer=), not a draft. The list starts
// at the top on every layout. LRCLIB is a local stand-in: nothing leaves the machine. Synthetic lines only.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube, SONG_A } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, tablet, phone, locales, colorSchemes, reducedMotion, engineOwnErrors, assertAccessibleNames, launchBrowser } = require('./browser-matrix.cjs');
const { openMenu } = require('./watch-toolbar-browser.cjs');
const { watchHref } = require('../tools/build-pages');
const { PREFIX } = require('../lib/drafts');

const CHART = 'cheers/合成组合/无声之歌/合成作者.cheer.json';
const SONG = { title: '无声之歌', artist: '合成组合', duration: 180 };
const LRC = '[00:05.00]合成第一句\n[00:15.00]合成第二句\n[00:35.00]合成第三句\n';
const PLAIN = '合成第一句\n合成第二句';
const engine = process.env.BROWSER || 'chromium';
const PASTED = '[00:06.00]手动粘贴的合成句\n[00:20.00]手动粘贴的第二句\n';
const CACHE = 'cheerbook.editor.lyrics.v1';
const message = (locale, key) => { const entry = require('../i18n/' + locale + '/editor.json').messages[key]; return entry.text ?? entry; };
const zh = key => message(locales[0], key);
const mobile = { isMobile: true, hasTouch: true };

// ---------------------------------------------------------------------------------------------
// The stand-in for lrclib.net. Every request is recorded (preflights apart); `mode` decides the answer.

const record = (over = {}) => ({
  id: 101, trackName: SONG.title, artistName: SONG.artist, albumName: '合成专辑', duration: SONG.duration,
  instrumental: false, plainLyrics: PLAIN, syncedLyrics: LRC, ...over,
});
const CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Expose-Headers': 'Retry-After',
};

function lrclib(mode = 'found') {
  const stand = { mode, calls: [], held: [] };
  let called;
  stand.called = new Promise(resolve => { called = resolve; });
  stand.answer = route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(request.url()), headers = request.headers();
    stand.calls.push({
      path: url.pathname, query: Object.fromEntries(url.searchParams),
      client: headers['lrclib-client'] || null, cookie: headers.cookie || null, referer: headers.referer || null,
    });
    called();
    const json = (status, body, extra = {}) => route.fulfill({ status, headers: { ...CORS, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
    const get = url.pathname === '/api/get';
    const missing = () => json(404, { code: 404, name: 'TrackNotFound' });
    switch (stand.mode) {
      case 'hold': stand.held.push(() => json(200, record())); return undefined;
      case 'offline': return route.abort('internetdisconnected');
      case 'busy': return json(429, { message: 'slow down' }, { 'Retry-After': '30' });
      case 'none': return get ? missing() : json(200, []);
      case 'plain': return get ? json(200, record({ syncedLyrics: null })) : json(200, [record({ syncedLyrics: null })]);
      case 'instrumental': return get ? json(200, record({ instrumental: true, syncedLyrics: null, plainLyrics: null })) : json(200, []);
      // Every search answers with the same two records (as LRCLIB does for a title asked two ways): listed once each.
      case 'near': return get ? missing() : json(200, [record({ id: 202, artistName: '别的合成歌手' }), record({ id: 203, artistName: '合成翻唱', duration: 181 })]);
      default: return get ? json(200, record()) : json(200, [record()]);
    }
  };
  return stand;
}

// ---------------------------------------------------------------------------------------------
// The page.

/** A new browser on the watch page of `chart` (a chart with a YouTube video when `video`, answered locally). */
async function open(browser, origin, stand, options = {}, { chart = CHART, video = false } = {}) {
  const context = await browser.newContext({ viewport: desktop[0], locale: locales[0], colorScheme: colorSchemes[0], ...options });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.hostname === 'lrclib.net') return stand.answer(route);
    return route.abort();
  });
  if (video) await youtube(context);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  // The browser logs a failed load by itself (the stand-in's 404 and 429, the dropped connection): those
  // are not the page's errors. Anything else is, but for the one an engine reports by itself beside a video.
  const errors = [], ignore = engineOwnErrors(engine, video);
  page.on('pageerror', error => { if (!ignore.includes(error.message)) errors.push(error.message); });
  page.on('console', entry => {
    if (entry.type() === 'error' && !entry.location().url.startsWith('https://lrclib.net/')) errors.push(entry.text() + ' ' + entry.location().url);
  });
  await watch(page, origin, chart);
  if (video) await page.locator('#editor[data-video="frame"] #video-frame iframe').waitFor();
  return { context, page, assertNoErrors: () => assert.deepEqual(errors, [], '页面出现错误：' + errors.join('\n')) };
}

async function watch(page, origin, chart = CHART) {
  await page.goto(origin + watchHref(chart, locales[0]));
  await page.waitForFunction(() => {
    const root = document.querySelector('#editor');
    return root?.dataset.ready === 'true' && root.dataset.mode === 'watch' && root.inert === false && document.querySelector('#timeline .row');
  });
}

const bar = page => page.evaluate(() => {
  const line = document.querySelector('#watch-lyrics');
  if (!line) return { shown: false };
  const button = line.querySelector('button'), box = line.getBoundingClientRect(), list = document.querySelector('.ed-lyrics').getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(button);
  const rows = [...range.getClientRects()].filter(rect => rect.width > 0)
    .filter((rect, i, all) => all.findIndex(other => Math.abs(other.top - rect.top) < rect.height / 2) === i);
  return {
    shown: line.checkVisibility(), label: line.querySelector('span')?.textContent, button: button?.textContent,
    id: button?.id, title: button?.getAttribute('title'), busy: button?.getAttribute('aria-busy'), disabled: !!button?.disabled,
    describedBy: button?.getAttribute('aria-describedby'), lines: rows.length,
    top: box.top - list.top, bottom: box.bottom, right: box.right, width: innerWidth, spills: line.scrollWidth > line.clientWidth + 1,
    firstRow: document.querySelector('#timeline .row').getBoundingClientRect().top,
    labelLeft: line.querySelector('span')?.getBoundingClientRect().left, wordsLeft: document.querySelector('#timeline .row .tag')?.getBoundingClientRect().left,
  };
});

const lyricRows = page => page.locator('#timeline .row.line .text').allTextContents();
const draftKeys = page => page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix)), PREFIX);
const cached = page => page.evaluate(key => Object.values(JSON.parse(localStorage.getItem(key)) || {}).map(entry => entry.text), CACHE);
const address = page => Object.fromEntries(new URL(page.url()).searchParams);

async function find(page) {
  await page.locator('#watch-lyrics-find').click();
}

/** The dialog the lookup opened, once its result is written. */
async function dialogSays(page, text) {
  await page.locator('#lyrics-dialog[open]').waitFor();
  await page.waitForFunction(text => document.querySelector('#lyrics-result').textContent === text, text);
}

async function closeDialog(page) {
  await page.locator('#lyrics-dialog [data-close]').click();
  await page.locator('#lyrics-dialog').waitFor({ state: 'hidden' });
}

/** The published file is still the one shown: its address, and no draft written for it. */
async function stillPublished(page, where) {
  assert.ok(address(page).cheer && !address(page).draft, `${where}: the address still opens the published file (${page.url()})`);
  assert.deepEqual(await draftKeys(page), [], `${where}: loading lyrics while watching writes no draft`);
}

// ---------------------------------------------------------------------------------------------
// The cases.

const cases = {
  // A new browser: nothing sent on opening, on any layout; the bar is there, at the list's top, lined up with the
  // cheers' words (a phone's within the rows' 2px start line); the list starts right under it.
  async quietOnOpen(browser, origin) {
    for (const [name, options, chart] of [
      ['desktop', { viewport: desktop[0] }], ['desktop beside a video', { viewport: desktop[0] }, SONG_A.path.slice(1)],
      ['tablet', { viewport: tablet.portrait, hasTouch: true }],
      ['phone', { viewport: phone.portrait, ...mobile }], ['phone landscape', { viewport: phone.landscape, ...mobile }],
    ]) {
      const stand = lrclib();
      const { context, page, assertNoErrors } = await open(browser, origin, stand, options, { chart, video: !!chart });
      try {
        await page.waitForLoadState('networkidle');
        assert.equal(stand.calls.length, 0, `${name}: opening a chart sends nothing to LRCLIB`);
        const line = await bar(page);
        assert.ok(line.shown, `${name}: the no-lyrics line is shown`);
        assert.equal(line.label, zh('editor.timeline.noLyrics'));
        assert.equal(line.button, zh('editor.lyrics.lookup'));
        assert.equal(line.title, zh('editor.lyrics.lookupPrivacy'), `${name}: the button's title says what is sent`);
        assert.equal(line.lines, 1, `${name}: the button stays on one line`);
        assert.ok(!line.spills && line.right <= line.width, `${name}: the line stays inside the window`);
        assert.ok(line.top <= 8, `${name}: the line is at the list's top (${line.top})`);
        assert.ok(line.firstRow - line.bottom <= 12, `${name}: the first cheer follows right under it (${line.firstRow} / ${line.bottom})`);
        assert.ok(Math.abs(line.labelLeft - line.wordsLeft) <= 2.5, `${name}: “没有歌词” starts where the cheers' words do (${line.labelLeft} / ${line.wordsLeft})`);
        assert.equal(await page.locator('#watch-note').count(), 0, `${name}: no second note about lyrics`);
        assertNoErrors();
      } finally {
        await context.close();
      }
    }
  },

  // One click with a sure match: the lyrics are shown and remembered, the focus is on play, the file stays the
  // published one. Opened again in the same browser they are back, with nothing sent.
  async oneClick(browser, origin) {
    for (const [name, options] of [
      ['desktop', { viewport: desktop[0], reducedMotion: reducedMotion[1] }], ['phone', { viewport: phone.portrait, colorScheme: colorSchemes[1], ...mobile }],
    ]) {
      const stand = lrclib('found');
      const { context, page, assertNoErrors } = await open(browser, origin, stand, options);
      try {
        await find(page);
        await page.waitForFunction(() => document.querySelector('#editor').dataset.lyrics === 'timed');
        assert.deepEqual(await lyricRows(page), ['合成第一句', '合成第二句', '合成第三句'], `${name}: the lyrics are shown`);
        assert.equal(stand.calls.length, 1, `${name}: one request`);
        const [call] = stand.calls;
        assert.equal(call.path, '/api/get');
        assert.deepEqual(call.query, { track_name: SONG.title, artist_name: SONG.artist, duration: String(SONG.duration) }, `${name}: only the title, artist and length are sent`);
        assert.equal(call.client, 'CheerBook-editor/1');
        assert.ok(!call.cookie && !call.referer, `${name}: no cookie or referrer`);
        assert.equal(await page.locator('#lyrics-dialog').evaluate(dialog => dialog.open), false, `${name}: no dialog`);
        assert.equal((await bar(page)).shown, false, `${name}: the no-lyrics line is gone`);
        await page.waitForFunction(() => document.activeElement?.id === 'play');
        assert.deepEqual(await cached(page), [LRC], `${name}: remembered for the song`);
        await stillPublished(page, name);
        if (options.reducedMotion === reducedMotion[1]) {
          const moving = await page.evaluate(() => document.getAnimations()
            .filter(motion => motion.playState === 'running' && motion.effect?.target?.closest?.('.ed-lyrics')).length);
          assert.equal(moving, 0, `${name}: with reduced motion nothing in the list moves`);
        }
        await watch(page, origin);
        await page.waitForFunction(() => document.querySelector('#editor').dataset.lyrics === 'timed');
        assert.deepEqual(await lyricRows(page), ['合成第一句', '合成第二句', '合成第三句'], `${name}: opened again, the lyrics are back`);
        assert.equal(stand.calls.length, 1, `${name}: opened again, nothing is sent`);
        assert.equal((await bar(page)).shown, false);
        assertNoErrors();
      } finally {
        await context.close();
      }
    }
  },

  // Only near matches: the dialog opens with them listed once each and the focus on the first; nothing more is sent.
  async nearMatches(browser, origin) {
    const stand = lrclib('near');
    const { context, page, assertNoErrors } = await open(browser, origin, stand);
    try {
      await find(page);
      await dialogSays(page, zh('editor.lyrics.nearMatches'));
      const sent = stand.calls.length;
      assert.ok(sent >= 2, 'the exact lookup and the searches were sent');
      const choices = await page.locator('#lyrics-candidates button').allTextContents();
      assert.equal(choices.length, 2, 'each record is listed once: ' + choices.join(' | '));
      assert.ok(choices[0].includes('别的合成歌手') && choices[1].includes('合成翻唱'));
      assert.equal(await page.locator('#lyrics-text').inputValue(), '', 'a near match is not filled in by itself');
      await page.waitForFunction(() => document.activeElement === document.querySelector('#lyrics-candidates button'));
      await page.locator('#lyrics-candidates button').first().click();
      await page.locator('#lyrics-apply').click();
      await page.locator('#lyrics-dialog').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.querySelector('#editor').dataset.lyrics === 'timed');
      assert.deepEqual(await lyricRows(page), ['合成第一句', '合成第二句', '合成第三句']);
      await page.waitForFunction(() => document.activeElement?.id === 'play');
      assert.equal(stand.calls.length, sent, 'the dialog, a choice and its lyrics sent nothing more');
      await stillPublished(page, 'near match');
      assertNoErrors();
    } finally {
      await context.close();
    }
  },

  // Nothing usable for sure: the dialog says why; no lyrics are used; closing it gives the focus back to the button.
  async failures(browser, origin) {
    const stand = lrclib();
    const { context, page, assertNoErrors } = await open(browser, origin, stand);
    try {
      for (const [mode, key, filled] of [
        ['none', 'editor.lyrics.noMatch', ''], ['busy', 'editor.lyrics.lookupBusy', ''], ['offline', 'editor.lyrics.lookupOffline', ''],
        ['plain', 'editor.lyrics.foundPlain', PLAIN], ['instrumental', 'editor.lyrics.instrumental', ''],
      ]) {
        stand.mode = mode;
        const before = stand.calls.length;
        await find(page);
        await dialogSays(page, zh(key));
        assert.equal(await page.locator('#lyrics-text').inputValue(), filled, `${mode}: what the dialog holds`);
        if (mode === 'busy') assert.equal(stand.calls.length - before, 1, 'busy: one request, no waiting 30 s');
        await closeDialog(page);
        await page.waitForFunction(() => document.activeElement?.id === 'watch-lyrics-find');
        assert.equal(await page.locator('#editor').getAttribute('data-lyrics'), 'none', `${mode}: no lyrics were used`);
        const line = await bar(page);
        assert.ok(line.shown && line.button === zh('editor.lyrics.lookup') && line.busy === null, `${mode}: the line is back as it was`);
      }
      assert.deepEqual(await cached(page), []);
      await stillPublished(page, 'failures');
      assertNoErrors();
    } finally {
      await context.close();
    }
  },

  // While a lookup runs: the button says so (not disabled), a second click sends nothing, and lyrics loaded by
  // hand meanwhile are not replaced by the late answer.
  async lateAnswer(browser, origin) {
    const stand = lrclib('hold');
    const { context, page, assertNoErrors } = await open(browser, origin, stand);
    try {
      await find(page);
      await page.waitForFunction(() => document.querySelector('#watch-lyrics-find')?.getAttribute('aria-busy') === 'true');
      await stand.called;
      const line = await bar(page);
      assert.equal(line.button, zh('editor.lyrics.searching'));
      assert.equal(line.disabled, false, 'busy, not disabled: the focus stays');
      // A second click while looking: counted at the end, after the steps below gave a request time to arrive.
      await find(page);
      await page.locator('#more-button').click();
      await page.locator('#open-lyrics').click();
      await page.locator('#lyrics-dialog[open]').waitFor();
      await page.locator('#lyrics-text').fill(PASTED);
      await page.locator('#lyrics-apply').click();
      await page.locator('#lyrics-dialog').waitFor({ state: 'hidden' });
      for (const answer of stand.held) await answer().catch(() => {});
      // The lookup is over (dropped or answered) once the button is no longer busy.
      await page.waitForFunction(() => !document.querySelector('#watch-lyrics-find').hasAttribute('aria-busy'));
      assert.deepEqual(await lyricRows(page), ['手动粘贴的合成句', '手动粘贴的第二句'], 'the late answer does not replace lyrics loaded meanwhile');
      assert.equal(stand.calls.length, 1, 'a second click while looking sent nothing');
      assertNoErrors();
    } finally {
      await context.close();
    }
  },

  // The song renamed while a lookup runs: the answer is for the old name, so it is neither used nor remembered for
  // the new one, and no dialog opens over the editing.
  async renamedMeanwhile(browser, origin) {
    const stand = lrclib('hold');
    const { context, page, assertNoErrors } = await open(browser, origin, stand);
    try {
      await find(page);
      await stand.called;
      await openMenu(page);
      await page.locator('#mode-edit').click();
      await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
      await page.locator('#song-summary').click();
      await page.locator('#song-title').fill('合成改名');
      await page.locator('#song-done').click();
      for (const answer of stand.held) await answer().catch(() => {});
      await page.waitForFunction(() => !document.querySelector('#watch-lyrics-find').hasAttribute('aria-busy'));
      assert.equal(await page.locator('#editor').getAttribute('data-lyrics'), 'none', 'the old name’s lyrics are not used');
      assert.deepEqual(await cached(page), [], 'nor remembered for the new name');
      assert.equal(await page.locator('#lyrics-dialog').evaluate(dialog => dialog.open), false);
      assertNoErrors();
    } finally {
      await context.close();
    }
  },

  // The dialog's own "在线查找" while watching keeps the published file too; an edit afterwards saves a draft with them.
  async dialogKeepsFile(browser, origin) {
    const stand = lrclib('found');
    const { context, page, assertNoErrors } = await open(browser, origin, stand);
    try {
      await page.locator('#more-button').click();
      await page.locator('#open-lyrics').click();
      await page.locator('#lyrics-online').click();
      await page.waitForFunction(text => document.querySelector('#lyrics-text').value === text, LRC);
      await page.locator('#lyrics-apply').click();
      await page.locator('#lyrics-dialog').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.querySelector('#editor').dataset.lyrics === 'timed');
      await stillPublished(page, 'dialog');
      assert.deepEqual(await cached(page), [LRC]);
      await openMenu(page);
      await page.locator('#mode-edit').click();
      await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
      await page.locator('#song-summary').click();
      await page.locator('#song-title').fill('合成改名');
      await page.locator('#song-done').click();
      await page.waitForFunction(prefix => Object.keys(localStorage).some(key => key.startsWith(prefix)), PREFIX);
      const [key] = await draftKeys(page);
      await page.waitForFunction(([key, text]) => JSON.parse(localStorage.getItem(key))?.lyricsText === text, [key, LRC]);
      assertNoErrors();
    } finally {
      await context.close();
    }
  },

  // Every language: the words are the catalogue's, the button fits a phone on one line, every control is named.
  async languages(browser, origin) {
    for (const [i, locale] of locales.entries()) {
      for (const options of [{ viewport: phone.portrait, ...mobile }, { viewport: desktop[2] }]) {
        const where = `${locale} ${options.viewport.width}x${options.viewport.height}`;
        const { context, page, assertNoErrors } = await open(browser, origin, lrclib(), { ...options, locale, colorScheme: colorSchemes[i % 2] });
        try {
          await page.waitForFunction(locale => document.documentElement.lang === locale, locale);
          const line = await bar(page);
          assert.ok(line.shown, where);
          assert.equal(line.label, message(locale, 'editor.timeline.noLyrics'), where);
          assert.equal(line.button, message(locale, 'editor.lyrics.lookup'), where);
          assert.equal(line.title, message(locale, 'editor.lyrics.lookupPrivacy'), where);
          assert.equal(line.describedBy, 'watch-lyrics-label', where + ': read out with the line it belongs to');
          assert.equal(line.lines, 1, where + ': the button stays on one line');
          assert.ok(!line.spills && line.right <= line.width, where + ': inside the window');
          await assertAccessibleNames(page);
          assertNoErrors();
        } finally {
          await context.close();
        }
      }
    }
  },
};

async function main() {
  const { work, out } = build();
  let browser, server;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await launchBrowser(pw, process.env.BROWSER);
    for (const [name, run] of Object.entries(cases)) {
      if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) continue;
      try {
        await run(browser, origin);
        console.log('PASS', name);
      } catch (error) {
        console.error('FAIL', name, error);
        process.exitCode = 1;
      }
    }
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
