'use strict';
const assert = require('node:assert/strict');

const desktop = [
  { width: 1512, height: 827 }, { width: 1280, height: 720 },
  { width: 984, height: 857 }, { width: 1920, height: 1080 },
];
// Short windows: menus have little room below their buttons.
const short = [{ width: 1512, height: 600 }, { width: 1280, height: 560 }];
const phone = { portrait: { width: 390, height: 844 }, landscape: { width: 844, height: 390 } };
// A tablet held either way (an iPad Air's viewport).
const tablet = { portrait: { width: 820, height: 1180 }, landscape: { width: 1180, height: 820 } };
// Headless Playwright WebKit does not paint backdrop-filter in screenshots: a frosted surface (the phone
// video menus) looks as if the page showed through it. Judge such surfaces in Chromium or the iOS Simulator.
const colorSchemes = ['light', 'dark'];
const locales = ['zh-Hans', 'ja', 'en', 'ko'];
const reducedMotion = ['no-preference', 'reduce'];
const common = [
  { viewport: desktop[0], colorScheme: colorSchemes[0], locale: locales[0], reducedMotion: reducedMotion[0] },
  { viewport: desktop[2], colorScheme: colorSchemes[1], locale: locales[2], reducedMotion: reducedMotion[1] },
  { viewport: phone.portrait, colorScheme: colorSchemes[1], locale: locales[1], reducedMotion: reducedMotion[0], isMobile: true, hasTouch: true },
  { viewport: phone.landscape, colorScheme: colorSchemes[0], locale: locales[3], reducedMotion: reducedMotion[1], isMobile: true, hasTouch: true },
];

// Attach before navigation. Call the returned assertion after the last interaction.
function watchPageErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text() + ' ' + message.location().url);
  });
  return () => assert.deepEqual(errors, [], '页面出现错误：' + errors.join('\n'));
}

async function assertAccessibleNames(page) {
  const controls = page.locator('button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]')
    .filter({ visible: true });
  const missing = [];
  for (const control of await controls.all()) {
    // playwright-core exposes the same computed-name matcher used by toHaveAccessibleName.
    // It also covers native inputs without an ARIA role (e.g. password and file).
    const result = await control._expect('to.have.accessible.name', {
      expectedText: [{ regexSource: '\\S', regexFlags: '' }], isNot: false, timeout: 100,
    });
    if (!result.matches) missing.push(await control.evaluate(el => el.outerHTML.split('>')[0] + '>'));
  }
  assert.deepEqual(missing, [], '可见控件缺少读屏名称：' + missing.join('\n'));
}

module.exports = { desktop, short, phone, tablet, colorSchemes, locales, reducedMotion, common, watchPageErrors, assertAccessibleNames };
