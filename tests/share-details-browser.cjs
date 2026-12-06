// Exercise the mobile share dialog, with a local stand-in for the submission endpoint.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, serve, youtube } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { launchBrowser } = require('./browser-matrix.cjs');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

/**
 * WebKit sends no click when the text node under the pointer is replaced between mousedown and
 * mouseup, and a field's change event fires in exactly that gap. So an edit that leaves a button's
 * words alone must leave its text node alone, and the first click after an edit must land.
 */
async function firstClicks(page) {
  const author = page.locator('#share-author');
  const edit = async text => { await author.click(); await page.keyboard.type(text); };
  await page.locator('#share-video-attach').waitFor();
  await page.evaluate(() => {
    window.rewritten = [];
    new MutationObserver(records => window.rewritten.push(...records.filter(record => record.target.nodeName === 'BUTTON').map(record => record.target.id)))
      .observe(document.querySelector('#share-dialog'), { childList: true, subtree: true });
  });
  await edit('合成');
  await page.keyboard.press('Tab');
  assert.deepEqual(await page.evaluate(() => window.rewritten), []);
  await edit('作');
  await page.locator('#share-video-attach').click();
  assert.notEqual(await page.locator('#share-video-result').innerText(), '');
  await edit('者');
  const asked = page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => {
    assert.match(dialog.message(), /导出/);
    await dialog.dismiss();
  });
  await Promise.all([asked, page.locator('#share-download').click()]);
  await edit('甲');
  await page.locator('#share-submit').click();
  assert.ok(await page.locator('#submission-panel').isVisible());
  assert.equal(await page.locator('#submission-name').inputValue(), await author.inputValue());
}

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
    if (scenario === 'typed') chart.credits.authors = [];
    // A video loaded on this device and not yet written into the file: the dialog then offers to attach it.
    const video = scenario === 'typed' ? { link: { ok: true, platform: 'youtube', id: 'Synth0Video', start: null }, custom: true, offset: 4.5, start: 4, songStart: 4.5, marked: true } : null;
    const lyricsText = ['checked', 'overlap'].includes(scenario) ? '[00:01.00]' + syntheticLine : '';
    await context.route(origin + '/api/submissions/config', route => route.fulfill({ json: { siteKey: 'fixture' } }));
    await context.route(origin + '/api/submissions', route => route.fulfill({ json: { url: 'https://github.com/alexpsz/cheerbook/pull/42' } }));
    await context.addInitScript(({ draft, video }) => {
      if (window !== window.top) return;
      window.turnstile = { render: (_, options) => { options.callback('fixture'); return 1; }, remove() {} };
      localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ ...draft, version: 2, id: 'fixture', updatedAt: 1 }));
      if (video) localStorage.setItem('cheerbook.editor.videos.v1', JSON.stringify({ [[draft.chart.song.artist, draft.chart.song.title].join('\n')]: video }));
      sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
    }, { draft: { chart, lyricsText, lyricsOwned: true }, video });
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
    assert.equal(await page.locator('#share-author').inputValue(), chart.credits.authors[0]?.name ?? '');
    if (scenario === 'typed') return await firstClicks(page);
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
      // Updating a published chart can correct its maker's note too, e.g. a note written before the timing was
      // checked against audio. The credits that say who made it and under what terms stay as they were.
      const note = '合成说明：已按音频校准';
      // The links and sources in this section are locked here, so it is named for what can still change.
      assert.equal(await page.locator('#share-details summary').innerText(), '制作说明');
      await page.locator('#share-details summary').click();
      assert.equal(await page.locator('#share-note').evaluate(el => el.readOnly), false);
      await page.locator('#share-note').fill(note);
      await page.locator('#share-details summary').click();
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
      assert.deepEqual(sent.credits, { ...chart.credits, note });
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
    assert.equal(await summary.innerText(), '添加参考链接或来源说明');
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
    // One sentence to agree to and a link to the page it names; what there is to know is on that page, not in
    // paragraphs here. The reminder about shared computers stays with the key it is about.
    const panel = page.locator('#submission-panel');
    const terms = panel.locator('a[href="/guide/"]');
    assert.ok(await terms.isVisible());
    assert.equal(await terms.getAttribute('target'), '_blank');
    assert.equal((await panel.locator('label.check').innerText()).trim(), '我已知悉并同意投稿说明。');
    assert.deepEqual(await panel.locator(':scope > p.meta').evaluateAll(list => list.filter(p => p.checkVisibility() && !p.querySelector('a')).map(p => p.textContent)), []);
    assert.equal(await panel.locator('#edit-key .ed-key-notice').count(), 1);
    await page.locator('#submission-name').fill('合成投稿者');
    assert.equal(await page.locator('#submission-send').isDisabled(), true, 'agreeing is still a step of its own');
    await page.locator('#submission-rights').check();
    const request = page.waitForRequest(req => req.url() === origin + '/api/submissions' && req.method() === 'POST');
    await page.locator('#submission-send').click();
    const payload = (await request).postDataJSON();
    assert.equal(payload.rightsConfirmed, true);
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
    browser = await launchBrowser(pw, process.env.BROWSER);
    const origin = 'http://127.0.0.1:' + server.address().port;
    // Scenario names given on the command line run alone.
    const wanted = process.argv.slice(2);
    const cases = [['update', 390], ['update', 1512], ...['ordinary', 'checked', 'overlap', 'invalid', 'restricted'].map(name => [name, 390]),
      ['typed', 390], ['typed', 1512]];
    for (const [scenario, width] of cases) {
      if (wanted.length && !wanted.includes(scenario)) continue;
      await review(browser, origin, scenario, width);
      console.log('Passed', scenario, 'at', width);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
