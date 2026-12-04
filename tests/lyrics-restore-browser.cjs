// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const { PREFIX } = require('../lib/drafts');
const draftKey = page => PREFIX + new URL(page.url()).searchParams.get('draft');
const CACHE = 'cheerbook.editor.lyrics.v1';
const ARTIST = 'Synthetic Group';
const A = 'Synthetic Song A';
const B = 'Synthetic Song B';
const A_LYRICS = '[00:02.00]Synthetic A first line\n[00:24.00]Synthetic A second line\n';
const B_LYRICS = '[00:04.00]Synthetic B first line\n[00:28.00]Synthetic B second line\n';
const A_KEY = 'syntheticgroup\nsyntheticsonga';
const B_KEY = 'syntheticgroup\nsyntheticsongb';

async function openChart(page, title, name = 'Version One') {
  const file = {
    format: 'liveglow-cheer', version: 1,
    song: { title, artist: ARTIST, duration: 90 },
    events: [{ start: 1, end: 2, kind: 'note', text: name }],
    credits: { authors: [{ name }], permission: 'original' },
  };
  await page.locator('#more-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-import').click()]);
  await chooser.setFiles({
    name: name + '.cheer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.waitForFunction(([title, name]) =>
    document.querySelector('#song-summary .song-title')?.textContent === title &&
    document.querySelector('#status')?.textContent.includes(name + '.cheer.json'), [title, name]);
}

async function lyricsDialog(page) {
  await page.locator('#more-button').click();
  await page.locator('#open-lyrics').click();
  await page.locator('#lyrics-text').waitFor();
  return page.locator('#lyrics-text');
}

async function applyFile(page, text) {
  const field = await lyricsDialog(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#lyrics-file-button').click()]);
  await chooser.setFiles({
    name: 'synthetic.lrc', mimeType: 'text/plain', buffer: Buffer.from(text),
  });
  await page.waitForFunction(text => document.querySelector('#lyrics-text').value === text, text);
  assert.equal(await field.inputValue(), text);
  await page.locator('#lyrics-apply').click();
  await page.locator('#lyrics-dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(text => document.querySelector('#timeline').textContent.includes(text), text.split(']')[1].split('\n')[0]);
}

async function expectLyrics(page, text, message) {
  const field = await lyricsDialog(page);
  try {
    assert.equal(await field.inputValue(), text, message);
  } finally {
    await page.locator('#lyrics-dialog [data-close]').click();
    await page.locator('#lyrics-dialog').waitFor({ state: 'hidden' });
  }
}

const stored = (page, key) => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);

async function seedDraft(page, lyricsText, lyricsOwned = true) {
  await page.waitForFunction(key => !!localStorage.getItem(key), await draftKey(page));
  await page.evaluate(([key, lyricsText, lyricsOwned]) => {
    const draft = JSON.parse(localStorage.getItem(key));
    draft.lyricsText = lyricsText;
    if (lyricsOwned === null) delete draft.lyricsOwned;
    localStorage.setItem(key, JSON.stringify(draft));
  }, [await draftKey(page), lyricsText, lyricsOwned]);
  await page.reload();
  await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, A);
}

const cases = {
  async reopenClosingMenu(page) {
    const more = page.locator('#more-button');
    await more.click();
    await page.locator('#pick-audio:focus').waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await page.locator('#open-lyrics').click();
    await page.locator('#lyrics-dialog[open]').waitFor();
  },
  async switchSongs(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    assert.equal((await stored(page, CACHE))?.[A_KEY]?.text, A_LYRICS, 'A is cached from real file import');
    await openChart(page, B);
    await expectLyrics(page, '', 'B starts without A’s lyrics');
    await applyFile(page, B_LYRICS);
    await openChart(page, A);
    await expectLyrics(page, A_LYRICS, 'A is restored after A → B → A');
    await openChart(page, A, 'Version Two');
    await expectLyrics(page, A_LYRICS, 'another A draft keeps A lyrics');
  },
  // “新建空白应援”是同一首歌再做一份：歌名、艺人、时长带过去，这首歌的歌词也要在；没有歌名的空白页不带。
  async newBlank(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    const first = page.url();
    for (const [opener, button] of [['#my-drafts', '#draft-new'], ['#open-more', '#new-chart']]) {
      await page.locator('#more-button').click();
      await page.locator(opener).click();
      await page.locator(button).click();
      await page.waitForFunction(title => new URLSearchParams(location.search).has('new') &&
        document.querySelector('#editor')?.inert === false && document.querySelector('#song-summary .song-title')?.textContent === title, A);
      await expectLyrics(page, A_LYRICS, button + ' starts another version of the song with its lyrics');
      assert.equal(await page.locator('#undo').isDisabled(), true);
      assert.equal(await page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix)).length, PREFIX), 1,
        'carrying the lyrics over does not write a draft');
      await page.goto(first);
      await page.waitForFunction(title => document.querySelector('#editor')?.inert === false &&
        document.querySelector('#song-summary .song-title')?.textContent === title, A);
    }
    await page.goto(new URL('/editor/?new', first).href);
    await page.waitForFunction(() => document.querySelector('#editor')?.inert === false && document.querySelector('#song-summary .song-title'));
    assert.equal(await page.locator('#song-title').inputValue(), '');
    await expectLyrics(page, '', 'a blank page without a song has no lyrics');
  },
  async migratedEmpty(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    const key = draftKey(page);
    await page.waitForFunction(([key, text]) => JSON.parse(localStorage[key]).lyricsText === text, [key, A_LYRICS]);
    await page.evaluate(key => {
      localStorage['cheerbook.editor.draft.v1'] = JSON.stringify({ chart: JSON.parse(localStorage[key]).chart, lyricsText: '' });
    }, key);
    await page.goto(new URL('/editor/', page.url()).href);
    await expectLyrics(page, A_LYRICS, 'the empty v1 field restores its same-song lyrics');
    const migrated = await stored(page, draftKey(page));
    assert.ok(migrated.legacyDigest);
    assert.equal(Object.hasOwn(migrated, 'lyricsText'), false);
  },
  async reloadEmpty(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    await page.waitForFunction(([key, text]) => JSON.parse(localStorage.getItem(key))?.lyricsText === text, [await draftKey(page), A_LYRICS]);
    await seedDraft(page, undefined);
    await expectLyrics(page, A_LYRICS, 'a missing field falls back to the song cache');
    await seedDraft(page, '');
    await expectLyrics(page, '', 'explicitly cleared lyrics stay empty despite a populated song cache');
    await page.locator('#song-summary').click();
    await page.locator('#song-title').fill('Synthetic change');
    await page.evaluate(() => dispatchEvent(new Event('beforeunload')));
    assert.equal((await stored(page, await draftKey(page))).lyricsText, '');
  },
  async replaceEmptySameSong(page) {
    await openChart(page, A);
    await page.waitForFunction(([key, title]) => JSON.parse(localStorage.getItem(key))?.chart.song.title === title, [await draftKey(page), A]);
    const other = await page.context().newPage();
    try {
      await other.goto(page.url());
      await other.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, A);
      await applyFile(other, A_LYRICS);
      await expectLyrics(page, '', 'the first tab still holds its own empty draft');
      await openChart(page, A, 'Version Two');
      await expectLyrics(page, A_LYRICS, 'opening another A draft can recover lyrics imported in this browser');
    } finally {
      await other.close();
    }
  },
  async correctTitle(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    const corrected = A + ' (Corrected)';
    await page.locator('#song-summary').click();
    await page.locator('#song-title').fill(corrected);
    await page.locator('#song-done').click();
    await expectLyrics(page, A_LYRICS, 'editing metadata preserves the current draft’s lyrics');
    await openChart(page, B);
    await expectLyrics(page, '', 'the separately opened B chart never inherits A’s lyrics');
    assert.equal((await stored(page, CACHE))?.[A_KEY]?.text, A_LYRICS);
    assert.equal((await stored(page, CACHE))?.[B_KEY], undefined);
    await openChart(page, corrected);
    await expectLyrics(page, A_LYRICS, 'the song can still be found by its corrected title');
  },
  async explicitClear(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    const field = await lyricsDialog(page);
    await field.fill('');
    await page.locator('#lyrics-apply').click();
    await page.waitForFunction(([key, entry]) => !JSON.parse(localStorage.getItem(key))?.[entry], [CACHE, A_KEY]);
    await openChart(page, B);
    await openChart(page, A);
    await page.waitForFunction(([key, title]) => JSON.parse(localStorage.getItem(key))?.chart.song.title === title, [await draftKey(page), A]);
    await page.reload();
    await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, A);
    await expectLyrics(page, '', 'lyrics explicitly cleared stay empty after switching away and reloading');
  },
  async legacyUnknown(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    await page.waitForFunction(([key, text]) => JSON.parse(localStorage.getItem(key))?.lyricsText === text, [await draftKey(page), A_LYRICS]);
    await seedDraft(page, B_LYRICS, null);
    await openChart(page, A, 'Version Two');
    await expectLyrics(page, A_LYRICS, 'an older draft’s unverified lyrics do not carry into another A draft');
    await openChart(page, B);
    await expectLyrics(page, '', 'unverified legacy lyrics were not cached under B either');
  },
  async clearedCopy(page) {
    await openChart(page, A, 'First copy');
    await applyFile(page, A_LYRICS);
    const key = await draftKey(page);
    const firstURL = page.url();
    const field = await lyricsDialog(page);
    await field.fill('');
    await page.locator('#lyrics-apply').click();
    await openChart(page, A, 'Second copy');
    await applyFile(page, B_LYRICS);
    await page.goto(firstURL);
    await expectLyrics(page, '', 'another copy cannot repopulate explicitly cleared lyrics');
    await page.locator('#song-summary').click();
    await page.locator('#song-title').fill('Synthetic edit');
    await page.evaluate(() => dispatchEvent(new Event('beforeunload')));
    assert.equal((await stored(page, key)).lyricsText, '');
  },
  async refusedReadPreservesOthers(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    await openChart(page, B);
    await page.evaluate(key => {
      const get = Storage.prototype.getItem;
      Storage.prototype.getItem = function(k) {
        if (k === key && window.refuseCacheRead) throw Error();
        return get.call(this, k);
      };
      window.refuseCacheRead = true;
    }, CACHE);
    await applyFile(page, B_LYRICS);
    assert.match(await page.locator('#status').textContent(), /没能记/);
    await page.evaluate(() => { window.refuseCacheRead = false; });
    assert.equal((await stored(page, CACHE))[A_KEY].text, A_LYRICS);
    assert.equal((await stored(page, CACHE))[B_KEY], undefined);
  },
  async blockedCache(page) {
    await openChart(page, A);
    await applyFile(page, A_LYRICS);
    await openChart(page, B);
    const denyCache = key => {
      const { getItem, setItem } = Storage.prototype;
      const deny = name => {
        if (name === key) throw new DOMException('Denied', 'SecurityError');
      };
      Storage.prototype.getItem = function (name) { deny(name); return getItem.call(this, name); };
      Storage.prototype.setItem = function (name, value) { deny(name); return setItem.call(this, name, value); };
    };
    await page.evaluate(denyCache, CACHE);
    await page.addInitScript(denyCache, CACHE);
    await openChart(page, A, 'Unopened version');
    await expectLyrics(page, '', 'when the cache is inaccessible, chart opening remains usable');
    await applyFile(page, A_LYRICS);
    assert.equal(await page.locator('#status').textContent(), '歌词已载入，但没能记在这台设备上。');
    await expectLyrics(page, A_LYRICS, 'a file still imports and displays without access to the cache');
    await openChart(page, A);
    await expectLyrics(page, A_LYRICS, 'the previously imported file has its own saved lyrics even without cache access');
  },
};

async function main() {
  const { work, out } = build();
  let browser, server;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    for (const [name, run] of Object.entries(cases)) {
      if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) continue;
      const context = await browser.newContext({ viewport: { width: 1512, height: 827 } });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on('dialog', dialog => { if (dialog.type() === 'confirm') return dialog.accept(); });
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto(origin + '/editor/');
        await page.waitForFunction(() => document.querySelector('#song-summary .song-title'));
        await run(page);
        assert.deepEqual(errors, []);
        console.log('PASS', name);
      } catch (error) {
        console.error('FAIL', name, error, await page.locator('#status').textContent(), errors);
        process.exitCode = 1;
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
