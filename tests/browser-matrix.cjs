'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// The last is a big monitor (a 2560-pixel-wide screen at 100%, browser window maximised): watching, the list keeps
// its width there and the page widens so the player takes the rest, (nearly) the full height of its row.
const desktop = [
  { width: 1512, height: 827 }, { width: 1280, height: 720 },
  { width: 984, height: 857 }, { width: 1920, height: 1080 },
  { width: 2560, height: 1272 },
];
// Short windows: menus have little room below their buttons.
const short = [{ width: 1512, height: 600 }, { width: 1280, height: 560 }];
// A narrow window that is still a computer's: the editor's toolbar has no room for one line while making.
const narrow = [{ width: 700, height: 800 }];
const phone = { portrait: { width: 390, height: 844 }, landscape: { width: 844, height: 390 } };
// A phone held sideways in Safari, as it really is (an iPhone Pro, 874 wide): on a page that does not scroll the
// toolbar never goes away, so the page gets 350px with the toolbar alone and 292px with the tab bar under it.
// Its safe areas are the notch's sides and the home bar's strip (headless browsers have none: write them in).
const safari = { toolbar: { width: 874, height: 350 }, tabs: { width: 874, height: 292 } };
const safariInsets = { side: 59, bottom: 21 };
// A tablet held either way (an iPad Air's viewport).
const tablet = { portrait: { width: 820, height: 1180 }, landscape: { width: 1180, height: 820 } };
// Headless Playwright WebKit does not paint backdrop-filter in screenshots: a frosted surface (the phone
// video menus) looks as if the page showed through it. Judge such surfaces in Chromium or the iOS Simulator.
const colorSchemes = ['light', 'dark'];
const locales = ['zh-Hans', 'ja', 'en', 'ko'];
const reducedMotion = ['no-preference', 'reduce'];
const contrast = ['no-preference', 'more'];
const common = [
  { viewport: desktop[0], colorScheme: colorSchemes[0], locale: locales[0], reducedMotion: reducedMotion[0] },
  { viewport: desktop[2], colorScheme: colorSchemes[1], locale: locales[2], reducedMotion: reducedMotion[1] },
  { viewport: phone.portrait, colorScheme: colorSchemes[1], locale: locales[1], reducedMotion: reducedMotion[0], isMobile: true, hasTouch: true },
  { viewport: phone.landscape, colorScheme: colorSchemes[0], locale: locales[3], reducedMotion: reducedMotion[1], isMobile: true, hasTouch: true },
];

// The one page error an engine reports by itself: WebKit's ResizeObserver loop while the editor lays out
// a video (it did before any of the features these regressions hold, and nothing on the page breaks).
// Chromium never reports it, so there it counts as an error like any other. A regression that meets it
// takes it from here, and may narrow it further to the one case where it is known (`when`).
const WEBKIT_RESIZE_LOOP = 'ResizeObserver loop completed with undelivered notifications.';
const engineOwnErrors = (engine, when = true) => (engine === 'webkit' && when ? [WEBKIT_RESIZE_LOOP] : []);
/** The collected page errors without the ones the engine is known to report by itself. */
const withoutEngineErrors = (errors, engine, when = true) => errors.filter(text => !engineOwnErrors(engine, when).includes(text));

// A catalogue's words in `locale`: Chinese is the source (a string); a translation is kept with the source it
// was made from ({ src, text }).
const phrase = (locale, namespace, key) => { const entry = require(`../i18n/${locale}/${namespace}.json`).messages[key]; return entry.text ?? entry; };

// Attach before navigation. Call the returned assertion after the last interaction.
// `ignore` lists exact page error messages to pass over: engineOwnErrors(engine), nothing a page of ours throws.
function watchPageErrors(page, { ignore = [] } = {}) {
  const errors = [];
  page.on('pageerror', error => { if (!ignore.includes(error.message)) errors.push(error.message); });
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

// The browsers are the ones playwright-core brings (browserInstallHint names the install command), never an
// installed Google Chrome. Chromium runs as the full browser in its new headless mode (channel 'chromium'), the
// nearest to Chrome. `chromiumOptions` adds launch options that only Chromium takes.
function launchBrowser(pw, engine, chromiumOptions = {}) {
  return engine === 'webkit' ? pw.webkit.launch() : pw.chromium.launch({ ...chromiumOptions, channel: 'chromium' });
}

// Checked before a run, so a missing browser comes with the install command of this playwright-core: Playwright's
// own message names `npx playwright`, which may fetch another version that wants other browsers. `playwright` is
// the path require.resolve gives for playwright-core; returns '' when every engine's browser is there.
function browserInstallHint(playwright, engines) {
  const pw = require(playwright);
  const missing = engines.filter(engine => !fs.existsSync(pw[engine].executablePath()));
  if (!missing.length) return '';
  const cli = `'${path.join(path.dirname(playwright), 'cli.js').replaceAll("'", "'\\''")}'`;
  return `缺少 playwright-core 自带的浏览器 ${missing.join('、')}。请先运行下面的命令安装，再重新检查：\n`
    + `  node ${cli} install --no-shell ${missing.join(' ')}`;
}

/** The playwright-core path `npm run <command>` runs `engines` with; throws saying what to set or install. */
function resolvePlaywright(engines, command) {
  if (engines.some(engine => !['chromium', 'webkit'].includes(engine))) throw Error('BROWSER 请设为 chromium 或 webkit。');
  let playwright;
  try { playwright = require.resolve(process.env.PLAYWRIGHT_PATH || 'playwright-core', { paths: [path.resolve(__dirname, '..')] }); }
  catch { throw Error(`找不到 Playwright。请设置 PLAYWRIGHT_PATH=/本机路径/node_modules/playwright-core，再运行 npm run ${command}。`); }
  const missing = browserInstallHint(playwright, engines);
  if (missing) throw Error(missing);
  return playwright;
}

module.exports = { desktop, short, narrow, phone, safari, safariInsets, tablet, colorSchemes, locales, reducedMotion, contrast, common, phrase, engineOwnErrors, withoutEngineErrors, watchPageErrors, assertAccessibleNames, launchBrowser, browserInstallHint, resolvePlaywright };
