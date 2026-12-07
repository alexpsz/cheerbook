// Exercise the mobile share dialog, with a local stand-in for the submission endpoint.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { challengeHost, stubTurnstile } = require('./fixtures/submission-turnstile.cjs');
const { common, desktop, phone, locales, watchPageErrors, launchBrowser } = require('./browser-matrix.cjs');
const { build, serve, youtube } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

// Pressing the dialog's button is the agreement, and the same sentence stands under 投稿, 更新已有文件… and the
// update confirmation's 提交更新: it names none of them.
const AGREEMENT = '提交即表示你已知悉并同意投稿指南。';

/**
 * WebKit sends no click when the text node under the pointer is replaced between mousedown and
 * mouseup, and a field's change event fires in exactly that gap. So an edit that leaves a button's
 * words alone must leave its text node alone, and the first click after an edit must land.
 */
async function firstClicks(page, posts) {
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
  // A new file asks nothing of the edit key: it is made and sent by itself.
  assert.equal(await page.locator('#edit-key').isVisible(), false);
  await page.locator('#share-submit').click();
  assert.ok(await page.locator('#submission-panel').isVisible());
  // Whoever types the name in 作者名 sends it under that name; no second field asks for it again.
  assert.equal(await page.locator('#submission-separate').isChecked(), false);
  assert.ok(await page.locator('#submission-name').isHidden());
  await page.locator('#submission-receipt').waitFor();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].nickname, await author.inputValue());
}

async function review(browser, origin, scenario, width = 390) {
  const restricted = scenario === 'restricted';
  const syntheticLine = '合成参考歌词这段只在本地校对';
  const mobile = width === phone.portrait.width;
  const context = await browser.newContext({ ...common[0], ...(mobile ? { viewport: phone.portrait, isMobile: true, hasTouch: true } : {}) });
  try {
    await context.route(url => url.origin !== origin, route => route.abort());
    await youtube(context);
    await stubTurnstile(context);
    const chart = structuredClone(fixture);
    if (['update', 'original'].includes(scenario)) {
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
    // Someone else's repost, imported from a file: the authors came with it.
    if (scenario === 'imported') {
      chart.credits = { authors: [{ name: '合成原作者' }], permission: 'consented', sources: [{ kind: 'other', url: 'https://example.com/original' }] };
    }
    // A video loaded on this device and not yet written into the file: the dialog then offers to attach it.
    const video = scenario === 'typed' ? { link: { ok: true, platform: 'youtube', id: 'Synth0Video', start: null }, custom: true, offset: 4.5, start: 4, songStart: 4.5, marked: true } : null;
    const lyricsText = ['checked', 'overlap'].includes(scenario) ? '[00:01.00]' + syntheticLine : '';
    await context.route(origin + '/api/submissions/config', route => route.fulfill({ json: { siteKey: 'fixture' } }));
    await context.route(origin + '/api/submissions', route => route.fulfill({ json: { url: 'https://github.com/alexpsz/cheerbook/pull/42' } }));
    const targetPath = 'cheers/合成组合/无声之歌/合成作者.cheer.json';
    const base = fs.readFileSync(path.join(__dirname, 'fixtures/snapshot', targetPath));
    const sha = require('node:crypto').createHash('sha256').update(base).digest('hex');
    const original = scenario === 'original' ? { sourcePath: targetPath, sourceSha256: sha }
      // As a copy saved from a second tab keeps it: the authors came with the file, but the import receipt stays
      // with the first draft.
      : scenario === 'imported' ? { authorsFromFile: true } : {};
    await context.addInitScript(({ draft, video }) => {
      if (window !== window.top) return;
      localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ ...draft, version: 2, id: 'fixture', updatedAt: 1 }));
      if (video) localStorage.setItem('cheerbook.editor.videos.v1', JSON.stringify({ [[draft.chart.song.artist, draft.chart.song.title].join('\n')]: video }));
      sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
    }, { draft: { chart, lyricsText, lyricsOwned: true, ...original }, video });
    const page = await context.newPage();
    const posts = [], traffic = [];
    const assertNoPageErrors = watchPageErrors(page);
    page.on('request', req => {
      if (new URL(req.url()).host === challengeHost) traffic.push('challenge');
      if (req.url() === origin + '/api/submissions' && req.method() === 'POST') {
        traffic.push('post');
        posts.push(req.postDataJSON());
      }
    });
    await page.goto(origin + '/editor/');
    if (mobile) {
      await page.locator('#more-button').click();
      await page.locator('#phone-share').click();
    } else await page.locator('#open-share').click();
    await page.locator('#share-dialog').waitFor();
    const draftAddress = page.url();
    assert.equal(await page.locator('#share-author').inputValue(), chart.credits.authors[0]?.name ?? '');
    if (scenario === 'typed') return await firstClicks(page, posts);
    if (scenario === 'imported') {
      // Its author may be anyone, so the visitor is asked for their own name rather than sending under that one.
      await page.waitForFunction(() => !document.querySelector('#share-submit').disabled);
      assert.equal(await page.locator('#submission-separate').isChecked(), true);
      assert.ok(await page.locator('#submission-name').isVisible());
      await page.locator('#share-submit').click();
      assert.equal(await page.evaluate(() => document.activeElement.id), 'submission-name');
      assert.deepEqual(posts, []);
      // Saved again after an edit, the draft still says so.
      await page.locator('#share-note').fill('合成说明');
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('cheerbook.editor.draft.v2.fixture')).chart.credits.note === '合成说明');
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cheerbook.editor.draft.v2.fixture')).authorsFromFile), true);
      return;
    }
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
    await page.waitForFunction(() => !document.querySelector('#share-submit').disabled);
    assert.ok(await submit.isEnabled());
    assert.equal(await page.locator('#share-confirm').count(), 0);
    assert.ok(!(await page.locator('#share-repost').isVisible()));
    if (['update', 'original'].includes(scenario)) {
      // Updating a published chart can correct its maker's note too, e.g. a note written before the timing was
      // checked against audio. The credits that say who made it and under what terms stay as they were.
      const note = '合成说明：已按音频校准';
      // The links and sources in this section are locked here, so it is named for what can still change.
      assert.equal(await page.locator('#share-details summary').innerText(), '制作说明');
      await page.locator('#share-details summary').click();
      assert.equal(await page.locator('#share-note').evaluate(el => el.readOnly), false);
      await page.locator('#share-note').fill(note);
      await page.locator('#share-details summary').click();
      const name = page.locator('#submission-name');
      // The authors of a community chart are someone's already: the visitor names themself, unless the one author
      // is the name this browser last sent under.
      assert.equal(await page.locator('#submission-separate').isChecked(), true);
      const dialog = page.getByRole('dialog', { name: '更新这份社区谱面？' });
      const nickname = scenario === 'original' ? '另一位投稿者' : '合成作者';
      await name.fill(nickname);
      assert.equal(await submit.innerText(), '更新已有文件…');
      // A change to a listed file is where a key saved from another browser is pasted.
      assert.ok(await page.locator('#edit-key').isVisible());
      await submit.click();
      assert.equal(await dialog.locator('#submission-update-target').innerText(), targetPath);
      // The confirmation's own button is 提交更新, so the sentence names no button (scenario 'agreement').
      assert.equal(await dialog.locator('#submission-update-agreement').innerText(), AGREEMENT);
      assert.equal(posts.length, 0);
      assert.deepEqual(traffic, []);
      if (process.env.SHARE_EVIDENCE_DIR) await page.screenshot({ path: path.join(process.env.SHARE_EVIDENCE_DIR, 'confirm-update-' + width + '.png') });
      await dialog.getByRole('button', { name: '取消' }).click();
      assert.equal(posts.length, 0);
      assert.deepEqual(traffic, []);
      if (scenario === 'original') await page.locator('#share-target input[value="new"]').check();
      await name.fill('跟原文件无关的投稿者');
      assert.equal(await submit.innerText(), '投稿');
      assert.equal(await page.locator('#edit-key').isVisible(), false);
      if (scenario === 'original') await page.locator('#share-target input[value="edit"]').check();
      await name.fill(nickname);
      await submit.click();
      await dialog.getByRole('button', { name: '提交更新' }).click();
      await page.locator('#submission-receipt').waitFor();
      assert.equal(posts.length, 1);
      assert.deepEqual(traffic, ['challenge', 'post']);
      assert.equal(posts[0].target.path, targetPath);
      assert.equal(posts[0].target.sha256, sha);
      const sent = JSON.parse(posts[0].chart);
      assert.deepEqual(sent.events, chart.events);
      assert.deepEqual(sent.videos, chart.videos);
      assert.deepEqual(sent.credits, { ...chart.credits, note });
      assert.equal(new URL(draftAddress).searchParams.get('draft'), 'fixture');
      assert.equal(page.url(), draftAddress);
      assertNoPageErrors();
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
    // What sharing keeps and under which license is the guide's to say: nothing to do, so no line here.
    assert.equal(await page.locator('#share-outcome').isVisible(), false);
    const panel = page.locator('#submission-panel'), agreement = page.locator('#submission-agreement');
    const terms = agreement.locator('a[href="/guide/"]');
    assert.ok(await panel.isVisible());
    assert.ok(await terms.isVisible());
    assert.equal(await terms.getAttribute('target'), '_blank');
    assert.equal((await agreement.innerText()).trim(), AGREEMENT);
    // No box to tick to agree; the one box is for sending under a name other than the author's.
    assert.deepEqual(await panel.locator('label.check input').evaluateAll(list => list.map(input => input.id)), ['submission-separate']);
    // One sentence to agree to and a link to the page it names; what there is to know is on that page, not in
    // paragraphs here. The reminder about shared computers stays with the key it is about.
    assert.deepEqual(await panel.locator('p.meta').evaluateAll(list => list.filter(p => p.checkVisibility()).map(p => p.textContent)), []);
    assert.deepEqual(await page.locator('#share-dialog .submission-footer p').evaluateAll(list => list.filter(p => p.checkVisibility()).map(p => p.id)), ['submission-agreement']);
    assert.equal(await page.locator('#submission-contact-notice, #submission-key-notice').count(), 0);
    assert.equal(await panel.locator('#edit-key .ed-key-notice').count(), 1);
    // The fixture's author already names a community file, so this visitor sends under a name of their own. Under the
    // author's name it would change that file, and the key would be asked for; a new file asks nothing of it.
    assert.ok(await page.locator('#edit-key').isVisible());
    await page.locator('#submission-separate').check();
    await page.locator('#submission-name').fill('合成投稿者');
    assert.equal(await page.locator('#edit-key').isVisible(), false);
    assert.equal(await submit.isDisabled(), false, 'no separate agreement step');
    assert.deepEqual(traffic, []);
    const request = page.waitForRequest(req => req.url() === origin + '/api/submissions' && req.method() === 'POST');
    await submit.click();
    const payload = (await request).postDataJSON();
    assert.equal(payload.rightsConfirmed, true);
    assert.equal(payload.nickname, '合成投稿者');
    assert.equal(JSON.parse(payload.chart).events[0].text, chart.events[0].text);
    assert.ok(!JSON.stringify(payload).includes(syntheticLine));
    assert.ok(!Object.hasOwn(payload, 'lyricsText'));
    assert.ok(!Object.hasOwn(payload, 'confirmedUnchecked'));
  } finally {
    await context.close();
  }
}

/**
 * The agreement in every language, under the dialog's button and in the update confirmation: the same sentence,
 * with the guide as its link and no quoted button name around it, since the button it stands under may read
 * 投稿 or 更新已有文件… and the confirmation's reads 提交更新.
 */
async function agreementInEveryLanguage(browser, origin) {
  const sentences = new Map();
  for (const locale of locales) {
    const context = await browser.newContext({ ...common[0], locale });
    try {
      await context.route(url => url.origin !== origin, route => route.abort());
      await context.route(origin + '/api/submissions/config', route => route.fulfill({ json: { siteKey: 'fixture' } }));
      await context.addInitScript(chart => {
        if (window !== window.top) return;
        localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
        sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
      }, fixture);
      const page = await context.newPage();
      const assertNoPageErrors = watchPageErrors(page);
      await page.goto(origin + '/editor/');
      await page.waitForFunction(lang => document.documentElement.lang === lang && !document.documentElement.hasAttribute('data-locale-pending'), locale);
      await page.locator('#open-share').click();
      await page.locator('#share-dialog').waitFor();
      const [under, confirming] = await page.evaluate(() => ['submission-agreement', 'submission-update-agreement'].map(id => {
        const sentence = document.getElementById(id), link = sentence.querySelector('a[href="/guide/"]');
        return { text: sentence.textContent.trim(), guide: link?.textContent ?? '', around: [...sentence.childNodes].filter(node => node !== link).map(node => node.textContent).join('') };
      }));
      assert.deepEqual(confirming, under, locale + ': the update confirmation has the same sentence');
      assert.notEqual(under.guide, '', locale + ': the guide is the link');
      assert.doesNotMatch(under.around, /[“”„「」『』«»"]|‘[^’]*’|'[^']*'/, locale + ': no quoted button name in ' + under.text);
      if (locale === 'zh-Hans') assert.equal(under.text, AGREEMENT);
      sentences.set(locale, under.text);
      assertNoPageErrors();
    } finally {
      await context.close();
    }
  }
  assert.equal(new Set(sentences.values()).size, locales.length, 'each language has its own sentence');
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
    const mobile = phone.portrait.width, wide = desktop[0].width;
    const cases = [['update', mobile], ['update', wide], ['original', wide],
      ...['ordinary', 'checked', 'overlap', 'invalid', 'restricted', 'imported'].map(name => [name, mobile]), ['typed', mobile], ['typed', wide]];
    for (const [scenario, width] of cases) {
      if (wanted.length && !wanted.includes(scenario)) continue;
      await review(browser, origin, scenario, width);
      console.log('Passed', scenario, 'at', width);
    }
    if (!wanted.length || wanted.includes('agreement')) {
      await agreementInEveryLanguage(browser, origin);
      console.log('Passed agreement in', locales.join(', '));
    }
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
