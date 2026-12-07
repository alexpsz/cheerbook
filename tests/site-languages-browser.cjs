// Run with the local PLAYWRIGHT_PATH. Every non-loopback request is intercepted.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, serve, youtube, openByEnter, SONG_A, SONG_B } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, phone, withoutEngineErrors, launchBrowser } = require('./browser-matrix.cjs');
const { openMenu } = require('./watch-toolbar-browser.cjs');
const evidence = process.env.LANGUAGE_EVIDENCE_DIR;
const message = (locale, ns, key) => {
  const value = require('../i18n/' + locale + '/' + ns + '.json').messages[key];
  return value.text || value;
};
async function newLocalContext(browser, origin, options) {
  const context = await browser.newContext(options);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({status:200,contentType:'application/json',body:'{}'});
    return route.continue();
  });
  return context;
}
async function videoLinkFeedback(browser, origin) {
  const context = await newLocalContext(browser, origin, { locale: 'en', viewport: { width: 1512, height: 827 } });
  try {
    const page = await context.newPage();
    await page.goto(origin + '/editor/');
    await page.locator('#more-button').click();
    await page.locator('#open-video').click();
    const input = page.locator('#video-link'), feedback = page.locator('#video-recognized');
    const unknown = message('en', 'editor', 'editor.video.dialog.unknownLink');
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
    await input.fill('https://short');
    await page.keyboard.press('Tab');
    assert.equal(await feedback.textContent(), unknown);
    const link = 'https://youtu.be/SynthCover1';
    await input.focus();
    // A synthetic paste has no browser default action. Check the page lets it through,
    // then insert its payload in one edit, leaving the system clipboard alone.
    const allowed = await input.evaluate((el, link) => {
      el.select();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', link);
      return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, link);
    assert.ok(allowed);
    await page.keyboard.insertText(link);
    assert.equal(await feedback.textContent(), message('en', 'editor', 'editor.video.dialog.youtube'));
    assert.ok(await page.locator('#video-load').isEnabled());
    console.log('PASS video link feedback on input, pause, blur and whole-link insertion');
  } finally {
    await context.close();
  }
}

async function acceptance(browser, origin) {
  const ja = await newLocalContext(browser, origin, {locale:'ja-JP'});
  await ja.addInitScript(() => Object.defineProperty(navigator,'languages',{value:['fr','ko-KR','ja-JP']}));
  const page = await ja.newPage();
  const issues = [];
  page.on('pageerror', e => issues.push(e.message));
  for (const file of ['index.html','editor/mix/index.html','guide/index.html','privacy/index.html','takedown/index.html','mix/index.html','404.html','songs/合成组合/合成之歌/index.html','authors/合成作者/index.html','embed/合成组合/合成之歌/合成作者/index.html','submit/index.html']) {
    const route = '/' + file.replace(/index\.html$/, '');
    await page.goto(origin + route);
    await page.waitForFunction(() => document.documentElement.lang === 'ko');
    assert.ok((await page.locator('body').innerText()).trim().length > 5, route);
    assert.ok((await page.title()).length > 0,route);
    console.log('Korean from browser preference order',route);
  }
  await page.goto(origin + '/submit/?lang=ja');
  await page.waitForFunction(() => document.documentElement.lang === 'ja');
  await page.goto(origin + '/guide/?ref=fixture#guide-how');
  await page.evaluate(() => CBLocale.choose('ja'));
  const url = page.url();
  await page.locator('[data-locale-stay]').click();
  await page.waitForFunction(() => document.documentElement.lang === 'zh-Hans');
  assert.equal(page.url(),url);
  assert.equal(await page.evaluate(() => localStorage.getItem('cheerbook.locale.v1')), 'ja');
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === 'ja');
  await page.evaluate(() => CBLocale.choose('auto'));
  assert.equal(await page.locator('html').getAttribute('lang'),'ko');

  // The sandbox is the same one a contributor copies into an external site. The path is
  // percent-encoded: WebKit does not read this fixture page as UTF-8.
  const embed = await page.context().newPage();
  await embed.route(origin + '/fixture-frame',r => r.fulfill({contentType:'text/html; charset=utf-8',body:'<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" src="' + encodeURI('/embed/合成组合/合成之歌/合成作者/') + '"></iframe>'}));
  embed.on('console', msg => { if (msg.type()==='error') console.log('iframe console',msg.text()); });
  await embed.goto(origin + '/fixture-frame');

  const frame = embed.frameLocator('iframe');
  await frame.locator('html[lang="ko"]').waitFor();
  assert.equal(await frame.locator('h1').innerText(),'合成之歌');
  const mix = await ja.newPage();
  mix.on('pageerror',e => issues.push(e.message));
  await mix.goto(origin + '/editor/mix/');
  await mix.waitForFunction(() => document.documentElement.lang === 'ko');
  await mix.locator('#mf-name').fill('Synthetic MIX');
  await mix.locator('#mf-name').evaluate(el => { el.focus();el.setSelectionRange(1,7);window.mixInput=el; });
  await mix.evaluate(() => CBLocale.choose('ja'));
  assert.deepEqual(await mix.evaluate(() => [document.activeElement===window.mixInput,window.mixInput.value,window.mixInput.selectionStart,window.mixInput.selectionEnd]),[true,'Synthetic MIX',1,7]);
  assert.deepEqual(issues,[]);
  await ja.close();

  const denied = await newLocalContext(browser,origin,{locale:'ja'});
  await denied.addInitScript(()=>{for (const key of ['localStorage','sessionStorage']) Object.defineProperty(window,key,{get(){throw new DOMException('denied','SecurityError');}});});
  const p = await denied.newPage();
  await p.goto(origin + '/');
  await p.waitForFunction(() => document.documentElement.lang === 'ja');
  await p.evaluate(() => CBLocale.choose('en'));
  assert.equal(await p.locator('html').getAttribute('lang'),'en');
  // Delay an earlier selection until the later choice has applied.
  let release, started;
  const gate = new Promise(r => {release=r;});
  const pending = new Promise(r => {started=r;});
  await p.route(/\.ko\.js$/, async route => { started(); await gate; await route.continue(); });
  const slow=p.evaluate(() => CBLocale.choose('ko'));
  await pending; await p.evaluate(() => CBLocale.choose('ja')); release();
  assert.equal(await slow,false);
  assert.equal(await p.locator('html').getAttribute('lang'),'ja');
  await p.route(/\.zh-Hans\.js$/,route=>route.abort());
  assert.equal(await p.evaluate(() => CBLocale.choose('zh-Hans')),false);
  assert.equal(await p.locator('html').getAttribute('lang'),'ja');
  await p.route(/\.ja\.js$/,route=>route.abort());
  await p.goto(origin + '/editor/');
  await p.waitForFunction(() => !document.documentElement.hasAttribute('data-locale-pending') && !!document.querySelector('#song-title'));
  assert.equal(await p.locator('html').getAttribute('lang'),'en');
  assert.equal(await p.locator('#mode-edit').textContent(),message('en','editor','editor.toolbar.modeEdit'));
  // A pack that is only slow: English after five seconds, then the chosen language once it arrives.
  await p.unroute(/\.ja\.js$/);
  await p.route(/\.ja\.js$/,async route => { await new Promise(resolve=>setTimeout(resolve,6500)); await route.continue(); });
  // The page's load event waits for the slow pack, so the test must not.
  await p.goto(origin + '/editor/', { waitUntil: 'commit' });
  await p.waitForFunction(() => document.readyState !== 'loading' && !document.documentElement.hasAttribute('data-locale-pending') && !!document.querySelector('#song-title'));
  assert.equal(await p.locator('html').getAttribute('lang'),'en');
  await p.waitForFunction(() => document.documentElement.lang === 'ja', null, { timeout: 12000 });
  assert.equal(await p.locator('#mode-edit').textContent(),message('ja','editor','editor.toolbar.modeEdit'));
  await p.unroute(/\.ja\.js$/);
  await p.route(/\.ja\.js$/,route=>route.abort());
  for (const [blocked, expected] of [['locale.js','en'],['locale-ready.js','ja']]) {
    const recovery = await denied.newPage();
    await recovery.route(url => url.pathname === '/' + blocked, route => route.abort());
    await recovery.goto(origin + '/editor/');
    await recovery.waitForFunction(() => typeof CBLocale !== 'undefined' && CBLocale.ready);
    await recovery.evaluate(() => CBLocale.ready);
    assert.equal(await recovery.locator('html').getAttribute('lang'), expected);
    await recovery.locator('#mode-watch').click();
    assert.equal(await recovery.locator('#mode-watch').getAttribute('aria-checked'), 'true');
    // Watching, “更多” reveals the switch beside the trigger.
    await openMenu(recovery);
    await recovery.locator('#mode-edit').click();
    assert.equal(await recovery.locator('#mode-edit').getAttribute('aria-checked'), 'true');
    assert.equal(await recovery.locator('#mode-edit').textContent(), message(expected,'editor','editor.toolbar.modeEdit'));
    await recovery.close();
  }
  await denied.close();

  const bare = await newLocalContext(browser,origin,{javaScriptEnabled:false,locale:'ko'});
  const staticPage = await bare.newPage();
  for (const route of ['/','/editor/','/editor/mix/','/submit/','/404.html']) {
    await staticPage.goto(origin+route);
    assert.equal(await staticPage.locator('html').getAttribute('lang'),'en');
    assert.ok((await staticPage.locator('body').innerText()).trim().length > 20,route);
  }
  await bare.close();
  console.log('PASS explicit submission language, rule source, Auto, sandboxed viewer, MIX unsaved input, refused storage, racing and failed packs, no JavaScript');
}


// Chinese inside a Japanese page (the MIX library's credit) reads in the Chinese fonts, not the Japanese ones.
async function chineseInJapanese(browser, origin) {
  const context = await newLocalContext(browser, origin, { locale: 'ja-JP', viewport: desktop[0] });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/mix/');
    await page.waitForFunction(() => document.documentElement.lang === 'ja' && !document.documentElement.hasAttribute('data-locale-pending') && document.querySelector('main [lang="zh-Hans"]'));
    const fonts = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.fontFamily = 'var(--cb-font)';
      const chinese = getComputedStyle(probe).fontFamily;
      probe.remove();
      return { page: getComputedStyle(document.body).fontFamily, chinese, spans: [...new Set([...document.querySelectorAll('main [lang="zh-Hans"]')].map(node => getComputedStyle(node).fontFamily))] };
    });
    assert.notEqual(fonts.page, fonts.chinese, 'a Japanese page has fonts of its own');
    assert.deepEqual(fonts.spans, [fonts.chinese], 'Chinese inside a Japanese page reads in the Chinese fonts: ' + JSON.stringify(fonts));
    assert.deepEqual(errors, []);
    console.log('PASS Chinese inside a Japanese page in the Chinese fonts');
  } finally {
    await context.close();
  }
}
async function run() {
  const { work, out } = build();
  const server = await serve(out);
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await launchBrowser(pw, process.env.BROWSER);
    await chineseInJapanese(browser, origin);
    for (const [locale, wanted, mobile, colorScheme] of [['ja-JP','ja',false,'light'],['ko-KR','ko',true,'dark'],['zh-TW','zh-Hans',true,'light'],['fr-FR','en',false,'dark'],['en-US','en',false,'light']]) {
      const context = await newLocalContext(browser, origin, { locale, colorScheme, viewport: mobile ? phone.portrait : desktop[0], isMobile:mobile, hasTouch:mobile });

      await youtube(context);
      await context.addInitScript(() => {
        window.framesSeen = [];
        window.firstEditor = null;
        function sample() {
          const heading = document.querySelector('main h1#browse');
          if (heading?.checkVisibility({visibilityProperty:true}) && window.framesSeen.length < 120) window.framesSeen.push(heading.textContent);
          const more = document.getElementById('more-button');
          if (!window.firstEditor && more?.checkVisibility({visibilityProperty:true})) window.firstEditor = more.getAttribute('aria-label');
          requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => { errors.push(error.message); console.error(error); });
      const requests = [];
      page.on('request',req => requests.push(new URL(req.url()).pathname));
      // Allow several paint opportunities while the selected pack is still in flight.
      await page.route(/\/i18n\/page-/,async route => { await new Promise(resolve=>setTimeout(resolve,160)); await route.continue(); });
      await page.goto(origin + '/');
      const phrase = require('../i18n/' + wanted + '/site.json').messages['site.home.browseHeading'];
      const expected = phrase.text || phrase;
      await page.waitForFunction(() => window.framesSeen.length >= 1);
      assert.deepEqual(await page.evaluate(() => [...new Set(window.framesSeen)]), [expected], locale + ' first visible heading');
      assert.equal(await page.locator('html').getAttribute('lang'), wanted);
      assert.deepEqual(requests.filter(url=>url.startsWith('/i18n/')).map(url=>url.split('.').slice(-2)[0]),[wanted]);
      console.log('PASS first visible heading, one language payload',locale,mobile,colorScheme);
      if (evidence) await page.screenshot({path:path.join(evidence, 'home-' + wanted + '-' + colorScheme + '.png')});
      if (mobile) {
        const cheer = encodeURIComponent(encodeURI(SONG_A.path));
        await page.goto(origin + '/editor/?cheer=' + cheer);
        await page.waitForFunction(title => document.querySelector('#song-summary-text')?.textContent.includes(title), SONG_A.title);
        assert.equal(await page.locator('html').getAttribute('lang'), wanted);
        await page.waitForFunction(() => !!window.firstEditor);
        assert.equal(await page.evaluate(() => window.firstEditor), message(wanted,'editor','editor.toolbar.more'));
        if (evidence) await page.screenshot({path:path.join(evidence,'editor-mobile-' + wanted + '-' + colorScheme + '.png')});
        assert.equal(await page.evaluate(async () => {
          const input = document.querySelector('#song-title');
          const original = input.value;
          await CBLocale.choose('en');
          return input === document.querySelector('#song-title') && input.value === original;
        }),true);
        await page.locator('#mode-edit').evaluate(button => button.click());
        await page.locator('#song-summary').click();
        const field = page.locator('#song-title');
        // The fields unfold with a short animation; a person types and reaches for the globe after it.
        await page.waitForTimeout(400);
        await field.evaluate(input => { input.focus(); input.setSelectionRange(1, 3); });
        await page.waitForFunction(() => document.activeElement?.id === 'song-title');
        const globe = page.locator('#phone-language');
        await globe.click();
        // On a phone the field's keyboard would cover the sheet, so the focus leaves the field while it is open,
        // also when the field asks for it back (a keyboard committing a half-typed word does).
        assert.equal(await page.evaluate(() => document.activeElement.id === 'phone-language' || !!document.activeElement.closest('#phone-language-menu')), true,
          'the globe or its sheet should hold the focus while the language sheet is open');
        await field.evaluate(input => input.focus());
        assert.equal(await page.evaluate(() => document.activeElement.id === 'phone-language' || !!document.activeElement.closest('#phone-language-menu')), true,
          'the field should not take the focus back while the language sheet is open');
        await page.locator('#phone-language-menu [data-locale-choice="ja"]').click();
        assert.deepEqual(await field.evaluate(input =>
          [input === document.activeElement, input.selectionStart, input.selectionEnd]), [true, 1, 3]);
        await page.locator('#more-button').focus();
        await globe.click();
        await page.locator('#phone-language-menu [data-locale-choice="en"]').click();
        assert.equal(await globe.evaluate(button => document.activeElement === button), true,
          'choosing a language after leaving a field should return to the globe');
        // Dismissed without a choice, the field is forgotten: a later keyboard opening returns to the globe.
        await field.evaluate(input => input.focus());
        await globe.click();
        await page.locator('#phone-language-menu').evaluate(sheet => sheet.hidePopover());
        await page.waitForFunction(() => document.querySelector('#phone-language').getAttribute('aria-expanded') === 'false');
        await globe.focus();
        await globe.press('ArrowDown');
        await page.locator('#phone-language-menu [data-locale-choice="en"]').click();
        assert.equal(await globe.evaluate(button => document.activeElement === button), true,
          'a field from a dismissed menu should not be focused again');
        await field.evaluate(input => input.focus());
        await globe.click();
        await page.keyboard.press('Escape');
        assert.equal(await field.evaluate(input => document.activeElement === input), true, 'Escape returns to the field being edited');
        await page.locator('#more-button').focus();
        await globe.click();
        await page.keyboard.press('Escape');
        assert.equal(await globe.evaluate(button => document.activeElement === button), true,
          'Escape after arriving from another control returns to the globe');
      }
      if (!mobile && wanted === 'ja') {
        // A video whose start is not set yet says what to do on the status line; one already in place says
        // nothing, so the line that has to follow the language is this song's.
        await openByEnter(page, SONG_B);
        await page.waitForSelector('#video-frame iframe');
        await page.waitForFunction(() => !!window.firstEditor);
        assert.equal(await page.evaluate(() => window.firstEditor), message(wanted,'editor','editor.toolbar.more'));
        await page.locator('#mode-edit').evaluate(el => el.click());
        await page.locator('#song-summary').click();
        await page.locator('#song-title').fill('Synthetic edit');
        await page.locator('#song-title').evaluate(el => {
          for (let p=el.parentElement; p; p=p.parentElement) if (p.tagName==='DETAILS') p.open=true;
          el.value='Synthetic uncommitted';
          el.focus(); el.setSelectionRange(2,7,'backward');
          window.editedInput=el; window.player=document.querySelector('#video-frame iframe');
        });
        await page.waitForFunction(() => document.querySelector('#status').textContent.includes('YouTube'));
        const previous = page.url();
        assert.equal(await page.locator('html').getAttribute('lang'), 'ja', JSON.stringify(errors));
        await page.locator('[data-locale-menu] summary').click();
        await page.locator('[data-locale-choice="ko"]').click();
        await page.waitForFunction(() => document.documentElement.lang === 'ko');
        assert.equal(page.url(),previous);
        assert.equal(await page.locator('html').getAttribute('lang'),'ko');
        assert.deepEqual(await page.evaluate(() => [window.player===document.querySelector('#video-frame iframe'),document.activeElement===window.editedInput,window.editedInput.value,window.editedInput.selectionStart,window.editedInput.selectionEnd,window.editedInput.selectionDirection]),[true,true,'Synthetic uncommitted',2,7,'backward']);
        const status = await page.locator('#status').textContent();
        assert.ok(status.includes('YouTube') && /[가-힣]/.test(status) && !/[ぁ-ゔ]/.test(status), status);
        const toggle = page.locator('#sticks-toggle');
        const toggleKey = await toggle.getAttribute('aria-expanded') === 'true' ? 'editor.sticks.collapse' : 'editor.sticks.expand';
        assert.equal(await toggle.textContent(),message('ko','editor',toggleKey));
        if (evidence) await page.screenshot({path:path.join(evidence,'editor-preserved.png')});
        await page.locator('#undo').click();
        assert.equal(await page.locator('#song-title').inputValue(), SONG_B.title);
        await page.locator('#redo').click();
        await page.waitForFunction(() => document.querySelector('#song-title').value === 'Synthetic edit');
        await page.reload();
        await page.waitForFunction(() => document.querySelector('#song-title')?.value === 'Synthetic edit');
        console.log('PASS same video, draft, undo, redo, node, focus and backward range; persisted draft and manual language');
        assert.equal(await page.locator('html').getAttribute('lang'),'ko');
        await page.locator('#mode-edit').evaluate(button => button.click());
        const event = page.locator('#timeline .tag[data-kind="note"]').first();
        await event.click();
        await page.locator('#tab-selected').click();
        const field = page.locator('#selected-editor textarea[data-focus="text"]');
        await field.focus();
        const editing = await field.evaluate(async input => {
          input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles:true }));
          input.value = '合成建稿中';
          input.dispatchEvent(new InputEvent('input', { bubbles:true, isComposing:true, data:'稿' }));
          input.setSelectionRange(1,4,'backward');
          await CBLocale.choose('en');
          const result = [document.activeElement === input, input.isConnected, input.value,
            input.selectionStart, input.selectionEnd, input.selectionDirection];
          input.dispatchEvent(new CompositionEvent('compositionend', { bubbles:true, data:input.value }));
          return result;
        });
        assert.deepEqual(editing, [true,true,'合成建稿中',1,4,'backward']);
        assert.ok((await event.textContent()).includes('合成建稿中'));
        console.log('PASS composing an event in the selected panel survives a language switch and commits afterward');
        await page.locator('#grid-open').evaluate(button => button.click());
        await page.locator('#grid-bpm').fill('120');
        await page.locator('#grid-dialog button[value="apply"]').click();
        await page.waitForFunction(() => document.querySelector('#grid-status').textContent.includes('120'));
        await page.locator('#open-share').evaluate(button => button.click());
        const videoKind = page.locator('#share-videos-list select').first();
        await videoKind.evaluate(select => { window.currentVideoKind = select; });
        const before = await page.locator('#grid-status').textContent();
        const groupBefore = await page.locator('#group-preset option').first().textContent();
        await page.evaluate(() => CBLocale.choose('ja'));
        assert.equal(await page.locator('#suggest').textContent(), message('ja', 'editor', 'editor.toolbar.suggest'));
        assert.notEqual(await page.locator('#grid-status').textContent(), before);
        assert.ok((await page.locator('#grid-status').textContent()).includes('120'));
        assert.notEqual(await page.locator('#group-preset option').first().textContent(), groupBefore);
        assert.equal(await page.locator('#metronome-row').getAttribute('title'), message('ja', 'editor', 'editor.beat.metronomeReady'));
        assert.equal(await videoKind.evaluate(select => select === window.currentVideoKind), true);
        assert.equal(await videoKind.locator('option[value="mv"]').textContent(), message('ja', 'editor', 'editor.video.kind.mv'));
        assert.equal(await page.locator('#share-videos-list button').first().textContent(), message('ja', 'editor', 'editor.video.attachment.remove'));
      }
      const knownResize = !mobile && wanted === 'ja';
      assert.deepEqual(withoutEngineErrors(errors, process.env.BROWSER, knownResize),[]);
      await context.close();
    }
    await videoLinkFeedback(browser, origin);
    await acceptance(browser,origin);
  } finally {
    await browser?.close(); server.close(); fs.rmSync(work,{recursive:true,force:true});
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
