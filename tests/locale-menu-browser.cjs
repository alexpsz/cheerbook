// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// The header's language menu is a <details>, which no browser closes on Escape by itself: /locale.js
// closes it. The key does nothing else that time, and where a layer above owns the key (a modal
// dialog, the editor's phone sheet that borrows the menu) that layer still gets it.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, phone, watchPageErrors } = require('./browser-matrix.cjs');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

const focused = page => page.evaluate(() => {
  const el = document.activeElement;
  return el?.id || el?.nodeName;
});

async function open(browser, origin, path, viewport) {
  const small = viewport === phone.portrait;
  const context = await browser.newContext({ viewport, locale: 'zh-CN', ...(small ? { isMobile: true, hasTouch: true } : {}) });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await youtube(context);
  await context.addInitScript(chart => {
    localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
    sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
  }, fixture);
  const page = await context.newPage();
  const assertNoErrors = watchPageErrors(page);
  page.setDefaultTimeout(8000);
  await page.goto(origin + path);
  if (path === '/editor/') await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
  const menu = page.locator('[data-locale-menu]');
  return { context, page, menu, globe: menu.locator('summary'), isOpen: () => menu.evaluate(el => el.open), assertNoErrors };
}

async function home(browser, origin) {
  const { context, page, menu, globe, isOpen, assertNoErrors } = await open(browser, origin, '/', desktop[0]);
  await globe.waitFor();
  // Opened with the mouse: the focus was not moved, and is not moved now.
  const before = await focused(page);
  await globe.click();
  assert.equal(await isOpen(), true);
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(), false, 'Escape closes a menu opened with the mouse');
  assert.equal(await focused(page), before, 'and leaves the focus where it was');

  // Reached from the link before it, as Tab does: the globe keeps the focus, it does not jump back to that link.
  await page.locator('header.site a[href]').last().focus();
  await globe.focus();
  await page.keyboard.press('Enter');
  assert.equal(await isOpen(), true);
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(), false, 'Escape closes a menu opened from the keyboard');
  assert.equal(await focused(page), 'SUMMARY', 'and the globe keeps the focus');
  await page.keyboard.press('Enter');
  await menu.locator('[data-locale-choice]').last().focus();
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(), false, 'Escape closes the menu from one of its items');
  assert.equal(await focused(page), 'SUMMARY', 'and returns to the globe');

  // While a field is being typed in: that Escape closes the menu and does nothing to the field.
  const field = page.locator('#filter');
  await field.fill('abc');
  await field.focus();
  await globe.click();
  assert.equal(await isOpen(), true);
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(), false, 'Escape closes the menu while a field has the focus');
  assert.deepEqual([await focused(page), await field.inputValue()], ['filter', 'abc']);
  await context.close();
  assertNoErrors();
}

async function editor(browser, origin) {
  // One Escape, one layer: the menu first, the editor's selection on the next press.
  let { context, page, globe, isOpen, assertNoErrors } = await open(browser, origin, '/editor/', desktop[0]);
  const selected = () => page.locator('.tag[aria-pressed="true"]').count();
  await page.locator('.tag').first().click();
  const chosen = await selected();
  assert.ok(chosen > 0, 'the fixture has a cue to select');
  await globe.click();
  await page.keyboard.press('Escape');
  assert.deepEqual([await isOpen(), await selected()], [false, chosen], 'the first Escape closes the menu only');
  await page.keyboard.press('Escape');
  assert.equal(await selected(), 0, 'the next one reaches the editor');

  // The same from inside a part of the editor that closes itself on Escape: the menu first, then the part.
  await page.locator('#song-summary').click();
  await page.locator('#song-title').waitFor();
  await globe.click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'song-title', 'the mouse left the focus in the field');
  await page.keyboard.press('Escape');
  assert.deepEqual([await isOpen(), await page.locator('#song-fields').isVisible()], [false, true], 'the song fields stay for the next Escape');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#song-fields').isVisible(), false);

  // A modal dialog opened over the open menu owns the key.
  await globe.click();
  await page.locator('#open-share').focus();
  await page.keyboard.press('Enter');
  await page.locator('#share-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await isOpen(), true, 'the dialog took that Escape');
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(), false);
  await context.close();
  assertNoErrors();

  // On a phone the editor lends the menu to its own sheet, and closing that sheet is the editor's.
  ({ context, page, assertNoErrors } = await open(browser, origin, '/editor/', phone.portrait));
  const sheet = page.locator('#phone-language-menu');
  await page.locator('#phone-language').click();
  await sheet.locator('[data-locale-choice]').first().waitFor();
  await page.locator('#phone-language-title').click();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => !!document.querySelector('[data-locale-menu]').closest('[popover]')), false, 'the menu went back to the header');
  await context.close();
  assertNoErrors();
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    await home(browser, origin);
    await editor(browser, origin);
    console.log('language menu and Escape: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
