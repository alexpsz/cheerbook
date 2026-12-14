'use strict'; // The submission and challenge are local test doubles. No request leaves the fixture site.
const {
  assert,
  expectAll,
  withSite,
  common,
  refuseStorage,
  silentChart: fixture,
  steps,
  inputValue,
  canSubmit,
  refresh,
  innerText,
} = require('./browser-page.cjs');
const { targetPath, withSubmission } = require('./fixtures/submission-turnstile.cjs');
const manualChallenge = page =>
  page.evaluate(() => {
    window.fixtureManualChallenge = true;
  });
const key = 'cheerbook.editor.submission.v1',
  remembered = { nickname: '合成作者', contact: 'https://example.com/remembered' };
const replacement = { nickname: '另一位投稿者', contact: 'https://example.com/replacement' },
  author = '原文件作者',
  editKeyStore = 'cheerbook.editKey.v1';
withSite(async (browser, origin) => {
  const chart = structuredClone(fixture);
  chart.credits.authors[0].name = author;
  Object.assign(chart.credits, { sources: [{ kind: 'self' }], license: 'CC-BY-4.0' });
  const reply = (number, receipt) => (number === 1 ? {} : { ...receipt, editKey: 'registered' });
  await withSubmission(
    browser,
    origin,
    { options: common[0], draft: { chart }, reply },
    async ({ context, page, posts, traffic }) => {
      await page.evaluate(([key, profile]) => localStorage.setItem(key, JSON.stringify(profile)), [key, remembered]);
      const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
      const field = id => page.locator('#submission-' + id),
        submit = page.locator('#share-submit'),
        showSubmission = async () => {
          assert.equal(await steps(page, '#open-share', [inputValue, '#share-author']), author);
          assert.ok(await field('panel').isVisible(), 'submission fields are visible as soon as Share opens');
        };
      await showSubmission();
      assert.equal(
        await field('separate').isChecked(),
        false,
        'Default to the draft author and keep the prior nickname available'
      );
      assert.ok(await field('name').isHidden());
      expectAll
        .equal(await field('name').inputValue(), remembered.nickname)
        .equal(await field('contact').inputValue(), remembered.contact);
      assert.equal(await steps(page, canSubmit, [innerText, submit]), '投稿');
      await field('separate').check();
      assert.ok(await field('name').isVisible());
      expectAll.equal(await submit.innerText(), '更新已有文件…').deepEqual(traffic, []);
      await submit.click();
      expectAll.equal(await field('update-target').innerText(), targetPath).deepEqual(traffic, []);
      await field('update-dialog').locator('[data-close]').click();
      expectAll.deepEqual(posts, []).deepEqual(traffic, []);
      await page.evaluate(async () => {
        const { E } = await import(document.querySelector('script[src*="/editor/app.js"]').src),
          review = E.reviewForSharing;
        window.reviews = 0;
        E.reviewForSharing = (...args) => {
          window.reviews++;
          return review(...args);
        };
      });
      await field('name').fill(replacement.nickname);
      await field('contact').fill(replacement.contact);
      assert.equal(await page.evaluate(() => window.reviews), 0, 'changing the submitter must not recheck the chart');
      expectAll.equal(await submit.innerText(), '投稿').deepEqual(await read(), remembered);
      await submit.click();
      await page.getByText('未收到可核对的投稿记录链接，请稍后重试。', { exact: true }).waitFor();
      assert.equal(posts.length, 1, 'One press creates one request and a missing receipt leaves the profile unchanged');
      assert.ok(await page.evaluate(() => window.reviews > 0), 'sending still checks the chart');
      expectAll
        .deepEqual(traffic, ['challenge', 'post'])
        .deepEqual(await read(), remembered)
        .ok(await submit.isEnabled());
      await steps(page, manualChallenge, submit);
      const finishChallenge = page.getByRole('button', { name: '完成人机验证（测试）' });
      await finishChallenge.waitFor();
      assert.ok(await field('challenge-hint').isVisible(), 'Show the interactive challenge on retry');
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

      await steps(page, refresh, showSubmission);
      expectAll
        .equal(await field('name').inputValue(), replacement.nickname)
        .equal(await field('contact').inputValue(), replacement.contact);
      assert.equal(
        await page.evaluate(key => localStorage.getItem(key), editKeyStore),
        posts[1].editKey,
        'Retain the key in this browser'
      );
      assert.equal(await page.locator('#edit-key').isVisible(), false);
      await page.locator('#share-dialog:open [data-close]').first().click();
      await page.locator('#share-dialog').waitFor({ state: 'hidden' });
      await page.evaluate(() => localStorage.clear());
      await showSubmission();
      expectAll.equal(await field('name').inputValue(), '').equal(await field('contact').inputValue(), '');
      await canSubmit(page);
      await field('separate').check();
      const before = traffic.slice();
      await submit.click();
      assert.ok(await field('name-error').isVisible());
      expectAll
        .equal(await page.evaluate(() => document.activeElement.id), 'submission-name')
        .deepEqual(traffic, before)
        .equal(posts.length, 2);

      await field('name').fill(replacement.nickname);
      await steps(page, manualChallenge, submit);
      await finishChallenge.waitFor();
      await field('contact').fill(replacement.contact);
      await page.evaluate(() => window.fixtureCompleteChallenge());
      assert.equal(
        await field('status').innerText(),
        '资料有改动，请重新提交。',
        'Contact changes must invalidate verification before the script loads'
      );
      expectAll.equal(posts.length, 2).ok(await submit.isEnabled());
      await page.locator('#share-dialog:open [data-close]').first().click();
      await page.locator('#share-dialog').waitFor({ state: 'hidden' });
      await page.evaluate(
        ([profileKey, profile, keyStore]) => {
          localStorage.setItem(profileKey, JSON.stringify(profile));
          localStorage.removeItem(keyStore);
        },
        [key, replacement, editKeyStore]
      );
      await context.addInitScript(refuseStorage, {
        key: editKeyStore,
        error: 'SecurityError',
        message: 'Storage blocked',
      });
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async () => {
              throw new Error('Clipboard denied');
            },
          },
        });
      });
      await steps(page, refresh, showSubmission);
      assert.equal(await field('name').inputValue(), replacement.nickname);
      await submit.click();
      await field('receipt').waitFor();
      expectAll.equal(posts.length, 3, 'one press sends').equal(posts[2].nickname, author);
      const keyResult = page.locator('#edit-key-outcome');
      assert.match(await keyResult.innerText(), /关闭/);
      await keyResult.locator('button').click();
      const backedUp = page.locator('#edit-key-value');
      assert.ok(await backedUp.isVisible(), 'Reveal the key when copying fails');
      assert.equal(await backedUp.inputValue(), posts[2].editKey);
      assert.deepEqual(await backedUp.evaluate(el => [el.selectionStart, el.selectionEnd]), [
        0,
        posts[2].editKey.length,
      ]);
      await field('done').click(); // If storage fails, the page must still hold the key after the receipt closes.
      await page.locator('#share-dialog').waitFor({ state: 'hidden' });
      await showSubmission();
      const panel = page.locator('#edit-key');
      assert.ok(await panel.isVisible(), 'the unsaved key can still be reached');
      assert.match(await panel.locator('summary').innerText(), /只在这个页面有效/);
      await panel.locator('summary').click();
      assert.equal(await backedUp.inputValue(), posts[2].editKey);
    }
  );
  console.log('Passed remembered submission fields, path matching, and persistence on receipt');
});
