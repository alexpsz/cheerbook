'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { browserInstallHint } = require('../tests/browser-matrix.cjs');

const root = path.resolve(__dirname, '..');
const tests = path.join(root, 'tests');
const engines = process.argv.includes('--all') ? ['chromium', 'webkit'] : [process.env.BROWSER || 'chromium'];
if (engines.some(engine => !['chromium', 'webkit'].includes(engine))) {
  console.error('BROWSER 请设为 chromium 或 webkit。');
  process.exit(1);
}

let playwright;
try {
  playwright = require.resolve(process.env.PLAYWRIGHT_PATH || 'playwright-core', { paths: [root] });
} catch {
  console.error('找不到 Playwright。请设置 PLAYWRIGHT_PATH=/本机路径/node_modules/playwright-core，再运行 npm run check:browser。');
  process.exit(1);
}
const missing = browserInstallHint(playwright, engines);
if (missing) {
  console.error(missing);
  process.exit(1);
}

const scripts = [];
const marker = /^\/\/ check:browser 手动运行：(.+)$/m;
for (const entry of fs.readdirSync(tests, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.cjs')) continue;
  const file = path.join(entry.parentPath, entry.name);
  const relative = path.relative(root, file);
  const excluded = fs.readFileSync(file, 'utf8').match(marker);
  if (excluded) console.log(`手动运行 ${relative}（${excluded[1]}）`);
  else if (entry.name.endsWith('-browser.cjs')) scripts.push(relative);
}
if (!scripts.length) {
  console.error('tests/ 下没有可运行的 *-browser.cjs，请核对脚本与排除标记。');
  process.exit(1);
}
scripts.sort();
const results = [];
for (const engine of engines) {
  for (const script of scripts) {
    console.log(`运行 ${engine} ${script}`);
    const start = performance.now();
    const run = spawnSync(process.execPath, [script], {
      cwd: root, stdio: 'inherit', env: { ...process.env, BROWSER: engine, PLAYWRIGHT_PATH: playwright },
    });
    const elapsed = ((performance.now() - start) / 1000).toFixed(1);
    const passed = run.status === 0;
    const detail = run.error?.message || run.signal || `退出码 ${run.status}`;
    const line = `${passed ? '通过' : '失败'} ${engine} ${script}（${elapsed} 秒${passed ? '' : '，' + detail}）`;
    results.push({ passed, line });
    console.log(line);
  }
}
const failures = results.filter(result => !result.passed).length;
console.log(`浏览器回归汇总：${results.length} 项，通过 ${results.length - failures}，失败 ${failures}。`);
for (const result of results) console.log(result.line);
process.exitCode = failures ? 1 : 0;
