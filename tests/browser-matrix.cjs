'use strict';
const { catalogMessages, assert, fs, path } = require('./helpers.cjs');
const desktop = [
  // Largest window on a 2560px display, maximized at 100% scaling.
  { width: 1512, height: 827 },
  { width: 1280, height: 720 },
  { width: 984, height: 857 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1272 },
];
const short = [
  { width: 1512, height: 600 },
  { width: 1280, height: 560 },
]; // Little room below menu buttons.
// A narrow window that is still a computer's: the editor's toolbar has no room for one line while making.
const narrow = [{ width: 700, height: 800 }],
  phone = { portrait: { width: 390, height: 844 }, landscape: { width: 844, height: 390 } };
const safari = { toolbar: { width: 874, height: 350 }, tabs: { width: 874, height: 292 } }; // Safari's tab bar cuts 350px to 292px at rest.
const sharing = { desktop: { width: 1280, height: 800 }, locale: 'zh-CN' };
const shortPhoneLandscape = { ...safari.tabs, height: 280 },
  safariInsets = { side: 59, bottom: 21 };
const tablet = { portrait: { width: 820, height: 1180 }, landscape: { width: 1180, height: 820 } }; // iPad Air viewport in both orientations.
const colorSchemes = ['light', 'dark'],
  locales = ['zh-Hans', 'ja', 'en', 'ko']; // WebKit screenshots lack backdrop-filter. Check Chromium or iOS.
const reducedMotion = ['no-preference', 'reduce'],
  contrast = ['no-preference', 'more'];
const chineseViewport = viewport =>
  Object.values(phone).includes(viewport)
    ? { viewport, locale: 'zh-CN', isMobile: true, hasTouch: true }
    : { viewport, locale: 'zh-CN' };
const common = [
  { viewport: desktop[0], colorScheme: colorSchemes[0], locale: locales[0], reducedMotion: reducedMotion[0] },
  { viewport: desktop[2], colorScheme: colorSchemes[1], locale: locales[2], reducedMotion: reducedMotion[1] },
  {
    viewport: phone.portrait,
    colorScheme: colorSchemes[1],
    locale: locales[1],
    reducedMotion: reducedMotion[0],
    isMobile: true,
    hasTouch: true,
  },
  {
    viewport: phone.landscape,
    colorScheme: colorSchemes[0],
    locale: locales[3],
    reducedMotion: reducedMotion[1],
    isMobile: true,
    hasTouch: true,
  },
];
const WEBKIT_RESIZE_LOOP = 'ResizeObserver loop completed with undelivered notifications.'; // Exempt only WebKit's known video ResizeObserver case.
const engineOwnErrors = (engine, when = true) => (engine === 'webkit' && when ? [WEBKIT_RESIZE_LOOP] : []);
/** The collected page errors without the ones the engine is known to report by itself. */
const withoutEngineErrors = (errors, engine, when = true) =>
  errors.filter(text => !engineOwnErrors(engine, when).includes(text));
// Chinese source strings pair with translations carrying their source revision in { src, text }.
const phrase = (locale, namespace, key) => {
  const entry = catalogMessages(locale, namespace)[key];
  return entry.text ?? entry;
};
/** Attach before navigation. Only the failed requests simulated by a scenario may be excluded. */
function scriptErrors(page, errors = [], ignore = []) {
  page.on('pageerror', error => {
    if (!ignore.includes(error.message)) errors.push(error.message);
  });
  return errors;
}
function collectPageErrors(page, { ignore, expectedFailure } = {}) {
  const errors = scriptErrors(page, [], ignore);
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const { url } = message.location();
    if (!expectedFailure?.(url)) errors.push(message.text() + ' ' + url);
  });
  return errors;
}
function watchPageErrors(page, options) {
  const errors = collectPageErrors(page, options);
  return () => assert.deepEqual(errors, [], '页面出现错误：' + errors.join('\n'));
}
async function assertAccessibleNames(page) {
  const controls = page
    .locator(
      'button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]'
    )
    .filter({ visible: true });
  const missing = [];
  for (const control of await controls.all()) {
    const result = await control._expect('to.have.accessible.name', {
      // Use the browser's rules for hidden controls and labels.
      expectedText: [{ regexSource: '\\S', regexFlags: '' }],
      isNot: false,
      timeout: 100,
    });
    if (!result.matches) missing.push(await control.evaluate(el => el.outerHTML.split('>')[0] + '>'));
  }
  assert.deepEqual(missing, [], '可见控件缺少读屏名称：' + missing.join('\n'));
}
/** Launch only Playwright's bundled browsers. Chromium uses the full browser in new headless mode. */
const launchBrowser = (pw, engine, chromiumOptions = {}) =>
  engine === 'webkit' ? pw.webkit.launch() : pw.chromium.launch({ ...chromiumOptions, channel: 'chromium' });
/** Diagnose missing browsers using the same playwright-core installation that will run the test. */
function browserInstallHint(playwright, engines) {
  const pw = require(playwright),
    missing = engines.filter(engine => !fs.existsSync(pw[engine].executablePath()));
  if (!missing.length) return '';
  const cli = `'${path.join(path.dirname(playwright), 'cli.js').replaceAll("'", "'\\''")}'`;
  return (
    `缺少 playwright-core 自带的浏览器 ${missing.join('、')}。请先运行下面的命令安装，再重新检查：\n` +
    `  node ${cli} install --no-shell ${missing.join(' ')}`
  );
}
/** The playwright-core path `npm run <command>` runs `engines` with; throws saying what to set or install. */
function resolvePlaywright(engines, command) {
  if (engines.some(engine => !['chromium', 'webkit'].includes(engine)))
    throw Error('BROWSER 请设为 chromium 或 webkit。');
  let playwright;
  try {
    playwright = require.resolve(process.env.PLAYWRIGHT_PATH || 'playwright-core', {
      paths: [path.resolve(__dirname, '..')],
    });
  } catch {
    throw Error(
      `找不到 Playwright。请设置 PLAYWRIGHT_PATH=/本机路径/node_modules/playwright-core，再运行 npm run ${command}。`
    );
  }
  const missing = browserInstallHint(playwright, engines);
  if (missing) throw Error(missing);
  return playwright;
}
module.exports = {
  sharing,
  desktop,
  short,
  narrow,
  phone,
  safari,
  shortPhoneLandscape,
  safariInsets,
  tablet,
  colorSchemes,
  locales,
  reducedMotion,
  contrast,
  common,
  chineseViewport,
  phrase,
  engineOwnErrors,
  withoutEngineErrors,
  scriptErrors,
  collectPageErrors,
  watchPageErrors,
  assertAccessibleNames,
  launchBrowser,
  browserInstallHint,
  resolvePlaywright,
};
