'use strict'; // Every non-loopback request is intercepted.
const {
  scriptErrors,
  assert,
  expectAll,
  withSite,
  youtube,
  SONG_A,
  SONG_B,
  desktop,
  phone,
  locales,
  withoutEngineErrors,
  phrase: message,
  holdRoute,
  siteContext,
  emptyApi,
  steps,
  visit,
  fillIn,
  inputValue,
  inLanguage,
  refresh,
  focusedOn,
  pageURL,
  readFrom,
  attrOf,
  waitFor,
  activate,
  pressKey,
  textOf,
  inputText,
  inspectElement,
  focusOn,
  pressOn,
} = require('./browser-page.cjs');
const { openByEnter } = require('./cover-morph-browser.cjs'),
  { openMenu } = require('./watch-toolbar-browser.cjs');
async function newLocalContext(browser, origin, options) {
  const context = await siteContext(browser, origin, options);
  await emptyApi(context, origin);
  return context;
}
async function videoLinkFeedback(browser, origin) {
  const context = await newLocalContext(browser, origin, { locale: locales[2], viewport: desktop[0] });
  try {
    const page = await context.newPage();
    await steps(page, [visit, origin + '/editor/'], '#more-button', '#open-video');
    const input = page.locator('#video-link'),
      feedback = page.locator('#video-recognized'),
      unknown = message('en', 'editor', 'editor.video.dialog.unknownLink');
    const start = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1000));
    await input.fill('https://');
    await page.clock.fastForward(700);
    await page.keyboard.insertText('you');
    await page.clock.fastForward(899);
    assert.equal(await feedback.textContent(), '');
    await page.clock.fastForward(1);
    assert.equal(await feedback.textContent(), unknown);
    assert.equal(await steps(page, [fillIn, input, 'https://short'], [pressKey, 'Tab'], [textOf, feedback]), unknown);
    const link = 'https://youtu.be/SynthCover1';
    await input.focus();
    assert.ok(
      await input.evaluate((el, link) => {
        // A synthetic paste needs manual insertion unless cancelled.
        el.select();
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', link);
        return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      }, link)
    );
    assert.equal(
      await steps(page, [inputText, link], [textOf, feedback]),
      message('en', 'editor', 'editor.video.dialog.youtube')
    );
    assert.ok(await page.locator('#video-load').isEnabled());
    console.log('PASS video link feedback on input, pause, blur and whole-link insertion');
  } finally {
    await context.close();
  }
}
async function acceptance(browser, origin) {
  const ja = await newLocalContext(browser, origin, { locale: 'ja-JP' });
  await ja.addInitScript(() => Object.defineProperty(navigator, 'languages', { value: ['fr', 'ko-KR', 'ja-JP'] }));
  const page = await ja.newPage(),
    issues = scriptErrors(page);
  for (const file of [
    'index.html',
    'editor/mix/index.html',
    'guide/index.html',
    'privacy/index.html',
    'takedown/index.html',
    'mix/index.html',
    '404.html',
    'songs/合成组合/合成之歌/index.html',
    'authors/合成作者/index.html',
    'embed/合成组合/合成之歌/合成作者/index.html',
    'submit/index.html',
  ]) {
    const route = '/' + file.replace(/index\.html$/, '');
    await steps(page, [visit, origin + route], [inLanguage, 'ko']);
    assert.ok((await page.locator('body').innerText()).trim().length > 5, route);
    assert.ok((await page.title()).length > 0, route);
    console.log('Korean from browser preference order', route);
  }
  await steps(page, [visit, origin + '/submit/?lang=ja'], [inLanguage, 'ja']);
  await steps(page, [visit, origin + '/guide/?ref=fixture#guide-how'], [readFrom, () => CBLocale.choose('ja')]);
  const url = page.url();
  assert.equal(await steps(page, '[data-locale-stay]', [inLanguage, 'zh-Hans'], pageURL), url);
  assert.equal(await page.evaluate(() => localStorage.getItem('cheerbook.locale.v1')), 'ja');
  assert.equal(
    await steps(page, refresh, [inLanguage, 'ja'], [readFrom, () => CBLocale.choose('auto')], [attrOf, 'html', 'lang']),
    'ko'
  );

  const embed = await page.context().newPage(); // Use the sandbox attributes from the actual public embed snippet.
  await embed.route(origin + '/fixture-frame', r =>
    r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body:
        '<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" src="' +
        encodeURI('/embed/合成组合/合成之歌/合成作者/') +
        '"></iframe>',
    })
  );
  embed.on('console', msg => {
    if (msg.type() === 'error') console.log('iframe console', msg.text());
  });
  await embed.goto(origin + '/fixture-frame');
  const frame = embed.frameLocator('iframe');
  await frame.locator('html[lang="ko"]').waitFor();
  assert.equal(await frame.locator('h1').innerText(), '合成之歌');
  const mix = await ja.newPage();
  scriptErrors(mix, issues);
  await mix.goto(origin + '/editor/mix/');
  await inLanguage(mix, 'ko');
  await fillIn(mix, '#mf-name', 'Synthetic MIX');
  await mix.locator('#mf-name').evaluate(el => {
    el.focus();
    el.setSelectionRange(1, 7);
    window.mixInput = el;
  });
  await mix.evaluate(() => CBLocale.choose('ja'));
  assert.deepEqual(
    await mix.evaluate(() => [
      document.activeElement === window.mixInput,
      window.mixInput.value,
      window.mixInput.selectionStart,
      window.mixInput.selectionEnd,
    ]),
    [true, 'Synthetic MIX', 1, 7]
  );
  assert.deepEqual(issues, []);
  await ja.close();

  const denied = await newLocalContext(browser, origin, { locale: 'ja' });
  await denied.addInitScript(() => {
    for (const key of ['localStorage', 'sessionStorage'])
      Object.defineProperty(window, key, {
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
  });
  const p = await denied.newPage();
  assert.equal(
    await steps(
      p,
      [visit, origin + '/'],
      [inLanguage, 'ja'],
      [readFrom, () => CBLocale.choose('en')],
      [attrOf, 'html', 'lang']
    ),
    'en'
  );
  const { waiting, release } = await holdRoute(p, /\.ko\.js$/),
    slow = p.evaluate(() => CBLocale.choose('ko'));
  await waiting;
  await p.evaluate(() => CBLocale.choose('ja'));
  release();
  expectAll
    .equal(await slow, false, 'A delayed response must respect the later language choice')
    .equal(await attrOf(p, 'html', 'lang'), 'ja');
  await p.route(/\.zh-Hans\.js$/, route => route.abort());
  expectAll
    .equal(await p.evaluate(() => CBLocale.choose('zh-Hans')), false)
    .equal(await attrOf(p, 'html', 'lang'), 'ja');
  await p.route(/\.ja\.js$/, route => route.abort());
  await p.goto(origin + '/editor/');
  await p.waitForFunction(
    () => !document.documentElement.hasAttribute('data-locale-pending') && !!document.querySelector('#song-title')
  );
  expectAll
    .equal(await attrOf(p, 'html', 'lang'), 'en')
    .equal(await textOf(p, '#mode-edit'), message('en', 'editor', 'editor.toolbar.modeEdit'));
  await p.unroute(/\.ja\.js$/); // A pack that is only slow: English after five seconds, then the chosen language once it arrives.
  await p.route(/\.ja\.js$/, async route => {
    await new Promise(resolve => setTimeout(resolve, 6500));
    await route.continue();
  });
  await p.goto(origin + '/editor/', { waitUntil: 'commit' }); // The page's load event waits for the slow pack, so the test must not.
  await p.waitForFunction(
    () =>
      document.readyState !== 'loading' &&
      !document.documentElement.hasAttribute('data-locale-pending') &&
      !!document.querySelector('#song-title')
  );
  assert.equal(await attrOf(p, 'html', 'lang'), 'en');
  await p.waitForFunction(() => document.documentElement.lang === 'ja', null, { timeout: 12000 });
  assert.equal(await textOf(p, '#mode-edit'), message('ja', 'editor', 'editor.toolbar.modeEdit'));
  await p.unroute(/\.ja\.js$/);
  await p.route(/\.ja\.js$/, route => route.abort());
  for (const [blocked, expected] of [
    ['locale.js', 'en'],
    ['locale-ready.js', 'ja'],
  ]) {
    const recovery = await denied.newPage();
    await recovery.route(
      url => url.pathname === '/' + blocked,
      route => route.abort()
    );
    await recovery.goto(origin + '/editor/');
    await recovery.waitForFunction(() => typeof CBLocale !== 'undefined' && CBLocale.ready);
    assert.equal(await steps(recovery, [readFrom, () => CBLocale.ready], [attrOf, 'html', 'lang']), expected);
    assert.equal(await steps(recovery, '#mode-watch', [attrOf, '#mode-watch', 'aria-checked']), 'true');
    await steps(recovery, openMenu, '#mode-edit');
    assert.equal(
      await recovery.locator('#mode-edit').getAttribute('aria-checked'),
      'true',
      'Preserve the active switch in the watch menu'
    );
    assert.equal(
      await recovery.locator('#mode-edit').textContent(),
      message(expected, 'editor', 'editor.toolbar.modeEdit')
    );
    await recovery.close();
  }
  await denied.close();
  const bare = await newLocalContext(browser, origin, { javaScriptEnabled: false, locale: 'ko' }),
    staticPage = await bare.newPage();
  for (const route of ['/', '/editor/', '/editor/mix/', '/submit/', '/404.html']) {
    await staticPage.goto(origin + route);
    assert.equal(await staticPage.locator('html').getAttribute('lang'), 'en');
    assert.ok((await staticPage.locator('body').innerText()).trim().length > 20, route);
  }
  await bare.close();
  console.log(
    'PASS explicit submission language, rule source, Auto, sandboxed viewer, MIX unsaved input, refused storage, racing and failed packs, no JavaScript'
  );
}

async function chineseInJapanese(browser, origin) {
  // MIX credits in Chinese must keep Chinese fonts on Japanese pages.
  const context = await newLocalContext(browser, origin, { locale: 'ja-JP', viewport: desktop[0] });
  try {
    const page = await context.newPage(),
      errors = scriptErrors(page);
    await page.goto(origin + '/mix/');
    await page.waitForFunction(
      () =>
        document.documentElement.lang === 'ja' &&
        !document.documentElement.hasAttribute('data-locale-pending') &&
        document.querySelector('main [lang="zh-Hans"]')
    );
    const fonts = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.fontFamily = 'var(--cb-font)';
      const chinese = getComputedStyle(probe).fontFamily;
      probe.remove();
      return {
        page: getComputedStyle(document.body).fontFamily,
        chinese,
        spans: [
          ...new Set(
            [...document.querySelectorAll('main [lang="zh-Hans"]')].map(node => getComputedStyle(node).fontFamily)
          ),
        ],
      };
    });
    assert.notEqual(fonts.page, fonts.chinese, 'a Japanese page has fonts of its own');
    assert.deepEqual(
      fonts.spans,
      [fonts.chinese],
      'Chinese inside a Japanese page reads in the Chinese fonts: ' + JSON.stringify(fonts)
    );
    assert.deepEqual(errors, []);
    console.log('PASS Chinese inside a Japanese page in the Chinese fonts');
  } finally {
    await context.close();
  }
}
withSite(async (browser, origin) => {
  await chineseInJapanese(browser, origin);
  for (const [locale, wanted, mobile, colorScheme] of [
    ['ja-JP', 'ja', false, 'light'],
    ['ko-KR', 'ko', true, 'dark'],
    ['zh-TW', 'zh-Hans', true, 'light'],
    ['fr-FR', 'en', false, 'dark'],
    ['en-US', 'en', false, 'light'],
  ]) {
    const context = await newLocalContext(browser, origin, {
      locale,
      colorScheme,
      viewport: mobile ? phone.portrait : desktop[0],
      isMobile: mobile,
      hasTouch: mobile,
    });
    await youtube(context);
    await context.addInitScript(() => {
      Object.assign(window, { framesSeen: [], firstEditor: null });
      function sample() {
        const heading = document.querySelector('main h1#browse');
        if (heading?.checkVisibility({ visibilityProperty: true }) && window.framesSeen.length < 120)
          window.framesSeen.push(heading.textContent);
        const more = document.getElementById('more-button');
        if (!window.firstEditor && more?.checkVisibility({ visibilityProperty: true }))
          window.firstEditor = more.getAttribute('aria-label');
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    const page = await context.newPage(),
      errors = scriptErrors(page);
    page.on('pageerror', error => console.error(error));
    const requests = [];
    page.on('request', req => requests.push(new URL(req.url()).pathname));
    // Allow several paint opportunities while the selected pack is still in flight.
    await page.route(/\/i18n\/page-/, async route => {
      await new Promise(resolve => setTimeout(resolve, 160));
      await route.continue();
    });
    await page.goto(origin + '/');
    const expected = message(wanted, 'site', 'site.home.browseHeading');
    await page.waitForFunction(() => window.framesSeen.length >= 1);
    assert.deepEqual(
      await page.evaluate(() => [...new Set(window.framesSeen)]),
      [expected],
      locale + ' first visible heading'
    );
    assert.equal(await attrOf(page, 'html', 'lang'), wanted);
    assert.deepEqual(
      requests.filter(url => url.startsWith('/i18n/')).map(url => url.split('.').slice(-2)[0]),
      [wanted]
    );
    console.log('PASS first visible heading, one language payload', locale, mobile, colorScheme);
    if (mobile) {
      await page.goto(origin + '/editor/?cheer=' + encodeURIComponent(encodeURI(SONG_A.path)));
      await page.waitForFunction(
        title => document.querySelector('#song-summary-text')?.textContent.includes(title),
        SONG_A.title
      );
      assert.equal(await attrOf(page, 'html', 'lang'), wanted);
      await page.waitForFunction(() => !!window.firstEditor);
      assert.equal(await page.evaluate(() => window.firstEditor), message(wanted, 'editor', 'editor.toolbar.more'));
      assert.equal(
        await page.evaluate(async () => {
          const input = document.querySelector('#song-title'),
            original = input.value;
          await CBLocale.choose('en');
          return input === document.querySelector('#song-title') && input.value === original;
        }),
        true
      );
      await steps(page, [activate, '#mode-edit'], '#song-summary');
      const field = page.locator('#song-title');
      await page.waitForTimeout(400); // The fields unfold with a short animation; a person types and reaches for the globe after it.
      await steps(
        page,
        [
          inspectElement,
          field,
          input => {
            input.focus();
            input.setSelectionRange(1, 3);
          },
        ],
        [focusedOn, 'song-title']
      );
      const globe = page.locator('#phone-language');
      await globe.click();
      // A phone keyboard would hide the sheet. Move focus away from the field.
      assert.equal(
        await page.evaluate(
          () =>
            document.activeElement.id === 'phone-language' || !!document.activeElement.closest('#phone-language-menu')
        ),
        true,
        'the globe or its sheet should hold the focus while the language sheet is open'
      );
      await field.evaluate(input => input.focus());
      assert.equal(
        await page.evaluate(
          () =>
            document.activeElement.id === 'phone-language' || !!document.activeElement.closest('#phone-language-menu')
        ),
        true,
        'the field should not take the focus back while the language sheet is open'
      );
      await page.locator('#phone-language-menu [data-locale-choice="ja"]').click();
      assert.deepEqual(
        await field.evaluate(input => [input === document.activeElement, input.selectionStart, input.selectionEnd]),
        [true, 1, 3]
      );
      await steps(page, [focusOn, '#more-button'], globe, '#phone-language-menu [data-locale-choice="en"]');
      assert.equal(
        await globe.evaluate(button => document.activeElement === button),
        true,
        'choosing a language after leaving a field should return to the globe'
      );
      await steps(page, [inspectElement, field, input => input.focus()], globe); // Dismissal resets focus return to the globe.
      await page.locator('#phone-language-menu').evaluate(sheet => sheet.hidePopover());
      await page.waitForFunction(
        () => document.querySelector('#phone-language').getAttribute('aria-expanded') === 'false'
      );
      await steps(
        page,
        [focusOn, globe],
        [pressOn, globe, 'ArrowDown'],
        '#phone-language-menu [data-locale-choice="en"]'
      );
      assert.equal(
        await globe.evaluate(button => document.activeElement === button),
        true,
        'a field from a dismissed menu should not be focused again'
      );
      await steps(page, [inspectElement, field, input => input.focus()], globe, [pressKey, 'Escape']);
      assert.equal(
        await field.evaluate(input => document.activeElement === input),
        true,
        'Escape returns to the field being edited'
      );
      await steps(page, [focusOn, '#more-button'], globe, [pressKey, 'Escape']);
      assert.equal(
        await globe.evaluate(button => document.activeElement === button),
        true,
        'Escape after arriving from another control returns to the globe'
      );
    }
    if (!mobile && wanted === 'ja') {
      await openByEnter(page, SONG_B); // Set start avoids a prompt so the translated status remains visible.
      await page.waitForSelector('#video-frame iframe');
      await page.waitForFunction(() => !!window.firstEditor);
      assert.equal(await page.evaluate(() => window.firstEditor), message(wanted, 'editor', 'editor.toolbar.more'));
      await steps(page, [activate, '#mode-edit'], '#song-summary', [fillIn, '#song-title', 'Synthetic edit']);
      await page.locator('#song-title').evaluate(el => {
        for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
        el.value = 'Synthetic uncommitted';
        el.focus();
        el.setSelectionRange(2, 7, 'backward');
        window.editedInput = el;
        window.player = document.querySelector('#video-frame iframe');
      });
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('YouTube'));
      const previous = page.url();
      assert.equal(await attrOf(page, 'html', 'lang'), 'ja', JSON.stringify(errors));
      assert.equal(
        await steps(page, '[data-locale-menu] summary', '[data-locale-choice="ko"]', [inLanguage, 'ko'], pageURL),
        previous
      );
      assert.equal(await attrOf(page, 'html', 'lang'), 'ko');
      assert.deepEqual(
        await page.evaluate(() => [
          window.player === document.querySelector('#video-frame iframe'),
          document.activeElement === window.editedInput,
          window.editedInput.value,
          window.editedInput.selectionStart,
          window.editedInput.selectionEnd,
          window.editedInput.selectionDirection,
        ]),
        [true, true, 'Synthetic uncommitted', 2, 7, 'backward']
      );
      const status = await textOf(page, '#status');
      assert.ok(status.includes('YouTube') && /[가-힣]/.test(status) && !/[ぁ-ゔ]/.test(status), status);
      const toggle = page.locator('#sticks-toggle'),
        toggleKey =
          (await toggle.getAttribute('aria-expanded')) === 'true' ? 'editor.sticks.collapse' : 'editor.sticks.expand';
      assert.equal(await toggle.textContent(), message('ko', 'editor', toggleKey));
      assert.equal(await steps(page, '#undo', [inputValue, '#song-title']), SONG_B.title);
      await steps(
        page,
        '#redo',
        [waitFor, () => document.querySelector('#song-title').value === 'Synthetic edit'],
        refresh
      );
      await page.waitForFunction(() => document.querySelector('#song-title')?.value === 'Synthetic edit');
      console.log(
        'PASS same video, draft, undo, redo, node, focus and backward range; persisted draft and manual language'
      );
      assert.equal(await attrOf(page, 'html', 'lang'), 'ko');
      await activate(page, '#mode-edit');
      const event = page.locator('#timeline .tag[data-kind="note"]').first();
      await steps(page, event, '#tab-selected');
      const field = page.locator('#selected-editor textarea[data-focus="text"]');
      await field.focus();
      assert.deepEqual(
        await field.evaluate(async input => {
          input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
          input.value = '合成建稿中';
          input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: '稿' }));
          input.setSelectionRange(1, 4, 'backward');
          await CBLocale.choose('en');
          const result = [
            document.activeElement === input,
            input.isConnected,
            input.value,
            input.selectionStart,
            input.selectionEnd,
            input.selectionDirection,
          ];
          input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: input.value }));
          return result;
        }),
        [true, true, '合成建稿中', 1, 4, 'backward']
      );
      assert.ok((await event.textContent()).includes('合成建稿中'));
      console.log('PASS composing an event in the selected panel survives a language switch and commits afterward');
      await steps(page, [activate, '#grid-open'], [fillIn, '#grid-bpm', '120'], '#grid-dialog button[value="apply"]');
      await steps(
        page,
        [waitFor, () => document.querySelector('#grid-status').textContent.includes('120')],
        [activate, '#open-share']
      );
      const videoKind = page.locator('#share-videos-list select').first();
      const before = await steps(
        page,
        [
          inspectElement,
          videoKind,
          select => {
            window.currentVideoKind = select;
          },
        ],
        [textOf, '#grid-status']
      );
      const groupBefore = await page.locator('#group-preset option').first().textContent();
      assert.equal(
        await steps(page, [readFrom, () => CBLocale.choose('ja')], [textOf, '#suggest']),
        message('ja', 'editor', 'editor.toolbar.suggest')
      );
      expectAll
        .notEqual(await textOf(page, '#grid-status'), before)
        .ok((await textOf(page, '#grid-status')).includes('120'));
      assert.notEqual(await page.locator('#group-preset option').first().textContent(), groupBefore);
      assert.equal(
        await attrOf(page, '#metronome-row', 'title'),
        message('ja', 'editor', 'editor.beat.metronomeReady')
      );
      assert.equal(await videoKind.evaluate(select => select === window.currentVideoKind), true);
      assert.equal(
        await videoKind.locator('option[value="mv"]').textContent(),
        message('ja', 'editor', 'editor.video.kind.mv')
      );
      assert.equal(
        await page.locator('#share-videos-list button').first().textContent(),
        message('ja', 'editor', 'editor.video.attachment.remove')
      );
    }
    assert.deepEqual(withoutEngineErrors(errors, process.env.BROWSER, !mobile && wanted === 'ja'), []);
    await context.close();
  }
  await videoLinkFeedback(browser, origin);
  await acceptance(browser, origin);
});
