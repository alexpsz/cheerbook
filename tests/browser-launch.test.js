'use strict';
// Browser checks start their browser only through launchBrowser in tests/browser-matrix.cjs, so every one of
// them runs the browsers playwright-core brings and none starts an installed Google Chrome.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const own = 'tests/browser-matrix.cjs';
// Any `.launch…(` but launchBrowser itself (launch, launchPersistentContext, launchServer, on any object).
const forbidden = /\.\s*launch(?!Browser\b)\w*\s*\(|connectOverCDP|executablePath|Google Chrome\.app|CHROME_PATH|channel:\s*['"`](?:chrome|msedge)/;

function scripts() {
  return ['tests', 'tools'].flatMap(dir => fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(?:c?js|mjs)$/.test(entry.name))
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')))
    .filter(file => file !== own && file !== 'tests/browser-launch.test.js');
}

test('浏览器只由 browser-matrix.cjs 的 launchBrowser 启动', () => {
  const found = [];
  for (const file of scripts()) {
    fs.readFileSync(path.join(root, file), 'utf8').split('\n').forEach((line, i) => {
      if (forbidden.test(line)) found.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(found, [], '这些地方自己启动了浏览器或指定了本机 Chrome。请改用 tests/browser-matrix.cjs 的 '
    + 'launchBrowser(pw, engine, chromiumOptions)，它用 playwright-core 自带的 Chromium 和 WebKit：\n' + found.join('\n'));
});

test('launchBrowser 用自带的 Chromium，只把额外参数交给 Chromium', async () => {
  const { launchBrowser } = require('./browser-matrix.cjs');
  const calls = [];
  const pw = { chromium: { launch: options => calls.push(['chromium', options]) }, webkit: { launch: options => calls.push(['webkit', options]) } };
  await launchBrowser(pw, 'webkit', { args: ['--x'] });
  await launchBrowser(pw, undefined);
  await launchBrowser(pw, 'chromium', { args: ['--x'], channel: 'chrome' });
  assert.deepEqual(calls, [['webkit', undefined], ['chromium', { channel: 'chromium' }], ['chromium', { args: ['--x'], channel: 'chromium' }]]);
});

test('缺浏览器时给出这份 playwright-core 的安装命令', t => {
  const { browserInstallHint } = require('./browser-matrix.cjs');
  // A space and a quote in the folder: the command must still paste into a shell as one path.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "playwright core's-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const main = path.join(dir, 'index.js');
  fs.writeFileSync(main, `module.exports = { chromium: { executablePath: () => ${JSON.stringify(path.join(dir, 'none'))} }, `
    + 'webkit: { executablePath: () => __filename } };');
  assert.equal(browserInstallHint(main, ['webkit']), '');
  assert.equal(browserInstallHint(main, ['chromium', 'webkit']), '缺少 playwright-core 自带的浏览器 chromium。请先运行下面的命令安装，再重新检查：\n'
    + `  node '${path.join(dir, 'cli.js').replaceAll("'", "'\\''")}' install --no-shell chromium`);
});
