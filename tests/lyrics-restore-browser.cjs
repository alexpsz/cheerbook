'use strict';
const {
  scriptErrors,
  assert,
  expectAll,
  namedCases,
  clickThrough,
  clickAndWait,
  visitChart,
  siteContext,
  refuseStorage,
  closeLyricsDialog,
  desktop,
  steps,
  visible,
  pressKey,
  fillIn,
  visit,
  reloadChart,
  textOf,
  readFrom,
  waitFor,
  inputValue,
} = require('./browser-page.cjs');
const { importFromMenu } = require('./drafts-browser.cjs'),
  { renameSong } = require('./watch-toolbar-browser.cjs');
const { PREFIX } = require('../lib/drafts'),
  draftKey = page => PREFIX + new URL(page.url()).searchParams.get('draft');
const CACHE = 'cheerbook.editor.lyrics.v1',
  A = 'Synthetic Song A',
  B = 'Synthetic Song B';
const A_LYRICS = '[00:02.00]Synthetic A first line\n[00:24.00]Synthetic A second line\n';
const B_LYRICS = '[00:04.00]Synthetic B first line\n[00:28.00]Synthetic B second line\n';
const A_KEY = 'syntheticgroup\nsyntheticsonga',
  B_KEY = 'syntheticgroup\nsyntheticsongb';
async function openChart(page, title, name = 'Version One') {
  await importFromMenu(page, title, { text: name, author: name, name });
  await page.waitForFunction(
    ([title, name]) =>
      document.querySelector('#song-summary .song-title')?.textContent === title &&
      document.querySelector('#status')?.textContent.includes(name + '.cheer.json'),
    [title, name]
  );
}
async function lyricsDialog(page) {
  await steps(page, '#more-button', '#open-lyrics', [visible, '#lyrics-text']);
  return page.locator('#lyrics-text');
}
async function applyFile(page, text) {
  const field = await lyricsDialog(page),
    [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#lyrics-file-button').click()]);
  await chooser.setFiles({ name: 'synthetic.lrc', mimeType: 'text/plain', buffer: Buffer.from(text) });
  assert.equal(
    await steps(
      page,
      [waitFor, text => document.querySelector('#lyrics-text').value === text, text],
      [inputValue, field]
    ),
    text
  );
  await closeLyricsDialog(page, '#lyrics-apply');
  await page.waitForFunction(
    text => document.querySelector('#timeline').textContent.includes(text),
    text.split(']')[1].split('\n')[0]
  );
}
async function importWithLyrics(page, title, lyrics, name) {
  await steps(page, [openChart, title, name], [applyFile, lyrics]);
}
async function clearLyrics(page) {
  await steps(page, [fillIn, await lyricsDialog(page), ''], '#lyrics-apply');
}
async function expectLyrics(page, text, message) {
  const field = await lyricsDialog(page);
  try {
    assert.equal(await field.inputValue(), text, message);
  } finally {
    await closeLyricsDialog(page);
  }
}
const stored = (page, key) => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
async function seedDraft(page, lyricsText, lyricsOwned = true) {
  await page.waitForFunction(key => !!localStorage.getItem(key), draftKey(page));
  await page.evaluate(
    ([key, lyricsText, lyricsOwned]) => {
      const draft = JSON.parse(localStorage.getItem(key));
      draft.lyricsText = lyricsText;
      if (lyricsOwned === null) delete draft.lyricsOwned;
      localStorage.setItem(key, JSON.stringify(draft));
    },
    [draftKey(page), lyricsText, lyricsOwned]
  );
  await reloadChart(page, A);
}

const cases = {
  async reopenClosingMenu(page) {
    await steps(page, '#more-button', [visible, '#pick-audio:focus'], [pressKey, 'Escape'], [pressKey, 'Enter']);
    await clickAndWait(page, '#open-lyrics', '#lyrics-dialog[open]');
  },
  async switchSongs(page) {
    assert.equal(
      (await steps(page, [importWithLyrics, A, A_LYRICS], [stored, CACHE]))?.[A_KEY]?.text,
      A_LYRICS,
      'A is cached from real file import'
    );
    await steps(page, [openChart, B], [expectLyrics, '', 'B starts without A’s lyrics'], [applyFile, B_LYRICS]);
    await steps(page, [openChart, A], [expectLyrics, A_LYRICS, 'A is restored after A → B → A']);
    await steps(page, [openChart, A, 'Version Two'], [expectLyrics, A_LYRICS, 'another A draft keeps A lyrics']);
  },
  async newBlank(page) {
    // “新建空白应援”沿用同一首歌的歌名、艺人、时长和歌词。无标题的空白页不带歌词。
    await importWithLyrics(page, A, A_LYRICS);
    const first = page.url();
    for (const [opener, button] of [
      ['#my-drafts', '#draft-new'],
      ['#open-more', '#new-chart'],
    ]) {
      await clickThrough(page, '#more-button', opener, button);
      await page.waitForFunction(
        title =>
          new URLSearchParams(location.search).has('new') &&
          document.querySelector('#editor')?.inert === false &&
          document.querySelector('#song-summary .song-title')?.textContent === title,
        A
      );
      await expectLyrics(page, A_LYRICS, button + ' starts another version of the song with its lyrics');
      assert.equal(await page.locator('#undo').isDisabled(), true);
      assert.equal(
        await page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix)).length, PREFIX),
        1,
        'carrying the lyrics over does not write a draft'
      );
      await page.goto(first);
      await page.waitForFunction(
        title =>
          document.querySelector('#editor')?.inert === false &&
          document.querySelector('#song-summary .song-title')?.textContent === title,
        A
      );
    }
    await page.goto(new URL('/editor/?new', first).href);
    await page.waitForFunction(
      () => document.querySelector('#editor')?.inert === false && document.querySelector('#song-summary .song-title')
    );
    assert.equal(await inputValue(page, '#song-title'), '');
    await expectLyrics(page, '', 'a blank page without a song has no lyrics');
  },
  async migratedEmpty(page) {
    await importWithLyrics(page, A, A_LYRICS);
    const key = draftKey(page);
    await page.waitForFunction(([key, text]) => JSON.parse(localStorage[key]).lyricsText === text, [key, A_LYRICS]);
    await page.evaluate(key => {
      localStorage['cheerbook.editor.draft.v1'] = JSON.stringify({
        chart: JSON.parse(localStorage[key]).chart,
        lyricsText: '',
      });
    }, key);
    await steps(
      page,
      [visit, new URL('/editor/', page.url()).href],
      [expectLyrics, A_LYRICS, 'the empty v1 field restores its same-song lyrics']
    );
    const migrated = await stored(page, draftKey(page));
    assert.ok(migrated.legacyDigest);
    assert.equal(Object.hasOwn(migrated, 'lyricsText'), false);
  },
  async reloadEmpty(page) {
    await importWithLyrics(page, A, A_LYRICS);
    await page.waitForFunction(
      ([key, text]) => JSON.parse(localStorage.getItem(key))?.lyricsText === text,
      [draftKey(page), A_LYRICS]
    );
    await steps(page, [seedDraft, undefined], [expectLyrics, A_LYRICS, 'a missing field falls back to the song cache']);
    await steps(
      page,
      [seedDraft, ''],
      [expectLyrics, '', 'explicitly cleared lyrics stay empty despite a populated song cache']
    );
    await steps(
      page,
      '#song-summary',
      [fillIn, '#song-title', 'Synthetic change'],
      [readFrom, () => dispatchEvent(new Event('beforeunload'))]
    );
    assert.equal((await stored(page, draftKey(page))).lyricsText, '');
  },
  async replaceEmptySameSong(page) {
    await openChart(page, A);
    await page.waitForFunction(
      ([key, title]) => JSON.parse(localStorage.getItem(key))?.chart.song.title === title,
      [draftKey(page), A]
    );
    const other = await page.context().newPage();
    try {
      await steps(other, [visitChart, page.url(), A], [applyFile, A_LYRICS]);
      await steps(
        page,
        [expectLyrics, '', 'the first tab still holds its own empty draft'],
        [openChart, A, 'Version Two']
      );
      await expectLyrics(page, A_LYRICS, 'opening another A draft can recover lyrics imported in this browser');
    } finally {
      await other.close();
    }
  },
  async correctTitle(page) {
    await importWithLyrics(page, A, A_LYRICS);
    const corrected = A + ' (Corrected)';
    await steps(
      page,
      [renameSong, corrected, '#song-done'],
      [expectLyrics, A_LYRICS, 'editing metadata preserves the current draft’s lyrics']
    );
    await steps(page, [openChart, B], [expectLyrics, '', 'the separately opened B chart never inherits A’s lyrics']);
    expectAll
      .equal((await stored(page, CACHE))?.[A_KEY]?.text, A_LYRICS)
      .equal((await stored(page, CACHE))?.[B_KEY], undefined);
    await steps(
      page,
      [openChart, corrected],
      [expectLyrics, A_LYRICS, 'the song can still be found by its corrected title']
    );
  },
  async explicitClear(page) {
    await steps(page, [importWithLyrics, A, A_LYRICS], clearLyrics);
    await steps(
      page,
      [waitFor, ([key, entry]) => !JSON.parse(localStorage.getItem(key))?.[entry], [CACHE, A_KEY]],
      [openChart, B],
      [openChart, A]
    );
    await page.waitForFunction(
      ([key, title]) => JSON.parse(localStorage.getItem(key))?.chart.song.title === title,
      [draftKey(page), A]
    );
    await steps(
      page,
      [reloadChart, A],
      [expectLyrics, '', 'lyrics explicitly cleared stay empty after switching away and reloading']
    );
  },
  async legacyUnknown(page) {
    await importWithLyrics(page, A, A_LYRICS);
    await page.waitForFunction(
      ([key, text]) => JSON.parse(localStorage.getItem(key))?.lyricsText === text,
      [draftKey(page), A_LYRICS]
    );
    await steps(page, [seedDraft, B_LYRICS, null], [openChart, A, 'Version Two']);
    await expectLyrics(page, A_LYRICS, 'an older draft’s unverified lyrics do not carry into another A draft');
    await steps(page, [openChart, B], [expectLyrics, '', 'unverified legacy lyrics were not cached under B either']);
  },
  async clearedCopy(page) {
    await importWithLyrics(page, A, A_LYRICS, 'First copy');
    const key = draftKey(page),
      firstURL = page.url();
    await steps(page, clearLyrics, [importWithLyrics, A, B_LYRICS, 'Second copy'], [visit, firstURL]);
    await expectLyrics(page, '', 'another copy cannot repopulate explicitly cleared lyrics');
    await steps(page, '#song-summary', [fillIn, '#song-title', 'Synthetic edit']);
    assert.equal(
      (await steps(page, [readFrom, () => dispatchEvent(new Event('beforeunload'))], [stored, key])).lyricsText,
      ''
    );
  },
  async refusedReadPreservesOthers(page) {
    await steps(page, [importWithLyrics, A, A_LYRICS], [openChart, B]);
    await page.evaluate(refuseStorage, { key: CACHE, methods: ['getItem'], control: 'refuseCacheRead' });
    assert.match(await steps(page, [applyFile, B_LYRICS], [textOf, '#status']), /没能记/);
    assert.equal(
      (
        await steps(
          page,
          [
            readFrom,
            () => {
              window.refuseCacheRead = false;
            },
          ],
          [stored, CACHE]
        )
      )[A_KEY].text,
      A_LYRICS
    );
    assert.equal((await stored(page, CACHE))[B_KEY], undefined);
  },
  async blockedCache(page) {
    await steps(page, [importWithLyrics, A, A_LYRICS], [openChart, B]);
    const cache = { key: CACHE, methods: ['getItem', 'setItem'], error: 'SecurityError', message: 'Denied' };
    await page.evaluate(refuseStorage, cache);
    await page.addInitScript(refuseStorage, cache);
    await steps(
      page,
      [openChart, A, 'Unopened version'],
      [expectLyrics, '', 'when the cache is inaccessible, chart opening remains usable']
    );
    assert.equal(await steps(page, [applyFile, A_LYRICS], [textOf, '#status']), '歌词已载入，但没能记在这台设备上。');
    await steps(
      page,
      [expectLyrics, A_LYRICS, 'a file still imports and displays without access to the cache'],
      [openChart, A]
    );
    await expectLyrics(
      page,
      A_LYRICS,
      'the previously imported file has its own saved lyrics even without cache access'
    );
  },
};
namedCases(cases, async (browser, origin, run, name) => {
  const context = await siteContext(browser, origin, { viewport: desktop[0] }),
    page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('dialog', dialog => {
    if (dialog.type() === 'confirm') return dialog.accept();
  });
  scriptErrors(page, errors);
  try {
    await steps(
      page,
      [visit, origin + '/editor/'],
      [waitFor, () => document.querySelector('#song-summary .song-title')],
      run
    );
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (error) {
    console.error('FAIL', name, error, await textOf(page, '#status'), errors);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
});
