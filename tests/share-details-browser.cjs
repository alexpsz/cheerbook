'use strict'; // Exercise the mobile share dialog, with a local stand-in for the submission endpoint.
const {
  assert,
  expectAll,
  common,
  desktop,
  short,
  phone,
  locales,
  withSite,
  selectedCase,
  draftPage,
  withPage,
  clickThrough,
  clickAndWait,
  silentChart: fixture,
  steps,
  fillIn,
  innerText,
  isVisible,
  pressKey,
  hidden,
  readFrom,
  afterPaint,
  canSubmit,
  inspectElement,
  enabled,
  visible,
  inputValue,
  countOf,
} = require('./browser-page.cjs');
const fs = require('node:fs'),
  path = require('node:path'),
  { targetPath, withSubmission } = require('./fixtures/submission-turnstile.cjs');
const AGREEMENT = '提交即表示你已知悉并同意投稿指南。'; // Keep the agreement independent of each submission button's wording.
/** WebKit drops a click if the input's change handler replaces the button text between press and release. */ async function firstClicks(
  page,
  posts
) {
  const author = page.locator('#share-author'),
    edit = async text => {
      await author.click();
      await page.keyboard.type(text);
    };
  await visible(page, '#share-video-attach');
  await page.evaluate(() => {
    window.rewritten = [];
    new MutationObserver(records =>
      window.rewritten.push(
        ...records.filter(record => record.target.nodeName === 'BUTTON').map(record => record.target.id)
      )
    ).observe(document.querySelector('#share-dialog'), { childList: true, subtree: true });
  });
  await edit('合成');
  assert.deepEqual(await steps(page, [pressKey, 'Tab'], [readFrom, () => window.rewritten]), []);
  await edit('作');
  assert.notEqual(await steps(page, '#share-video-attach', [innerText, '#share-video-result']), '');
  await edit('者');
  const asked = page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => {
    assert.match(dialog.message(), /导出/);
    await dialog.dismiss();
  });
  await Promise.all([asked, page.locator('#share-download').click()]);
  await edit('甲');
  assert.equal(await isVisible(page, '#edit-key'), false, 'New files receive an edit key automatically');
  assert.ok(await steps(page, '#share-submit', [isVisible, '#submission-panel']));
  assert.equal(
    await page.locator('#submission-separate').isChecked(),
    false,
    'Use the displayed author name without requesting it twice'
  );
  assert.ok(await page.locator('#submission-name').isHidden());
  await visible(page, '#submission-receipt');
  expectAll.equal(posts.length, 1).equal(posts[0].nickname, await author.inputValue());
}
async function review(browser, origin, scenario, width = 390) {
  const restricted = scenario === 'restricted',
    cleared = ['title', 'artist'].includes(scenario),
    syntheticLine = '合成参考歌词这段只在本地校对';
  const mobile = width === phone.portrait.width;
  const options = mobile ? { ...common[0], viewport: phone.portrait, isMobile: true, hasTouch: true } : common[0],
    chart = structuredClone(fixture);
  if (['update', 'original'].includes(scenario)) {
    chart.events[0].start = 1.375;
    Object.assign(chart.credits, { sources: [{ kind: 'self' }], license: 'CC-BY-4.0' });
    chart.videos = [
      { platform: 'youtube', id: 'SynthCover1', start: 0.5 },
      { platform: 'youtube', id: 'SynthCover2', start: 0.6 },
    ];
    chart.submittedBy = { name: '合成作者' };
  }
  if (restricted) {
    chart.submittedBy = { name: '合成投稿者' };
    Object.assign(chart.credits, {
      permission: 'public-only',
      sources: [{ kind: 'video', url: 'https://example.com/original' }],
    });
  }
  if (scenario === 'overlap') chart.events[0].text = syntheticLine;
  if (scenario === 'invalid') chart.song.title = '';
  if (scenario === 'typed') chart.credits.authors = [];
  if (scenario === 'imported') {
    // Someone else's repost, imported from a file: the authors came with it.
    chart.credits = {
      authors: [{ name: '合成原作者' }],
      permission: 'consented',
      sources: [{ kind: 'other', url: 'https://example.com/original' }],
    };
  }
  // A video loaded on this device and not yet written into the file: the dialog then offers to attach it.
  const video =
    scenario === 'typed'
      ? {
          link: { ok: true, platform: 'youtube', id: 'Synth0Video', start: null },
          custom: true,
          offset: 4.5,
          start: 4,
          songStart: 4.5,
          marked: true,
        }
      : null;
  const lyricsText = ['checked', 'overlap'].includes(scenario) ? '[00:01.00]' + syntheticLine : '';
  const base = fs.readFileSync(path.join(__dirname, 'fixtures/snapshot', targetPath)),
    sha = require('node:crypto').createHash('sha256').update(base).digest('hex');
  const original =
    scenario === 'original' || scenario === 'artist'
      ? { sourcePath: targetPath, sourceSha256: sha }
      : scenario === 'imported'
        ? { authorsFromFile: true }
        : {}; // A copy saved in a second tab keeps the original authors.
  const local = video
    ? { 'cheerbook.editor.videos.v1': { [[chart.song.artist, chart.song.title].join('\n')]: video } }
    : {};
  const draft = { chart, lyricsText, lyricsOwned: true, ...original };
  return withSubmission(browser, origin, { options, draft, local, video: true }, async ({ page, posts, traffic }) => {
    if (cleared) await steps(page, '#song-summary', [fillIn, '#song-' + scenario, ''], '#song-done');
    if (mobile) await clickThrough(page, '#more-button', '#phone-share');
    else await page.locator('#open-share').click();
    await visible(page, '#share-dialog');
    const draftAddress = page.url();
    assert.equal(await inputValue(page, '#share-author'), chart.credits.authors[0]?.name ?? '');
    if (scenario === 'typed') return await firstClicks(page, posts);
    if (scenario === 'imported') {
      await canSubmit(page);
      assert.equal(
        await page.locator('#submission-separate').isChecked(),
        true,
        'Ask for the visitor’s name on someone else’s file'
      );
      assert.ok(await isVisible(page, '#submission-name'));
      expectAll
        .equal(await steps(page, '#share-submit', [readFrom, () => document.activeElement.id]), 'submission-name')
        .deepEqual(posts, []);
      await fillIn(page, '#share-note', '合成说明'); // Saved again after an edit, the draft still says so.
      await page.waitForFunction(
        () => JSON.parse(localStorage.getItem('cheerbook.editor.draft.v2.fixture')).chart.credits.note === '合成说明'
      );
      assert.equal(
        await page.evaluate(
          () => JSON.parse(localStorage.getItem('cheerbook.editor.draft.v2.fixture')).authorsFromFile
        ),
        true
      );
      return;
    }
    assert.equal(await page.locator('#share-details').evaluate(el => el.open), restricted);
    if (restricted) {
      assert.ok(await page.locator('#share-link').isDisabled());
      expectAll
        .equal(await inputValue(page, '#share-link'), chart.credits.sources[0].url)
        .ok(await page.locator('#share-submit').isDisabled());
      assert.equal(await innerText(page, '#share-download'), '下载来源说明');
      return;
    }
    const submit = page.locator('#share-submit');
    if (scenario === 'overlap' || scenario === 'invalid' || cleared) {
      assert.ok(await submit.isDisabled());
      assert.ok(await page.locator('#share-download').isDisabled());
      if (cleared) {
        assert.ok(await page.locator('#share-target').isHidden());
        assert.deepEqual(posts, []);
      }
      if (scenario === 'overlap') assert.match(await innerText(page, '#share-outcome'), /歌词/);
      return;
    }
    assert.ok(await steps(page, canSubmit, [enabled, submit]));
    expectAll.equal(await countOf(page, '#share-confirm'), 0).ok(!(await isVisible(page, '#share-repost')));
    if (['update', 'original'].includes(scenario)) {
      const note = '合成说明：已按音频校准'; // An update can correct the published author's note.
      assert.equal(
        await innerText(page, '#share-details summary'),
        '制作说明',
        'Name the section for fields the user can still edit'
      );
      assert.equal(
        await steps(page, '#share-details summary', [inspectElement, '#share-note', el => el.readOnly]),
        false
      );
      await steps(page, [fillIn, '#share-note', note], '#share-details summary');
      const name = page.locator('#submission-name');
      assert.equal(
        await page.locator('#submission-separate').isChecked(),
        true,
        'A revision can come from someone other than the author'
      );
      const dialog = page.getByRole('dialog', { name: '更新这份社区谱面？' }),
        nickname = scenario === 'original' ? '另一位投稿者' : '合成作者';
      assert.equal(await steps(page, [fillIn, name, nickname], [innerText, submit]), '更新已有文件…');
      assert.ok(await isVisible(page, '#edit-key'), 'Allow a key from another browser when updating a listed file');
      await submit.click();
      assert.equal(await dialog.locator('#submission-update-target').innerText(), targetPath);
      assert.equal(
        await dialog.locator('#submission-update-agreement').innerText(),
        AGREEMENT,
        'Keep the sentence valid for 提交更新 as well'
      );
      expectAll.equal(posts.length, 0).deepEqual(traffic, []);
      await dialog.getByRole('button', { name: '取消' }).click();
      expectAll.equal(posts.length, 0).deepEqual(traffic, []);
      if (scenario === 'original') await page.locator('#share-target input[value="new"]').check();
      expectAll
        .equal(await steps(page, [fillIn, name, '跟原文件无关的投稿者'], [innerText, submit]), '投稿')
        .equal(await isVisible(page, '#edit-key'), false);
      if (scenario === 'original') await page.locator('#share-target input[value="edit"]').check();
      await steps(page, [fillIn, name, nickname], submit, dialog.getByRole('button', { name: '提交更新' }));
      await visible(page, '#submission-receipt');
      assert.equal(posts.length, 1);
      expectAll
        .deepEqual(traffic, ['challenge', 'post'])
        .equal(posts[0].target.path, targetPath)
        .equal(posts[0].target.sha256, sha);
      const sent = JSON.parse(posts[0].chart);
      expectAll
        .deepEqual(sent.events, chart.events)
        .deepEqual(sent.videos, chart.videos)
        .deepEqual(sent.credits, { ...chart.credits, note });
      expectAll.equal(new URL(draftAddress).searchParams.get('draft'), 'fixture').equal(page.url(), draftAddress);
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
    await steps(
      page,
      summary,
      [fillIn, '#share-citations', 'https://example.com/concert'],
      [fillIn, '#share-note', '合成说明'],
      summary,
      summary
    );
    expectAll
      .equal(await inputValue(page, '#share-citations'), 'https://example.com/concert')
      .equal(await inputValue(page, '#share-note'), '合成说明');
    assert.equal(
      await steps(page, summary, [isVisible, '#share-outcome']),
      false,
      'Keep licensing guidance in the linked guide'
    );
    const panel = page.locator('#submission-panel'),
      agreement = page.locator('#submission-agreement'),
      terms = agreement.locator('a[href="/guide/"]');
    assert.ok(await panel.isVisible());
    assert.ok(await terms.isVisible());
    expectAll
      .equal(await terms.getAttribute('target'), '_blank')
      .equal((await agreement.innerText()).trim(), AGREEMENT);
    // No box to tick to agree; the one box is for sending under a name other than the author's.
    assert.deepEqual(await panel.locator('label.check input').evaluateAll(list => list.map(input => input.id)), [
      'submission-separate',
    ]);
    // Keep submission terms in the linked guide. The form needs a single agreement.
    assert.deepEqual(
      await panel.locator('p.meta').evaluateAll(list => list.filter(p => p.checkVisibility()).map(p => p.textContent)),
      []
    );
    assert.deepEqual(
      await page
        .locator('#share-dialog .submission-footer p')
        .evaluateAll(list => list.filter(p => p.checkVisibility()).map(p => p.id)),
      ['submission-agreement']
    );
    assert.equal(await countOf(page, '#submission-contact-notice, #submission-key-notice'), 0);
    assert.equal(await panel.locator('#edit-key .ed-key-notice').count(), 1);
    assert.ok(await isVisible(page, '#edit-key')); // The fixture author's file is already public. Use a different name.
    await page.locator('#submission-separate').check();
    assert.equal(await steps(page, [fillIn, '#submission-name', '合成投稿者'], [isVisible, '#edit-key']), false);
    expectAll.equal(await submit.isDisabled(), false, 'no separate agreement step').deepEqual(traffic, []);
    const request = page.waitForRequest(req => req.url() === origin + '/api/submissions' && req.method() === 'POST');
    await submit.click();
    const payload = (await request).postDataJSON();
    expectAll.equal(payload.rightsConfirmed, true).equal(payload.nickname, '合成投稿者');
    expectAll
      .equal(JSON.parse(payload.chart).events[0].text, chart.events[0].text)
      .ok(!JSON.stringify(payload).includes(syntheticLine));
    assert.ok(!Object.hasOwn(payload, 'lyricsText'));
    assert.ok(!Object.hasOwn(payload, 'confirmedUnchecked'));
  });
}
/** A dialog taller than its window fades its lower edge while more lies below, so the last rows are not mistaken for the end. */
async function scrollCue(browser, origin) {
  const mobile = { ...common[0], viewport: phone.portrait, isMobile: true, hasTouch: true },
    long = structuredClone(fixture); // Three videos, as on the live page where this was seen.
  long.videos = ['SynthCover1', 'SynthCover2', 'SynthCover3'].map((id, i) => ({
    platform: 'youtube',
    id,
    start: i + 0.5,
  }));
  for (const [options, chart] of [
    [{ ...common[0], viewport: desktop[1], locale: locales[2] }, long],
    [{ ...common[0], viewport: short[1] }, fixture],
    [mobile, long],
  ]) {
    const where = `${options.viewport.width}x${options.viewport.height} ${options.locale}`;
    await withPage(draftPage(browser, origin, options, { record: { chart }, video: true }), async page => {
      const open = async () => {
        if (options === mobile) await clickThrough(page, '#more-button', '#phone-share');
        else await page.locator('#open-share').click();
        await visible(page, '#share-dialog');
        await page.waitForFunction(
          () => !document.querySelector('#share-dialog').getAnimations({ subtree: true }).length
        );
      };
      // Rows may still arrive a frame or two after a change: wait until the mark agrees with the layout, then compare.
      const edge = async () => {
        await afterPaint(page);
        await page
          .waitForFunction(
            () => {
              const box = document.querySelector('#share-dialog .dialog-scroll');
              return box.hasAttribute('data-more-below') === box.scrollHeight - box.scrollTop - box.clientHeight > 1;
            },
            null,
            { timeout: 2000 }
          )
          .catch(() => {});
        return page.evaluate(() => {
          const box = document.querySelector('#share-dialog .dialog-scroll'),
            style = getComputedStyle(box);
          return {
            below: box.scrollHeight - box.scrollTop - box.clientHeight > 1,
            marked: box.hasAttribute('data-more-below'),
            faded: (style.maskImage || style.webkitMaskImage || 'none') !== 'none',
            lined: getComputedStyle(box.nextElementSibling).backgroundImage !== 'none', // A phone's footer always has its rule.
          };
        });
      };
      // `below` null: whatever the layout, the mark agrees with it. Returns whether more lay below.
      const expectEdge = async (below, what) => {
        const seen = await edge(),
          more = below ?? seen.below;
        assert.deepEqual(
          seen,
          { below: more, marked: more, faded: more, lined: more && options !== mobile },
          where + ': ' + what
        );
        return more;
      };
      // Opened and closed without scrolling to it, so the dialog still shows its top.
      const details = () =>
        readFrom(page, () => {
          const section = document.querySelector('#share-details');
          section.open = !section.open;
        });
      await open();
      if (chart === fixture) {
        await expectEdge(false, '放得下时不渐隐');
        await details();
        await expectEdge(true, '展开制作说明后放不下，底边渐隐、电脑上底栏上方出现分隔线');
        await details();
        await expectEdge(false, '收起后放得下，渐隐撤掉');
        await details();
        await expectEdge(true, '再展开又渐隐');
        await steps(page, [pressKey, 'Escape'], [hidden, '#share-dialog'], open);
        // Reopened (with or without the section still open), the mark keeps following the content both ways.
        const reopened = await expectEdge(null, '关掉重开后照样按内容判断');
        await details();
        assert.notEqual(await expectEdge(null, '重开后展开或收起制作说明'), reopened, where + ': 重开后提示随内容变化');
        if (!(await readFrom(page, () => document.querySelector('#share-details').open))) await details();
        await expectEdge(true, '展开制作说明，接着用键盘走一遍');
      } else await expectEdge(true, '打开时就放不下，底边渐隐');
      // Tab through the scrolled fields to the last one: each comes fully into view, clear of the faded strip.
      await page.focus('#share-author');
      const reached = [];
      for (let step = 0; step < 40; step++) {
        await steps(page, [pressKey, 'Tab'], afterPaint);
        const at = await page.evaluate(() => {
          const box = document.querySelector('#share-dialog .dialog-scroll'),
            node = document.activeElement;
          if (!box.contains(node)) return null;
          const outer = box.getBoundingClientRect(),
            inner = node.getBoundingClientRect(),
            mask = getComputedStyle(box).maskImage || getComputedStyle(box).webkitMaskImage || 'none',
            fade = mask === 'none' ? 0 : Number(/calc\(100% - ([\d.]+)px\)/.exec(mask)?.[1]); // The faded strip as drawn.
          return {
            id: node.id || node.tagName,
            clear: inner.top >= outer.top - 1 && inner.bottom <= outer.bottom - fade + 1,
          };
        });
        if (!at) break;
        reached.push(at.id);
        assert.ok(at.clear, where + ': Tab 到 ' + at.id + ' 时整个露出、不在渐隐里');
      }
      assert.ok(reached.includes('submission-contact'), where + ': Tab 走到了最下面的联系方式：' + reached.join(' '));
      await page.evaluate(() => {
        const box = document.querySelector('#share-dialog .dialog-scroll');
        box.scrollTop = box.scrollHeight;
      });
      await expectEdge(false, '滚到底后不再渐隐');
    });
  }
}
/** Use the same linked agreement for each submit or update label in a language. */ async function agreementInEveryLanguage(
  browser,
  origin
) {
  const sentences = new Map();
  for (const locale of locales) {
    await withPage(draftPage(browser, origin, { ...common[0], locale }), async page => {
      await page.waitForFunction(
        lang => document.documentElement.lang === lang && !document.documentElement.hasAttribute('data-locale-pending'),
        locale
      );
      await clickAndWait(page, '#open-share', '#share-dialog');
      const [under, confirming] = await page.evaluate(() =>
        ['submission-agreement', 'submission-update-agreement'].map(id => {
          const sentence = document.getElementById(id),
            link = sentence.querySelector('a[href="/guide/"]');
          return {
            text: sentence.textContent.trim(),
            guide: link?.textContent ?? '',
            around: [...sentence.childNodes]
              .filter(node => node !== link)
              .map(node => node.textContent)
              .join(''),
          };
        })
      );
      assert.deepEqual(confirming, under, locale + ': the update confirmation has the same sentence');
      assert.notEqual(under.guide, '', locale + ': the guide is the link');
      assert.doesNotMatch(
        under.around,
        /[“”„「」『』«»"]|‘[^’]*’|'[^']*'/,
        locale + ': no quoted button name in ' + under.text
      );
      if (locale === 'zh-Hans') assert.equal(under.text, AGREEMENT);
      sentences.set(locale, under.text);
    });
  }
  assert.equal(new Set(sentences.values()).size, locales.length, 'each language has its own sentence');
}
withSite(async (browser, origin) => {
  const mobile = phone.portrait.width,
    wide = desktop[0].width,
    cases = [
      ['update', mobile],
      ['update', wide],
      ['original', wide],
      ...['ordinary', 'checked', 'overlap', 'invalid', 'restricted', 'imported'].map(name => [name, mobile]),
      ['typed', mobile],
      ['typed', wide],
      ['title', wide],
      ['artist', mobile],
    ];
  for (const [scenario, width] of cases)
    if (selectedCase(scenario)) {
      await review(browser, origin, scenario, width);
      console.log('Passed', scenario, 'at', width);
    }
  if (selectedCase('scroll-cue')) {
    await scrollCue(browser, origin);
    console.log('Passed scroll-cue');
  }
  if (!selectedCase('agreement')) return;
  await agreementInEveryLanguage(browser, origin);
  console.log('Passed agreement in', locales.join(', '));
});
