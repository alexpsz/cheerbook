// The submission and challenge are local test doubles. No request leaves the fixture site.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const { common, watchPageErrors } = require('./browser-matrix.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const fixture = require('./fixtures/snapshot/cheers/合成组合/无声之歌/合成作者.cheer.json');

const key = 'cheerbook.editor.submission.v1';
const remembered = { nickname: '合成作者', contact: 'https://example.com/remembered' };
const replacement = { nickname: '另一位投稿者', contact: 'https://example.com/replacement' };
const author = '原文件作者';
const targetPath = 'cheers/合成组合/无声之歌/合成作者.cheer.json';

async function review(browser, origin) {
  const context = await browser.newContext(common[0]);
  try {
    const posts = [];
    await context.route(url => url.origin !== origin, route => route.abort());
    await context.route(origin + '/api/submissions/config', route => route.fulfill({ json: { siteKey: 'fixture' } }));
    await context.route(origin + '/api/submissions', route => {
      posts.push(route.request().postDataJSON());
      return posts.length === 1
        ? route.fulfill({ json: {} })
        : route.fulfill({ json: { url: 'https://github.com/alexpsz/cheerbook/pull/42' } });
    });
    const chart = structuredClone(fixture);
    chart.credits.authors[0].name = author;
    chart.credits.sources = [{ kind: 'self' }];
    chart.credits.license = 'CC-BY-4.0';
    await context.addInitScript(chart => {
      window.turnstile = { render: (_, options) => { options.callback('fixture'); return 1; }, remove() {} };
      localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
      sessionStorage.setItem('cheerbook.editor.mode.v1', 'edit');
    }, chart);

    const page = await context.newPage();
    const assertNoPageErrors = watchPageErrors(page);
    await page.goto(origin + '/editor/');
    await page.evaluate(([key, profile]) => localStorage.setItem(key, JSON.stringify(profile)), [key, remembered]);
    const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    const field = id => page.locator('#submission-' + id);
    const showSubmission = async () => {
      await page.locator('#open-share').click();
      assert.equal(await page.locator('#share-author').inputValue(), author);
      await page.locator('#share-submit').click();
      await field('panel').waitFor();
    };
    await showSubmission();
    assert.equal(await field('name').inputValue(), remembered.nickname);
    assert.equal(await field('contact').inputValue(), remembered.contact);
    await field('update').waitFor();
    assert.ok(await field('update').isDisabled());
    await field('rights').check();
    await field('update').click();
    assert.equal(await field('update-target').innerText(), targetPath);
    await field('update-dialog').locator('[data-close]').click();
    assert.deepEqual(posts, []);

    await field('name').fill(replacement.nickname);
    await field('contact').fill(replacement.contact);
    await field('update').waitFor({ state: 'hidden' });
    assert.deepEqual(await read(), remembered);
    await field('send').click();
    await field('retry').waitFor();
    assert.deepEqual(await read(), remembered);
    await field('retry').click();
    await field('send').click();
    await field('receipt').waitFor();
    assert.equal(posts.length, 2);
    const { nickname, contact, chart: sentChart, target } = posts[1];
    assert.deepEqual({ nickname, contact }, replacement);
    assert.equal(JSON.parse(sentChart).credits.authors[0].name, author);
    assert.equal(target, undefined);
    assert.deepEqual(await read(), replacement);

    await page.reload();
    await showSubmission();
    assert.equal(await field('name').inputValue(), replacement.nickname);
    assert.equal(await field('contact').inputValue(), replacement.contact);
    await page.locator('#share-dialog:open [data-close]').first().click();
    await field('panel').waitFor({ state: 'hidden' });
    await page.evaluate(() => localStorage.clear());
    await showSubmission();
    assert.equal(await field('name').inputValue(), '');
    assert.equal(await field('contact').inputValue(), '');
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
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    await review(browser, 'http://127.0.0.1:' + server.address().port);
    console.log('Passed remembered submission fields, path matching, and persistence on receipt');
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
