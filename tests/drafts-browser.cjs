'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const { desktop, short, phone, common, colorSchemes, locales, reducedMotion, assertAccessibleNames, launchBrowser } = require('./browser-matrix.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { PREFIX: prefix, LEGACY } = require('../lib/drafts');
const { encode } = require('../lib/handoff');
const syntheticPath = '/cheers/synthetic/example/source.cheer.json';
const libraryUrl = origin => origin + '/editor/?cheer=' + encodeURIComponent(syntheticPath);
const localOnly = (context, origin) => context.route('**/*', route =>
  new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
const title = page => page.locator('#song-summary .song-title').textContent();
const untilTitle = (page, value) => page.waitForFunction(v => document.querySelector('#song-summary .song-title')?.textContent === v, value);
const records = page => page.evaluate(p => Object.keys(localStorage).filter(k => k.startsWith(p)).map(k => JSON.parse(localStorage[k])), prefix);
const chart = name => ({ format: 'liveglow-cheer', version: 1, song: { title: name, artist: 'Synthetic Group', duration: 90 },
  events: [{ kind: 'note', start: 1, end: 2, text: 'Synthetic cue' }], credits: { authors: [{ name: 'Synthetic Author' }], permission: 'original' } });
async function importFile(page, name) {
  await page.locator('#cheer-file').setInputFiles({ name: 'sample.cheer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(chart(name))) });
  await untilTitle(page, name);
}
async function edit(page, name, event = 'beforeunload') {
  await page.evaluate(([name, event]) => {
    const input = document.querySelector('#song-title');
    input.value = name;
    input.dispatchEvent(new Event('input'));
    window.dispatchEvent(new Event(event));
  }, [name, event]);
}
async function list(page) {
  await page.locator('#more-button').click();
  await page.locator('#my-drafts').click();
  await page.locator('#drafts-dialog[open]').waitFor();
  await page.locator('#more-menu').waitFor({ state: 'hidden' });
}
async function storageFailure(page, reason) {
  await page.evaluate(reason => {
    window.refusal = reason;
    if (window.draftWritePatched) return;
    window.draftWritePatched = true;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, val) {
      if (key.startsWith('cheerbook.editor.draft.v2.') && window.refusal) throw new DOMException('', window.refusal);
      set.call(this, key, val);
    };
  }, reason);
}

async function switchAndRecover(browser, origin) {
  const ctx = await browser.newContext(common[0]);
  try {
    await localOnly(ctx, origin);
    const p = await ctx.newPage();
    let entered, release;
    const waiting = new Promise(done => { entered = done; });
    const gate = new Promise(done => { release = done; });
    await p.route('**/source.cheer.json', async route => {
      entered(); await gate; await route.fulfill({ json: chart('Library') });
    });
    await p.goto(libraryUrl(origin)); await waiting;
    assert.ok(await p.locator('#editor').evaluate(el => el.inert));
    release();
    await untilTitle(p, 'Library');
    await importFile(p, 'Imported');
    assert.equal(await title(p), 'Imported');
    assert.deepEqual((await records(p)).map(d => d.chart.song.title), ['Imported']);
    // The file came with its authors, so they may be anyone's: 投稿 then asks for the visitor's own name.
    assert.equal((await records(p))[0].authorsFromFile, true);
    assert.equal(new URL(p.url()).searchParams.has('cheer'), false);
    await importFile(p, 'Other');
    await list(p);
    // In one JS turn, edit A and switch to B before the 400ms debounce.
    await p.evaluate(() => {
      const field = document.querySelector('#song-title');
      field.value = 'Pending edit'; field.dispatchEvent(new Event('input'));
      [...document.querySelectorAll('.draft-open')].find(row => row.textContent.includes('Imported')).click();
    });
    await untilTitle(p, 'Imported');
    await list(p);
    await p.locator('.draft-open').filter({ hasText: 'Pending edit' }).click();
    await untilTitle(p, 'Pending edit');
    await storageFailure(p, 'QuotaExceededError');
    await edit(p, 'Still on screen');
    await p.locator('#draft-failure').waitFor();
    await list(p);
    p.once('dialog', d => d.dismiss());
    await p.locator('.draft-open').filter({ hasText: 'Imported' }).click();
    assert.equal(await title(p), 'Still on screen');
    assert.equal(await p.locator('#drafts-dialog').evaluate(el => el.open), true);
    await p.keyboard.press('Escape');
    // Exporting the chart does not resolve a failed draft write.
    const download = p.waitForEvent('download');
    await p.locator('#draft-export').click();
    await download;
    assert.equal(await p.locator('#draft-failure').isVisible(), true);
    assert.equal(await p.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), true);
    await storageFailure(p, null);
    await p.evaluate(() => dispatchEvent(new Event('beforeunload')));
    await p.locator('#draft-failure').waitFor({ state: 'hidden' });
    assert.ok((await records(p)).some(d => d.chart.song.title === 'Still on screen'));

    // A focused duration and an unfinished IME are committed by the leave hooks themselves.
    await p.locator('#mode-edit').evaluate(el => el.click());
    await p.locator('#song-summary').click();
    await p.locator('#song-duration').fill('2:10');
    await p.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    assert.ok((await records(p)).some(d => d.chart.song.duration === 130));
    await p.locator('#song-title').focus();
    await p.evaluate(() => {
      document.activeElement.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      document.activeElement.value = 'Last composition';
      window.dispatchEvent(new Event('pagehide'));
    });
    await p.reload(); await untilTitle(p, 'Last composition');

    for (const reason of ['SecurityError', 'QuotaExceededError']) {
      await storageFailure(p, reason);
      await p.evaluate(() => { location.hash = 'paste'; });
      await p.locator('#paste-text').fill(JSON.stringify(chart('Pasted ' + reason)));
      await p.locator('#paste-load').click();
      await p.waitForFunction(() => !!document.querySelector('#paste-result').textContent);
      assert.equal(await p.locator('#paste-dialog').evaluate(el => el.open), true);
      assert.equal(await p.locator('#draft-manage').evaluate(el => el.hidden), reason !== 'QuotaExceededError');
      assert.doesNotMatch(await p.locator('#status').textContent(), /已打开/);
      const count = (await records(p)).length;
      await storageFailure(p, null);
      await p.locator('#paste-load').click();
      await p.locator('#paste-dialog').waitFor({ state: 'hidden' });
      await p.locator('#draft-failure').waitFor({ state: 'hidden' });
      assert.equal((await records(p)).length, count + 1, 'retry saves this paste once');
    }

    const handed = await encode({ chart: chart('Handed') });
    await storageFailure(p, 'QuotaExceededError');
    await p.evaluate(payload => { location.hash = 'draft=' + payload; }, handed.payload);
    await p.locator('#draft-failure').waitFor();
    assert.equal(new URL(p.url()).hash, '#draft=' + handed.payload);
    assert.equal(await title(p), 'Pasted QuotaExceededError');
    p.once('dialog', d => d.accept());
    await p.reload(); await untilTitle(p, 'Handed');
    assert.equal(new URL(p.url()).hash, '');
    assert.equal((await records(p)).filter(d => d.chart.song.title === 'Handed').length, 1);
  } finally { await ctx.close(); }
}

async function createAndDelete(browser, origin) {
  const ctx = await browser.newContext(common[0]);
  try {
    await localOnly(ctx, origin);
    const p = await ctx.newPage();
    const handed = await encode({ chart: chart('Synthetic song'), grid: { bpm: 120, anchor: 0 } });
    await p.goto(origin + '/editor/#draft=' + handed.payload);
    await untilTitle(p, 'Synthetic song');
    const first = (await records(p))[0];
    assert.equal(first.grid.bpm, 120);
    await p.locator('#open-lyrics').evaluate(el => el.click());
    await p.locator('#lyrics-text').fill('Synthetic line');
    await p.locator('#lyrics-apply').click();
    await p.waitForFunction(() => document.querySelector('#status').textContent.includes('歌词'));
    await list(p);
    await p.locator('#draft-new').click();
    await p.locator('#drafts-dialog').waitFor({ state: 'hidden' });
    assert.equal(await title(p), 'Synthetic song');
    assert.equal(await p.locator('#undo').isDisabled(), true);
    assert.equal((await records(p)).length, 1);
    await edit(p, 'Second version');
    const second = (await records(p)).find(r => r.id !== first.id);
    assert.equal(second.chart.song.artist, first.chart.song.artist);
    assert.equal(second.chart.song.duration, first.chart.song.duration);
    assert.equal(second.lyricsText, 'Synthetic line');
    assert.equal(second.grid, null);
    assert.equal(second.sourcePath, null);
    await list(p);
    const current = p.locator('#draft-list li').filter({ has: p.locator('[aria-current=true]') });
    await current.locator('.danger').click();
    await current.locator('.danger').click();
    await current.waitFor({ state: 'detached' });
    assert.equal(await p.locator('#song-title').inputValue(), '');
    assert.equal(await p.locator('#song-artist').inputValue(), '');
    assert.equal(await p.locator('#song-duration').inputValue(), '');
    await p.reload();
    await p.waitForFunction(() => document.querySelector('#song-summary .song-title'));
    assert.equal(await p.locator('#song-title').inputValue(), '');
    const fresh = await ctx.newPage();
    await fresh.goto(origin + '/editor/');
    await untilTitle(fresh, 'Synthetic song');
    assert.equal((await records(fresh))[0].lyricsText, 'Synthetic line');
    // Lyrics alone in an existing draft need storage just as chart edits do.
    await storageFailure(fresh, 'SecurityError');
    await fresh.locator('#open-lyrics').evaluate(el => el.click());
    await fresh.locator('#lyrics-text').fill('Changed lyric');
    await fresh.locator('#lyrics-apply').click();
    await fresh.locator('#draft-failure').waitFor();
    assert.equal(await fresh.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), true);
    await storageFailure(fresh, null);
    await fresh.evaluate(() => dispatchEvent(new Event('pagehide')));
    assert.equal((await records(fresh))[0].lyricsText, 'Changed lyric');
  } finally { await ctx.close(); }
}

async function review(browser, origin, options, shot) {
  const ctx = await browser.newContext(options);
  try {
    await localOnly(ctx, origin);
    await ctx.route('**/source.cheer.json', r => r.fulfill({ json: chart('Synthetic Original') }));
    const p = await ctx.newPage();
    await p.goto(origin + '/editor/');
    await p.locator('#song-summary .song-title').waitFor({ state: 'attached' });
    assert.equal(await p.locator('#my-drafts').evaluate(el => el.hidden), true);
    const long = '合成曲的一段很长的名字 · Synthetic song with a long title';
    const body = [long, '', '合成练习曲'].map((title, i) => ({ chart: chart(title), version: 2, id: 'sample-' + i,
      updatedAt: Date.now() - i * 3600000,
      ...(i === 0 ? { sourcePath: syntheticPath.slice(1), sourceSha256: '1'.repeat(64) } : {}) }));
    await p.evaluate(([records, prefix]) => {
      for (const d of records) localStorage.setItem(prefix + d.id, JSON.stringify(d));
    }, [body, prefix]);
    await p.goto(libraryUrl(origin)); await untilTitle(p, long);
    const toggle = p.locator('#draft-toggle');
    const showToggle = async () => {
      if (!await toggle.isVisible()) await p.locator('#more-button').click();
      await p.locator('#draft-toggle:enabled').waitFor();
    };
    await showToggle();
    const capture = async name => { if (shot) await p.screenshot({ path: '.local/shots/' + shot + '-' + name + '.png', animations: 'disabled' }); };
    await capture('source');
    await p.locator('#draft-toggle').click();
    await untilTitle(p, 'Synthetic Original');
    assert.ok(new URL(p.url()).searchParams.has('cheer'));
    await p.reload(); await untilTitle(p, 'Synthetic Original');
    await showToggle(); await toggle.click(); await untilTitle(p, long);
    assert.equal(new URL(p.url()).searchParams.has('cheer'), false);
    assert.equal((await records(p)).find(d => d.id === 'sample-0').sourceSha256, '1'.repeat(64));
    await list(p);
    assert.equal(await p.locator('#draft-list li').count(), 3);
    await assertAccessibleNames(p);
    await capture('list');
    const row = p.locator('#draft-list li').filter({ hasText: long });
    await row.locator('.danger').click();
    await capture('delete');
    await row.getByRole('button').last().click();
    assert.equal(await p.locator('#draft-list li').count(), 3);
    assert.equal(await row.locator('button').count(), 1);
    assert.equal(await row.getByRole('link').count(), 1);
    await p.keyboard.press('Escape');
    await storageFailure(p, 'QuotaExceededError');
    await edit(p, '合成练习曲（修改中）');
    await p.locator('#draft-failure').waitFor();
    await capture('failure');
    await storageFailure(p, null);
    await p.evaluate(() => dispatchEvent(new Event('beforeunload')));
    await p.locator('#draft-failure').waitFor({ state: 'hidden' });
  } finally { await ctx.close(); }
}

async function migration(browser, origin) {
  for (const fromLibrary of [false, true]) {
    const ctx = await browser.newContext(common[0]);
    try {
      await localOnly(ctx, origin);
      await ctx.route('**/source.cheer.json', r => r.fulfill({ json: chart('Other') }));
      await ctx.addInitScript(([keys, docs]) => keys.forEach((k, i) => localStorage.setItem(k, JSON.stringify({ chart: docs[i] }))), [LEGACY, [chart('Old A'), chart('Old B')]]);
      const p = await ctx.newPage();
      await p.goto(fromLibrary ? libraryUrl(origin) : origin + '/editor/');
      await untilTitle(p, fromLibrary ? 'Other' : 'Old A');
      await list(p);
      assert.equal(await p.locator('.draft-open').count(), 2);
      assert.deepEqual(await p.evaluate(keys => keys.map(k => JSON.parse(localStorage[k]).chart.song.title), LEGACY), ['Old A', 'Old B']);
    } finally { await ctx.close(); }
  }
}

// `origin`: a running site, e.g. http://127.0.0.1:8788; the shots are written to .local/shots.
async function previewShots(browser, origin) {
  fs.mkdirSync('.local/shots', { recursive: true });
  for (const viewport of [desktop[0], phone.portrait]) for (const colorScheme of colorSchemes) {
    const mobile = viewport === phone.portrait;
    await review(browser, origin, { viewport, colorScheme, locale: locales[0], reducedMotion: reducedMotion[1], isMobile: mobile, hasTouch: mobile },
      (mobile ? 'phone' : 'desktop') + '-' + colorScheme);
  }
}

async function run() {
  const { work, out } = build();
  let browser, server;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await launchBrowser(pw, process.env.BROWSER);
    const ctx = await browser.newContext(common[0]);
    await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    const a = await ctx.newPage();
    await a.goto(origin + '/editor/');
    await a.locator('#song-summary .song-title').waitFor({ state: 'attached' });
    await importFile(a, 'A');
    assert.equal((await records(a)).length, 1, 'import creates its own durable draft before reporting success');
    const b = await ctx.newPage();
    await b.goto(origin + '/editor/');
    await untilTitle(b, 'A');
    await edit(a, 'A last edit');
    assert.equal(await title(b), 'A');
    assert.match(await b.locator('#status').textContent(), /另一页/);
    await edit(b, 'B last edit');
    assert.deepEqual((await records(b)).map(d => d.chart.song.title).sort(), ['A last edit', 'B last edit']);
    await Promise.all([a.reload(), b.reload()]);
    await untilTitle(a, 'A last edit');
    await untilTitle(b, 'B last edit');
    await ctx.close();
    await switchAndRecover(browser, origin);
    await migration(browser, origin);
    await createAndDelete(browser, origin);
    for (const options of [...common, { ...common[0], viewport: short[0] }]) await review(browser, origin, options);
    if (process.env.DRAFTS_PREVIEW_ORIGIN) await previewShots(browser, process.env.DRAFTS_PREVIEW_ORIGIN);
  } finally {
    await browser?.close(); server?.close(); fs.rmSync(work, { recursive: true, force: true });
  }
}
module.exports = { previewShots, importFile, edit, list, storageFailure, title, untilTitle, records, chart, localOnly };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
