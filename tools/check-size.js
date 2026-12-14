'use strict'; // size-limits.json 限制单个脚本的行数，已超限的文件只能调低上限。
const fs = require('node:fs'),
  path = require('node:path'),
  { execFileSync } = require('node:child_process');
const SLACK = 150;
function inspect(limits, sizes) {
  const problems = [],
    over = limits.over || {};
  for (const [file, lines] of Object.entries(sizes)) {
    const cap = over[file] ?? limits.default;
    if (lines > cap) {
      problems.push(
        file in over
          ? `${file} 有 ${lines} 行，超过登记的上限 ${cap}。把新代码放进别的模块，不要调高上限。`
          : `${file} 有 ${lines} 行，超过 ${limits.default} 行。按功能拆成几个模块。`
      );
    } else if (file in over && lines < cap - SLACK) {
      problems.push(
        `${file} 已降到 ${lines} 行，请把 size-limits.json 里它的上限从 ${cap} 调低到 ${lines <= limits.default ? '删除这一条' : lines + 50}。`
      );
    }
  }
  for (const file of Object.keys(over)) {
    if (!(file in sizes)) problems.push(`size-limits.json 登记了不存在的文件 ${file}，请删除这一条。`);
    else if (over[file] <= limits.default) problems.push(`${file} 的上限 ${over[file]} 不高于默认值，请删除这一条。`);
  }
  return problems;
}
const SCRIPT = /\.[cm]?js$/; // Scripts in every module flavour: .js, .cjs and .mjs.
function measure(root) {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'site', 'lib', 'tools', 'worker'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(f => SCRIPT.test(f) && !f.includes('node_modules/'));
  const sizes = {};
  for (const f of files) {
    const full = path.join(root, f);
    if (fs.existsSync(full)) sizes[f] = fs.readFileSync(full, 'utf8').split('\n').length - 1;
  }
  return sizes;
}
if (require.main === module) {
  const root = path.join(__dirname, '..'),
    limits = JSON.parse(fs.readFileSync(path.join(root, 'size-limits.json'), 'utf8'));
  const problems = inspect(limits, measure(root));
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log('文件大小检查通过。');
}
module.exports = { inspect, measure, SLACK };
