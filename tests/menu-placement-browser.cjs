// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Every menu opens against the control that opened it, at the window sizes makers actually use, and
// each local draft can be reopened from the same menu.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const { desktop, short, watchPageErrors, assertAccessibleNames } = require('./browser-matrix.cjs');
const MENUS = [['#more-button', '#more-menu'], ['#video-more-button', '#video-more'], ['#beat-button', '#beat-menu'],
  ['#rate', '#rate-menu'], ['[data-locale-menu] summary', '[data-locale-menu] ul']];

const chartFile = (title, text) => ({
  name: title + '.cheer.json', mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({
    format: 'liveglow-cheer', version: 1, song: { title, artist: 'Synthetic Group', duration: 90 },
    events: [{ start: 1, end: 2, kind: 'note', text }], credits: { authors: [{ name: 'Synthetic Maker' }], permission: 'original' },
  })),
});

async function importChart(page, title, text) {
  await page.locator('#more-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-import').click()]);
  await chooser.setFiles(chartFile(title, text));
  await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, title);
}

async function menusStayByTheirButtons(page, where) {
  for (const [button, menu] of MENUS) {
    const control = page.locator(button).first();
    if (!await control.isVisible().catch(() => false)) continue;
    await control.click();
    await page.waitForFunction(menu => {
      const el = document.querySelector(menu);
      return el.matches(':popover-open') || el.closest('details')?.open;
    }, menu, { timeout: 3000 }).catch(() => assert.fail(`${where}: ${menu} did not open`));
    await page.waitForTimeout(300);
    const at = await page.evaluate(([button, menu]) => {
      const el = document.querySelector(menu);
      if (!(el.matches(':popover-open') || el.closest('details')?.open)) return null;
      const b = document.querySelector(button).getBoundingClientRect(), m = el.getBoundingClientRect();
      const dx = Math.max(0, m.left - b.right, b.left - m.right), dy = Math.max(0, m.top - b.bottom, b.top - m.bottom);
      return { gap: Math.hypot(dx, dy), inside: m.left >= 0 && m.top >= 0 && m.right <= innerWidth && m.bottom <= innerHeight };
    }, [button, menu]);
    assert.ok(at, `${where}: ${menu} closed itself`);
    assert.ok(at.gap <= 12, `${where}: ${menu} opened ${Math.round(at.gap)}px from its button`);
    assert.ok(at.inside, `${where}: ${menu} runs off the window`);
    await assertAccessibleNames(page);
    await page.keyboard.press('Escape');
    assert.ok(!await page.evaluate(menu => document.querySelector(menu).closest('details')?.open, menu), `${where}: ${menu} stays open after Escape`);
    await page.waitForTimeout(150);
  }
}

async function drafts(page) {
  await page.locator('#more-button').click();
  await page.locator('#my-drafts').click();
  await page.locator('#drafts-dialog[open]').waitFor();
  await page.locator('#more-menu').waitFor({ state: 'hidden' });
  await assertAccessibleNames(page);
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    for (const { width, height } of [...desktop, ...short]) {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const assertNoErrors = watchPageErrors(page);
      page.setDefaultTimeout(8000);
      const asked = [];
      page.on('dialog', dialog => { asked.push(dialog.message()); return dialog.accept(); });
      await page.goto(origin + '/editor/');
      await importChart(page, 'Synthetic Song A', 'first draft');
      for (const mode of ['#mode-edit', '#mode-watch']) {
        await page.locator(mode).evaluate(button => button.click());
        await page.waitForTimeout(400);
        await menusStayByTheirButtons(page, `${width}x${height} ${mode}`);
      }
      if (width !== desktop[0].width || height !== desktop[0].height) { await context.close(); assertNoErrors(); continue; }

      await page.locator('#mode-edit').evaluate(button => button.click());
      await page.locator('#song-summary').click();
      await page.locator('#song-title').fill('Synthetic Song A edited');
      await page.keyboard.press('Escape');
      await importChart(page, 'Synthetic Song B', 'second draft');
      assert.equal(asked.length, 0);
      await drafts(page);
      assert.equal(await page.locator('#draft-list li').count(), 2);
      await page.locator('.draft-open').filter({ hasText: 'Song A edited' }).click();
      await page.waitForFunction(() => document.querySelector('#song-summary .song-title')?.textContent === 'Synthetic Song A edited');
      await drafts(page);
      await page.locator('.draft-open').filter({ hasText: 'Song B' }).click();
      await page.waitForFunction(() => document.querySelector('#song-summary .song-title')?.textContent === 'Synthetic Song B');
      assert.equal(asked.length, 0, 'reopening either saved draft asks nothing');
      await drafts(page);
      await page.locator('.draft-open').filter({ hasText: 'Song A edited' }).click();
      await page.waitForFunction(() => document.querySelector('#song-summary .song-title')?.textContent === 'Synthetic Song A edited');
      await drafts(page);
      const row = page.locator('#draft-list li').filter({ hasText: 'Song B' });
      await row.locator('.danger').click();
      assert.equal(await row.locator('.danger').innerText(), '确认删除');
      await row.locator('.danger').click();
      await row.waitFor({ state: 'detached' });
      assert.equal(await page.locator('#draft-list li').count(), 1);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#more-button').evaluate(el => el === document.activeElement), true);
      assert.equal(asked.length, 0);
      await context.close();
      assertNoErrors();
    }
    console.log('menu placement and local draft list: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
