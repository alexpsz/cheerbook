'use strict';
// The phone's look: drawn icons instead of characters iOS turns into emoji, nothing of it on a computer,
// and no inline styles (the CSP forbids them). Reads the page and the stylesheet; synthetic only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../site/editor/page.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../site/editor/editor.css'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../site/editor/app.js'), 'utf8');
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
  assert.match(button('more-button'), /<span>更多<\/span><svg class="ph-icon/);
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
  for (const part of ['.ph-icon', '.ph-check', '.phone-lyrics', '.line-step', '.phone-back']) assert.ok(hide[1].includes(part), part);
  const rules = css.split('}').map(rule => rule.trim()).filter(rule => /\.(ph-icon|ph-check|phone-lyrics)\b/.test(rule.split('{')[0] || ''));
  for (const rule of rules) {
    const [selector, body = ''] = rule.split('{');
    if (/display:\s*(?!none)/.test(body)) assert.match(selector, /\[data-phone/, selector.trim());
  }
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
  assert.match(grid[1], /grid-template-areas: "video top" "video timing" "video list" "band list" "bar list"/);
});

test('only the landscape watch player paints a shadow into the left safe area', () => {
  const shadows = [...css.matchAll(/([^{}]+)\{[^{}]*?box-shadow:\s*[^;}]*safe-area-inset-left[^;}]*[;}]/g)];
  assert.ok(shadows.length);
  for (const [, selectors] of shadows) {
    for (const selector of selectors.split(',')) {
      assert.match(selector, /#editor\[data-phone="wide"\]\[data-mode="watch"\]\[data-video="frame"\] #video-frame\s*$/);
    }
  }
});

test('the timing bar height is written only on phones and cleared on leaving', () => {
  assert.match(app, /if \(root\.dataset\.phone\)\s*root\.style\.setProperty\('--ph-timing-h'[^;]*;\s*else root\.style\.removeProperty\('--ph-timing-h'\)/);
});
