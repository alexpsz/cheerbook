// Exercise the mobile share dialog, with a local stand-in for the submission endpoint.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, serve, youtube } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

async function review(browser, origin, scenario, width = 390) {
  const restricted = scenario === 'restricted';
  const syntheticLine = '合成参考歌词这段只在本地校对';
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'zh-CN', isMobile: true, hasTouch: true });
  try {
    await context.route(url => url.origin !== origin, route => route.abort());
    await youtube(context);
    const chart = structuredClone(fixture);
    if (scenario === 'update') {
      chart.events[0].start = 1.375;
      chart.credits.sources = [{ kind: 'self' }];
      chart.credits.license = 'CC-BY-4.0';
      chart.videos = [{ platform: 'youtube', id: 'SynthCover1', start: 0.5 }, { platform: 'youtube', id: 'SynthCover2', start: 0.6 }];
      chart.submittedBy = { name: '合成作者' };
    }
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
      if (window !== window.top) return;
      window.turnstile = { render: (_, options) => { options.callback('fixture'); return 1; }, remove() {} };
      localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ ...draft, version: 2, id: 'fixture', updatedAt: 1 }));
      sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
    }, { chart, lyricsText, lyricsOwned: true });
    const page = await context.newPage();
    const errors = [], posts = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request', req => { if (req.url() === origin + '/api/submissions' && req.method() === 'POST') posts.push(req.postDataJSON()); });
    await page.goto(origin + '/editor/');
    if (width <= 390) {
      await page.locator('#more-button').click();
      await page.locator('#phone-share').click();
    } else await page.locator('#open-share').click();
    await page.locator('#share-dialog').waitFor();
    const draftAddress = page.url();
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
    if (scenario === 'update') {
      await submit.click();
      const name = page.locator('#submission-name'), rights = page.locator('#submission-rights');
      const update = page.getByRole('button', { name: '更新已有文件…' });
      const dialog = page.getByRole('dialog', { name: '更新这份社区谱面？' });
      await name.fill('合成作者');
      await rights.check();
      await update.click();
      const targetPath = 'cheers/合成组合/无声之歌/合成作者.cheer.json';
      assert.equal(await dialog.locator('#submission-update-target').innerText(), targetPath);
      assert.equal(posts.length, 0);
      if (process.env.SHARE_EVIDENCE_DIR) await page.screenshot({ path: path.join(process.env.SHARE_EVIDENCE_DIR, 'confirm-update-' + width + '.png') });
      await dialog.getByRole('button', { name: '取消' }).click();
      assert.equal(posts.length, 0);
      await name.fill('另一位投稿者');
      assert.ok(await page.locator('#submission-send').isVisible());
      await name.fill('合成作者');
      await update.click();
      await dialog.getByRole('button', { name: '提交更新' }).click();
      await page.locator('#submission-receipt').waitFor();
      assert.equal(posts.length, 1);
      assert.equal(posts[0].target.path, targetPath);
      const base = fs.readFileSync(path.join(__dirname, 'fixtures/snapshot', targetPath));
      assert.equal(posts[0].target.sha256, require('node:crypto').createHash('sha256').update(base).digest('hex'));
      const sent = JSON.parse(posts[0].chart);
      assert.deepEqual(sent.events, chart.events);
      assert.deepEqual(sent.videos, chart.videos);
      assert.deepEqual(sent.credits, chart.credits);
      assert.equal(new URL(draftAddress).searchParams.get('draft'), 'fixture');
      assert.equal(page.url(), draftAddress);
      assert.deepEqual(errors, []);
      return;
    }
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
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const width of [390, 1512]) {
      await review(browser, origin, 'update', width);
      console.log('Passed current-draft update at', width);
    }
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
