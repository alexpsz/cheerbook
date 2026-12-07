'use strict';
// The phone's look: drawn icons instead of characters iOS turns into emoji, nothing of it on a computer,
// and no inline styles (the CSP forbids them). Reads the page and the stylesheet; synthetic only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { editorSource, editorAppSource, t } = require('./fixtures/editor-words');
const html = editorSource('page.html');
const css = fs.readFileSync(path.join(__dirname, '../site/editor/editor.css'), 'utf8');
const app = editorAppSource();
const button = id => (html.match(new RegExp(`<button[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?</button>`)) || [''])[0];

test('the bar\'s keys carry drawn icons, not characters iOS shows as emoji', () => {
  for (const id of ['line-prev', 'line-next', 'line-loop']) {
    const markup = button(id);
    assert.match(markup, /<svg class="ph-icon[^"]*" viewBox="0 0 24 24" aria-hidden="true" focusable="false">/, id);
    assert.doesNotMatch(markup, /[⏮⏭↻▶⏸]/u, id);
    assert.match(markup, /aria-label="[^"]+"/, id);
  }
  // Play keeps its character for computers and has both drawings for a phone.
  assert.match(button('play'), /id="play-icon"[^>]*>▶</);
  assert.match(button('play'), /ph-play/);
  assert.match(button('play'), /ph-pause/);
  // "更多" is a drawn mark for computers and phones alike, named for a screen reader; it holds no characters.
  assert.match(button('more-button'), /aria-label="更多"[^>]*><svg class="more-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">/);
  assert.doesNotMatch(button('more-button').replace(/<[^>]*>/g, ''), /\S/);
  assert.match(html, /id="phone-back"[^>]*><svg class="ph-icon/);
});

test('keys in the order they are seen: repeat, back a line, play, on a line, then the speed', () => {
  const order = ['line-loop', 'line-prev', 'play', 'line-next', 'rate'].map(id => html.indexOf(`id="${id}"`));
  assert.ok(order.every(i => i > 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('no inline styles; the drawings are styled from the stylesheet', () => {
  assert.doesNotMatch(html, /\sstyle="/);
  for (const svg of html.match(/<svg[\s\S]*?<\/svg>/g) || []) {
    assert.doesNotMatch(svg, /\s(fill|stroke|stroke-width|style)=/, svg.slice(0, 60));
  }
});

test('a computer sees none of the phone\'s parts: hidden by default, shown only inside [data-phone]', () => {
  const hide = css.match(/#editor :is\(([^)]*)\) \{ display: none; \}/);
  assert.ok(hide, 'the default hiding rule');
  for (const part of ['.ph-icon', '.ph-check', '.line-step', '.phone-back']) assert.ok(hide[1].includes(part), part);
  const rules = css.split('}').map(rule => rule.trim()).filter(rule => /\.(ph-icon|ph-check)\b/.test(rule.split('{')[0] || ''));
  for (const rule of rules) {
    const [selector, body = ''] = rule.split('{');
    if (/display:\s*(?!none)/.test(body)) assert.match(selector, /\[data-phone/, selector.trim());
  }
});

test('the no-lyrics line is one element for computers and phones, shown by one rule: watching without lyrics', () => {
  assert.match(html, /<p id="watch-lyrics" class="watch-lyrics"><span id="watch-lyrics-label">[^<]+<\/span><button type="button" id="watch-lyrics-find" aria-describedby="watch-lyrics-label" title="[^"]+">[^<]+<\/button><\/p>/);
  assert.doesNotMatch(html, /id="(watch-note|phone-lyrics)"/, 'no second note about lyrics, on any layout');
  assert.doesNotMatch(css, /\.phone-lyrics\b|#watch-note\b/);
  const rules = css.split('}').map(rule => rule.trim()).filter(rule => /\.watch-lyrics\b/.test(rule.split('{')[0] || ''))
    .map(rule => rule.split('*/').at(-1).split('{').map(part => part.trim()));
  const shown = rules.filter(([, body = '']) => /display:/.test(body));
  assert.deepEqual(shown.map(([selector, body]) => [selector, body.match(/display:\s*([\w-]+)/)[1]]), [
    ['#editor .watch-lyrics', 'none'],
    ['#editor[data-mode="watch"][data-lyrics="none"] .watch-lyrics', 'flex'],
    ['#editor[data-mode="watch"] .watch-lyrics:has(~ #timeline-empty:not([hidden]))', 'none'],
  ]);
  // The script never decides it: no hidden flag or inline display on the line.
  assert.doesNotMatch(app, /\$\('watch-lyrics'\)|getElementById\('watch-lyrics'\)/);
});

test('the band on a phone grows with what it holds, up to three lines, rather than one fixed height', () => {
  const band = css.match(/#editor\[data-phone\]\[data-mode="watch"\] \.band \{([^}]*)\}/);
  assert.ok(band);
  assert.match(band[1], /height: auto/);
  assert.match(band[1], /max-height: calc\(3 \* var\(--ph-band-line\)/);
  assert.doesNotMatch(css, /height: var\(--ph-band\)/);
});

test('landscape watching reserves the measured timing row beside a loaded player', () => {
  const grid = css.match(/#editor\[data-phone="wide"\]\[data-mode="watch"\]\[data-video="frame"\]:has\(#video-panel:not\(\[hidden\]\)\) \{([^}]*)\}/);
  assert.ok(grid);
  assert.match(grid[1], /grid-template-rows:[^;]*var\(--ph-timing-h/);
  // The bar runs along the whole foot, under the player and the list.
  assert.match(grid[1], /grid-template-areas: "video top" "video timing" "video list" "band list" "bar bar"/);
});

test('only a landscape player paints the safe strip outside its hit area', () => {
  const strips = [...css.matchAll(/([^{}]+)\{([^{}]*?width:\s*env\(safe-area-inset-left\);[^{}]*)\}/g)];
  assert.equal(strips.length, 1);
  const [, selector, style] = strips[0];
  assert.equal(selector.split('*/').at(-1).trim(), '#editor[data-phone="wide"][data-video="frame"] #video-frame::before');
  assert.match(style, /right: 100%/);
  assert.match(style, /pointer-events: none/);
  assert.match(style, /background-color: var\(--cb-ink-black\)/);
  assert.doesNotMatch(css, /box-shadow:[^;}]*safe-area-inset-left/);
});

test('the timing bar height is written only on phones and cleared on leaving', () => {
  assert.match(app, /if \(root\.dataset\.phone\)\s*root\.style\.setProperty\('--ph-timing-h'[^;]*;\s*else root\.style\.removeProperty\('--ph-timing-h'\)/);
});

test('portrait making controls are hidden by default and every making selector is phone-scoped', () => {
  const hide = css.match(/#editor :is\(([^)]*)\) \{ display: none; \}/)[1].split(', ');
  for (const id of ['phone-watch', 'phone-language', 'phone-share', 'ph-seg', 'ph-fold', 'phone-mix-tools']) {
    const classes = html.match(new RegExp(`id="${id}"[^>]*class="([^"]+)"|class="([^"]+)"[^>]*id="${id}"`));
    assert.ok(classes && hide.includes('.' + (classes[1] || classes[2])), id);
  }
  const making = css.split('/* Phone making */')[1].replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, group] of making.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    let selectors = group;
    while (/\([^()]*\)/.test(selectors)) selectors = selectors.replace(/\([^()]*\)/g, '');
    for (const selector of selectors.split(',')) {
      assert.match(selector, /\[data-phone/, selector);
    }
  }
});

test('portrait making exposes four ordered tabs and history buttons with phone drawings', () => {
  const list = html.match(/<div id="ph-seg"[^>]*role="tablist"[^>]*>([\s\S]*?)<\/div>/)[1];
  const tabs = [...list.matchAll(/<button[^>]*role="tab"[^>]*aria-controls="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
  assert.deepEqual(tabs.map(tab => tab[2]), ['打点', 'MIX', '这一条', '成员']);
  for (const [, panel] of tabs) assert.ok(html.includes(`id="${panel}"`));
  for (const [id, char] of [['undo', '↶'], ['redo', '↷']]) {
    assert.match(button(id), new RegExp(`<span>${char}</span><svg class="ph-icon ph-stroke" viewBox="0 0 24 24"`));
  }
});

test('selecting during playback or a hold keeps the making panel and timeline in place', () => {
  const select = app.slice(app.indexOf('function select(index)'), app.indexOf('function renderSelected()'));
  assert.match(select, /if \(root\.dataset\.phone && root\.dataset\.phSeg\)/);
  const phone = select.slice(select.indexOf('if (root.dataset.phone'));
  const guard = phone.indexOf('if (!transport.paused || state.held.size');
  assert.ok(guard > 0);
  assert.doesNotMatch(phone.slice(0, guard), /seek\(|renderTimeline\(|showTab\(|phoneSeg\(|scrollIntoView\(/);
  assert.match(phone.slice(guard), /return;\s*phoneSeg\('selected'\);[^;]*scrollIntoView\(\{ block: 'nearest' \}\)/s);
});

const makingCSS = css.split('/* Phone making */')[1];
test('recording gestures, context menu suppression and quiet recording feedback are phone-scoped', () => {
  assert.match(app, /if \(root\.dataset\.phone\) \{[^}]*?setPointerCapture\(event\.pointerId\)/s);
  assert.match(app, /addEventListener\('contextmenu', event => \{\s*if \(root\.dataset\.phone && event\.target\.closest\('\.stick'\)\) event\.preventDefault\(\)/);
  assert.match(app, /status\(statusWord\('editor\.status\.recording\.started'[^\n]+brief: !!root\.dataset\.phone/);
  const rules = makingRule('#editor[data-phone][data-mode="edit"] #sticks');
  assert.doesNotMatch(rules, /touch-action/);
  assert.match(makingRule('#editor[data-phone][data-mode="edit"] #sticks .stick'), /touch-action: none/);
  for (const property of ['-webkit-touch-callout', '-webkit-user-select', 'user-select']) {
    assert.ok(rules.includes(property + ': none;'), property);
  }
});

function makingRule(selector) {
  const start = makingCSS.indexOf(selector + ' {');
  assert.notEqual(start, -1, selector);
  return makingCSS.slice(start + selector.length + 2, makingCSS.indexOf('}', start));
}

test('kind and word-tap keys fit localized labels and retain their minimum target size', () => {
  const sizing = css.match(/\.editor \.kind-sticks > \.stick, \.editor \.stick\.word-tap-button \{([^}]*)\}/);
  assert.ok(sizing, 'both kinds of recording key share the same sizing rule');
  for (const declaration of ['flex: none;', 'width: max-content;', 'min-width: 5.25rem;', 'max-width: none;']) {
    assert.ok(sizing[1].includes(declaration), declaration);
  }
  assert.doesNotMatch(css, /flex: 0 0 5\.25rem/);
});

test('a loaded portrait player reserves all twelve member and four recording keys', () => {
  const phone = '#editor[data-phone][data-ph-seg][data-video="frame"]';
  const memberRule = makingRule('#editor[data-phone="tall"][data-ph-seg][data-video="frame"]');
  assert.match(memberRule, /--ph-key-h: var\(--cb-hit\)/);
  assert.match(memberRule, /--ph-member-width: clamp/);
  const grid = makingRule('#editor[data-phone][data-ph-seg] #sticks');
  const gap = Number(grid.match(/gap: (\d+)px/)[1]);
  assert.match(css, /grid-template-areas: "time time time time time" "loop prev play next rate"/);
  assert.doesNotMatch(makingCSS, /#editor\[data-phone="tall"\][^{]*\.transport \{[^}]*"loop prev play next time rate"/);
  assert.match(makingRule('#editor[data-phone][data-ph-seg="sticks"][data-video="frame"] #stick-row:not(:has(#member-sticks > :nth-child(13)))'), /flex: none/);
  assert.match(makingRule(phone + ' .ed-lyrics.group'), /min-height: 2.5rem/);
  assert.match(makingRule(phone + ' #video-timing'), /flex-wrap: nowrap/);
  assert.doesNotMatch(makingCSS, /#video-status\.visually-hidden\s*\{/);
  assert.match(makingRule('#editor[data-phone][data-ph-seg] [data-platform="failed"] #video-status'), /white-space: normal/);

  // Compact portrait packs the twelve member targets into two rows. All sizes here
  // are CSS pixels at default text size. Actual inset and font metrics need a browser.
  for (const [width, viewport, insets] of [[390, 664, 0], [390, 700, 34], [390, 844, 81], [430, 932, 93]]) {
    const room = viewport - insets, inner = width - 16;
    const keyWidth = Math.max(44, (inner - 5 * gap) / 6, Math.min(80, room - 640));
    const columns = Math.floor((inner + gap) / (keyWidth + gap) + 0.00001);
    const memberRows = Math.ceil(12 / columns);
    const keyboard = 44 + memberRows * (44 + gap);
    const lyrics = room - width * 9 / 16 - (48 + 45 + 24 + 89 + 46) - keyboard;
    assert.ok(lyrics >= 40, width + '×' + viewport);
  }
});

test('the phone editor keeps playback choices in menus and the paste action in its dialog', () => {
  const phone = '#editor[data-phone][data-ph-seg]';
  assert.doesNotMatch(html, /id="(?:video-offer|video-pending|file-videos|video-consent)[-"]/);
  assert.doesNotMatch(css, /video-pending|video-offer|data-offer-list/);
  assert.match(html, /id="video-more"[^]*?id="video-alternatives"/);
  assert.match(html, /id="more-menu"[^]*?id="source-videos"/);
  assert.match(html, /id="video-dialog"[^]*?id="video-load"/);
  assert.match(html, /id="video-failed-open"[^>]+rel="noopener noreferrer"/);
  assert.match(html, /id="notice"[^]*?id="notice-audio"[^]*?id="notice-video"[^]*?id="notice-external"/);
  assert.match(makingRule(phone + '[data-video="frame"] #notice'), /display: none/);
});

test('making uses a drawn timing disclosure, matching MIX tools and a single-line member name', () => {
  const phone = '#editor[data-phone][data-ph-seg]';
  assert.match(button('timing-toggle'), /<span class="chevron"[^>]*>▾<\/span><svg class="ph-icon ph-stroke"/);
  assert.match(makingRule(phone + ' #timing-toggle > span'), /display: none/);
  assert.match(makingRule(phone + ' :is(#ph-fold, #timing-toggle)'), /width: 2.75rem; height: 2.75rem;.*background: transparent/);
  assert.match(makingRule(phone + ' #phone-mix-tools button'), /min-height: var\(--cb-hit\);[^}]+border-radius: var\(--cb-radius-control\);[^}]+background: var\(--cb-paper\)/);
  assert.match(makingRule(phone + ' #members li'), /var\(--cb-hit\) var\(--cb-hit\) minmax\(0, 1fr\) var\(--cb-hit\)/);
  assert.match(makingRule(phone + ' #members .name span'), /white-space: nowrap; overflow: hidden; text-overflow: ellipsis/);
  assert.match(makingRule(phone + ' #members button'), /min-height: var\(--cb-hit\)/);
});

test('the short watch grid moves the band, then the bar, beside the list only beside a loaded landscape player', () => {
  const rules = [...css.matchAll(/([^{}]+\[data-ph-(?:bar|band)-right\][^{}]*)\{([^{}]+)\}/g)];
  assert.ok(rules.some(([, , body]) => body.includes('"stage list" "stage bar"')));
  assert.ok(rules.some(([, , body]) => body.includes('"video band" "video list" "bar bar"')), 'the band heads the lyrics, the bar keeps the foot');
  for (const [, selector] of rules) {
    assert.ok(selector.includes('[data-phone="wide"][data-mode="watch"][data-video="frame"]'), 'scope ' + selector.trim() + ' to a loaded landscape player');
  }
  // The band's row is one length the grid and the measurement share, none with the band switched off.
  assert.match(css, /#editor\[data-phone="wide"\]\[data-mode="watch"\]\[data-video="frame"\]\[data-band="off"\] \{ --ph-band-row: 0px; \}/);
  assert.match(fs.readFileSync(path.join(__dirname, '../site/editor/app-phone.js'), 'utf8'), /lengthVar\(root, '--ph-band-row'\)/, 'syncPhoneWatchRows reads the band row from editor.css');
});

test('landscape making reserves two member rows and the four kinds before allocating timeline space', () => {
  const wide = '#editor[data-phone="wide"][data-ph-seg]';
  const grid = makingRule('#editor[data-phone="wide"][data-mode="edit"][data-ph-seg]');
  assert.match(grid, /"stage top" "stage timing" "stage list" "stage bar" "stage tabs" "stage tools"/);
  assert.match(grid, /minmax\(0, 1fr\) auto auto minmax\(0, max-content\)/);
  assert.match(makingRule(wide + ' #member-sticks:not(:empty)'), /repeat\(auto-fill, minmax\(min\(4.5rem, calc\(100% \/ 6 - 2px\)\), 1fr\)\)/);
  assert.doesNotMatch(makingCSS, /@media\s*\([^)]*(width|height)/);
});

test('portrait panels take the timeline space only while expanded beside a loaded video', () => {
  const open = '#editor[data-phone="tall"][data-video="frame"][data-ph-seg]:not([data-ph-seg="sticks"], [data-sticks="collapsed"])';
  assert.match(makingRule(open + ' .ed-lyrics.group'), /flex: 0 0 0; min-height: 0/);
  assert.match(makingRule(open + ' #side-tabs'), /flex: 1 1 0/);
});

test('opening a landscape panel shares the tab row with the list and leaves the timing preference intact', () => {
  const wide = '#editor[data-phone="wide"][data-ph-seg]';
  const open = wide + ':not([data-ph-seg="sticks"], [data-sticks="collapsed"])';
  assert.match(makingRule(open), /"stage tabs tools"/);
  assert.match(makingRule(open.replace('[data-ph-seg]', '[data-video="frame"][data-ph-seg]') + ' :is(#timing-bar, .ed-lyrics.group)'), /display: none/);
  assert.match(makingRule(wide + ' #issues-bar > summary'), /min-height: var\(--cb-hit\)/);
  assert.match(makingRule(wide.replace('[data-ph-seg]', '[data-ph-seg="mix"]') + ' #mix-library'), /grid-row: 2/);
});

test('phone welcome keeps the four original actions and hides its short note on desktop', () => {
  const welcome = html.match(/<section[^>]+id="welcome"[\s\S]*?<\/section>/)[0];
  assert.deepEqual([...welcome.matchAll(/data-start="([^"]+)"/g)].map(match => match[1]), ['audio', 'video', 'lyrics', 'duration']);
  assert.match(welcome, /<p class="phone-audio-note">音频只在本机处理，不会上传。<\/p>/);
  assert.match(css, /#editor :is\([^)]*\.phone-audio-note[^)]*\) \{ display: none;/);
  assert.match(makingRule('#editor[data-phone][data-ph-seg] #welcome .phone-audio-note'), /display: block/);
});

test('word-tap buttons retain desktop text and hide only the shortcut on phones', () => {
  for (const [id, text, hint] of [['next', '记下这个词', '空格'], ['finish', '提前结束', 'T'], ['cancel', '取消', 'Esc']]) {
    assert.ok(button('word-tap-' + id).endsWith('>' + text + '<span class="kbd-hint">（' + hint + '）</span></button>'));
  }
  const rules = [...css.matchAll(/([^{}]*\.kbd-hint[^{}]*)\{([^{}]+)\}/g)];
  assert.equal(rules.length, 1);
  assert.equal(rules[0][1].trim(), '#editor[data-phone] .kbd-hint');
  assert.match(rules[0][2], /display: none/);
  assert.ok(app.includes("t(root.dataset.phone ? 'editor.wordTap.waitPhone' : 'editor.wordTap.waitDesktop')"));
  assert.ok(app.includes("t(root.dataset.phone ? 'editor.wordTap.saveEarly' : 'editor.wordTap.saveEarlyWithKey')"));
  assert.ok(app.includes("t(root.dataset.phone ? 'editor.calibrate.phoneHint' : 'editor.calibrate.desktopHint', { count })"));
  assert.equal(t('editor.calibrate.phoneHint', { count: 8 }), '听到“嘀”就点一下这个按钮，共 8 下。');
  assert.equal(t('editor.calibrate.desktopHint', { count: 8 }), '听到“嘀”就按一下空格或这个按钮（共 8 下）…');
  assert.match(app, /row\.kind === 'gap' \? gapLabel\(row\) : formatTime\(row\.start\)/);
});

test('only phone editing suppresses stick text selection and the long-press callout', () => {
  for (const [, selector, body] of makingCSS.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
    if (/-webkit-touch-callout|user-select/.test(body)) assert.match(selector, /\[data-phone\]\[data-mode="edit"\] #sticks\s*$/);
  }
});

test('the no-player landscape keyboard receives the unused timeline track', () => {
  const rule = makingRule('#editor[data-phone="wide"][data-mode="edit"]:not([data-video="frame"]):is([data-ph-seg="sticks"], [data-ph-seg][data-sticks="collapsed"])');
  assert.match(rule, /grid-template-rows: 2.75rem auto 0 auto auto minmax\(0, 1fr\)/);
  // In a short viewport without a player: toolbar, single-row transport and tab rail.
  assert.ok(280 - 44 - 45 - 46 >= 3 * 44 + 2 * 2);
});
