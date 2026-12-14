'use strict'; // Escape must close the language details menu without triggering any other page shortcut.
const {
  assert,
  expectAll,
  siteChecks,
  desktop,
  phone,
  clickAndWait,
  chineseViewport,
  draftPage,
  focused,
  steps,
  focusOn,
  pressKey,
  visible,
  isVisible,
  editorReady,
  fillIn,
  countOf,
} = require('./browser-page.cjs');
async function open(browser, origin, path, viewport) {
  const opened = await draftPage(browser, origin, chineseViewport(viewport), { path, video: true }),
    { page } = opened;
  if (path === '/editor/') await editorReady(page);
  const menu = page.locator('[data-locale-menu]');
  return { ...opened, menu, globe: menu.locator('summary'), isOpen: () => menu.evaluate(el => el.open) };
}
async function home(browser, origin) {
  const { page, menu, globe, isOpen, close } = await open(browser, origin, '/', desktop[0]),
    before = await steps(page, [visible, globe], focused);
  assert.equal(await steps(page, globe, isOpen), true, 'A pointer click opens the language menu');
  assert.equal(await steps(page, [pressKey, 'Escape'], isOpen), false, 'Escape closes a menu opened with the mouse');
  assert.equal(await focused(page), before, 'and leaves the focus where it was');

  await page.locator('header.site a[href]').last().focus();
  assert.equal(
    await steps(page, [focusOn, globe], [pressKey, 'Enter'], isOpen),
    true,
    'Enter opens the language menu after tabbing to the globe'
  );
  assert.equal(await steps(page, [pressKey, 'Escape'], isOpen), false, 'Escape closes a menu opened from the keyboard');
  assert.equal(await focused(page), 'SUMMARY', 'and the globe keeps the focus');
  await page.keyboard.press('Enter');
  await menu.locator('[data-locale-choice]').last().focus();
  assert.equal(await steps(page, [pressKey, 'Escape'], isOpen), false, 'Escape closes the menu from one of its items');
  assert.equal(await focused(page), 'SUMMARY', 'and returns to the globe');

  const field = page.locator('#filter');
  assert.equal(
    await steps(page, [fillIn, field, 'abc'], [focusOn, field], globe, isOpen),
    true,
    'Keep the menu open while typing in a field'
  );
  assert.equal(
    await steps(page, [pressKey, 'Escape'], isOpen),
    false,
    'Escape closes the menu while a field has the focus'
  );
  assert.deepEqual([await focused(page), await field.inputValue()], ['filter', 'abc']);
  await field.evaluate(el => {
    el.value = '封面之歌';
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  assert.equal(await countOf(page, '[data-search]:visible'), 1, 'Back can restore the value without an input event');
  assert.match(await page.locator('[data-search]:visible').innerText(), /封面之歌/);
  await close();
}
async function editor(browser, origin) {
  let { page, globe, isOpen, close } = await open(browser, origin, '/editor/', desktop[0]); // Escape dismisses menu before selection.
  const selected = () => countOf(page, '.tag[aria-pressed="true"]');
  await page.locator('.tag').first().click();
  const chosen = await selected();
  assert.ok(chosen > 0, 'the fixture has a cue to select');
  await steps(page, globe, [pressKey, 'Escape']);
  assert.deepEqual([await isOpen(), await selected()], [false, chosen], 'the first Escape closes the menu only');
  assert.equal(await steps(page, [pressKey, 'Escape'], selected), 0, 'the next one reaches the editor');

  await steps(page, [clickAndWait, '#song-summary', '#song-title'], globe); // Escape dismisses the menu before its enclosing control.
  assert.equal(
    await page.evaluate(() => document.activeElement.id),
    'song-title',
    'the mouse left the focus in the field'
  );
  await page.keyboard.press('Escape');
  assert.deepEqual(
    [await isOpen(), await isVisible(page, '#song-fields')],
    [false, true],
    'the song fields stay for the next Escape'
  );
  assert.equal(await steps(page, [pressKey, 'Escape'], [isVisible, '#song-fields']), false);

  await globe.click(); // A modal dialog opened over the open menu owns the key.
  await steps(
    page,
    [focusOn, '#open-share'],
    [pressKey, 'Enter'],
    [visible, '#share-dialog[open]'],
    [pressKey, 'Escape']
  );
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  expectAll
    .equal(await isOpen(), true, 'the dialog took that Escape')
    .equal(await steps(page, [pressKey, 'Escape'], isOpen), false);
  await close();

  ({ page, close } = await open(browser, origin, '/editor/', phone.portrait)); // The phone editor owns dismissal of its menu sheet.
  const sheet = page.locator('#phone-language-menu');
  await steps(
    page,
    '#phone-language',
    [visible, sheet.locator('[data-locale-choice]').first()],
    '#phone-language-title',
    [pressKey, 'Escape']
  );
  await sheet.waitFor({ state: 'hidden' });
  assert.equal(
    await page.evaluate(() => !!document.querySelector('[data-locale-menu]').closest('[popover]')),
    false,
    'the menu went back to the header'
  );
  await close();
}
siteChecks([home], [editor, 'language menu and Escape: ok']);
