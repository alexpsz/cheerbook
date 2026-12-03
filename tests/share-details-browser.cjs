// Exercise the mobile share dialog, with a local stand-in for the submission endpoint.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, serve } = require('./cover-morph-browser.cjs');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

async function review(browser, origin, scenario) {
  const restricted = scenario === 'restricted';
  const syntheticLine = '合成参考歌词这段只在本地校对';
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', isMobile: true, hasTouch: true });
  try {
    await context.route(url => url.origin !== origin, route => route.abort());
    const chart = structuredClone(fixture);
    if (restricted) {
      chart.submittedBy = { name: '合成投稿者' };
      chart.credits.permission = 'public-only';
      chart.credits.sources = [{ kind: 'video', url: 'https://example.com/original' }];
    }
    if (scenario === 'overlap') chart.events[0].text = syntheticLine;
    if (scenario === 'invalid') chart.song.title = '';
    const lyricsText = ['checked', 'overlap'].includes(scenario) ? '[00:01.00]' + syntheticLine : '';
    await context.route(origin + '/api/submissions/config', route => route.fulfill({ json: { siteKey: 'fixture' } }));
    await context.route(origin + '/api/submissions', route => route.fulfill({ json: { url: 'https://github.com/alexpsz/cheerbook/pull/42' } }));
    await context.addInitScript(draft => {
      window.turnstile = { render: (_, options) => { options.callback('fixture'); return 1; }, remove() {} };
      localStorage.setItem('cheerbook.editor.draft.v1', JSON.stringify(draft));
      sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
    }, { chart, lyricsText, lyricsOwned: true });
    const page = await context.newPage();
    await page.goto(origin + '/editor/');
    await page.locator('#more-button').click();
    await page.locator('#phone-share').click();
    await page.locator('#share-dialog').waitFor();
    assert.equal(await page.locator('#share-author').inputValue(), chart.credits.authors[0].name);
    assert.equal(await page.locator('#share-details').evaluate(el => el.open), restricted);
    if (process.env.SHARE_EVIDENCE_DIR && (scenario === 'ordinary' || restricted)) {
      await page.screenshot({ path: path.join(process.env.SHARE_EVIDENCE_DIR, restricted ? 'share-original-credit-390.png' : 'share-new-390.png') });
    }
    if (restricted) {
      assert.ok(await page.locator('#share-link').isDisabled());
      assert.equal(await page.locator('#share-link').inputValue(), chart.credits.sources[0].url);
      assert.ok(await page.locator('#share-submit').isDisabled());
      assert.equal(await page.locator('#share-download').innerText(), '下载来源说明');
      return;
    }
    const submit = page.locator('#share-submit');
    if (scenario === 'overlap' || scenario === 'invalid') {
      assert.ok(await submit.isDisabled());
      assert.ok(await page.locator('#share-download').isDisabled());
      if (scenario === 'overlap') assert.match(await page.locator('#share-outcome').innerText(), /歌词/);
      return;
    }
    assert.ok(await submit.isEnabled());
    assert.equal(await page.locator('#share-confirm').count(), 0);
    assert.ok(!(await page.locator('#share-repost').isVisible()));
    if (scenario === 'ordinary') {
      const declined = page.waitForEvent('dialog').then(async dialog => {
        assert.match(dialog.message(), /导出/);
        await dialog.dismiss();
      });
      await Promise.all([declined, page.locator('#share-download').click()]);
    }
    const summary = page.locator('#share-details summary');
    await summary.click();
    await page.locator('#share-citations').fill('https://example.com/concert');
    await page.locator('#share-note').fill('合成说明');
    await summary.click();
    await summary.click();
    assert.equal(await page.locator('#share-citations').inputValue(), 'https://example.com/concert');
    assert.equal(await page.locator('#share-note').inputValue(), '合成说明');
    await summary.click();
    assert.match(await page.locator('#share-outcome').innerText(), /CC BY 4\.0.*署名.*分享和改编/);
    await page.locator('#share-submit').click();
    const terms = page.locator('#submission-panel a[href="/guide/#guide-license"]');
    assert.ok(await terms.isVisible());
    assert.equal(await terms.getAttribute('target'), '_blank');
    await page.locator('#submission-name').fill('合成投稿者');
    await page.locator('#submission-rights').check();
    const request = page.waitForRequest(req => req.url() === origin + '/api/submissions' && req.method() === 'POST');
    await page.locator('#submission-send').click();
    const payload = (await request).postDataJSON();
    assert.equal(JSON.parse(payload.chart).events[0].text, chart.events[0].text);
    assert.ok(!JSON.stringify(payload).includes(syntheticLine));
    assert.ok(!Object.hasOwn(payload, 'lyricsText'));
    assert.ok(!Object.hasOwn(payload, 'confirmedUnchecked'));
  } finally {
    await context.close();
  }
}

async function run() {
  const { work, out } = build();
  const server = await serve(out);
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome' });
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const scenario of ['ordinary', 'checked', 'overlap', 'invalid', 'restricted']) {
      await review(browser, origin, scenario);
      console.log('Passed', scenario);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
