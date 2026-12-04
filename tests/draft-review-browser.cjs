'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const { common } = require('./browser-matrix.cjs');
const { importFile, edit, list, storageFailure, untilTitle, records, chart, localOnly } = require('./drafts-browser.cjs');
const { PREFIX, LEGACY } = require('../lib/drafts');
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
  await a.waitForURL(u => u.searchParams.has('new'));
  assert.deepEqual((await records(b)).map(r => r.chart.song.title).sort(), ['First', 'Second']);
  assert.equal((await records(b)).find(r => r.id === id).chart.song.title, 'First');
});
for (const closes of [false, true]) test('delete confirmation protects the last write, owner closes: ' + closes, async t => {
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
  if (closes) await a.close();
  await b.evaluate(() => window.finishDeleteRequest());
  await b.waitForFunction(() => !document.querySelector('#draft-list')?.textContent.includes('确认删除'));
  if (!closes) assert.match(await b.locator('#status').textContent(), /另一页正开着这份，没有删除/);
  assert.ok(await b.locator('#draft-list').getByText('Written during deletion', {exact:false}).count());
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
  // Returning from the back/forward cache reloads the page: wait for the new document before reading it.
  await Promise.all([b.waitForEvent('load'),
    b.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))).catch(() => {})]);
  await untilTitle(b, 'After close');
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
  assert.ok(new URL(page.url()).searchParams.has('new'));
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
test('failed native arrivals keep this page, its content and the latest fragment', async t => {
  const { page } = await setup(t);
  await importFile(page, 'Current');
  await page.evaluate(() => { window.thisDocument = true; Object.defineProperty(window, 'sessionStorage', {get(){throw Error();}}); });
  await storageFailure(page, 'QuotaExceededError');
  for (const title of ['A', 'B']) {
    const { payload } = await encode({ chart: chart(title) });
    await page.evaluate(p => { location.hash = 'draft=' + p; }, payload);
    await page.waitForFunction(() => document.querySelector('#draft-failure').textContent.includes('没能保存带入的应援'));
    assert.equal(new URL(page.url()).hash, '#draft=' + payload);
    assert.equal(await page.locator('#song-title').inputValue(), 'Current');
    assert.ok(await page.evaluate(() => window.thisDocument));
    assert.equal(await leave(page), false);
  }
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
  members.members = Array.from({length:12}, (_, i) => ({id:'sample' + i, name:'Synthetic ' + i, color:'#123456'}));
  await page.evaluate(([p, chart]) => {
    localStorage[p + 'members'] = JSON.stringify({ id: 'members', version: 2, updatedAt: 1, chart });
  }, [PREFIX, members]);
  await list(page); await page.locator('.draft-open').filter({ hasText: 'Members' }).click();
  await untilTitle(page, 'Members');
  await importFile(page, 'Other');
  await list(page); await page.locator('.draft-open').filter({ hasText: 'Members' }).click();
  await untilTitle(page, 'Members');
  await click(page, '#members [data-control=edit]');
  await page.locator('#rename-name').fill('New synthetic name');
  await page.evaluate(() => {
    document.querySelector('#rename-apply').click();
    document.querySelector('#my-drafts').click();
    const link = [...document.querySelectorAll('#draft-list a')].find(a => a.textContent.includes('Other'));
    if (!link) throw Error('Missing draft link');
    link.click();
  });
  await untilTitle(page, 'Other');
  await list(page); await page.locator('.draft-open').filter({ hasText: 'Members' }).click();
  await untilTitle(page, 'Members');
  assert.match(await page.locator('#members').textContent(), /New synthetic name/);
  const restored = (await records(page)).find(r => r.id === 'members').chart;
  assert.equal(restored.events.length, 0);
  assert.deepEqual(restored.members.map(m => m.name), ['New synthetic name', ...members.members.slice(1).map(m => m.name)]);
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

test('import and list links navigate to independent documents with refreshable IDs', async t => {
  const { page } = await setup(t);
  await page.evaluate(() => { window.oldPage = true; });
  await importFile(page, 'A');
  const [{id}] = await records(page);
  assert.equal(new URL(page.url()).searchParams.get('draft'), id);
  assert.equal(await page.evaluate(() => window.oldPage), undefined);
  await importFile(page, 'B');
  await list(page);
  const link = page.getByRole('link').filter({hasText:'A ·'});
  assert.equal(new URL(await link.evaluate(el => el.href)).searchParams.get('draft'), id);
  await link.click(); await untilTitle(page, 'A');
  await page.reload(); await untilTitle(page, 'A');
});
test('an original with only manually supplied lyrics becomes a draft even with a refused cache', async t => {
  const {page} = await setup(t);
  await page.route('**/original.cheer.json', r => r.fulfill({json:chart('Original')}));
  await page.goto(origin + '/editor/?cheer=' + encodeURIComponent('/cheers/example/song/original.cheer.json'));
  await untilTitle(page,'Original');
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k,v) { if(k.includes('lyrics')) throw Error(); return put.call(this,k,v); };
  });
  await click(page,'#open-lyrics');
  await page.locator('#lyrics-text').fill('Synthetic lyric'); await click(page,'#lyrics-apply');
  await page.waitForURL(u => u.searchParams.has('draft'));
  assert.equal((await records(page))[0].lyricsText,'Synthetic lyric');
  await page.reload(); await untilTitle(page,'Original');
  await click(page,'#open-lyrics');
  assert.equal(await page.locator('#lyrics-text').inputValue(),'Synthetic lyric');
});
test('initial lock acquisition keeps input inert; hiding and restoring before grant restarts cleanly', async t => {
  const {page} = await setup(t);
  await importFile(page,'Locked');
  await page.addInitScript(() => {
    const proto = Object.getPrototypeOf(navigator.locks);
    const request = proto.request;
    proto.request = async function (name, ...args) {
      if (name.startsWith('cheerbook.draft.') && !sessionStorage.testLockDelayed) {
        // Consume the gate at the lock request, not when WebKit installs the script.
        sessionStorage.testLockDelayed = '1';
        await new Promise(resolve => { window.unlockStartup = resolve; });
      }
      return request.call(this, name, ...args);
    };
  });
  await page.reload(); await page.waitForFunction(() => !!window.unlockStartup);
  assert.ok(await page.locator('#editor').evaluate(el=>el.inert));
  await page.evaluate(() => { dispatchEvent(new Event('pagehide')); window.unlockStartup(); dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})); });
  await untilTitle(page,'Locked');
  assert.equal(await page.locator('#editor').evaluate(el=>el.inert),false);
});
test('storage read refusal preserves the requested draft address across reload', async t => {
  const {page} = await setup(t);
  await importFile(page,'A');
  const [{id}] = await records(page);
  await importFile(page,'B');
  await page.addInitScript(key => {
    if(sessionStorage.deniedOnce) return;
    sessionStorage.deniedOnce = '1';
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function(k) {if(k === key) throw Error(); return get.call(this,k);};
  }, PREFIX+id);
  await page.goto(origin+'/editor/?draft='+id);
  await page.locator('#song-summary .song-title').waitFor({state:'attached'});
  assert.equal(new URL(page.url()).searchParams.get('draft'),id);
  await page.reload(); await untilTitle(page,'A');
});
test('two valid native arrivals received together both persist, and the last one opens', async t => {
  const {page} = await setup(t);
  const payloads = await Promise.all(['First arrival','Second arrival'].map(name => encode({chart:chart(name)})));
  await page.evaluate(payloads => {for(const {payload} of payloads) location.hash='draft='+payload;},payloads);
  await untilTitle(page,'Second arrival');
  assert.deepEqual((await records(page)).map(d=>d.chart.song.title).sort(),['First arrival','Second arrival']);
});

test('a file still being read and a later paste each get a durable draft', async t => {
  const { page } = await setup(t);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      await new Promise(resolve => { window.finishFile = resolve; });
      return read.call(this);
    };
  });
  await page.locator('#cheer-file').setInputFiles({
    name: 'first.cheer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(chart('File first'))),
  });
  await page.waitForFunction(() => !!window.finishFile);
  await page.evaluate(data => {
    const paste = new DataTransfer();
    paste.setData('text/plain', JSON.stringify(data));
    document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: paste }));
    window.finishFile();
  }, chart('Pasted last'));
  await untilTitle(page, 'Pasted last');
  assert.deepEqual((await records(page)).map(row => row.chart.song.title).sort(), ['File first', 'Pasted last']);
});

test('history restoration locks input until the saved body is verified', async t => {
  const { page } = await setup(t);
  await importFile(page, 'Original');
  await edit(page, 'Before leaving');
  await page.evaluate(prefix => {
    window.previousPage = true;
    dispatchEvent(new Event('pagehide'));
    const key = prefix + new URLSearchParams(location.search).get('draft');
    const updated = JSON.parse(localStorage[key]);
    updated.chart.song.title = 'Saved while away';
    localStorage[key] = JSON.stringify(updated);
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true, bubbles: true }));
  }, PREFIX);
  await page.waitForFunction(() => !window.previousPage);
  await untilTitle(page, 'Saved while away');
  assert.ok(await page.locator('#editor').evaluate(el => !el.inert));
});

test('refresh keeps an original open when a second page later creates its first related draft', async t => {
  const { c, page } = await setup(t);
  const path = '/cheers/example/song/version.cheer.json';
  const link = origin + '/editor/?cheer=' + encodeURIComponent(path);
  await c.route('**/version.cheer.json', route => route.fulfill({ json: chart('Library version') }));
  await page.goto(link);
  await untilTitle(page, 'Library version');
  const other = await c.newPage();
  await other.goto(link);
  await untilTitle(other, 'Library version');
  await edit(other, 'My later version');
  await page.reload();
  await untilTitle(page, 'Library version');
  assert.equal(new URL(page.url()).searchParams.get('cheer'), path);
  await page.goto(link);
  await untilTitle(page, 'My later version');
  assert.ok(new URL(page.url()).searchParams.has('draft'));
});

test('history restore reloads a detached reader without promoting it to writer', async t => {
  const { a, b, id } = await two(t);
  await b.evaluate(() => { window.oldDocument = true; dispatchEvent(new Event('pagehide')); });
  await a.close();
  await b.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await b.waitForFunction(() => !window.oldDocument && document.querySelector('#editor')?.inert === false);
  await untilTitle(b, 'Initial');
  await edit(b, 'Detached change');
  assert.equal((await records(b)).find(row => row.id === id).chart.song.title, 'Initial');
  assert.equal((await records(b)).length, 2);
});

test('back to new after a hash navigation cannot modify the previous draft', async t => {
  const { page } = await setup(t);
  await page.evaluate(() => { location.hash = 'paste'; });
  await page.locator('#paste-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await edit(page, 'First');
  await page.goBack();
  await page.waitForURL(url => url.searchParams.has('new'));
  await page.waitForFunction(() => document.querySelector('#editor')?.inert === false && document.querySelector('#song-title').value === '');
  await edit(page, 'Second');
  assert.deepEqual((await records(page)).map(r => r.chart.song.title).sort(), ['First', 'Second']);
});

test('invalid links show an unsaved blank and keep the unrelated draft intact', async t => {
  const { page } = await setup(t);
  await importFile(page, 'Unrelated');
  for (const query of ['?cheer=%2Fcheers%2FGroup%2F100%25%2Fs.cheer.json', '?draft=missing', '?draft=']) {
    await page.goto(origin + '/editor/' + query);
    await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
    assert.equal(await page.locator('#song-title').inputValue(), '');
    assert.equal(new URL(page.url()).search, query);
    assert.match(await page.locator('#status').textContent(), /这个链接打不开|这份草稿读不出来/);
  }
  await edit(page, 'Independent');
  assert.deepEqual((await records(page)).map(r => r.chart.song.title).sort(), ['Independent', 'Unrelated']);
});

test('returning from the library original opens the selected older draft', async t => {
  const { page } = await setup(t);
  const path = 'cheers/Group/Song/V.cheer.json';
  await page.route('**/V.cheer.json', route => route.fulfill({ json: chart('Original') }));
  await page.evaluate(({ rows, path, prefix }) => rows.forEach((chart, i) => {
    localStorage[prefix + i] = JSON.stringify({ id: String(i), version: 2, updatedAt: i, chart, sourcePath: path });
  }), { rows: [chart('Older'), chart('Newer')], prefix: PREFIX, path });
  await page.goto(origin + '/editor/?draft=0');
  await page.locator('#draft-toggle:enabled').click();
  await untilTitle(page, 'Original');
  assert.equal(new URL(page.url()).searchParams.get('from'), '0');
  await click(page, '#draft-toggle');
  await untilTitle(page, 'Older');
});

for (const legacy of [false, true]) test('denied startup preserves the requested address, legacy=' + legacy, async t => {
  const { page } = await setup(t);
  const path = 'cheers/Group/Song/V.cheer.json';
  const target = legacy ? '/editor/' : '/editor/?cheer=' + encodeURIComponent('/' + path);
  const key = legacy ? LEGACY[0] : PREFIX + 'source';
  await page.route('**/V.cheer.json', r => r.fulfill({ json: chart('Original') }));
  await page.evaluate(([key, chart, sourcePath]) => { localStorage[key] = JSON.stringify({chart, sourcePath, version:2, id:'source', updatedAt:1}); }, [key, chart('Local'), path]);
  await page.addInitScript(key => {
    if (sessionStorage.blockedOnce) return;
    sessionStorage.blockedOnce = 'yes';
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) { if (k === key) throw Error(); return get.call(this, k); };
  }, key);
  await page.goto(origin + target);
  await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
  assert.equal(page.url(), origin + target);
  assert.equal(await page.locator('#my-drafts').evaluate(el => el.hidden), false);
  assert.match(await page.locator('#status').textContent(), /不让读取/);
  await page.reload(); await untilTitle(page, 'Local');
});

test('tap a playing original eight times and recover the grid', async t => {
  const { page } = await setup(t);
  const path = '/cheers/Group/Song/Taps.cheer.json';
  await page.route('**/Taps.cheer.json', r => r.fulfill({json: chart('Tap test')}));
  await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(path));
  await untilTitle(page, 'Tap test');
  await click(page, '#mode-edit');
  await page.evaluate(() => {
    let now = performance.now();
    Object.defineProperty(performance, 'now', { value: () => now });
    document.querySelector('#play').click();
    for (let i = 0; i < 8; i++) { now += 500; document.querySelector('#tap-tempo').click(); }
    dispatchEvent(new Event('beforeunload'));
  });
  const [saved] = await records(page);
  assert.equal(Math.round(saved?.grid?.bpm), 120);
  await click(page, '#grid-half');
  assert.ok(await leave(page));
  assert.equal(Math.round((await records(page))[0].grid.bpm), 60);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#grid-status')?.textContent.includes('60'));
});

test('beforeunload saves completed reference lines from the focused share form', async t => {
  const {page} = await setup(t);
  await importFile(page, 'References');
  await click(page, '#open-share');
  await page.locator('#share-details summary').click();
  await page.locator('#share-citations').fill('https://example.com/complete\nhttps://');
  assert.ok(await leave(page));
  assert.deepEqual((await records(page))[0].chart.credits.references.map(r => r.url), ['https://example.com/complete']);
});

test('failed paste survives closing the dialog to manage space', async t => {
  const { page } = await setup(t);
  await storageFailure(page, 'QuotaExceededError');
  await page.evaluate(() => { location.hash = 'paste'; });
  const text = JSON.stringify(chart('Revised paste'));
  await page.locator('#paste-text').fill(text);
  await click(page, '#paste-load');
  await page.locator('#paste-result:not(:empty)').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = 'paste'; });
  await page.locator('#paste-dialog[open]').waitFor();
  assert.equal(await page.locator('#paste-text').inputValue(), text);
});

test('current edit takes the last available write before an import', async t => {
  const { page } = await setup(t);
  await importFile(page, 'A');
  const incoming = chart('B');
  await page.evaluate(({prefix, incoming}) => {
    const put = Storage.prototype.setItem;
    let left = 1;
    Storage.prototype.setItem = function(k, v) {
      if (k.startsWith(prefix) && left-- <= 0) throw new DOMException('', 'QuotaExceededError');
      return put.call(this,k,v);
    };
    const input = document.querySelector('#song-title');
    input.value = 'Pending A'; input.dispatchEvent(new Event('input'));
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', JSON.stringify(incoming));
    document.body.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData}));
  }, { prefix: PREFIX, incoming });
  await page.locator('#draft-failure').waitFor();
  assert.deepEqual((await records(page)).map(row => row.chart.song.title), ['Pending A']);
});

test('repeated incoming file opens its existing draft and reader warnings are shown once', async t => {
  const { page } = await setup(t);
  const data = chart('Warning');
  data.events.push({kind:'unknown-test', start:2, end:3});
  const file = { name:'warning.cheer.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(data)) };
  await page.locator('#cheer-file').setInputFiles(file);
  await untilTitle(page,'Warning');
  assert.match(await page.locator('#status').textContent(), /已跳过/);
  const [{id}] = await records(page);
  await page.reload(); await untilTitle(page,'Warning');
  assert.doesNotMatch(await page.locator('#status').textContent(), /已跳过/);
  await importFile(page,'Other');
  await page.locator('#cheer-file').setInputFiles(file);
  await untilTitle(page,'Warning');
  assert.equal(new URL(page.url()).searchParams.get('draft'), id);
  assert.equal((await records(page)).length, 2);
});

test('capture every native arrival during a delayed startup', async t => {
  const { page } = await setup(t);
  const [a,b] = await Promise.all(['Early','Later'].map(name => {
    const data = chart(name);
    if (name === 'Early') data.events.push({kind:'unknown-test', start:2, end:3});
    return encode({chart:data});
  }));
  let entered, release;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { entered = resolve; });
  await page.route('**/mix-library.json', async route => { entered(); await gate; await route.continue(); });
  await page.goto(origin + '/editor/#draft=' + a.payload, {waitUntil:'domcontentloaded'});
  await waiting;
  await page.evaluate(payload => {location.hash = 'draft=' + payload;}, b.payload);
  release();
  await untilTitle(page, 'Later');
  assert.deepEqual((await records(page)).map(r => r.chart.song.title).sort(), ['Early','Later']);
  const early = (await records(page)).find(row => row.chart.song.title === 'Early');
  await page.goto(origin + '/editor/?draft=' + early.id);
  await untilTitle(page, 'Early');
  assert.match(await page.locator('#status').textContent(), /已跳过/);
  await page.reload();
  await untilTitle(page, 'Early');
  assert.doesNotMatch(await page.locator('#status').textContent(), /已跳过/);
});

test('the same pasted content reopens its edited draft instead of duplicating it', async t => {
  const { page } = await setup(t);
  await importFile(page, 'First version');
  const [{ id }] = await records(page);
  await edit(page, 'Work in progress');
  await importFile(page, 'Other song');
  await page.evaluate(() => { location.hash = 'paste'; });
  await page.locator('#paste-text').fill(JSON.stringify(chart('First version')));
  await click(page, '#paste-load');
  await untilTitle(page, 'Work in progress');
  assert.equal(new URL(page.url()).searchParams.get('draft'), id);
  assert.equal((await records(page)).length, 2);
});

test('calibration on a blank page survives imports and new documents', async t => {
  const {page} = await setup(t);
  await page.locator('#compensation').evaluate(el => { el.value = '0.33'; el.dispatchEvent(new Event('change')); });
  assert.equal((await records(page)).length, 0);
  await importFile(page, 'One');
  assert.equal(Number(await page.locator('#compensation').inputValue()), 0.33);
  await edit(page, 'Edited');
  assert.equal(Object.hasOwn((await records(page))[0], 'compensation'), false);
  await click(page, '#new-chart');
  await page.waitForURL(u => u.searchParams.has('new'));
  await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
  assert.equal(Number(await page.locator('#compensation').inputValue()), 0.33);
});

test('staying on a blocked history reload restores the writable draft address', async t => {
  const {page} = await setup(t);
  await page.evaluate(() => { location.hash = 'paste'; });
  await page.locator('#paste-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await edit(page, 'Original');
  const id = new URL(page.url()).searchParams.get('draft');
  await storageFailure(page, 'QuotaExceededError');
  await edit(page, 'Pending');
  page.on('dialog', d => d.dismiss());
  await page.evaluate(() => history.back());
  await page.waitForFunction(id => new URL(location.href).searchParams.get('draft') === id && !location.hash &&
    document.querySelector('#song-title').value === 'Pending', id);
  await storageFailure(page, null);
  await edit(page, 'Recovered');
  assert.equal(new URL(page.url()).searchParams.get('draft'), id);
  assert.deepEqual((await records(page)).map(row => row.chart.song.title), ['Recovered']);
});

test('local file import and exact-content deduplication without crypto.subtle', async t => {
  const {page} = await setup(t);
  await page.addInitScript(() => Object.defineProperty(crypto, 'subtle', {value:undefined}));
  await page.reload();
  await importFile(page, 'No crypto');
  const id = new URL(page.url()).searchParams.get('draft');
  await importFile(page, 'Another');
  await importFile(page, 'No crypto');
  assert.equal(new URL(page.url()).searchParams.get('draft'), id);
  assert.equal((await records(page)).length, 2);
});

test('blur before leaving a repost preserves the two saved sources', async t => {
  const {page} = await setup(t);
  const data = chart('Repost');
  const sources = ['a', 'b'].map(title => ({ kind:'video', title, url:'https://example.com/' + title, retrieved:'2026-01-01' }));
  Object.assign(data.credits, {sources, permission:'consented'});
  await page.locator('#cheer-file').setInputFiles({name:'sources.cheer.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await untilTitle(page, 'Repost');
  await click(page, '#open-share');
  await page.locator('#share-link').fill('https://');
  assert.ok(await leave(page));
  assert.deepEqual((await records(page))[0].chart.credits.sources, sources);
});

test('inserted citation and half-edited saved citation retain their identities on blur', async t => {
  const {page} = await setup(t);
  const data = chart('References');
  const url = name => 'https://example.com/' + name;
  const original = ['a','b'].map(name => ({kind:'video', url:url(name), title:name, retrieved:'2026-02-01'}));
  data.credits.references = original;
  await page.locator('#cheer-file').setInputFiles({name:'refs.cheer.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await untilTitle(page, 'References');
  await click(page, '#open-share');
  await page.locator('#share-details summary').click();
  const field = page.locator('#share-citations');
  await field.focus();
  await field.evaluate(el => el.setSelectionRange(0, 0));
  await page.keyboard.insertText(url('c') + '\n');
  await field.evaluate(el => el.setSelectionRange(el.value.lastIndexOf('\n') + 1, el.value.length));
  await page.keyboard.insertText('https://');
  assert.ok(await leave(page));
  assert.deepEqual((await records(page))[0].chart.credits.references, [{kind:'other',url:url('c')}, ...original]);
});

const shareForm = async (t, credits) => {
  const {page} = await setup(t);
  const data = chart('Sources');
  Object.assign(data.credits, credits);
  await page.locator('#cheer-file').setInputFiles({name:'sources.cheer.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await untilTitle(page, 'Sources');
  await click(page, '#open-share');
  return page;
};
const savedCredits = async page => { assert.ok(await leave(page)); return (await records(page))[0].chart.credits; };
const linked = name => ({kind:'video', title:name, url:'https://example.com/' + name, retrieved:'2026-02-01'});

test('a citation line removed and typed back in the page keeps its saved title, kind and date', async t => {
  const original = [linked('a'), linked('b')];
  const page = await shareForm(t, {references: original});
  await page.locator('#share-details summary').click();
  const field = page.locator('#share-citations');
  await field.focus();
  await field.evaluate(el => el.setSelectionRange(el.value.indexOf('\n'), el.value.length));
  await page.keyboard.press('Backspace');
  assert.equal(await field.inputValue(), original[0].url);
  await page.keyboard.insertText('\n' + original[1].url);
  await page.keyboard.press('Tab');
  assert.deepEqual((await savedCredits(page)).references, original);
});

test('turning repost off lists every other source in the citation box and keeps their records', async t => {
  const sources = [linked('v'), linked('w')], unlinked = {kind:'official', title:'offline'};
  const page = await shareForm(t, {sources, references:[unlinked], permission:'public-only'});
  assert.equal(await page.locator('#share-link').inputValue(), sources[0].url);
  await page.locator('#share-repost').uncheck();
  assert.equal(await page.locator('#share-citations').inputValue(), sources.map(s => s.url).join('\n'));
  const saved = await savedCredits(page);
  assert.deepEqual(saved.references, [unlinked, ...sources]);
  assert.deepEqual(saved.sources, [{kind:'self'}]);
});

test('two citation lines with one address stay one record after a second save', async t => {
  const page = await shareForm(t, {});
  await page.locator('#share-details summary').click();
  const field = page.locator('#share-citations'), x = 'https://example.com/x';
  await field.focus();
  await page.keyboard.insertText(x + '\n' + x);
  await page.keyboard.press('Tab');
  assert.deepEqual((await savedCredits(page)).references, [{kind:'other', url:x}]);
  await field.focus();
  await field.evaluate(el => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.insertText('\nhttps://example.com/y');
  await page.keyboard.press('Tab');
  assert.deepEqual((await savedCredits(page)).references, [{kind:'other', url:x}, {kind:'other', url:'https://example.com/y'}]);
});

test('an address typed again above the line that holds its record stays one record', async t => {
  const original = [linked('a'), linked('x')];
  const page = await shareForm(t, {references: original});
  await page.locator('#share-details summary').click();
  const field = page.locator('#share-citations');
  await field.focus();
  await field.evaluate(el => el.setSelectionRange(0, 0));
  await page.keyboard.insertText(original[1].url + '\n');
  await page.keyboard.press('Tab');
  assert.deepEqual((await savedCredits(page)).references, original);
});

test('failed device calibration blocks leaving and retries with the next save', async t => {
  const {page} = await setup(t);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    window.full = true;
    Storage.prototype.setItem = function(key, value) {
      if (window.full && key === 'cheerbook.editor.compensation.v1') throw new DOMException('', 'QuotaExceededError');
      return write.call(this,key,value);
    };
    const field = document.querySelector('#compensation');
    field.value = '0.33'; field.dispatchEvent(new Event('change'));
  });
  assert.equal(await page.locator('#draft-failure').isVisible(), true);
  assert.equal(await leave(page), false);
  assert.equal((await records(page)).length, 0);
  await page.evaluate(() => {window.full = false;});
  await edit(page, 'Saved');
  assert.ok(await leave(page));
  assert.equal(await page.locator('#draft-failure').isVisible(), false);
  await page.reload();
  await untilTitle(page, 'Saved');
  assert.equal(await page.locator('#compensation').inputValue(), '0.33');
});

// Opening a published original next to local drafts, including a draft list that cannot be read.
const published = 'cheers/Group/Song/V.cheer.json';
const originalLink = () => origin + '/editor/?cheer=' + encodeURIComponent('/' + published) + '&original';
const refuseRead = (page, key) => page.addInitScript(key => {
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function (k) { if (k === key) throw Error(); return get.call(this, k); };
}, key);
const started = page => page.waitForFunction(() => document.querySelector('#editor')?.inert === false);

test('back to my draft from the original names the old slot by its content, not only by its reusable name', async t => {
  const { page } = await setup(t);
  await page.route('**/V.cheer.json', r => r.fulfill({ json: chart('Original') }));
  // The copy to the new keys keeps failing, so the old slot stays listed under its old address.
  await page.addInitScript(prefix => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith(prefix)) throw new DOMException('', 'QuotaExceededError');
      return set.call(this, k, v);
    };
  }, PREFIX);
  await page.evaluate(([key, chart, sourcePath]) => { localStorage[key] = JSON.stringify({ chart, sourcePath }); }, [LEGACY[0], chart('Old local'), published]);
  await page.goto(originalLink());
  await untilTitle(page, 'Original');
  await page.locator('#draft-toggle:enabled').waitFor({ state: 'attached' });
  // A page still running the previous version reuses the same slot for another song.
  await page.evaluate(([key, chart]) => { localStorage[key] = JSON.stringify({ chart }); }, [LEGACY[0], chart('Another song')]);
  const leaving = page.waitForRequest(r => r.isNavigationRequest() && new URL(r.url()).searchParams.has('draft'));
  await click(page, '#draft-toggle');
  assert.match(new URL((await leaving).url()).searchParams.get('from') || '', /^[a-f0-9]{64}$/);
  await page.waitForURL(u => u.searchParams.has('draft'));
  await started(page);
  assert.equal(await page.locator('#song-title').inputValue(), '');
  assert.match(await page.locator('#status').textContent(), /这份草稿读不出来/);
});

test('a link to the published version opens it although the local list cannot be read', async t => {
  const { page } = await setup(t);
  await page.route('**/V.cheer.json', r => r.fulfill({ json: chart('Original') }));
  await page.evaluate(([key, chart, sourcePath]) => { localStorage[key] = JSON.stringify({ chart, sourcePath, version: 2, id: 'source', updatedAt: 1 }); }, [PREFIX + 'source', chart('Local'), published]);
  await refuseRead(page, PREFIX + 'source');
  await page.goto(originalLink());
  await started(page);
  await untilTitle(page, 'Original');
  assert.equal(page.url(), originalLink());
  assert.doesNotMatch(await page.locator('#status').textContent(), /不让读取/);
  // The refusal took effect: a readable draft of this file would offer the way back to it.
  assert.equal(await page.locator('#draft-toggle').evaluate(el => el.hidden), true);
});

test('pending import warnings are shown together with the storage read error', async t => {
  const { page } = await setup(t);
  await page.evaluate(([prefix, rows]) => rows.forEach(row => { localStorage[prefix + row.id] = JSON.stringify(row); }), [PREFIX, [
    { id: 'warned', version: 2, updatedAt: 2, chart: chart('Warning'), importWarnings: [{ code: 'unknownKind', path: 'events[1].kind', detail: 'unknown-test' }] },
    { id: 'blocked', version: 2, updatedAt: 1, chart: chart('Blocked') },
  ]]);
  await refuseRead(page, PREFIX + 'blocked');
  await page.goto(origin + '/editor/?draft=warned');
  await untilTitle(page, 'Warning');
  await started(page);
  const text = await page.locator('#status').textContent();
  assert.match(text, /不让读取/);
  assert.match(text, /已跳过/);
  // Shown this once: the draft no longer carries them.
  assert.equal(Object.hasOwn((await records(page)).find(row => row.id === 'warned'), 'importWarnings'), false);
});

test('a link to a published version that cannot be fetched says so, not that drafts cannot be read', async t => {
  const { page } = await setup(t);
  await page.route('**/V.cheer.json', r => r.fulfill({ status: 404, body: '' }));
  await page.evaluate(([key, chart, sourcePath]) => { localStorage[key] = JSON.stringify({ chart, sourcePath, version: 2, id: 'source', updatedAt: 1 }); }, [PREFIX + 'source', chart('Local'), published]);
  await refuseRead(page, PREFIX + 'source');
  await page.goto(originalLink());
  await started(page);
  const text = await page.locator('#status').textContent();
  assert.match(text, /这个链接打不开/);
  assert.doesNotMatch(text, /不让读取/);
  assert.equal(await page.locator('#song-title').inputValue(), '');
});
