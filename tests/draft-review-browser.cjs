'use strict';
const { before, after } = require('node:test'),
  { suite } = require('./helpers.cjs');
const {
  assert,
  expectAll,
  openSite,
  common,
  visitChart,
  reloadChart,
  holdRoute,
  refuseStorage,
  siteContext,
  steps,
  visit,
  refresh,
  attached,
  fillIn,
  pressKey,
  visible,
  inputValue,
  textOf,
  draftId,
  waitFor,
  editorReady,
  pageURL,
  untilURL,
  inspectElement,
  readFrom,
  clickThrough,
  selectValue,
  inputText,
  focusOn,
  countOf,
  isVisible,
} = require('./browser-page.cjs');
const {
  blankEditor,
  importFile,
  edit,
  list,
  openListed,
  storageFailure,
  untilTitle,
  records,
  savedTitles,
  chart,
} = require('./drafts-browser.cjs');
const { PREFIX, LEGACY } = require('../lib/drafts'),
  { encode } = require('../lib/handoff');
let browser, origin, close;
before(async () => ({ browser, origin, close } = await openSite()));
after(() => close?.());
const refuseDraftWrites = (page, match) =>
  page.addInitScript(refuseStorage, { prefix: PREFIX, match, error: 'QuotaExceededError' });
async function setup(t) {
  const c = await siteContext(browser, origin, common[0]);
  t.after(() => c.close());
  c.setDefaultTimeout(5000);
  return { c, page: await blankEditor(c, origin) };
}
const handoff = (page, payload) =>
  page.evaluate(p => {
    location.hash = 'draft=' + p;
  }, payload);
const paste = page =>
  page.evaluate(() => {
    location.hash = 'paste';
  });
const writeLocal = (page, key, record) =>
  page.evaluate(
    ([k, v]) => {
      localStorage[k] = JSON.stringify(v);
    },
    [key, record]
  );
const leave = p => p.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true }))),
  invoke = (p, id) =>
    p
      .locator(id)
      .first()
      .evaluate(el => el.click());
// Fail reads of key on all future pages, or only the first with once (spent when installing the script).
const refuseRead = (page, key, once = false) => page.addInitScript(refuseStorage, { key, methods: ['getItem'], once });
const held = (p, id) =>
  p.evaluate(async id => (await navigator.locks.query()).held.some(lock => lock.name === 'cheerbook.draft.' + id), id);
async function two(t) {
  const { c, page: a } = await setup(t),
    [{ id }] = await records(a, [importFile, 'Initial']),
    b = await c.newPage();
  await visitChart(b, origin + '/editor/', 'Initial');
  return { a, b, id };
}
suite.from('both pages open before either edits, owner saves then switches immediately', two, async ({ a, b, id }) => {
  await a.evaluate(() =>
    window.addEventListener('storage', event => event.stopImmediatePropagation(), { capture: true })
  );
  await b.evaluate(key => {
    const old = localStorage.getItem(key),
      read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      return k === key ? old : read.call(this, k);
    };
  }, PREFIX + id);
  await edit(a, 'First');
  await edit(b, 'Second');
  await steps(a, [invoke, '#new-chart'], [untilURL, u => u.searchParams.has('new')]);
  assert.deepEqual(
    await savedTitles(b),
    ['First', 'Second'],
    'Both writers saw the original and A left before hearing about B’s write'
  );
  assert.equal((await records(b)).find(r => r.id === id).chart.song.title, 'First');
});
for (const closes of [false, true])
  suite.from('delete confirmation protects the last write, owner closes: ' + closes, two, async ({ a, b, id }) => {
    await list(b);
    const del = b.locator('#draft-list .danger');
    await del.click();
    await b.evaluate(id => {
      // The owner writes after click two, before the deleting tab locks.
      const key = 'cheerbook.draft.' + id,
        request = navigator.locks.request.bind(navigator.locks);
      const gate = new Promise(done => {
        window.finishDeleteRequest = done;
      });
      navigator.locks.request = async (name, ...args) => {
        if (name === key) {
          window.deleteRequested = true;
          await gate;
        }
        return request(name, ...args);
      };
    }, id);
    await steps(b, del, [waitFor, () => window.deleteRequested]);
    await edit(a, 'Written during deletion');
    if (closes) await a.close();
    await steps(
      b,
      [readFrom, () => window.finishDeleteRequest()],
      [waitFor, () => !document.querySelector('#draft-list')?.textContent.includes('确认删除')]
    );
    if (!closes) assert.match(await textOf(b, '#status'), /另一页正开着这份，没有删除/);
    assert.ok(await b.locator('#draft-list').getByText('Written during deletion', { exact: false }).count());
    assert.equal((await records(b)).find(r => r.id === id).chart.song.title, 'Written during deletion');
  });
suite
  .from(
    'refresh after owner closes acquires original key, pagehide releases and pageshow reacquires',
    two,
    async ({ a, b, id }) => {
      assert.match(await textOf(b, '#status'), /另一页正开着这份，修改会另存/);
      await a.close();
      assert.ok(await steps(b, [reloadChart, 'Initial'], [held, id]));
      assert.equal(await steps(b, [edit, 'After close', 'pagehide'], [held, id]), false);
      await Promise.all([
        b.waitForEvent('load'),
        b.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))).catch(() => {}),
      ]);
      await steps(
        b,
        [untilTitle, 'After close'],
        [waitFor, async id => (await navigator.locks.query()).held.some(lock => lock.name.endsWith(id)), id]
      );
      assert.equal(
        (await records(b))[0].chart.song.title,
        'After close',
        'Read the new document after restoration from the back/forward cache'
      );
      assert.equal((await records(b))[0].id, id);
    }
  )
  .from('blank tab keeps its own view across another tab’s import', setup, async ({ c, page }) => {
    assert.ok(await leave(page));
    await steps(await c.newPage(), [visit, origin + '/editor/'], [importFile, 'Other']);
    assert.equal(await steps(page, refresh, [attached, '#song-summary .song-title'], [inputValue, '#song-title']), '');
    assert.ok(new URL(page.url()).searchParams.has('new'));
  });
for (const kind of ['mix', 'call'])
  suite.from(
    'a ' + kind + ' converted to a note keeps the cue and drops chant-only fields',
    setup,
    async ({ page }) => {
      const file = chart('Changed kind'),
        cue = file.events[0];
      Object.assign(cue, { kind, name: 'Sample', steps: [0], readings: { kana: ['あ'] } });
      await steps(
        page,
        [importFile, file],
        [invoke, '#mode-edit'],
        [invoke, 'button.tag[data-event="0"]'],
        [selectValue, '#sel-kind', 'note']
      );
      const note = chart('Changed kind').events;
      for (const [action, events] of [
        [null, note],
        ['#undo', file.events],
        ['#redo', note],
      ]) {
        if (action) await invoke(page, action);
        assert.ok(await leave(page));
        assert.deepEqual((await records(page))[0].chart.events, events, action || 'convert');
      }
    }
  );
suite
  .from(
    'leave commits focused event time, permits saved edits and intercepts failed saves',
    setup,
    async ({ page }) => {
      await steps(page, [importFile, 'Time'], [invoke, '#mode-edit'], [invoke, 'button.tag[data-event="0"]']);
      assert.ok(await steps(page, [fillIn, 'input.time-input[data-focus="end"]', '6'], leave));
      assert.equal((await records(page))[0].chart.events[0].end, 6);
      assert.equal(
        await steps(
          page,
          [storageFailure, 'SecurityError'],
          [fillIn, 'input.time-input[data-focus="end"]', '8'],
          leave
        ),
        false
      );
    }
  )
  .from('open submission fields are discarded on native arrival', setup, async ({ page }) => {
    await steps(page, [shareForm, 'A'], '#share-details summary', [
      fillIn,
      '#share-citations',
      'https://example.com/synthetic',
    ]);
    const next = chart('B');
    next.credits.authors = [{ name: 'Author B' }];
    const { payload } = await encode({ chart: next });
    assert.equal(
      await steps(page, [handoff, payload], [untilTitle, 'B'], [inspectElement, '#share-dialog', d => d.open]),
      false
    );
    const b = (await records(page, leave)).find(d => d.chart.song.title === 'B').chart;
    expectAll.equal(b.credits.authors[0].name, 'Author B').equal(b.credits.references?.length || 0, 0);
  })
  .from('failed native arrivals keep this page, its content and the latest fragment', setup, async ({ page }) => {
    await importFile(page, 'Current');
    await page.evaluate(() => {
      window.thisDocument = true;
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          throw Error();
        },
      });
    });
    await storageFailure(page, 'QuotaExceededError');
    for (const title of ['A', 'B']) {
      const { payload } = await encode({ chart: chart(title) });
      await steps(
        page,
        [handoff, payload],
        [waitFor, () => document.querySelector('#draft-failure').textContent.includes('没能保存带入的应援')]
      );
      expectAll
        .equal(new URL(page.url()).hash, '#draft=' + payload)
        .equal(await inputValue(page, '#song-title'), 'Current');
      assert.ok(await page.evaluate(() => window.thisDocument));
      assert.equal(await leave(page), false);
    }
  })
  .from('unreadable draft remains visible and can be deleted, denied reads remain visible', setup, async ({ page }) => {
    await steps(page, [readFrom, k => localStorage.setItem(k, '{'), PREFIX + 'broken'], refresh, list);
    const row = page.locator('#draft-list li').filter({ hasText: '读不出来的草稿' });
    assert.equal(await row.locator('button').count(), 1);
    await clickThrough(row, '.danger', '.danger');
    await row.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.addInitScript(() =>
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw Error();
        },
      })
    );
    await page.reload();
    await list(page);
    assert.match(await textOf(page, '#draft-list'), /浏览器不让读取本地草稿/);
  })
  .from('failed legacy backup is accessible without displacing tab selection', setup, async ({ page }) => {
    await importFile(page, 'Remembered');
    await page.evaluate(
      keys =>
        keys.forEach((k, i) => {
          const body = JSON.parse(
            localStorage[Object.keys(localStorage).find(k => k.startsWith('cheerbook.editor.draft.v2.'))]
          );
          body.chart.song.title = 'Old ' + i;
          localStorage[k] = JSON.stringify({ chart: body.chart });
        }),
      LEGACY
    );
    await steps(
      page,
      [refuseDraftWrites, 'Old 1'],
      [reloadChart, 'Remembered'],
      [openListed, 'Old 1'],
      [visible, '#draft-failure']
    );
  })
  .from('literal percent in original path survives a local-draft round trip and refresh', setup, async ({ page }) => {
    const path = 'cheers/Group/%41/File.cheer.json';
    await page.route('**/File.cheer.json', r =>
      r.fulfill({ json: chart(r.request().url().includes('%2541') ? 'Percent original' : 'Wrong version') })
    );
    await visitChart(
      page,
      origin + '/editor/?cheer=' + encodeURIComponent('/' + path.split('/').map(encodeURIComponent).join('/')),
      'Percent original'
    );
    await steps(
      page,
      [edit, 'Edited'],
      [invoke, '#draft-toggle'],
      [untilTitle, 'Percent original'],
      [reloadChart, 'Percent original']
    );
  })
  .from('refused paste and import preserve the pending original fetch and its toggle', setup, async ({ page }) => {
    const { payload } = await encode({
      chart: chart('Local'),
      source: { path: 'cheers/example/song/original.cheer.json', sha256: '1'.repeat(64) },
    });
    const request = await holdRoute(page, '**/original.cheer.json', route =>
      route.fulfill({ json: chart('Original') })
    );
    try {
      await steps(page, [handoff, payload], [untilTitle, 'Local']);
      await request.waiting;
      await steps(page, paste, [fillIn, '#paste-text', '{invalid'], [invoke, '#paste-load'], [pressKey, 'Escape']);
      await page
        .locator('#cheer-file')
        .setInputFiles({ name: 'invalid.cheer.json', mimeType: 'application/json', buffer: Buffer.from('{') });
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('invalid.cheer.json'));
    } finally {
      request.release();
    }
    assert.equal(
      await steps(
        page,
        [waitFor, () => !document.querySelector('#draft-toggle').disabled],
        [countOf, '#song-summary + #draft-toggle']
      ),
      1
    );
  })
  .from('members-only draft retains names across a document switch', setup, async ({ page }) => {
    const members = chart('Members');
    Object.assign(members, {
      events: [],
      members: Array.from({ length: 12 }, (_, i) => ({ id: 'sample' + i, name: 'Synthetic ' + i, color: '#123456' })),
    });
    await writeLocal(page, PREFIX + 'members', { id: 'members', version: 2, updatedAt: 1, chart: members });
    await steps(page, [openListed, 'Members'], [importFile, 'Other'], [openListed, 'Members']);
    await steps(page, [invoke, '#members [data-control=edit]'], [fillIn, '#rename-name', 'New synthetic name']);
    await page.evaluate(() => {
      document.querySelector('#rename-apply').click();
      document.querySelector('#my-drafts').click();
      const link = [...document.querySelectorAll('#draft-list a')].find(a => a.textContent.includes('Other'));
      if (!link) throw Error('Missing draft link');
      link.click();
    });
    assert.match(
      await steps(page, [untilTitle, 'Other'], [openListed, 'Members'], [textOf, '#members']),
      /New synthetic name/
    );
    const restored = (await records(page)).find(r => r.id === 'members').chart;
    assert.equal(restored.events.length, 0);
    assert.deepEqual(
      restored.members.map(m => m.name),
      ['New synthetic name', ...members.members.slice(1).map(m => m.name)]
    );
  })
  .from('recording after undoing a member addition cannot save the removed singer', setup, async ({ page }) => {
    await steps(page, [importFile, 'Roster'], '#tab-members');
    for (const name of ['Alpha', 'Beta']) await steps(page, [fillIn, '#member-name', name], [pressKey, 'Enter']);
    await steps(page, page.locator('#members [data-control=name]').filter({ hasText: 'Beta' }), '#undo', '#play');
    await page.waitForFunction(() => document.querySelector('#play').dataset.playing === 'true');
    const [draft] = await records(page, [pressKey, 'm'], leave);
    expectAll.equal(draft.member, null).deepEqual(
      draft.chart.events.filter(e => e.kind === 'mix').map(e => e.members),
      [[draft.chart.members[0].id]]
    );
  })
  .from(
    'a render exception falls back to a usable blank editor without deleting the draft',
    setup,
    async ({ page }) => {
      const [before] = await records(page, [importFile, 'Before']);
      await page.addInitScript(() => {
        const replace = Element.prototype.replaceChildren;
        Element.prototype.replaceChildren = function (...nodes) {
          if (this.id === 'song-summary-text' && nodes.some(n => n?.textContent === 'Before')) {
            Element.prototype.replaceChildren = replace;
            throw Error('Synthetic render failure');
          }
          return replace.apply(this, nodes);
        };
      });
      await steps(page, refresh, [
        waitFor,
        () => document.querySelector('#status').textContent.includes('这份草稿读不出来'),
      ]);
      expectAll.equal(await inputValue(page, '#song-title'), '').deepEqual((await records(page))[0], before);
      assert.equal((await records(page, [importFile, 'After'])).length, 2);
    }
  )
  .from('handoff source with a literal hash remains attached after refresh and edit', setup, async ({ page }) => {
    const path = 'cheers/Group/Song#/File.cheer.json',
      sha256 = 'a'.repeat(64);
    const { payload } = await encode({ chart: chart('Handed version'), source: { path, sha256 } });
    const [saved] = await steps(
      page,
      [handoff, payload],
      [untilTitle, 'Handed version'],
      [reloadChart, 'Handed version'],
      [records, [edit, 'Changed']]
    );
    expectAll.equal(saved.sourcePath, path).equal(saved.sourceSha256, sha256);
  })
  .from('import and list links navigate to independent documents with refreshable IDs', setup, async ({ page }) => {
    const [{ id }] = await steps(
      page,
      [
        readFrom,
        () => {
          window.oldPage = true;
        },
      ],
      [records, [importFile, 'A']]
    );
    expectAll
      .equal(new URL(page.url()).searchParams.get('draft'), id)
      .equal(await page.evaluate(() => window.oldPage), undefined);
    await steps(page, [importFile, 'B'], list);
    const link = page.getByRole('link').filter({ hasText: 'A ·' });
    assert.equal(new URL(await link.evaluate(el => el.href)).searchParams.get('draft'), id);
    await steps(page, link, [untilTitle, 'A'], [reloadChart, 'A']);
  });
suite
  .from(
    'an original with only manually supplied lyrics becomes a draft even with a refused cache',
    setup,
    async ({ page }) => {
      await page.route('**/original.cheer.json', r => r.fulfill({ json: chart('Original') }));
      await visitChart(
        page,
        origin + '/editor/?cheer=' + encodeURIComponent('/cheers/example/song/original.cheer.json'),
        'Original'
      );
      await page.evaluate(() => {
        const put = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (k.includes('lyrics')) throw Error();
          return put.call(this, k, v);
        };
      });
      await steps(
        page,
        [invoke, '#open-lyrics'],
        [fillIn, '#lyrics-text', 'Synthetic lyric'],
        [invoke, '#lyrics-apply']
      );
      assert.equal(
        (await steps(page, [untilURL, u => u.searchParams.has('draft')], records))[0].lyricsText,
        'Synthetic lyric'
      );
      assert.equal(
        await steps(page, [reloadChart, 'Original'], [invoke, '#open-lyrics'], [inputValue, '#lyrics-text']),
        'Synthetic lyric'
      );
    }
  )
  .from(
    'initial lock acquisition keeps input inert; hiding and restoring before grant restarts cleanly',
    setup,
    async ({ page }) => {
      await importFile(page, 'Locked');
      await page.addInitScript(() => {
        const proto = Object.getPrototypeOf(navigator.locks),
          request = proto.request;
        proto.request = async function (name, ...args) {
          if (name.startsWith('cheerbook.draft.') && !sessionStorage.testLockDelayed) {
            sessionStorage.testLockDelayed = '1'; // Consume the gate at the lock request, not when WebKit installs the script.
            await new Promise(resolve => {
              window.unlockStartup = resolve;
            });
          }
          return request.call(this, name, ...args);
        };
      });
      await page.reload();
      await page.waitForFunction(() => !!window.unlockStartup);
      assert.ok(await page.locator('#editor').evaluate(el => el.inert));
      await page.evaluate(() => {
        dispatchEvent(new Event('pagehide'));
        window.unlockStartup();
        dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
      assert.equal(await steps(page, [untilTitle, 'Locked'], [inspectElement, '#editor', el => el.inert]), false);
    }
  )
  .from('storage read refusal preserves the requested draft address across reload', setup, async ({ page }) => {
    const [{ id }] = await records(page, [importFile, 'A']);
    await steps(page, [importFile, 'B'], [refuseRead, PREFIX + id, true], [visit, origin + '/editor/?draft=' + id]);
    await page.locator('#song-summary .song-title').waitFor({ state: 'attached' });
    assert.equal(new URL(page.url()).searchParams.get('draft'), id);
    await reloadChart(page, 'A');
  })
  .from('two valid native arrivals received together both persist, and the last one opens', setup, async ({ page }) => {
    const payloads = await Promise.all(['First arrival', 'Second arrival'].map(name => encode({ chart: chart(name) })));
    await page.evaluate(payloads => {
      for (const { payload } of payloads) location.hash = 'draft=' + payload;
    }, payloads);
    assert.deepEqual(await savedTitles(page, [untilTitle, 'Second arrival']), ['First arrival', 'Second arrival']);
  })
  .from('a file still being read and a later paste each get a durable draft', setup, async ({ page }) => {
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        await new Promise(resolve => {
          window.finishFile = resolve;
        });
        return read.call(this);
      };
    });
    await page.locator('#cheer-file').setInputFiles({
      name: 'first.cheer.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(chart('File first'))),
    });
    await page.waitForFunction(() => !!window.finishFile);
    await page.evaluate(data => {
      const paste = new DataTransfer();
      paste.setData('text/plain', JSON.stringify(data));
      document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: paste }));
      window.finishFile();
    }, chart('Pasted last'));
    assert.deepEqual(await savedTitles(page, [untilTitle, 'Pasted last']), ['File first', 'Pasted last']);
  })
  .from('history restoration locks input until the saved body is verified', setup, async ({ page }) => {
    await steps(page, [importFile, 'Original'], [edit, 'Before leaving']);
    await page.evaluate(prefix => {
      window.previousPage = true;
      dispatchEvent(new Event('pagehide'));
      const key = prefix + new URLSearchParams(location.search).get('draft'),
        updated = JSON.parse(localStorage[key]);
      updated.chart.song.title = 'Saved while away';
      localStorage[key] = JSON.stringify(updated);
      dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true, bubbles: true }));
    }, PREFIX);
    assert.ok(
      await steps(
        page,
        [waitFor, () => !window.previousPage],
        [untilTitle, 'Saved while away'],
        [inspectElement, '#editor', el => !el.inert]
      )
    );
  })
  .from(
    'refresh keeps an original open when a second page later creates its first related draft',
    setup,
    async ({ c, page }) => {
      const path = '/cheers/example/song/version.cheer.json',
        link = origin + '/editor/?cheer=' + encodeURIComponent(path);
      await c.route('**/version.cheer.json', route => route.fulfill({ json: chart('Library version') }));
      await visitChart(page, link, 'Library version');
      await steps(await c.newPage(), [visitChart, link, 'Library version'], [edit, 'My later version']);
      await reloadChart(page, 'Library version');
      assert.equal(new URL(page.url()).searchParams.get('cheer'), path);
      await visitChart(page, link, 'My later version');
      assert.ok(new URL(page.url()).searchParams.has('draft'));
    }
  )
  .from('history restore reloads a detached reader without promoting it to writer', two, async ({ a, b, id }) => {
    await b.evaluate(() => {
      window.oldDocument = true;
      dispatchEvent(new Event('pagehide'));
    });
    await a.close();
    await b.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await b.waitForFunction(() => !window.oldDocument && document.querySelector('#editor')?.inert === false);
    assert.equal(
      (await steps(b, [untilTitle, 'Initial'], [edit, 'Detached change'], records)).find(row => row.id === id).chart
        .song.title,
      'Initial'
    );
    assert.equal((await records(b)).length, 2);
  })
  .from('back to new after a hash navigation cannot modify the previous draft', setup, async ({ page }) => {
    await steps(page, paste, [visible, '#paste-dialog[open]'], [pressKey, 'Escape'], [edit, 'First']);
    await page.goBack();
    await page.waitForURL(url => url.searchParams.has('new'));
    await page.waitForFunction(
      () => document.querySelector('#editor')?.inert === false && document.querySelector('#song-title').value === ''
    );
    assert.deepEqual(await savedTitles(page, [edit, 'Second']), ['First', 'Second']);
  })
  .from('invalid links show an unsaved blank and keep the unrelated draft intact', setup, async ({ page }) => {
    await importFile(page, 'Unrelated');
    for (const query of ['?cheer=%2Fcheers%2FGroup%2F100%25%2Fs.cheer.json', '?draft=missing', '?draft=']) {
      assert.equal(
        await steps(page, [visit, origin + '/editor/' + query], editorReady, [inputValue, '#song-title']),
        ''
      );
      expectAll
        .equal(new URL(page.url()).search, query)
        .match(await textOf(page, '#status'), /这个链接打不开|这份草稿读不出来/);
    }
    assert.deepEqual(await savedTitles(page, [edit, 'Independent']), ['Independent', 'Unrelated']);
  })
  .from('returning from the library original opens the selected older draft', setup, async ({ page }) => {
    const path = 'cheers/Group/Song/V.cheer.json';
    await page.route('**/V.cheer.json', route => route.fulfill({ json: chart('Original') }));
    await page.evaluate(
      ({ rows, path, prefix }) =>
        rows.forEach((chart, i) => {
          localStorage[prefix + i] = JSON.stringify({
            id: String(i),
            version: 2,
            updatedAt: i,
            chart,
            sourcePath: path,
          });
        }),
      { rows: [chart('Older'), chart('Newer')], prefix: PREFIX, path }
    );
    await steps(page, [visit, origin + '/editor/?draft=0'], '#draft-toggle:enabled', [untilTitle, 'Original']);
    assert.equal(new URL(page.url()).searchParams.get('from'), '0');
    await steps(page, [invoke, '#draft-toggle'], [untilTitle, 'Older']);
  });
for (const legacy of [false, true])
  suite.from('denied startup preserves the requested address, legacy=' + legacy, setup, async ({ page }) => {
    const path = 'cheers/Group/Song/V.cheer.json',
      target = legacy ? '/editor/' : '/editor/?cheer=' + encodeURIComponent('/' + path);
    const key = legacy ? LEGACY[0] : PREFIX + 'source';
    await page.route('**/V.cheer.json', r => r.fulfill({ json: chart('Original') }));
    await writeLocal(page, key, { chart: chart('Local'), sourcePath: path, version: 2, id: 'source', updatedAt: 1 });
    assert.equal(
      await steps(page, [refuseRead, key, true], [visit, origin + target], editorReady, pageURL),
      origin + target
    );
    expectAll
      .equal(await page.locator('#my-drafts').evaluate(el => el.hidden), false)
      .match(await textOf(page, '#status'), /不让读取/);
    await reloadChart(page, 'Local');
  });
suite
  .from('tap a playing original eight times and recover the grid', setup, async ({ page }) => {
    const path = '/cheers/Group/Song/Taps.cheer.json';
    await page.route('**/Taps.cheer.json', r => r.fulfill({ json: chart('Tap test') }));
    await steps(
      page,
      [visitChart, origin + '/editor/?cheer=' + encodeURIComponent(path), 'Tap test'],
      [invoke, '#mode-edit']
    );
    await page.evaluate(() => {
      let now = performance.now();
      Object.defineProperty(performance, 'now', { value: () => now });
      document.querySelector('#play').click();
      for (let i = 0; i < 8; i++) {
        now += 500;
        document.querySelector('#tap-tempo').click();
      }
      dispatchEvent(new Event('beforeunload'));
    });
    const [saved] = await records(page);
    expectAll.equal(Math.round(saved?.grid?.bpm), 120).ok(await steps(page, [invoke, '#grid-half'], leave));
    assert.equal(Math.round((await records(page))[0].grid.bpm), 60);
    await steps(page, refresh, [waitFor, () => document.querySelector('#grid-status')?.textContent.includes('60')]);
  })
  .from('beforeunload saves completed reference lines from the focused share form', setup, async ({ page }) => {
    await steps(page, [shareForm, 'References'], '#share-details summary');
    assert.ok(await steps(page, [fillIn, '#share-citations', 'https://example.com/complete\nhttps://'], leave));
    assert.deepEqual(
      (await records(page))[0].chart.credits.references.map(r => r.url),
      ['https://example.com/complete']
    );
  })
  .from('failed paste survives closing the dialog to manage space', setup, async ({ page }) => {
    await steps(page, [storageFailure, 'QuotaExceededError'], paste);
    const text = JSON.stringify(chart('Revised paste'));
    await steps(page, [fillIn, '#paste-text', text], [invoke, '#paste-load'], [visible, '#paste-result:not(:empty)']);
    assert.equal(
      await steps(page, [pressKey, 'Escape'], paste, [visible, '#paste-dialog[open]'], [inputValue, '#paste-text']),
      text
    );
  })
  .from('current edit takes the last available write before an import', setup, async ({ page }) => {
    await importFile(page, 'A');
    const incoming = chart('B');
    await page.evaluate(
      ({ prefix, incoming }) => {
        const put = Storage.prototype.setItem;
        let left = 1;
        Storage.prototype.setItem = function (k, v) {
          if (k.startsWith(prefix) && left-- <= 0) throw new DOMException('', 'QuotaExceededError');
          return put.call(this, k, v);
        };
        const input = document.querySelector('#song-title');
        input.value = 'Pending A';
        input.dispatchEvent(new Event('input'));
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', JSON.stringify(incoming));
        document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }));
      },
      { prefix: PREFIX, incoming }
    );
    assert.deepEqual(
      (await records(page, [visible, '#draft-failure'])).map(row => row.chart.song.title),
      ['Pending A']
    );
  })
  .from(
    'repeated incoming file opens its existing draft and reader warnings are shown once',
    setup,
    async ({ page }) => {
      const data = chart('Warning');
      data.events.push({ kind: 'unknown-test', start: 2, end: 3 });
      assert.match(await steps(page, [importFile, data], [textOf, '#status']), /已跳过/);
      const [{ id }] = await records(page);
      assert.doesNotMatch(await steps(page, [reloadChart, 'Warning'], [textOf, '#status']), /已跳过/);
      expectAll
        .equal(await steps(page, [importFile, 'Other'], [importFile, data], draftId), id)
        .equal((await records(page)).length, 2);
    }
  )
  .from('capture every native arrival during a delayed startup', setup, async ({ page }) => {
    const [a, b] = await Promise.all(
      ['Early', 'Later'].map(name => {
        const data = chart(name);
        if (name === 'Early') data.events.push({ kind: 'unknown-test', start: 2, end: 3 });
        return encode({ chart: data });
      })
    );
    const { waiting, release } = await holdRoute(page, '**/mix-library.json');
    await page.goto(origin + '/editor/#draft=' + a.payload, { waitUntil: 'domcontentloaded' });
    await waiting;
    await handoff(page, b.payload);
    release();
    assert.deepEqual(await savedTitles(page, [untilTitle, 'Later']), ['Early', 'Later']);
    const early = (await records(page)).find(row => row.chart.song.title === 'Early');
    assert.match(
      await steps(page, [visitChart, origin + '/editor/?draft=' + early.id, 'Early'], [textOf, '#status']),
      /已跳过/
    );
    assert.doesNotMatch(await steps(page, [reloadChart, 'Early'], [textOf, '#status']), /已跳过/);
  })
  .from('the same pasted content reopens its edited draft instead of duplicating it', setup, async ({ page }) => {
    const [{ id }] = await records(page, [importFile, 'First version']);
    await steps(page, [edit, 'Work in progress'], [importFile, 'Other song']);
    await steps(page, paste, [fillIn, '#paste-text', JSON.stringify(chart('First version'))]);
    expectAll
      .equal(await steps(page, [invoke, '#paste-load'], [untilTitle, 'Work in progress'], draftId), id)
      .equal((await records(page)).length, 2);
  })
  .from('calibration on a blank page survives imports and new documents', setup, async ({ page }) => {
    await page.locator('#compensation').evaluate(el => {
      el.value = '0.33';
      el.dispatchEvent(new Event('change'));
    });
    assert.equal((await records(page)).length, 0);
    await importFile(page, 'One');
    assert.equal(Number(await inputValue(page, '#compensation')), 0.33);
    assert.equal(Object.hasOwn((await records(page, [edit, 'Edited']))[0], 'compensation'), false);
    await steps(page, [invoke, '#new-chart'], [untilURL, u => u.searchParams.has('new')], editorReady);
    assert.equal(Number(await inputValue(page, '#compensation')), 0.33);
  })
  .from('staying on a blocked history reload restores the writable draft address', setup, async ({ page }) => {
    const id = await steps(
      page,
      paste,
      [visible, '#paste-dialog[open]'],
      [pressKey, 'Escape'],
      [edit, 'Original'],
      draftId
    );
    await steps(page, [storageFailure, 'QuotaExceededError'], [edit, 'Pending']);
    page.on('dialog', d => d.dismiss());
    await page.evaluate(() => history.back());
    await page.waitForFunction(
      id =>
        new URL(location.href).searchParams.get('draft') === id &&
        !location.hash &&
        document.querySelector('#song-title').value === 'Pending',
      id
    );
    assert.equal(await steps(page, [storageFailure, null], [edit, 'Recovered'], draftId), id);
    assert.deepEqual(
      (await records(page)).map(row => row.chart.song.title),
      ['Recovered']
    );
  })
  .from('local file import and exact-content deduplication without crypto.subtle', setup, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(crypto, 'subtle', { value: undefined }));
    const id = await steps(page, refresh, [importFile, 'No crypto'], draftId);
    expectAll
      .equal(await steps(page, [importFile, 'Another'], [importFile, 'No crypto'], draftId), id)
      .equal((await records(page)).length, 2);
  });
async function shareForm(page, title, credits = {}) {
  const file = chart(title);
  Object.assign(file.credits, credits);
  await steps(page, [importFile, file], [invoke, '#open-share']);
}
async function editCitations(page, title, references = []) {
  await steps(page, [shareForm, title, references.length ? { references } : {}], '#share-details summary');
  const field = page.locator('#share-citations');
  await field.focus();
  return field;
}
const url = name => 'https://example.com/' + name,
  linked = (title, retrieved = '2026-02-01') => ({ kind: 'video', title, url: url(title), retrieved });
suite
  .from('blur before leaving a repost preserves the two saved sources', setup, async ({ page }) => {
    const sources = ['a', 'b'].map(name => linked(name, '2026-01-01'));
    assert.ok(
      await steps(
        page,
        [shareForm, 'Repost', { sources, permission: 'consented' }],
        [fillIn, '#share-link', 'https://'],
        leave
      )
    );
    assert.deepEqual((await records(page))[0].chart.credits.sources, sources);
  })
  .from('inserted citation and half-edited saved citation retain their identities on blur', setup, async ({ page }) => {
    const original = [linked('a'), linked('b')],
      field = await editCitations(page, 'References', original);
    await field.evaluate(el => el.setSelectionRange(0, 0));
    await page.keyboard.insertText(url('c') + '\n');
    await field.evaluate(el => el.setSelectionRange(el.value.lastIndexOf('\n') + 1, el.value.length));
    assert.ok(await steps(page, [inputText, 'https://'], leave));
    assert.deepEqual((await records(page))[0].chart.credits.references, [
      { kind: 'other', url: url('c') },
      ...original,
    ]);
  });
async function savedCredits(page, insert) {
  if (insert !== undefined) {
    await page.keyboard.insertText(insert);
    await page.keyboard.press('Tab');
  }
  assert.ok(await leave(page));
  return (await records(page))[0].chart.credits;
}
const retypeCitation =
  second =>
  async ({ page }) => {
    const original = [linked('a'), linked(second)],
      field = await editCitations(page, 'Sources', original);
    await field.evaluate(el => el.setSelectionRange(el.value.indexOf('\n'), el.value.length));
    assert.equal(await steps(page, [pressKey, 'Backspace'], [inputValue, field]), original[0].url);
    assert.deepEqual((await savedCredits(page, '\n' + original[1].url)).references, original);
  };
suite.from(
  'a citation line removed and typed back in the page keeps its saved title, kind and date',
  setup,
  retypeCitation('b')
);
suite.from('retyping one of two identical saved citations keeps both', setup, retypeCitation('a'));
suite
  .from(
    'turning repost off lists every other source in the citation box and keeps their records',
    setup,
    async ({ page }) => {
      const sources = [linked('v'), linked('w')],
        unlinked = { kind: 'official', title: 'offline' };
      await shareForm(page, 'Sources', { sources, references: [unlinked], permission: 'public-only' });
      assert.equal(await inputValue(page, '#share-link'), sources[0].url);
      await page.locator('#share-repost').uncheck();
      assert.equal(await inputValue(page, '#share-citations'), sources.map(s => s.url).join('\n'));
      const saved = await savedCredits(page);
      expectAll.deepEqual(saved.references, [unlinked, ...sources]).deepEqual(saved.sources, [{ kind: 'self' }]);
    }
  )
  .from('two citation lines with one address stay one record after a second save', setup, async ({ page }) => {
    const field = await editCitations(page, 'Sources'),
      x = url('x');
    assert.deepEqual((await savedCredits(page, x + '\n' + x)).references, [{ kind: 'other', url: x }]);
    await steps(
      page,
      [focusOn, field],
      [inspectElement, field, el => el.setSelectionRange(el.value.length, el.value.length)]
    );
    assert.deepEqual((await savedCredits(page, '\nhttps://example.com/y')).references, [
      { kind: 'other', url: x },
      { kind: 'other', url: 'https://example.com/y' },
    ]);
  })
  .from('an address typed again above the line that holds its record stays one record', setup, async ({ page }) => {
    const original = [linked('a'), linked('x')],
      field = await editCitations(page, 'Sources', original);
    await field.evaluate(el => el.setSelectionRange(0, 0));
    assert.deepEqual((await savedCredits(page, original[1].url + '\n')).references, original);
  })
  .from('failed device calibration blocks leaving and retries with the next save', setup, async ({ page }) => {
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      window.full = true;
      Storage.prototype.setItem = function (key, value) {
        if (window.full && key === 'cheerbook.editor.compensation.v1') throw new DOMException('', 'QuotaExceededError');
        return write.call(this, key, value);
      };
      const field = document.querySelector('#compensation');
      field.value = '0.33';
      field.dispatchEvent(new Event('change'));
    });
    expectAll
      .equal(await isVisible(page, '#draft-failure'), true)
      .equal(await leave(page), false)
      .equal((await records(page)).length, 0);
    assert.ok(
      await steps(
        page,
        [
          readFrom,
          () => {
            window.full = false;
          },
        ],
        [edit, 'Saved'],
        leave
      )
    );
    expectAll
      .equal(await isVisible(page, '#draft-failure'), false)
      .equal(await steps(page, [reloadChart, 'Saved'], [inputValue, '#compensation']), '0.33');
  });
// Opening a published original next to local drafts, including a draft list that cannot be read.
const published = 'cheers/Group/Song/V.cheer.json',
  originalLink = () => origin + '/editor/?cheer=' + encodeURIComponent('/' + published) + '&original';
async function openedOriginal(page, reply) {
  await page.route('**/V.cheer.json', route => route.fulfill(reply));
  await writeLocal(page, PREFIX + 'source', {
    version: 2,
    id: 'source',
    updatedAt: 1,
    chart: chart('Local'),
    sourcePath: published,
  });
  await refuseRead(page, PREFIX + 'source');
  await steps(page, [visit, originalLink()], editorReady);
}
suite
  .from(
    'back to my draft from the original names the old slot by its content, not only by its reusable name',
    setup,
    async ({ page }) => {
      await page.route('**/V.cheer.json', r => r.fulfill({ json: chart('Original') }));
      await refuseDraftWrites(page); // Failed migration leaves the original slot at its old address.
      await writeLocal(page, LEGACY[0], { chart: chart('Old local'), sourcePath: published });
      await steps(page, [visitChart, originalLink(), 'Original'], [attached, '#draft-toggle:enabled']);
      await writeLocal(page, LEGACY[0], { chart: chart('Another song') });
      const leaving = page.waitForRequest(r => r.isNavigationRequest() && new URL(r.url()).searchParams.has('draft'));
      await invoke(page, '#draft-toggle');
      assert.match(
        new URL((await leaving).url()).searchParams.get('from') || '',
        /^[a-f0-9]{64}$/,
        'An older page reused this slot for a new song'
      );
      assert.equal(
        await steps(page, [untilURL, u => u.searchParams.has('draft')], editorReady, [inputValue, '#song-title']),
        ''
      );
      assert.match(await textOf(page, '#status'), /这份草稿读不出来/);
    }
  )
  .from('a link to the published version opens it although the local list cannot be read', setup, async ({ page }) => {
    assert.equal(
      await steps(page, [openedOriginal, { json: chart('Original') }], [untilTitle, 'Original'], pageURL),
      originalLink()
    );
    assert.doesNotMatch(await textOf(page, '#status'), /不让读取/);
    assert.equal(
      await page.locator('#draft-toggle').evaluate(el => el.hidden),
      true,
      'A refused draft must stay out of the return menu'
    );
  })
  .from('pending import warnings are shown together with the storage read error', setup, async ({ page }) => {
    await page.evaluate(
      ([prefix, rows]) =>
        rows.forEach(row => {
          localStorage[prefix + row.id] = JSON.stringify(row);
        }),
      [
        PREFIX,
        [
          {
            id: 'warned',
            version: 2,
            updatedAt: 2,
            chart: chart('Warning'),
            importWarnings: [{ code: 'unknownKind', path: 'events[1].kind', detail: 'unknown-test' }],
          },
          { id: 'blocked', version: 2, updatedAt: 1, chart: chart('Blocked') },
        ],
      ]
    );
    await steps(
      page,
      [refuseRead, PREFIX + 'blocked'],
      [visitChart, origin + '/editor/?draft=warned', 'Warning'],
      editorReady
    );
    const text = await textOf(page, '#status');
    expectAll.match(text, /不让读取/).match(text, /已跳过/);
    assert.equal(
      Object.hasOwn(
        (await records(page)).find(row => row.id === 'warned'),
        'importWarnings'
      ),
      false,
      'Display import warnings only once'
    );
  })
  .from(
    'a link to a published version that cannot be fetched says so, not that drafts cannot be read',
    setup,
    async ({ page }) => {
      const text = await steps(page, [openedOriginal, { status: 404, body: '' }], [textOf, '#status']);
      expectAll
        .match(text, /这个链接打不开/)
        .doesNotMatch(text, /不让读取/)
        .equal(await inputValue(page, '#song-title'), '');
    }
  );
