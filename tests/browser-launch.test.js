'use strict'; // All browser checks must launch the bundled engines through browser-matrix.cjs.
const { suite, checkEach, assert, ROOT, repoText, tempDirectory, fs, path } = require('./helpers.cjs'),
  { scriptFiles } = require('../tools/files-in');
const { EventEmitter } = require('node:events'),
  { browserInstallHint, launchBrowser, collectPageErrors, engineOwnErrors } = require('./browser-matrix.cjs');
const own = 'tests/browser-matrix.cjs';
// Any `.launch…(` but launchBrowser itself (launch, launchPersistentContext, launchServer, on any object).
const forbidden =
  /\.\s*launch(?!Browser\b)\w*\s*\(|connectOverCDP|executablePath|Google Chrome\.app|CHROME_PATH|channel:\s*['"`](?:chrome|msedge)/;
suite
  .from(
    '浏览器只由 browser-matrix.cjs 的 launchBrowser 启动',
    () => [],
    found => {
      for (const file of scriptFiles(ROOT, 'tests', 'tools')) {
        if (file === own || file === 'tests/browser-launch.test.js') continue;
        repoText(file)
          .split('\n')
          .forEach((line, i) => {
            if (forbidden.test(line)) found.push(`${file}:${i + 1}`);
          });
      }
      assert.deepEqual(
        found,
        [],
        '这些地方自己启动了浏览器或指定了本机 Chrome。请改用 tests/browser-matrix.cjs 的 ' +
          'launchBrowser(pw, engine, chromiumOptions)，它用 playwright-core 自带的 Chromium 和 WebKit：\n' +
          found.join('\n')
      );
    }
  )
  .from(
    '布局报错只由 browser-matrix.cjs 按完整消息识别',
    () => scriptFiles(ROOT, 'tests').filter(file => file.endsWith('-browser.cjs')),
    files => {
      assert.deepEqual(
        files.filter(file => /['"`\/]ResizeObserver loop/.test(repoText(file))),
        [],
        '请使用 browser-matrix.cjs 的 engineOwnErrors 或 withoutEngineErrors，避免漏掉同名页面错误。'
      );
      const known = 'ResizeObserver loop completed with undelivered notifications.';
      checkEach(
        ['webkit', 'chromium'],
        () => new EventEmitter(),
        (page, engine) => {
          const errors = collectPageErrors(page, { ignore: engineOwnErrors(engine) });
          for (const message of [known, 'unexpected ' + known]) page.emit('pageerror', Error(message));
          assert.deepEqual(errors, engine === 'webkit' ? ['unexpected ' + known] : [known, 'unexpected ' + known]);
        }
      );
    }
  )
  .from(
    'launchBrowser 用自带的 Chromium，只把额外参数交给 Chromium',
    () => [],
    async calls => {
      const pw = {
        chromium: { launch: options => calls.push(['chromium', options]) },
        webkit: { launch: options => calls.push(['webkit', options]) },
      };
      await launchBrowser(pw, 'webkit', { args: ['--x'] });
      await launchBrowser(pw, undefined);
      await launchBrowser(pw, 'chromium', { args: ['--x'], channel: 'chrome' });
      assert.deepEqual(calls, [
        ['webkit', undefined],
        ['chromium', { channel: 'chromium' }],
        ['chromium', { args: ['--x'], channel: 'chromium' }],
      ]);
    }
  )
  .test('缺浏览器时给出这份 playwright-core 的安装命令', t => {
    const dir = tempDirectory("playwright core's-", t),
      main = path.join(dir, 'index.js');
    fs.writeFileSync(
      main,
      `module.exports = { chromium: { executablePath: () => ${JSON.stringify(path.join(dir, 'none'))} }, ` +
        'webkit: { executablePath: () => __filename } };'
    );
    assert.equal(
      browserInstallHint(main, ['webkit']),
      '',
      'Recognize installed WebKit in a path with a space and a quote'
    );
    assert.equal(
      browserInstallHint(main, ['chromium', 'webkit']),
      '缺少 playwright-core 自带的浏览器 chromium。请先运行下面的命令安装，再重新检查：\n' +
        `  node '${path.join(dir, 'cli.js').replaceAll("'", "'\\''")}' install --no-shell chromium`
    );
  });
