'use strict'; // A fresh browser has no lyrics. Use synthetic local replies to exercise lookup while watching a published chart.
const {
  assert,
  expectAll,
  engine,
  namedCases,
  youtube,
  SONG_A,
  desktop,
  tablet,
  phone,
  locales,
  colorSchemes,
  reducedMotion,
  phrase,
  collectPageErrors,
  engineOwnErrors,
  assertAccessibleNames,
  withPage,
  closeLyricsDialog,
  steps,
  focusedOn,
  visible,
  fillIn,
  inLanguage,
  waitFor,
  inputValue,
  attrOf,
} = require('./browser-page.cjs');
const { editFromMenu, renameSong } = require('./watch-toolbar-browser.cjs'),
  { watchHref } = require('../tools/build-pages'),
  { PREFIX } = require('../lib/drafts');
const CHART = 'cheers/合成组合/无声之歌/合成作者.cheer.json',
  SONG = { title: '无声之歌', artist: '合成组合', duration: 180 };
const LRC = '[00:05.00]合成第一句\n[00:15.00]合成第二句\n[00:35.00]合成第三句\n';
const PLAIN = '合成第一句\n合成第二句',
  PASTED = '[00:06.00]手动粘贴的合成句\n[00:20.00]手动粘贴的第二句\n',
  CACHE = 'cheerbook.editor.lyrics.v1';
const message = (locale, key) => phrase(locale, 'editor', key),
  zh = key => message(locales[0], key);
const mobile = { isMobile: true, hasTouch: true };
// Simulate LRCLIB locally and record requests except preflights.
const record = (over = {}) => ({
  id: 101,
  trackName: SONG.title,
  artistName: SONG.artist,
  albumName: '合成专辑',
  duration: SONG.duration,
  instrumental: false,
  plainLyrics: PLAIN,
  syncedLyrics: LRC,
  ...over,
});
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Expose-Headers': 'Retry-After',
};
function lrclib(mode = 'found') {
  const { promise: called, resolve } = Promise.withResolvers(),
    held = [],
    stand = {
      mode,
      calls: [],
      called,
      async release(page) {
        for (const answer of held) await answer().catch(() => {});
        await page.waitForFunction(() => !document.querySelector('#watch-lyrics-find').hasAttribute('aria-busy')); // Answered or dropped.
      },
    };
  stand.answer = route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(request.url()),
      headers = request.headers();
    stand.calls.push({
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      client: headers['lrclib-client'] || null,
      cookie: headers.cookie || null,
      referer: headers.referer || null,
    });
    resolve();
    const json = (status, body, extra = {}) =>
      route.fulfill({
        status,
        headers: { ...CORS, 'Content-Type': 'application/json', ...extra },
        body: JSON.stringify(body),
      });
    const get = url.pathname === '/api/get',
      missing = () => json(404, { code: 404, name: 'TrackNotFound' });
    switch (stand.mode) {
      case 'hold':
        held.push(() => json(200, record()));
        return undefined;
      case 'offline':
        return route.abort('internetdisconnected');
      case 'busy':
        return json(429, { message: 'slow down' }, { 'Retry-After': '30' });
      case 'none':
        return get ? missing() : json(200, []);
      case 'plain':
        return get ? json(200, record({ syncedLyrics: null })) : json(200, [record({ syncedLyrics: null })]);
      case 'instrumental':
        return get ? json(200, record({ instrumental: true, syncedLyrics: null, plainLyrics: null })) : json(200, []);
      // Every search answers with the same two records (as LRCLIB does for a title asked two ways): listed once each.
      case 'near':
        return get
          ? missing()
          : json(200, [
              record({ id: 202, artistName: '别的合成歌手' }),
              record({ id: 203, artistName: '合成翻唱', duration: 181 }),
            ]);
      default:
        return get ? json(200, record()) : json(200, [record()]);
    }
  };
  return stand;
}
// Page setup.
/** A new browser on the watch page of `chart` (a chart with a YouTube video when `video`, answered locally). */
async function open(browser, origin, stand, options = {}, { chart = CHART, video = false } = {}) {
  const context = await browser.newContext({
    viewport: desktop[0],
    locale: locales[0],
    colorScheme: colorSchemes[0],
    ...options,
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    return url.hostname === 'lrclib.net' ? stand.answer(route) : route.abort();
  });
  if (video) await youtube(context);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = collectPageErrors(page, {
    // Exclude expected network failures and the known engine warning. Keep unexpected page errors.
    ignore: engineOwnErrors(engine, video),
    expectedFailure: url => url.startsWith('https://lrclib.net/'),
  });
  await watch(page, origin, chart);
  if (video) await visible(page, '#editor[data-video="frame"] #video-frame iframe');
  return { context, page, assertNoErrors: () => assert.deepEqual(errors, [], '页面出现错误：' + errors.join('\n')) };
}
async function watch(page, origin, chart = CHART) {
  await page.goto(origin + watchHref(chart, locales[0]));
  await page.waitForFunction(() => {
    const root = document.querySelector('#editor');
    return (
      root?.dataset.ready === 'true' &&
      root.dataset.mode === 'watch' &&
      root.inert === false &&
      document.querySelector('#timeline .row')
    );
  });
}
const bar = page =>
  page.evaluate(() => {
    const line = document.querySelector('#watch-lyrics');
    if (!line) return { shown: false };
    const button = line.querySelector('button'),
      box = line.getBoundingClientRect(),
      list = document.querySelector('.ed-lyrics').getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(button);
    const rows = [...range.getClientRects()]
      .filter(rect => rect.width > 0)
      .filter((rect, i, all) => all.findIndex(other => Math.abs(other.top - rect.top) < rect.height / 2) === i);
    return {
      shown: line.checkVisibility(),
      label: line.querySelector('span')?.textContent,
      button: button?.textContent,
      id: button?.id,
      title: button?.getAttribute('title'),
      busy: button?.getAttribute('aria-busy'),
      disabled: !!button?.disabled,
      describedBy: button?.getAttribute('aria-describedby'),
      lines: rows.length,
      top: box.top - list.top,
      bottom: box.bottom,
      right: box.right,
      width: innerWidth,
      spills: line.scrollWidth > line.clientWidth + 1,
      firstRow: document.querySelector('#timeline .row').getBoundingClientRect().top,
      labelLeft: line.querySelector('span')?.getBoundingClientRect().left,
      wordsLeft: document.querySelector('#timeline .row .tag')?.getBoundingClientRect().left,
    };
  });
async function lyricRows(page) {
  await page.locator('#editor[data-lyrics="timed"]').waitFor({ state: 'attached' }); // Hiding can precede close and lyric application.
  return page.locator('#timeline .row.line .text').allTextContents();
}
const draftKeys = page =>
  page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix)), PREFIX);
const cached = page =>
  page.evaluate(key => Object.values(JSON.parse(localStorage.getItem(key)) || {}).map(entry => entry.text), CACHE);
const address = page => Object.fromEntries(new URL(page.url()).searchParams);
async function find(page) {
  await page.locator('#watch-lyrics-find').click();
}
/** The dialog the lookup opened, once its result is written. */ async function dialogSays(page, text) {
  await steps(
    page,
    [visible, '#lyrics-dialog[open]'],
    [waitFor, text => document.querySelector('#lyrics-result').textContent === text, text]
  );
}
/** The published file is still the one shown: its address, and no draft written for it. */ async function stillPublished(
  page,
  where
) {
  assert.ok(
    address(page).cheer && !address(page).draft,
    `${where}: the address still opens the published file (${page.url()})`
  );
  assert.deepEqual(await draftKeys(page), [], `${where}: loading lyrics while watching writes no draft`);
}
// Lookup scenarios.
const cases = {
  async quietOnOpen(browser, origin) {
    // Without lyrics align lookup to the cheer text above row one.
    for (const [name, options, chart] of [
      ['desktop', { viewport: desktop[0] }],
      ['desktop beside a video', { viewport: desktop[0] }, SONG_A.path.slice(1)],
      ['tablet', { viewport: tablet.portrait, hasTouch: true }],
      ['phone', { viewport: phone.portrait, ...mobile }],
      ['phone landscape', { viewport: phone.landscape, ...mobile }],
    ]) {
      const stand = lrclib();
      await withPage(open(browser, origin, stand, options, { chart, video: !!chart }), async page => {
        await page.waitForLoadState('networkidle');
        assert.equal(stand.calls.length, 0, `${name}: opening a chart sends nothing to LRCLIB`);
        const line = await bar(page);
        assert.ok(line.shown, `${name}: the no-lyrics line is shown`);
        expectAll.equal(line.label, zh('editor.timeline.noLyrics')).equal(line.button, zh('editor.lyrics.lookup'));
        assert.equal(line.title, zh('editor.lyrics.lookupPrivacy'), `${name}: the button's title says what is sent`);
        assert.equal(line.lines, 1, `${name}: the button stays on one line`);
        assert.ok(!line.spills && line.right <= line.width, `${name}: the line stays inside the window`);
        assert.ok(line.top <= 8, `${name}: the line is at the list's top (${line.top})`);
        assert.ok(
          line.firstRow - line.bottom <= 12,
          `${name}: the first cheer follows right under it (${line.firstRow} / ${line.bottom})`
        );
        assert.ok(
          Math.abs(line.labelLeft - line.wordsLeft) <= 2.5,
          `${name}: “没有歌词” starts where the cheers' words do (${line.labelLeft} / ${line.wordsLeft})`
        );
        assert.equal(await page.locator('#watch-note').count(), 0, `${name}: no second note about lyrics`);
      });
    }
  },
  async oneClick(browser, origin) {
    // Restore a confident match without a new lookup or local chart copy.
    for (const [name, options] of [
      ['desktop', { viewport: desktop[0], reducedMotion: reducedMotion[1] }],
      ['phone', { viewport: phone.portrait, colorScheme: colorSchemes[1], ...mobile }],
    ]) {
      const stand = lrclib('found');
      await withPage(open(browser, origin, stand, options), async page => {
        assert.deepEqual(
          await steps(page, find, lyricRows),
          ['合成第一句', '合成第二句', '合成第三句'],
          `${name}: the lyrics are shown`
        );
        assert.equal(stand.calls.length, 1, `${name}: one request`);
        const [call] = stand.calls;
        assert.equal(call.path, '/api/get');
        assert.deepEqual(
          call.query,
          { track_name: SONG.title, artist_name: SONG.artist, duration: String(SONG.duration) },
          `${name}: only the title, artist and length are sent`
        );
        expectAll
          .equal(call.client, 'CheerBook-editor/1')
          .ok(!call.cookie && !call.referer, `${name}: no cookie or referrer`);
        assert.equal(await page.locator('#lyrics-dialog').evaluate(dialog => dialog.open), false, `${name}: no dialog`);
        assert.equal((await bar(page)).shown, false, `${name}: the no-lyrics line is gone`);
        assert.deepEqual(await steps(page, [focusedOn, 'play'], cached), [LRC], `${name}: remembered for the song`);
        await stillPublished(page, name);
        if (options.reducedMotion === reducedMotion[1]) {
          const moving = await page.evaluate(
            () =>
              document
                .getAnimations()
                .filter(motion => motion.playState === 'running' && motion.effect?.target?.closest?.('.ed-lyrics'))
                .length
          );
          assert.equal(moving, 0, `${name}: with reduced motion nothing in the list moves`);
        }
        assert.deepEqual(
          await steps(page, [watch, origin], lyricRows),
          ['合成第一句', '合成第二句', '合成第三句'],
          `${name}: opened again, the lyrics are back`
        );
        expectAll
          .equal(stand.calls.length, 1, `${name}: opened again, nothing is sent`)
          .equal((await bar(page)).shown, false);
      });
    }
  },
  async nearMatches(browser, origin) {
    // Show each near match once, focus the first and send nothing else.
    const stand = lrclib('near');
    await withPage(open(browser, origin, stand), async page => {
      await find(page);
      await dialogSays(page, zh('editor.lyrics.nearMatches'));
      const sent = stand.calls.length;
      assert.ok(sent >= 2, 'the exact lookup and the searches were sent');
      const choices = await page.locator('#lyrics-candidates button').allTextContents();
      assert.equal(choices.length, 2, 'each record is listed once: ' + choices.join(' | '));
      assert.ok(choices[0].includes('别的合成歌手') && choices[1].includes('合成翻唱'));
      assert.equal(await inputValue(page, '#lyrics-text'), '', 'a near match is not filled in by itself');
      await page.waitForFunction(() => document.activeElement === document.querySelector('#lyrics-candidates button'));
      await page.locator('#lyrics-candidates button').first().click();
      assert.deepEqual(await steps(page, [closeLyricsDialog, '#lyrics-apply'], lyricRows), [
        '合成第一句',
        '合成第二句',
        '合成第三句',
      ]);
      await focusedOn(page, 'play');
      assert.equal(stand.calls.length, sent, 'the dialog, a choice and its lyrics sent nothing more');
      await stillPublished(page, 'near match');
    });
  },
  async failures(browser, origin) {
    // Explain unusable results, apply nothing and restore focus on close.
    const stand = lrclib();
    await withPage(open(browser, origin, stand), async page => {
      for (const [mode, key, filled, paste] of [
        ['none', 'editor.lyrics.noMatch', ''],
        ['busy', 'editor.lyrics.lookupBusy', ''],
        ['offline', 'editor.lyrics.lookupOffline', ''],
        ['plain', 'editor.lyrics.foundPlain', PLAIN],
        ['instrumental', 'editor.lyrics.instrumental', ''],
        ['plain', 'editor.lyrics.preserveEdits', PASTED, true],
      ]) {
        stand.mode = mode;
        const before = stand.calls.length;
        if (paste)
          await page.locator('#lyrics-dialog').evaluate(
            (dialog, text) =>
              dialog.addEventListener(
                'focusin',
                () => {
                  // Focus before speech.
                  const field = dialog.querySelector('#lyrics-text');
                  field.setRangeText(text);
                  field.dispatchEvent(new Event('input', { bubbles: true }));
                },
                { once: true }
              ),
            PASTED
          );
        await find(page);
        assert.equal(
          await steps(page, [dialogSays, zh(key)], [inputValue, '#lyrics-text']),
          filled,
          `${mode}: what the dialog holds`
        );
        if (mode === 'busy') assert.equal(stand.calls.length - before, 1, 'busy: one request, no waiting 30 s');
        await steps(page, closeLyricsDialog, [focusedOn, 'watch-lyrics-find']);
        assert.equal(await attrOf(page, '#editor', 'data-lyrics'), 'none', `${mode}: no lyrics were used`);
        const line = await bar(page);
        assert.ok(
          line.shown && line.button === zh('editor.lyrics.lookup') && line.busy === null,
          `${mode}: the line is back as it was`
        );
      }
      assert.deepEqual(await cached(page), []);
      await stillPublished(page, 'failures');
    });
  },
  async lateAnswer(browser, origin) {
    // Suppress duplicates. Late replies must preserve manually loaded lyrics.
    const stand = lrclib('hold');
    await withPage(open(browser, origin, stand), async page => {
      await steps(page, find, [
        waitFor,
        () => document.querySelector('#watch-lyrics-find')?.getAttribute('aria-busy') === 'true',
      ]);
      await stand.called;
      const line = await bar(page);
      expectAll
        .equal(line.button, zh('editor.lyrics.searching'))
        .equal(line.disabled, false, 'busy, not disabled: the focus stays');
      await steps(page, find, '#more-button', '#open-lyrics', [visible, '#lyrics-dialog[open]']); // Check for a second request after it had time to land.
      await steps(page, [fillIn, '#lyrics-text', PASTED], [closeLyricsDialog, '#lyrics-apply']);
      await stand.release(page);
      assert.deepEqual(
        await lyricRows(page),
        ['手动粘贴的合成句', '手动粘贴的第二句'],
        'the late answer does not replace lyrics loaded meanwhile'
      );
      assert.equal(stand.calls.length, 1, 'a second click while looking sent nothing');
    });
  },
  async renamedMeanwhile(browser, origin) {
    // A rename rules out both displaying and saving the result.
    const stand = lrclib('hold');
    await withPage(open(browser, origin, stand), async page => {
      await find(page);
      await stand.called;
      await steps(page, editFromMenu, [renameSong, '合成改名', '#song-done']);
      await stand.release(page);
      assert.equal(await attrOf(page, '#editor', 'data-lyrics'), 'none', 'the old name’s lyrics are not used');
      assert.deepEqual(await cached(page), [], 'nor remembered for the new name');
      assert.equal(await page.locator('#lyrics-dialog').evaluate(dialog => dialog.open), false);
    });
  },
  async dialogKeepsFile(browser, origin) {
    // 在线查找 preserves the published chart until an edit saves both in a draft.
    await withPage(open(browser, origin, lrclib('found')), async page => {
      await steps(page, '#more-button', '#open-lyrics', '#lyrics-online');
      await steps(
        page,
        [waitFor, text => document.querySelector('#lyrics-text').value === text, LRC],
        [closeLyricsDialog, '#lyrics-apply']
      );
      await page.waitForFunction(() => document.querySelector('#editor').dataset.lyrics === 'timed');
      assert.deepEqual(await steps(page, [stillPublished, 'dialog'], cached), [LRC]);
      await steps(page, editFromMenu, [renameSong, '合成改名', '#song-done']);
      const [key] = await steps(
        page,
        [waitFor, prefix => Object.keys(localStorage).some(key => key.startsWith(prefix)), PREFIX],
        draftKeys
      );
      await page.waitForFunction(
        ([key, text]) => JSON.parse(localStorage.getItem(key))?.lyricsText === text,
        [key, LRC]
      );
    });
  },
  async languages(browser, origin) {
    // All locales use catalog labels, a single-line phone button and named controls.
    for (const [i, locale] of locales.entries()) {
      for (const options of [{ viewport: phone.portrait, ...mobile }, { viewport: desktop[2] }]) {
        const where = `${locale} ${options.viewport.width}x${options.viewport.height}`;
        await withPage(
          open(browser, origin, lrclib(), { ...options, locale, colorScheme: colorSchemes[i % 2] }),
          async page => {
            const line = await steps(page, [inLanguage, locale], bar);
            assert.ok(line.shown, where);
            expectAll
              .equal(line.label, message(locale, 'editor.timeline.noLyrics'), where)
              .equal(line.button, message(locale, 'editor.lyrics.lookup'), where);
            assert.equal(line.title, message(locale, 'editor.lyrics.lookupPrivacy'), where);
            assert.equal(line.describedBy, 'watch-lyrics-label', where + ': read out with the line it belongs to');
            expectAll
              .equal(line.lines, 1, where + ': the button stays on one line')
              .ok(!line.spills && line.right <= line.width, where + ': inside the window');
            await assertAccessibleNames(page);
          }
        );
      }
    }
  },
};
namedCases(cases, async (browser, origin, run, name) => {
  try {
    await run(browser, origin);
    console.log('PASS', name);
  } catch (error) {
    console.error('FAIL', name, error);
    process.exitCode = 1;
  }
});
