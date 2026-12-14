'use strict';
const path = require('node:path'),
  { scriptFiles } = require('./files-in');
const { spawn } = require('node:child_process'),
  { once } = require('node:events'),
  { resolvePlaywright, build } = require('../tests/browser-page.cjs');
const root = path.resolve(__dirname, '..');
const engines = process.argv.includes('--all') ? ['chromium', 'webkit'] : [process.env.BROWSER || 'chromium'];
let playwright;
try {
  playwright = resolvePlaywright(engines, 'check:browser');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const scripts = scriptFiles(root, 'tests')
  .filter(file => file.endsWith('-browser.cjs'))
  .sort();
if (!scripts.length) {
  console.error('tests/ 下没有可运行的 *-browser.cjs，请核对脚本。');
  process.exit(1);
}
const queue = scripts
  .flatMap((script, i) =>
    engines.map((engine, j) =>
      // Pair engines per script but report in engine order.
      ({ engine, script, index: j * scripts.length + i })
    )
  )
  .values();
const { out, work } = build(); // Workers serve the same read-only build on independent origins. Custom fixtures build their own.
process.once('exit', () => require('node:fs').rmSync(work, { recursive: true, force: true }));
const results = [];
async function runQueue() {
  for (const { engine, script, index } of queue) {
    console.log(`运行 ${engine} ${script}`);
    const start = performance.now();
    const [code, signal] = await once(
      spawn(process.execPath, [script], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, CHEERBOOK_FIXTURE_SITE: out, BROWSER: engine, PLAYWRIGHT_PATH: playwright },
      }),
      'close'
    ).catch(error => [null, error.message]);
    const elapsed = ((performance.now() - start) / 1000).toFixed(1),
      passed = code === 0,
      detail = signal || `退出码 ${code}`;
    const line = `${passed ? '通过' : '失败'} ${engine} ${script}（${elapsed} 秒${passed ? '' : '，' + detail}）`;
    results[index] = { passed, line };
    console.log(line);
  }
}
const slots = Math.max(1, Math.min(4, Math.floor(require('node:os').availableParallelism() / 2)));
Promise.all(Array.from({ length: slots }, runQueue)).then(() => {
  const failures = results.filter(result => !result.passed).length;
  console.log(`浏览器回归汇总：${results.length} 项，通过 ${results.length - failures}，失败 ${failures}。`);
  for (const result of results) console.log(result.line);
  process.exitCode = failures ? 1 : 0;
});
