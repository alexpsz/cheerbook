// The submission and challenge are local test doubles. No request leaves the fixture site.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const { challengeHost, stubTurnstile } = require('./fixtures/submission-turnstile.cjs');
const { common, watchPageErrors, launchBrowser } = require('./browser-matrix.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

const key = 'cheerbook.editor.submission.v1';
const remembered = { nickname: '合成作者', contact: 'https://example.com/remembered' };
const replacement = { nickname: '另一位投稿者', contact: 'https://example.com/replacement' };
const author = '原文件作者';
const targetPath = 'cheers/合成组合/无声之歌/合成作者.cheer.json';
const editKeyStore = 'cheerbook.editKey.v1';

async function review(browser, origin) {
  const context = await browser.newContext(common[0]);
  try {
    const posts = [], traffic = [];
    await context.route(url => url.origin !== origin, route => route.abort());
    await stubTurnstile(context);
    await context.route(origin + '/api/submissions/config', route => route.fulfill({ json: { siteKey: 'fixture' } }));
    await context.route(origin + '/api/submissions', route => {
      posts.push(route.request().postDataJSON());
      return posts.length === 1
        ? route.fulfill({ json: {} })
        : route.fulfill({ json: { url: 'https://github.com/alexpsz/cheerbook/pull/42', editKey: 'registered' } });
    });
    const chart = structuredClone(fixture);
    chart.credits.authors[0].name = author;
    chart.credits.sources = [{ kind: 'self' }];
    chart.credits.license = 'CC-BY-4.0';
    await context.addInitScript(chart => {
      localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
      sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
    }, chart);

    const page = await context.newPage();
    const assertNoPageErrors = watchPageErrors(page);
    page.on('request', req => {
      if (new URL(req.url()).host === challengeHost) traffic.push('challenge');
      if (req.url() === origin + '/api/submissions' && req.method() === 'POST') traffic.push('post');
    });
    await page.goto(origin + '/editor/');
    await page.evaluate(([key, profile]) => localStorage.setItem(key, JSON.stringify(profile)), [key, remembered]);
    const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    const field = id => page.locator('#submission-' + id);
    const submit = page.locator('#share-submit');
    const ready = () => page.waitForFunction(() => !document.querySelector('#share-submit').disabled);
    const showSubmission = async () => {
      await page.locator('#open-share').click();
      assert.equal(await page.locator('#share-author').inputValue(), author);
      assert.ok(await field('panel').isVisible(), 'submission fields are visible as soon as Share opens');
    };
    await showSubmission();
    // A draft of the visitor's own goes under its author's name; the nickname they last sent under waits in its field.
    assert.equal(await field('separate').isChecked(), false);
    assert.ok(await field('name').isHidden());
    assert.equal(await field('name').inputValue(), remembered.nickname);
    assert.equal(await field('contact').inputValue(), remembered.contact);
    await ready();
    assert.equal(await submit.innerText(), '投稿');
    await field('separate').check();
    assert.ok(await field('name').isVisible());
    assert.equal(await submit.innerText(), '更新已有文件…');
    assert.deepEqual(traffic, []);
    await submit.click();
    assert.equal(await field('update-target').innerText(), targetPath);
    assert.deepEqual(traffic, []);
    await field('update-dialog').locator('[data-close]').click();
    assert.deepEqual(posts, []);
    assert.deepEqual(traffic, []);

    await field('name').fill(replacement.nickname);
    await field('contact').fill(replacement.contact);
    assert.equal(await submit.innerText(), '投稿');
    assert.deepEqual(await read(), remembered);
    // One press creates the first request. The fixture returns no receipt, so the profile stays unchanged.
    await submit.click();
    await page.getByText('未收到可核对的投稿记录链接，请稍后重试。', { exact: true }).waitFor();
    assert.equal(posts.length, 1);
    assert.deepEqual(traffic, ['challenge', 'post']);
    assert.deepEqual(await read(), remembered);
    assert.ok(await submit.isEnabled());
    // A retry can require interaction. Finishing the challenge sends without another press.
    await page.evaluate(() => { window.fixtureManualChallenge = true; });
    await submit.click();
    const finishChallenge = page.getByRole('button', { name: '完成人机验证（测试）' });
    await finishChallenge.waitFor();
    assert.ok(await field('challenge-hint').isVisible());
    assert.ok(await submit.isDisabled());
    assert.equal(posts.length, 1);
    await finishChallenge.click();
    await field('receipt').waitFor();
    assert.equal(posts.length, 2);
    const { nickname, contact, chart: sentChart, target } = posts[1];
    assert.deepEqual({ nickname, contact }, replacement);
    assert.equal(JSON.parse(sentChart).credits.authors[0].name, author);
    assert.equal(target, undefined);
    assert.equal(posts[1].token, 'fixture-manual-token');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), editKeyStore), posts[1].editKey);
    assert.deepEqual(await read(), replacement);

    await page.reload();
    await showSubmission();
    assert.equal(await field('name').inputValue(), replacement.nickname);
    assert.equal(await field('contact').inputValue(), replacement.contact);
    // The key stays in this browser; a new file asks nothing of it, so its panel does not show.
    assert.equal(await page.evaluate(key => localStorage.getItem(key), editKeyStore), posts[1].editKey);
    assert.equal(await page.locator('#edit-key').isVisible(), false);
    await page.locator('#share-dialog:open [data-close]').first().click();
    await page.locator('#share-dialog').waitFor({ state: 'hidden' });
    await page.evaluate(() => localStorage.clear());
    await showSubmission();
    assert.equal(await field('name').inputValue(), '');
    assert.equal(await field('contact').inputValue(), '');
    await ready();
    await field('separate').check();
    const before = traffic.slice();
    await submit.click();
    assert.ok(await field('name-error').isVisible());
    assert.equal(await page.evaluate(() => document.activeElement.id), 'submission-name');
    assert.deepEqual(traffic, before);
    assert.equal(posts.length, 2);

    // The newly loaded script cannot send a stale verification result after the visitor edits contact.
    await field('name').fill(replacement.nickname);
    await page.evaluate(() => { window.fixtureManualChallenge = true; });
    await submit.click();
    await finishChallenge.waitFor();
    await field('contact').fill(replacement.contact);
    await page.evaluate(() => window.fixtureCompleteChallenge());
    assert.equal(await field('status').innerText(), '资料有改动，请重新提交。');
    assert.equal(posts.length, 2);
    assert.ok(await submit.isEnabled());

    await page.locator('#share-dialog:open [data-close]').first().click();
    await page.locator('#share-dialog').waitFor({ state: 'hidden' });
    await page.evaluate(([profileKey, profile, keyStore]) => {
      localStorage.setItem(profileKey, JSON.stringify(profile));
      localStorage.removeItem(keyStore);
    }, [key, replacement, editKeyStore]);
    await context.addInitScript(keyStore => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === keyStore) throw new DOMException('Storage blocked', 'SecurityError');
        return set.call(this, key, value);
      };
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('Clipboard denied'); } } });
    }, editKeyStore);
    await page.reload();
    await showSubmission();
    assert.equal(await field('name').inputValue(), replacement.nickname);
    await submit.click();
    await field('receipt').waitFor();
    assert.equal(posts.length, 3, 'one press sends');
    assert.equal(posts[2].nickname, author);
    const keyResult = page.locator('#edit-key-outcome');
    assert.match(await keyResult.innerText(), /关闭/);
    await keyResult.locator('button').click();
    const backedUp = page.locator('#edit-key-value');
    // The copy failed: the panel opens to show the key, selected for copying by hand.
    assert.ok(await backedUp.isVisible());
    assert.equal(await backedUp.inputValue(), posts[2].editKey);
    assert.deepEqual(await backedUp.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, posts[2].editKey.length]);
    // The receipt closed, the key the browser would not save is still on this page only: reopened, the dialog
    // shows its panel (a new file otherwise asks nothing of the key), so it can be copied before the page closes.
    await field('done').click();
    await page.locator('#share-dialog').waitFor({ state: 'hidden' });
    await showSubmission();
    const panel = page.locator('#edit-key');
    assert.ok(await panel.isVisible(), 'the unsaved key can still be reached');
    assert.match(await panel.locator('summary').innerText(), /只在这个页面有效/);
    await panel.locator('summary').click();
    assert.equal(await backedUp.inputValue(), posts[2].editKey);
    assertNoPageErrors();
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
    await review(browser, 'http://127.0.0.1:' + server.address().port);
    console.log('Passed remembered submission fields, path matching, and persistence on receipt');
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
