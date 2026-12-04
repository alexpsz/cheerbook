'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const { common } = require('./browser-matrix.cjs');
const { importFile, edit, list, storageFailure, untilTitle, records, chart, localOnly } = require('./drafts-browser.cjs');
const { PREFIX, TAB, HANDOFF, LEGACY } = require('../lib/drafts');
const { encode } = require('../lib/handoff');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
let work, browser, server, origin;
before(async () => {
  const site = build();
  work = site.work;
  server = await serve(site.out);
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
});
after(async () => { await browser?.close(); server?.close(); if (work) fs.rmSync(work, { recursive: true, force: true }); });
async function setup(t) {
  const c = await browser.newContext(common[0]);
  t.after(() => c.close());
  await localOnly(c, origin);
  c.setDefaultTimeout(5000);
  const page = await c.newPage();
  await page.goto(origin + '/editor/');
  await page.locator('#song-summary .song-title').waitFor({ state: 'attached' });
  return { c, page };
}
const leave = p => p.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
const click = (p, id) => p.locator(id).first().evaluate(el => el.click());
const held = (p, id) => p.evaluate(async id => (await navigator.locks.query()).held.some(lock => lock.name === 'cheerbook.draft.' + id), id);
async function two(t) {
  const { c, page: a } = await setup(t);
  await importFile(a, 'Initial');
  const [{ id }] = await records(a);
  const b = await c.newPage();
  await b.goto(origin + '/editor/');
  await untilTitle(b, 'Initial');
  return { a, b, id };
}
test('both pages open before either edits, owner saves then switches immediately', async t => {
  const { a, b, id } = await two(t);
  // In this schedule both writers have already read the original body. A
  // leaves before a storage notification can reach its handler.
  await a.evaluate(() => window.addEventListener('storage', event => event.stopImmediatePropagation(), { capture: true }));
  await b.evaluate(key => {
    const old = localStorage.getItem(key), read = Storage.prototype.getItem;
    Storage.prototype.getItem = function(k) { return k === key ? old : read.call(this, k); };
  }, PREFIX + id);
  await edit(a, 'First');
  await edit(b, 'Second');
  await click(a, '#new-chart');
  await a.waitForFunction(key => JSON.parse(sessionStorage[key]).blank, TAB);
  assert.deepEqual((await records(b)).map(r => r.chart.song.title).sort(), ['First', 'Second']);
  assert.equal((await records(b)).find(r => r.id === id).chart.song.title, 'First');
});
test('delete confirmation cannot remove another open page’s last write', async t => {
  const { a, b, id } = await two(t);
  await list(b);
  const del = b.locator('#draft-list .danger');
  await del.click();
  // Start the second click first. Let the owner finish a write while the
  // deleting tab's exclusive lock request is in flight, before any removeItem.
  await b.evaluate(id => {
    const key = 'cheerbook.draft.' + id, request = navigator.locks.request.bind(navigator.locks);
    const gate = new Promise(done => { window.finishDeleteRequest = done; });
    navigator.locks.request = async (name, ...args) => {
      if (name === key) { window.deleteRequested = true; await gate; }
      return request(name, ...args);
    };
  }, id);
  await del.click();
  await b.waitForFunction(() => window.deleteRequested);
  await edit(a, 'Written during deletion');
  await b.evaluate(() => window.finishDeleteRequest());
  await b.waitForFunction(() => !document.querySelector('#draft-list')?.textContent.includes('确认删除'));
  assert.match(await b.locator('#status').textContent(), /另一页正开着这份，没有删除/);
  assert.equal((await records(b)).find(r => r.id === id).chart.song.title, 'Written during deletion');
});
test('refresh after owner closes acquires original key, pagehide releases and pageshow reacquires', async t => {
  const { a, b, id } = await two(t);
  assert.match(await b.locator('#status').textContent(), /另一页正开着这份，修改会另存/);
  await a.close();
  await b.reload(); await untilTitle(b, 'Initial');
  assert.ok(await held(b, id));
  await edit(b, 'After close', 'pagehide');
  assert.equal(await held(b, id), false);
  await b.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await b.waitForFunction(async id => (await navigator.locks.query()).held.some(lock => lock.name.endsWith(id)), id);
  assert.equal((await records(b))[0].chart.song.title, 'After close');
  assert.equal((await records(b))[0].id, id);
});
test('blank tab keeps its own view across another tab’s import', async t => {
  const { c, page } = await setup(t);
  assert.ok(await leave(page));
  const other = await c.newPage();
  await other.goto(origin + '/editor/');
  await importFile(other, 'Other');
  await page.reload();
  await page.locator('#song-summary .song-title').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#song-title').inputValue(), '');
  assert.deepEqual(await page.evaluate(k => JSON.parse(sessionStorage[k]), TAB), { blank: true });
});
test('leave commits focused event time, permits saved edits and intercepts failed saves', async t => {
  const { page } = await setup(t);
  await importFile(page, 'Time');
  await click(page, '#mode-edit');
  await click(page, 'button.tag[data-event="0"]');
  const end = page.locator('input.time-input[data-focus="end"]');
  await end.fill('6');
  assert.ok(await leave(page));
  assert.equal((await records(page))[0].chart.events[0].end, 6);
  await storageFailure(page, 'SecurityError');
  await page.locator('input.time-input[data-focus="end"]').fill('8');
  assert.equal(await leave(page), false);
});
test('open submission fields are discarded on native arrival', async t => {
  const { page } = await setup(t);
  await importFile(page, 'A');
  await click(page, '#open-share');
  await page.locator('#share-details summary').click();
  await page.locator('#share-citations').fill('https://example.com/synthetic');
  const next = chart('B');
  next.credits.authors = [{ name: 'Author B' }];
  const { payload } = await encode({ chart: next });
  await page.evaluate(p => { location.hash = 'draft=' + p; }, payload);
  await untilTitle(page, 'B');
  assert.equal(await page.locator('#share-dialog').evaluate(d => d.open), false);
  await leave(page);
  const b = (await records(page)).find(d => d.chart.song.title === 'B').chart;
  assert.equal(b.credits.authors[0].name, 'Author B');
  assert.equal(b.credits.references?.length || 0, 0);
});
test('cancelling a second native arrival preserves both recovery payload and fragment', async t => {
  const { page } = await setup(t);
  await storageFailure(page, 'QuotaExceededError');
  const [a, b] = await Promise.all(['A', 'B'].map(name => encode({ chart: chart(name) })));
  const send = v => page.evaluate(p => { location.hash = 'draft=' + p; }, v.payload);
  await send(a); await untilTitle(page, 'A');
  const dialog = page.waitForEvent('dialog').then(d => d.dismiss());
  await send(b); await dialog;
  assert.equal(await page.evaluate(k => sessionStorage[k], HANDOFF), a.payload);
  assert.equal(new URL(page.url()).hash, '#draft=' + b.payload);
});
test('unreadable draft remains visible and can be deleted, denied reads remain visible', async t => {
  const { page } = await setup(t);
  await page.evaluate(k => localStorage.setItem(k, '{'), PREFIX + 'broken');
  await page.reload();
  await list(page);
  const row = page.locator('#draft-list li').filter({ hasText: '读不出来的草稿' });
  assert.equal(await row.locator('button').count(), 1);
  await row.locator('.danger').click(); await row.locator('.danger').click();
  await row.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw Error(); } }));
  await page.reload(); await list(page);
  assert.match(await page.locator('#draft-list').textContent(), /浏览器不让读取本地草稿/);
});
test('failed legacy backup is accessible without displacing tab selection', async t => {
  const { page } = await setup(t);
  await importFile(page, 'Remembered');
  await page.evaluate(keys => keys.forEach((k, i) => {
    const body = JSON.parse(localStorage[Object.keys(localStorage).find(k => k.startsWith('cheerbook.editor.draft.v2.'))]);
    body.chart.song.title = 'Old ' + i;
    localStorage[k] = JSON.stringify({ chart: body.chart });
  }), LEGACY);
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k, v) {
      if (k.startsWith('cheerbook.editor.draft.v2.') && v.includes('Old 1')) throw new DOMException('', 'QuotaExceededError');
      return set.call(this, k, v);
    };
  });
  await page.reload(); await untilTitle(page, 'Remembered');
  await list(page); await page.locator('.draft-open').filter({ hasText: 'Old 1' }).click();
  await untilTitle(page, 'Old 1'); await page.locator('#draft-failure').waitFor();
});
test('literal percent in original path survives a local-draft round trip and refresh', async t => {
  const { page } = await setup(t);
  const path = 'cheers/Group/%41/File.cheer.json';
  await page.route('**/File.cheer.json', r => r.fulfill({ json: chart(r.request().url().includes('%2541') ? 'Percent original' : 'Wrong version') }));
  await page.goto(origin + '/editor/?cheer=' + encodeURIComponent('/' + path.split('/').map(encodeURIComponent).join('/')));
  await untilTitle(page, 'Percent original');
  await edit(page, 'Edited');
  await click(page, '#draft-toggle'); await untilTitle(page, 'Percent original');
  await page.reload(); await untilTitle(page, 'Percent original');
});
test('refused paste and import preserve the pending original fetch and its toggle', async t => {
  const { page } = await setup(t);
  const path = 'cheers/example/song/original.cheer.json';
  const { payload } = await encode({ chart: chart('Local'), source: { path, sha256: '1'.repeat(64) } });
  let unblock, entered;
  const pending = new Promise(r => { unblock = r; }), started = new Promise(r => { entered = r; });
  await page.route('**/original.cheer.json', async route => { entered(); await pending; await route.fulfill({ json: chart('Original') }); });
  try {
    await page.evaluate(p => { location.hash = 'draft=' + p; }, payload);
    await untilTitle(page, 'Local'); await started;
    await page.evaluate(() => { location.hash = 'paste'; });
    await page.locator('#paste-text').fill('{invalid');
    await click(page, '#paste-load');
    await page.keyboard.press('Escape');
    await page.locator('#cheer-file').setInputFiles({ name: 'invalid.cheer.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('invalid.cheer.json'));
  } finally { unblock(); }
  await page.waitForFunction(() => !document.querySelector('#draft-toggle').disabled);
  assert.equal(await page.locator('#song-summary + #draft-toggle').count(), 1);
});
test('members-only draft retains names across a document switch', async t => {
  const { page } = await setup(t);
  const members = chart('Members');
  members.events = [];
  members.members = [{ id: 'sample', name: 'Synthetic member', color: '#123456' }];
  await page.evaluate(([p, chart]) => {
    localStorage[p + 'members'] = JSON.stringify({ id: 'members', version: 2, updatedAt: 1, chart });
  }, [PREFIX, members]);
  await list(page); await page.locator('.draft-open').filter({ hasText: 'Members' }).click();
  await untilTitle(page, 'Members');
  await importFile(page, 'Other');
  await list(page); await page.locator('.draft-open').filter({ hasText: 'Members' }).click();
  await untilTitle(page, 'Members');
  assert.match(await page.locator('#members').textContent(), /Synthetic member/);
});
test('a render exception falls back to a usable blank editor without deleting the draft', async t => {
  const { page } = await setup(t);
  await importFile(page, 'Before');
  const [before] = await records(page);
  await page.addInitScript(() => {
    const replace = Element.prototype.replaceChildren;
    Element.prototype.replaceChildren = function(...nodes) {
      if (this.id === 'song-summary-text' && nodes.some(n => n?.textContent === 'Before')) {
        Element.prototype.replaceChildren = replace;
        throw Error('Synthetic render failure');
      }
      return replace.apply(this, nodes);
    };
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('这份草稿读不出来'));
  assert.equal(await page.locator('#song-title').inputValue(), '');
  assert.deepEqual((await records(page))[0], before);
  await importFile(page, 'After');
  assert.equal((await records(page)).length, 2);
});

test('handoff source with a literal hash remains attached after refresh and edit', async t => {
  const { page } = await setup(t);
  const path = 'cheers/Group/Song#/File.cheer.json', sha256 = 'a'.repeat(64);
  const { payload } = await encode({ chart: chart('Handed version'), source: { path, sha256 } });
  await page.evaluate(p => { location.hash = 'draft=' + p; }, payload);
  await untilTitle(page, 'Handed version');
  await page.reload(); await untilTitle(page, 'Handed version');
  await edit(page, 'Changed');
  const [saved] = await records(page);
  assert.equal(saved.sourcePath, path);
  assert.equal(saved.sourceSha256, sha256);
});
