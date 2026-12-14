'use strict'; // Draw phone controls without relying on characters that iOS renders as emoji.
const { suite, checkEach, assert, expectAll } = require('./helpers.cjs'),
  { gestureEditor } = require('./fixtures/editor-page.cjs');
const { declarations, splitSelectors, cssQuotes } = require('../tools/check-styles'),
  { editorSource, editorAppSource, t } = require('./fixtures/editor-words');
const { flat } = require('./fixtures/source.cjs'); // The stylesheet and scripts are matched whatever their layout and quotes.
const html = editorSource('page.html'),
  css = flat(cssQuotes(editorSource('editor.css'))),
  app = flat(editorAppSource());
const rules = declarations('editor.css', css);
const phone = '#editor[data-phone][data-ph-seg]',
  wide = '#editor[data-phone="wide"][data-ph-seg]';
const displays = rules.filter(rule => rule.property === 'display');
const defaultHidden = displays.find(
  rule => rule.selector.startsWith('#editor :is(') && rule.selector.includes('.ph-icon') && rule.value === 'none'
);
const styles = new Map();
for (const { selector, property, value, context } of rules) {
  if (context.length) continue;
  for (const part of splitSelectors(selector)) {
    if (!styles.has(part)) styles.set(part, {});
    styles.get(part)[property] = value;
  }
}
function style(selector) {
  assert.ok(styles.has(selector), selector);
  return styles.get(selector);
}
const button = id => (html.match(new RegExp(`<button[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?</button>`)) || [''])[0];
suite
  .test("the bar's keys carry drawn icons, not characters iOS shows as emoji", () => {
    checkEach(['line-prev', 'line-next', 'line-loop'], button, (markup, id) => {
      assert.match(markup, /<svg class="ph-icon[^"]*" viewBox="0 0 24 24" aria-hidden="true" focusable="false">/, id);
      expectAll.doesNotMatch(markup, /[⏮⏭↻▶⏸]/u, id).match(markup, /aria-label="[^"]+"/, id);
    });
    assert.match(button('play'), /id="play-icon"[^>]*>▶</, 'Keep the desktop play glyph alongside the phone icons');
    expectAll.match(button('play'), /ph-play/).match(button('play'), /ph-pause/);
    // "更多" is a drawn mark for computers and phones alike, named for a screen reader; it holds no characters.
    assert.match(
      button('more-button'),
      /aria-label="更多"[^>]*><svg class="more-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">/
    );
    expectAll
      .doesNotMatch(button('more-button').replace(/<[^>]*>/g, ''), /\S/)
      .match(html, /id="phone-back"[^>]*><svg class="ph-icon/);
  })
  .test('keys in the order they are seen: repeat, back a line, play, on a line, then the speed', () => {
    const order = ['line-loop', 'line-prev', 'play', 'line-next', 'rate'].map(id => html.indexOf(`id="${id}"`));
    assert.ok(order.every(i => i > 0));
    assert.deepEqual(
      [...order].sort((a, b) => a - b),
      order
    );
  })
  .test('no inline styles; the drawings are styled from the stylesheet', () => {
    assert.doesNotMatch(html, /\sstyle="/);
    for (const svg of html.match(/<svg[\s\S]*?<\/svg>/g) || [])
      assert.doesNotMatch(svg, /\s(fill|stroke|stroke-width|style)=/, svg.slice(0, 60));
  });
function assertPhoneScope(selector) {
  // A :not() or one :is() option alone cannot restrict a selector to phones.
  let outer = selector;
  while (/\([^()]*\)/.test(outer)) outer = outer.replace(/\([^()]*\)/g, '');
  assert.match(outer, /\[data-phone(?:=|\])/, selector);
}
suite
  .test("a computer sees none of the phone's parts: hidden by default, shown only inside [data-phone]", () => {
    assert.ok(defaultHidden, 'the default hiding rule');
    assert.deepEqual(defaultHidden.context, [], 'hide phone controls at every desktop width');
    for (const part of ['.ph-icon', '.ph-check', '.line-step', '.phone-back'])
      assert.ok(defaultHidden.selector.includes(part), part);
    for (const rule of displays) {
      if (rule === defaultHidden) continue;
      for (const part of splitSelectors(rule.selector)) if (/\.(ph-icon|ph-check)\b/.test(part)) assertPhoneScope(part);
    }
  })
  .test(
    'the no-lyrics line is one element for computers and phones, shown by one rule: watching without lyrics',
    () => {
      assert.match(
        html,
        /<p id="watch-lyrics" class="watch-lyrics"><span id="watch-lyrics-label">[^<]+<\/span><button type="button" id="watch-lyrics-find" aria-describedby="watch-lyrics-label" title="[^"]+">[^<]+<\/button><\/p>/
      );
      assert.doesNotMatch(html, /id="(watch-note|phone-lyrics)"/, 'no second note about lyrics, on any layout');
      assert.doesNotMatch(css, /\.phone-lyrics\b|#watch-note\b/);
      assert.deepEqual(
        displays.filter(rule => /\.watch-lyrics\b/.test(rule.selector)).map(({ selector, value }) => [selector, value]),
        [
          ['#editor .watch-lyrics', 'none'],
          ['#editor[data-mode="watch"][data-lyrics="none"] .watch-lyrics', 'flex'],
          ['#editor[data-mode="watch"] .watch-lyrics:has(~ #timeline-empty:not([hidden]))', 'none'],
        ]
      );
      assert.doesNotMatch(
        app,
        /\$\('watch-lyrics'\)|getElementById\('watch-lyrics'\)/,
        'Let the stylesheet control row visibility'
      );
    }
  )
  .test('the band on a phone grows with what it holds, up to three lines, rather than one fixed height', () => {
    const band = style('#editor[data-phone][data-mode="watch"] .band');
    expectAll
      .equal(band.height, 'auto')
      .match(band['max-height'], /^calc\(3 \* var\(--ph-band-line\)/)
      .doesNotMatch(css, /height: var\(--ph-band\)/);
  })
  .test('landscape watching reserves the measured timing row beside a loaded player', () => {
    const grid = style(
      '#editor[data-phone="wide"][data-mode="watch"][data-video="frame"]:has(#video-panel:not([hidden]))'
    );
    assert.match(grid['grid-template-rows'], /var\(--ph-timing-h/);
    assert.equal(grid['grid-template-areas'], '"video top" "video timing" "video list" "band list" "bar bar"');
  })
  .test('only a landscape player paints the safe strip outside its hit area', () => {
    const strips = rules.filter(rule => rule.property === 'width' && rule.value === 'env(safe-area-inset-left)');
    expectAll
      .equal(strips.length, 1)
      .equal(strips[0].selector, '#editor[data-phone="wide"][data-video="frame"] #video-frame::before');
    const strip = style(strips[0].selector);
    expectAll
      .equal(strip.right, '100%')
      .equal(strip['pointer-events'], 'none')
      .equal(strip['background-color'], 'var(--cb-ink-black)');
    assert.doesNotMatch(css, /box-shadow:[^;}]*safe-area-inset-left/);
  })
  .test('the timing bar height is written only on phones and cleared on leaving', () =>
    assert.match(
      app,
      /if \(root\.dataset\.phone\)\s*root\.style\.setProperty\('--ph-timing-h'[^;]*;\s*else root\.style\.removeProperty\('--ph-timing-h'\)/
    )
  );
suite
  .test('portrait making controls are hidden by default and every making selector is phone-scoped', () => {
    const hide = splitSelectors(defaultHidden.selector.slice('#editor :is('.length, -1));
    for (const id of ['phone-watch', 'phone-language', 'phone-share', 'ph-seg', 'ph-fold', 'phone-mix-tools']) {
      const classes = html.match(new RegExp(`id="${id}"[^>]*class="([^"]+)"|class="([^"]+)"[^>]*id="${id}"`));
      assert.ok(classes && hide.includes('.' + (classes[1] || classes[2])), id);
    }
    for (const selector of makingSelectors) assertPhoneScope(selector);
  })
  .test('portrait making exposes four ordered tabs and history buttons with phone drawings', () => {
    const list = html.match(/<div id="ph-seg"[^>]*role="tablist"[^>]*>([\s\S]*?)<\/div>/)[1];
    const tabs = [...list.matchAll(/<button[^>]*role="tab"[^>]*aria-controls="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
    assert.deepEqual(
      tabs.map(tab => tab[2]),
      ['打点', 'MIX', '这一条', '成员']
    );
    for (const [, panel] of tabs) assert.ok(html.includes(`id="${panel}"`));
    [
      ['undo', '↶'],
      ['redo', '↷'],
    ].forEach(([id, char]) =>
      assert.match(button(id), new RegExp(`<span>${char}</span><svg class="ph-icon ph-stroke" viewBox="0 0 24 24"`))
    );
  })
  .test('selecting during playback or a hold keeps the making panel and timeline in place', () => {
    const select = app.slice(app.indexOf('function select(index)'), app.indexOf('function renderSelected()'));
    assert.match(select, /if \(root\.dataset\.phone && root\.dataset\.phSeg\)/);
    const phone = select.slice(select.indexOf('if (root.dataset.phone')),
      guard = phone.indexOf('if (!transport.paused || state.held.size');
    assert.ok(guard > 0);
    assert.doesNotMatch(phone.slice(0, guard), /seek\(|renderTimeline\(|showTab\(|phoneSeg\(|scrollIntoView\(/);
    assert.match(phone.slice(guard), /return;\s*phoneSeg\('selected'\);[^;]*scrollIntoView\(\{ block: 'nearest' \}\)/s);
  });
const makingCSS = css.split('/* Phone making */')[1],
  makingRules = declarations('editor.css', makingCSS);
const makingSelectors = [...new Set(makingRules.map(rule => rule.selector))].flatMap(splitSelectors);
suite
  .from(
    'recording gestures, context menu suppression and quiet recording feedback are phone-scoped',
    () => gestureEditor(),
    ({ play, buttons }) => {
      play([1, 'pointerdown', 'mix', 1], [2, 'pointerdown', 'call', 2], [3, 'pointerdown', 'call', 3]);
      assert.deepEqual(
        buttons.get('call').captures,
        [2],
        'capture the second finger and ignore another on the same key'
      );
      assert.match(
        app,
        /addEventListener\('contextmenu', event => \{\s*if \(root\.dataset\.phone && event\.target\.closest\('\.stick'\)\) event\.preventDefault\(\)/
      );
      assert.match(app, /status\(statusWord\('editor\.status\.recording\.started'[^;]+brief: !!root\.dataset\.phone/);
      const sticks = style('#editor[data-phone][data-mode="edit"] #sticks');
      expectAll
        .equal(sticks['touch-action'], undefined)
        .equal(style('#editor[data-phone][data-mode="edit"] #sticks .stick')['touch-action'], 'none');
      for (const property of ['-webkit-touch-callout', '-webkit-user-select', 'user-select'])
        assert.equal(sticks[property], 'none', property);
    }
  )
  .test('kind and word-tap keys fit localized labels and retain their minimum target size', () => {
    checkEach(['.editor .kind-sticks > .stick', '.editor .stick.word-tap-button'], style, key => {
      expectAll.equal(key.flex, 'none').equal(key.width, 'max-content').equal(key['min-width'], '5.25rem');
      assert.equal(key['max-width'], 'none');
    });
    assert.doesNotMatch(css, /flex: 0 0 5\.25rem/);
  })
  .from(
    'a loaded portrait player reserves all twelve member and four recording keys',
    () => phone + '[data-video="frame"]',
    loaded => {
      const memberRule = style('#editor[data-phone="tall"][data-ph-seg][data-video="frame"]');
      expectAll.equal(memberRule['--ph-key-h'], 'var(--cb-hit)').match(memberRule['--ph-member-width'], /^clamp\(/);
      const gap = parseFloat(style(phone + ' #sticks').gap);
      assert.match(css, /grid-template-areas: "time time time time time" "loop prev play next rate"/);
      assert.doesNotMatch(
        makingCSS,
        /#editor\[data-phone="tall"\][^{]*\.transport \{[^}]*"loop prev play next time rate"/
      );
      assert.equal(
        style(
          '#editor[data-phone][data-ph-seg="sticks"][data-video="frame"] #stick-row:not(:has(#member-sticks > :nth-child(13)))'
        ).flex,
        'none'
      );
      expectAll
        .equal(style(loaded + ' .ed-lyrics.group')['min-height'], '2.5rem')
        .equal(style(loaded + ' #video-timing')['flex-wrap'], 'nowrap');
      assert.doesNotMatch(makingCSS, /#video-status\.visually-hidden\s*\{/);
      assert.equal(
        style('#editor[data-phone][data-ph-seg] [data-platform="failed"] #video-status')['white-space'],
        'normal'
      );

      for (const [width, viewport, insets] of [
        [390, 664, 0],
        [390, 700, 34],
        [390, 844, 81],
        [430, 932, 93],
      ]) {
        // Two rows of six, measured in CSS px.
        const room = viewport - insets,
          inner = width - 16,
          keyWidth = Math.max(44, (inner - 5 * gap) / 6, Math.min(80, room - 640));
        const columns = Math.floor((inner + gap) / (keyWidth + gap) + 0.00001),
          memberRows = Math.ceil(12 / columns),
          keyboard = 44 + memberRows * (44 + gap);
        const lyrics = room - (width * 9) / 16 - (48 + 45 + 24 + 89 + 46) - keyboard;
        assert.ok(lyrics >= 40, width + '×' + viewport);
      }
    }
  )
  .test('the phone editor keeps playback choices in menus and the paste action in its dialog', () => {
    assert.doesNotMatch(html, /id="(?:video-offer|video-pending|file-videos|video-consent)[-"]/);
    assert.doesNotMatch(css, /video-pending|video-offer|data-offer-list/);
    expectAll
      .match(html, /id="video-more"[^]*?id="video-alternatives"/)
      .match(html, /id="more-menu"[^]*?id="source-videos"/);
    expectAll
      .match(html, /id="video-dialog"[^]*?id="video-load"/)
      .match(html, /id="video-failed-open"[^>]+rel="noopener noreferrer"/);
    assert.match(html, /id="notice"[^]*?id="notice-audio"[^]*?id="notice-video"[^]*?id="notice-external"/);
    assert.equal(style(phone + '[data-video="frame"] #notice').display, 'none');
  })
  .test('making uses a drawn timing disclosure, matching MIX tools and a single-line member name', () => {
    assert.match(button('timing-toggle'), /<span class="chevron"[^>]*>▾<\/span><svg class="ph-icon ph-stroke"/);
    assert.equal(style(phone + ' #timing-toggle > span').display, 'none');
    const toggle = style(phone + ' :is(#ph-fold, #timing-toggle)');
    assert.deepEqual([toggle.width, toggle.height, toggle.background], ['2.75rem', '2.75rem', 'transparent']);
    const mixButton = style(phone + ' #phone-mix-tools button');
    assert.deepEqual(
      [mixButton['min-height'], mixButton['border-radius'], mixButton.background],
      ['var(--cb-hit)', 'var(--cb-radius-control)', 'var(--cb-paper)']
    );
    assert.match(
      style(phone + ' #members li')['grid-template-columns'],
      /var\(--cb-hit\) var\(--cb-hit\) minmax\(0, 1fr\) var\(--cb-hit\)/
    );
    const name = style(phone + ' #members .name span');
    assert.deepEqual([name['white-space'], name.overflow, name['text-overflow']], ['nowrap', 'hidden', 'ellipsis']);
    assert.equal(style(phone + ' #members button')['min-height'], 'var(--cb-hit)');
  })
  .test(
    'the short watch grid moves the band, then the bar, beside the list only beside a loaded landscape player',
    () => {
      const marker = /\[data-ph-(?:bar|band)-right\]/,
        right = rules.filter(rule => marker.test(rule.selector));
      const areas = right.filter(rule => rule.property === 'grid-template-areas');
      assert.ok(areas.some(rule => rule.value.includes('"stage list" "stage bar"')));
      assert.ok(
        areas.some(rule => rule.value.includes('"video band" "video list" "bar bar"')),
        'the band heads the lyrics, the bar keeps the foot'
      );
      const scope = '#editor[data-phone="wide"][data-mode="watch"][data-video="frame"]';
      for (const selector of new Set(
        right.flatMap(rule => splitSelectors(rule.selector)).filter(part => marker.test(part))
      ))
        assert.ok(selector.startsWith(scope), selector);
      assert.equal(
        style(scope + '[data-band="off"]')['--ph-band-row'],
        '0px',
        'Turning off the band must also remove its measured row'
      );
      assert.match(
        flat(editorSource('app-phone.js')),
        /lengthVar\(root, '--ph-band-row'\)/,
        'syncPhoneWatchRows reads the band row from editor.css'
      );
    }
  )
  .test('landscape making reserves two member rows and the four kinds before allocating timeline space', () => {
    const grid = style('#editor[data-phone="wide"][data-mode="edit"][data-ph-seg]');
    assert.equal(
      grid['grid-template-areas'],
      '"stage top" "stage timing" "stage list" "stage bar" "stage tabs" "stage tools"'
    );
    assert.match(grid['grid-template-rows'], /minmax\(0, 1fr\) auto auto minmax\(0, max-content\)/);
    assert.match(
      style(wide + ' #member-sticks:not(:empty)')['grid-template-columns'],
      /repeat\(auto-fill, minmax\(min\(4.5rem, calc\(100% \/ 6 - 2px\)\), 1fr\)\)/
    );
    assert.doesNotMatch(makingCSS, /@media\s*\([^)]*(width|height)/);
  })
  .test('portrait panels take the timeline space only while expanded beside a loaded video', () => {
    const open =
      '#editor[data-phone="tall"][data-video="frame"][data-ph-seg]:not([data-ph-seg="sticks"], [data-sticks="collapsed"])';
    const timeline = style(open + ' .ed-lyrics.group');
    expectAll
      .equal(timeline.flex, '0 0 0')
      .equal(timeline['min-height'], '0')
      .equal(style(open + ' #side-tabs').flex, '1 1 0');
  })
  .test('opening a landscape panel shares the tab row with the list and leaves the timing preference intact', () => {
    const open = wide + ':not([data-ph-seg="sticks"], [data-sticks="collapsed"])';
    assert.match(style(open)['grid-template-areas'], /"stage tabs tools"/);
    assert.equal(
      style(open.replace('[data-ph-seg]', '[data-video="frame"][data-ph-seg]') + ' :is(#timing-bar, .ed-lyrics.group)')
        .display,
      'none'
    );
    assert.equal(style(wide + ' #issues-bar > summary')['min-height'], 'var(--cb-hit)');
    assert.equal(style(wide.replace('[data-ph-seg]', '[data-ph-seg="mix"]') + ' #mix-library')['grid-row'], '2');
  })
  .test('phone welcome keeps the four original actions and hides its short note on desktop', () => {
    const welcome = html.match(/<section[^>]+id="welcome"[\s\S]*?<\/section>/)[0];
    assert.deepEqual(
      [...welcome.matchAll(/data-start="([^"]+)"/g)].map(match => match[1]),
      ['audio', 'video', 'lyrics', 'duration']
    );
    assert.match(welcome, /<p class="phone-audio-note">音频只在本机处理，不会上传。<\/p>/);
    assert.ok(defaultHidden.selector.includes('.phone-audio-note'));
    assert.equal(style(phone + ' #welcome .phone-audio-note').display, 'block');
  })
  .test('word-tap buttons retain desktop text and hide only the shortcut on phones', () => {
    [
      ['next', '记下这个词', '空格'],
      ['finish', '提前结束', 'T'],
      ['cancel', '取消', 'Esc'],
    ].forEach(([id, text, hint]) =>
      assert.ok(
        button('word-tap-' + id).endsWith('>' + text + '<span class="kbd-hint">（' + hint + '）</span></button>')
      )
    );
    const hints = rules.filter(rule => rule.selector.includes('.kbd-hint'));
    expectAll
      .deepEqual([...new Set(hints.map(rule => rule.selector))], ['#editor[data-phone] .kbd-hint'])
      .ok(hints.every(rule => !rule.context.length));
    assert.equal(style('#editor[data-phone] .kbd-hint').display, 'none');
    assert.ok(app.includes("t(root.dataset.phone ? 'editor.wordTap.waitPhone' : 'editor.wordTap.waitDesktop')"));
    assert.ok(app.includes("t(root.dataset.phone ? 'editor.wordTap.saveEarly' : 'editor.wordTap.saveEarlyWithKey')"));
    assert.ok(
      app.includes("t(root.dataset.phone ? 'editor.calibrate.phoneHint' : 'editor.calibrate.desktopHint', { count })")
    );
    assert.equal(t('editor.calibrate.phoneHint', { count: 8 }), '听到“嘀”就点一下这个按钮，共 8 下。');
    assert.equal(t('editor.calibrate.desktopHint', { count: 8 }), '听到“嘀”就按一下空格或这个按钮（共 8 下）…');
    assert.match(app, /const gap = row\.kind === 'gap' \? gapLabel\(row, lines\.length\) : null/);
    assert.match(app, /gap === null \? null : h\('div', \{ class: 'text' \}, gap\)/);
    assert.match(app, /const rowLabel = row\.kind === 'line'[^;]+ : \(?gap \?\? formatTime\(row\.start\)/); // Prettier brackets the ??.
  })
  .rows(
    'only phone editing suppresses stick text selection and the long-press callout',
    () => makingRules.filter(rule => /-webkit-touch-callout|user-select/.test(rule.property)),
    ({ selector }) => assert.equal(selector, '#editor[data-phone][data-mode="edit"] #sticks')
  );
suite.test('the no-player landscape keyboard receives the unused timeline track', () => {
  const rule = style(
    '#editor[data-phone="wide"][data-mode="edit"]:not([data-video="frame"]):is([data-ph-seg="sticks"], [data-ph-seg][data-sticks="collapsed"])'
  );
  assert.equal(rule['grid-template-rows'], '2.75rem auto 0 auto auto minmax(0, 1fr)');
  assert.equal(style(wide + ' :is(#stick-row, #side-tabs)')['grid-area'], 'tools');
});
