#!/usr/bin/env node
'use strict';
// Code layout is prettier's: every script and stylesheet that .prettierignore leaves in must read exactly as prettier
// prints it with .prettierrc.json. The rules and prettier itself come from the checkout this tool is in;
// --root <dir> checks the files of another checkout with them, so CI checks a pull request by the base branch's rules.
const fs = require('node:fs'),
  path = require('node:path'),
  { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util'),
  { quote: quoteText } = require('../lib/contributors');
const TOOLS = path.join(__dirname, '..'),
  CONFIG = path.join(TOOLS, '.prettierrc.json'),
  IGNORE = path.join(TOOLS, '.prettierignore');
// File names come from the checkout under review: quoted, so none can pass for a runner command.
const quote = value => quoteText(value).replaceAll('##[', '#\\u0023[');
const here = path.relative(process.cwd(), TOOLS),
  where = here ? quote(here) : '仓库根目录';

/** The prettier this checkout pins in package.json; anything else would lay the code out differently. */
function loadPrettier() {
  const pinned = JSON.parse(fs.readFileSync(path.join(TOOLS, 'package.json'), 'utf8')).devDependencies?.prettier;
  const install = `请在${where}运行 npm ci --ignore-scripts，装上 package.json 钉住的 prettier ${pinned}，再运行本检查。`;
  let prettier;
  try {
    prettier = require('prettier');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    throw new Error('排版检查没有运行：没有安装 prettier。' + install);
  }
  if (prettier.version !== pinned)
    throw new Error(`排版检查没有运行：装的 prettier 是 ${prettier.version}，不是钉住的 ${pinned}。` + install);
  return prettier;
}

/** Tracked and new (not ignored) files of the checkout whose top is `root`, as repository paths. */
function listFiles(root) {
  const git = args =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  let top, listing;
  try {
    top = fs.realpathSync(git(['rev-parse', '--show-toplevel']).trim());
    listing = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  } catch {
    // A missing path, a file or a folder outside any checkout: all refused below.
  }
  // Inside a checkout but below its top, ls-files would list only part of it, and the paths would not match the rules.
  if (!top || top !== fs.realpathSync(root))
    throw new Error(`排版检查没有运行：${quote(root)} 不是 Git 仓库的根目录。请用 --root 指向要检查的仓库根目录。`);
  const files = [...new Set(listing.split('\0').filter(Boolean))].sort();
  return files.filter(file => fs.lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isFile());
}

/** The files under `root` that the rules put in scope: `checked`, the `unformatted` ones and the `unreadable` ones prettier cannot parse. */
async function inspect(root, prettier = loadPrettier()) {
  const result = { checked: [], unformatted: [], unreadable: [] };
  const files = listFiles(root); // First, so a wrong --root is named before anything is read from it.
  for (const file of files) {
    const asRuled = path.join(TOOLS, file); // Scope and options are decided as if the file were in this checkout.
    const { ignored, inferredParser } = await prettier.getFileInfo(asRuled, { ignorePath: IGNORE });
    if (ignored || !inferredParser) continue;
    result.checked.push(file);
    const options = await prettier.resolveConfig(asRuled, { config: CONFIG, editorconfig: false });
    try {
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      if (await prettier.check(text, { ...options, filepath: asRuled })) continue;
      result.unformatted.push(file);
    } catch (error) {
      result.unreadable.push({ file, message: String(error.message).split('\n')[0] });
    }
  }
  return result;
}

async function main(args) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: { root: { type: 'string' } } }));
  } catch {
    console.error('用法：node tools/check-format.js [--root <要检查的仓库>]');
    return 2;
  }
  const root = path.resolve(values.root ?? TOOLS);
  const { checked, unformatted, unreadable } = await inspect(root);
  for (const { file, message } of unreadable)
    console.error(`${quote(file)} 无法按 prettier 读取：${quote(message)}。请先改正语法。`);
  if (unformatted.length) {
    console.error(`以下 ${unformatted.length} 个文件没有按 .prettierrc.json 排版：`);
    for (const file of unformatted) console.error('  ' + quote(file));
    console.error(
      `改法：在仓库根目录运行 npm ci --ignore-scripts（装上钉住的 prettier），再运行 npx prettier --write ${unformatted.map(quote).join(' ')}` +
        '（个别写法要运行两遍才稳定），提交排版后的文件。'
    );
  }
  if (unformatted.length || unreadable.length) return 1;
  console.log(`排版检查通过：${checked.length} 个文件。`);
  return 0;
}

module.exports = { inspect, listFiles };
if (require.main === module) {
  main(process.argv.slice(2)).then(
    code => {
      process.exitCode = code;
    },
    error => {
      console.error(error.message);
      process.exitCode = 1;
    }
  );
}
