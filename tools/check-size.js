'use strict';
// 单个源文件不许无限长大（编辑器主文件六千多行、状态互相牵连，改一处碰坏另一处）。
// 规则：site/、lib/、tools/、worker/ 下的 .js 源文件不超过 size-limits.json 的 default 行；
// 已经超过的登记在 over 里，各有自己的上限——只许调低：文件比上限短出 SLACK 行以上时，必须把上限调低。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SLACK = 150;

function inspect(limits, sizes) {
  const problems = [];
  const over = limits.over || {};
  for (const [file, lines] of Object.entries(sizes)) {
    const cap = over[file] ?? limits.default;
    if (lines > cap) {
      problems.push(file in over
        ? `${file} 有 ${lines} 行，超过登记的上限 ${cap}。把新代码放进别的模块，不要调高上限。`
        : `${file} 有 ${lines} 行，超过 ${limits.default} 行。按功能拆成几个模块。`);
    } else if (file in over && lines < cap - SLACK) {
      problems.push(`${file} 已降到 ${lines} 行，请把 size-limits.json 里它的上限从 ${cap} 调低到 ${lines <= limits.default ? '删除这一条' : lines + 50}。`);
    }
  }
  for (const file of Object.keys(over)) {
    if (!(file in sizes)) problems.push(`size-limits.json 登记了不存在的文件 ${file}，请删除这一条。`);
    else if (over[file] <= limits.default) problems.push(`${file} 的上限 ${over[file]} 不高于默认值，请删除这一条。`);
  }
  return problems;
}

function measure(root) {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'site', 'lib', 'tools', 'worker'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(f => f.endsWith('.js') && !f.includes('node_modules/'));
  const sizes = {};
  for (const f of files) {
    const full = path.join(root, f);
    if (fs.existsSync(full)) sizes[f] = fs.readFileSync(full, 'utf8').split('\n').length - 1;
  }
  return sizes;
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const limits = JSON.parse(fs.readFileSync(path.join(root, 'size-limits.json'), 'utf8'));
  const problems = inspect(limits, measure(root));
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log('文件大小检查通过。');
}

module.exports = { inspect, SLACK };
