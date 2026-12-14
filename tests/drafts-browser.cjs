'use strict';
const {
  assert,
  expectAll,
  withSite,
  untilTitle,
  visitChart,
  reloadChart,
  localOnly,
  holdRoute,
  refuseStorage,
  siteContext,
  short,
  common,
  assertAccessibleNames,
  steps,
  visible,
  visit,
  attached,
  fillIn,
  hidden,
  pressKey,
  countOf,
  readFrom,
  pageHash,
  refresh,
  waitFor,
  activate,
  clickThrough,
  inputValue,
  textOf,
} = require('./browser-page.cjs');
const { chart: makeChart } = require('./helpers.cjs'),
  { PREFIX: prefix, LEGACY } = require('../lib/drafts'),
  { encode } = require('../lib/handoff');
const syntheticPath = '/cheers/synthetic/example/source.cheer.json';
const libraryUrl = origin => origin + '/editor/?cheer=' + encodeURIComponent(syntheticPath),
  title = page => textOf(page, '#song-summary .song-title');
async function records(page, ...actions) {
  // Read persisted drafts only after the actions and waits finish.
  if (actions.length) await steps(page, ...actions);
  return page.evaluate(
    p =>
      Object.keys(localStorage)
        .filter(k => k.startsWith(p))
        .map(k => JSON.parse(localStorage[k])),
    prefix
  );
}
const savedTitles = async (page, ...actions) => (await records(page, ...actions)).map(d => d.chart.song.title).sort();
const song = title => ({ title, artist: 'Synthetic Group', duration: 90 });
const chart = title =>
  makeChart(song(title), 'Synthetic Author', { events: [{ kind: 'note', start: 1, end: 2, text: 'Synthetic cue' }] });
/** Gives the editor a cheer file and waits for its title: `song` is a title, for chart(title), or a whole chart. */
async function importFile(page, song) {
  const data = typeof song === 'string' ? chart(song) : song;
  await page.locator('#cheer-file').setInputFiles({
    name: 'sample.cheer.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await untilTitle(page, data.song.title);
}
/** Through “更多 → 导入”: a cheer of `title` with one note `text` by `author`, from a file named `name`; waits for its title. */
async function importFromMenu(page, title, { text, author, name = title }) {
  const file = makeChart(song(title), author, { events: [{ start: 1, end: 2, kind: 'note', text }] });
  await page.locator('#more-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-import').click()]);
  await chooser.setFiles({
    name: name + '.cheer.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await untilTitle(page, title);
}
async function edit(page, name, event = 'beforeunload') {
  await page.evaluate(
    ([name, event]) => {
      const input = document.querySelector('#song-title');
      input.value = name;
      input.dispatchEvent(new Event('input'));
      window.dispatchEvent(new Event(event));
    },
    [name, event]
  );
}
async function list(page) {
  await steps(page, '#more-button', '#my-drafts', [visible, '#drafts-dialog[open]'], [hidden, '#more-menu']);
}
/** Choose the draft in the visible list and wait for its editor to load. */
async function openListed(page, name) {
  await steps(page, list, page.locator('.draft-open').filter({ hasText: name }), [untilTitle, name]);
}
const storageFailure = (page, error) =>
  page.evaluate(refuseStorage, { prefix: 'cheerbook.editor.draft.v2.', error, control: 'refusal' });
async function blankEditor(ctx, origin) {
  const page = await ctx.newPage();
  await steps(page, [visit, origin + '/editor/'], [attached, '#song-summary .song-title']);
  return page;
}
async function switchAndRecover(ctx, origin) {
  const p = await ctx.newPage(),
    { waiting, release } = await holdRoute(p, '**/source.cheer.json', route =>
      route.fulfill({ json: chart('Library') })
    );
  await p.goto(libraryUrl(origin));
  await waiting;
  assert.ok(await p.locator('#editor').evaluate(el => el.inert));
  release();
  assert.equal(await steps(p, [untilTitle, 'Library'], [importFile, 'Imported'], title), 'Imported');
  assert.deepEqual(
    (await records(p)).map(d => d.chart.song.title),
    ['Imported']
  );
  assert.equal((await records(p))[0].authorsFromFile, true, 'Imported credits require a separate submitter name');
  assert.equal(new URL(p.url()).searchParams.has('cheer'), false);
  await steps(p, [importFile, 'Other'], list);
  await p.evaluate(() => {
    // Switch in this turn, before the 400 ms autosave.
    const field = document.querySelector('#song-title');
    field.value = 'Pending edit';
    field.dispatchEvent(new Event('input'));
    [...document.querySelectorAll('.draft-open')].find(row => row.textContent.includes('Imported')).click();
  });
  await steps(p, [untilTitle, 'Imported'], [openListed, 'Pending edit'], [storageFailure, 'QuotaExceededError']);
  await steps(p, [edit, 'Still on screen'], [visible, '#draft-failure'], list);
  p.once('dialog', d => d.dismiss());
  await p.locator('.draft-open').filter({ hasText: 'Imported' }).click();
  assert.equal(
    await title(p),
    'Still on screen',
    'Keep the on-screen draft if the user declines a switch after saving fails'
  );
  assert.equal(await p.locator('#drafts-dialog').evaluate(el => el.open), true);
  await p.keyboard.press('Escape');
  const download = p.waitForEvent('download');
  await p.locator('#draft-export').click();
  await download;
  assert.equal(await p.locator('#draft-failure').isVisible(), true, 'Export leaves the failed draft write unresolved');
  assert.equal(await p.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), true);
  await steps(p, [storageFailure, null], [readFrom, () => dispatchEvent(new Event('beforeunload'))]);
  assert.ok((await records(p, [hidden, '#draft-failure'])).some(d => d.chart.song.title === 'Still on screen'));
  await steps(p, [activate, '#mode-edit'], '#song-summary', [fillIn, '#song-duration', '2:10']);
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
  assert.ok(
    (await records(p)).some(d => d.chart.song.duration === 130),
    'Commit the focused duration on leaving'
  );
  await p.locator('#song-title').focus();
  await p.evaluate(() => {
    document.activeElement.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    document.activeElement.value = 'Last composition';
    window.dispatchEvent(new Event('pagehide'));
  });
  await reloadChart(p, 'Last composition');
  for (const reason of ['SecurityError', 'QuotaExceededError']) {
    await steps(
      p,
      [storageFailure, reason],
      [
        readFrom,
        () => {
          location.hash = 'paste';
        },
      ]
    );
    await steps(p, [fillIn, '#paste-text', JSON.stringify(chart('Pasted ' + reason))], '#paste-load');
    await p.waitForFunction(() => !!document.querySelector('#paste-result').textContent);
    assert.equal(await p.locator('#paste-dialog').evaluate(el => el.open), true);
    expectAll
      .equal(await p.locator('#draft-manage').evaluate(el => el.hidden), reason !== 'QuotaExceededError')
      .doesNotMatch(await textOf(p, '#status'), /已打开/);
    const count = (await records(p)).length;
    await steps(p, [storageFailure, null], '#paste-load', [hidden, '#paste-dialog']);
    assert.equal((await records(p, [hidden, '#draft-failure'])).length, count + 1, 'retry saves this paste once');
  }

  const handed = await encode({ chart: chart('Handed') });
  await steps(
    p,
    [storageFailure, 'QuotaExceededError'],
    [
      readFrom,
      payload => {
        location.hash = 'draft=' + payload;
      },
      handed.payload,
    ]
  );
  expectAll
    .equal(await steps(p, [visible, '#draft-failure'], pageHash), '#draft=' + handed.payload)
    .equal(await title(p), 'Pasted QuotaExceededError');
  p.once('dialog', d => d.accept());
  assert.equal(await steps(p, [reloadChart, 'Handed'], pageHash), '');
  assert.equal((await records(p)).filter(d => d.chart.song.title === 'Handed').length, 1);
}
async function createAndDelete(ctx, origin) {
  const p = await ctx.newPage(),
    handed = await encode({ chart: chart('Synthetic song'), grid: { bpm: 120, anchor: 0 } });
  const first = (
    await steps(p, [visitChart, origin + '/editor/#draft=' + handed.payload, 'Synthetic song'], records)
  )[0];
  assert.equal(first.grid.bpm, 120);
  await steps(p, [activate, '#open-lyrics'], [fillIn, '#lyrics-text', 'Synthetic line'], '#lyrics-apply');
  await p.waitForFunction(() => document.querySelector('#status').textContent.includes('歌词'));
  assert.equal(await steps(p, list, '#draft-new', [hidden, '#drafts-dialog'], title), 'Synthetic song');
  expectAll.equal(await p.locator('#undo').isDisabled(), true).equal((await records(p)).length, 1);
  const second = (await records(p, [edit, 'Second version'])).find(r => r.id !== first.id);
  expectAll
    .equal(second.chart.song.artist, first.chart.song.artist)
    .equal(second.chart.song.duration, first.chart.song.duration);
  expectAll.equal(second.lyricsText, 'Synthetic line').equal(second.grid, null).equal(second.sourcePath, null);
  await list(p);
  const current = p.locator('#draft-list li').filter({ has: p.locator('[aria-current=true]') });
  await clickThrough(current, '.danger', '.danger');
  await current.waitFor({ state: 'detached' });
  expectAll
    .equal(await inputValue(p, '#song-title'), '')
    .equal(await inputValue(p, '#song-artist'), '')
    .equal(await inputValue(p, '#song-duration'), '');
  assert.equal(
    await steps(
      p,
      refresh,
      [waitFor, () => document.querySelector('#song-summary .song-title')],
      [inputValue, '#song-title']
    ),
    ''
  );
  const fresh = await ctx.newPage();
  await visitChart(fresh, origin + '/editor/', 'Synthetic song');
  assert.equal((await records(fresh))[0].lyricsText, 'Synthetic line');
  await storageFailure(fresh, 'SecurityError');
  await activate(fresh, '#open-lyrics');
  await fresh.locator('#lyrics-text').fill('Changed lyric');
  await fresh.locator('#lyrics-apply').click();
  await fresh.locator('#draft-failure').waitFor();
  assert.equal(
    await fresh.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))),
    true,
    'Warn about unsaved lyrics'
  );
  await storageFailure(fresh, null);
  await fresh.evaluate(() => dispatchEvent(new Event('pagehide')));
  assert.equal((await records(fresh))[0].lyricsText, 'Changed lyric');
}
async function review(ctx, origin) {
  await ctx.route('**/source.cheer.json', r => r.fulfill({ json: chart('Synthetic Original') }));
  const p = await blankEditor(ctx, origin);
  assert.equal(await p.locator('#my-drafts').evaluate(el => el.hidden), true);
  const long = '合成曲的一段很长的名字 · Synthetic song with a long title';
  const body = [long, '', '合成练习曲'].map((title, i) => ({
    chart: chart(title),
    version: 2,
    id: 'sample-' + i,
    updatedAt: Date.now() - i * 3600000,
    ...(i === 0 ? { sourcePath: syntheticPath.slice(1), sourceSha256: '1'.repeat(64) } : {}),
  }));
  await p.evaluate(
    ([records, prefix]) => {
      for (const d of records) localStorage.setItem(prefix + d.id, JSON.stringify(d));
    },
    [body, prefix]
  );
  await visitChart(p, libraryUrl(origin), long);
  const toggle = p.locator('#draft-toggle');
  const showToggle = async () => {
    if (!(await toggle.isVisible())) await p.locator('#more-button').click();
    await visible(p, '#draft-toggle:enabled');
  };
  await steps(p, showToggle, '#draft-toggle', [untilTitle, 'Synthetic Original']);
  assert.ok(new URL(p.url()).searchParams.has('cheer'));
  await reloadChart(p, 'Synthetic Original');
  await showToggle();
  await toggle.click();
  await untilTitle(p, long);
  expectAll
    .equal(new URL(p.url()).searchParams.has('cheer'), false)
    .equal((await records(p)).find(d => d.id === 'sample-0').sourceSha256, '1'.repeat(64));
  assert.equal(await steps(p, list, [countOf, '#draft-list li']), 3);
  await assertAccessibleNames(p);
  const row = p.locator('#draft-list li').filter({ hasText: long });
  await row.locator('.danger').click();
  await row.getByRole('button').last().click();
  assert.equal(await countOf(p, '#draft-list li'), 3);
  expectAll.equal(await row.locator('button').count(), 1).equal(await row.getByRole('link').count(), 1);
  await steps(
    p,
    [pressKey, 'Escape'],
    [storageFailure, 'QuotaExceededError'],
    [edit, '合成练习曲（修改中）'],
    [visible, '#draft-failure'],
    [storageFailure, null]
  );
  await steps(p, [readFrom, () => dispatchEvent(new Event('beforeunload'))], [hidden, '#draft-failure']);
}
async function migration(ctx, origin, fromLibrary) {
  await ctx.route('**/source.cheer.json', r => r.fulfill({ json: chart('Other') }));
  await ctx.addInitScript(
    ([keys, docs]) => keys.forEach((k, i) => localStorage.setItem(k, JSON.stringify({ chart: docs[i] }))),
    [LEGACY, [chart('Old A'), chart('Old B')]]
  );
  const p = await ctx.newPage();
  await visitChart(p, fromLibrary ? libraryUrl(origin) : origin + '/editor/', fromLibrary ? 'Other' : 'Old A');
  assert.equal(await steps(p, list, [countOf, '.draft-open']), 2);
  assert.deepEqual(await p.evaluate(keys => keys.map(k => JSON.parse(localStorage[k]).chart.song.title), LEGACY), [
    'Old A',
    'Old B',
  ]);
}
async function twoTabs(ctx, origin) {
  const a = await blankEditor(ctx, origin);
  assert.equal(
    (await records(a, [importFile, 'A'])).length,
    1,
    'import creates its own durable draft before reporting success'
  );
  const b = await ctx.newPage();
  await visitChart(b, origin + '/editor/', 'A');
  await edit(a, 'A last edit');
  expectAll.equal(await title(b), 'A').match(await textOf(b, '#status'), /另一页/);
  assert.deepEqual(await savedTitles(b, [edit, 'B last edit']), ['A last edit', 'B last edit']);
  await Promise.all([a.reload(), b.reload()]);
  await untilTitle(a, 'A last edit');
  await untilTitle(b, 'B last edit');
}
async function run(browser, origin) {
  async function check(scenario, options = common[0]) {
    const ctx = await siteContext(browser, origin, options);
    try {
      await scenario(ctx, origin);
    } finally {
      await ctx.close();
    }
  }
  await check(twoTabs);
  await check(switchAndRecover);
  for (const fromLibrary of [false, true]) await check(ctx => migration(ctx, origin, fromLibrary));
  await check(createAndDelete);
  for (const options of [...common, { ...common[0], viewport: short[0] }]) await check(review, options);
}
module.exports = {
  blankEditor,
  importFile,
  importFromMenu,
  edit,
  list,
  openListed,
  storageFailure,
  title,
  untilTitle,
  records,
  savedTitles,
  chart,
  localOnly,
};
if (require.main === module) withSite(run);
