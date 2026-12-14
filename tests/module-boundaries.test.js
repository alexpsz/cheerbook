'use strict';
// lib/ travels as it is into the submission service, the browser bundle and the player's copy, so it may only name
// files in lib/ and node: modules. The submission service bundles every file worker/index.js reaches, and the
// Workers runtime has no __dirname or __filename: a module that uses them fails as soon as it loads.
const { suite, assert, ROOT, fs, path, repoText } = require('./helpers.cjs'),
  { maskLiterals } = require('../tools/check-cjk');
const { quote } = require('../lib/paths');
// Each way a module can find its own file or load another one past the scanner: the CommonJS locals and their global
// copies, import.meta, and the fields of `module` that hold its path or its own require.
const LOCATORS = new RegExp(
  [
    String.raw`(?<![.\w$])(?:(?:globalThis|global)\s*\.\s*)?(?:__dirname|__filename)(?![\w$])`,
    String.raw`(?<![.\w$])import\s*\.\s*meta(?![\w$])`,
    String.raw`(?<![.\w$])module\s*\.\s*(?:require|path|paths|filename|parent)(?![\w$])`,
  ].join('|'),
  'g'
);
/** The module names a source file refers to, references a bundler cannot follow, and its file-locating globals. */
function references(source) {
  const code = maskLiterals(source),
    names = [],
    unreadable = []; // Masking keeps columns, so an index in code is one in source.
  const quoted = start => {
    const rule = /\s*(['"])([^'"\\\n]*)\1/y;
    rule.lastIndex = start;
    const match = rule.exec(source);
    return match && { name: match[2], end: rule.lastIndex };
  };
  for (const { 0: word, index } of code.matchAll(/(?<![.\w$])(?:require|import|from)(?![\w$])/g)) {
    const end = index + word.length,
      rest = code.slice(end);
    if (word === 'import' && /^\s*\./.test(rest)) continue; // import.meta is reported with the locators.
    if (word === 'from' || (word === 'import' && !/^\s*\(/.test(rest))) {
      // import … from '…' and import '…'.
      const found = quoted(end);
      if (found) names.push(found.name);
      continue;
    }
    const open = /^\s*\(/.exec(rest),
      found = open && quoted(end + open[0].length);
    if (found && /^\s*\)/.test(code.slice(found.end))) names.push(found.name);
    else unreadable.push(word === 'require' ? 'require' : 'import()');
  }
  return {
    names,
    unreadable,
    located: [...new Set((code.match(LOCATORS) ?? []).map(found => found.replace(/\s+/g, '')))],
  };
}
const repoPath = file => path.relative(ROOT, file).split(path.sep).join('/');
const relative = name => /^\.\.?\//.test(name);
/** Resolve a relative name as the bundler does: the file itself, with an extension added, or a folder's index.js. */
function resolve(from, name) {
  const base = path.resolve(path.dirname(path.join(ROOT, from)), name);
  const found = ['', '.js', '.cjs', '.mjs', '.json', '/index.js']
    .map(ext => base + ext)
    .find(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
  return found && repoPath(found);
}
function libFiles(dir = 'lib') {
  return fs
    .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap(entry =>
      entry.isDirectory()
        ? libFiles(dir + '/' + entry.name)
        : /\.[cm]?js$/.test(entry.name)
          ? [dir + '/' + entry.name]
          : []
    )
    .sort();
}
suite.test('the reference scanner reads names in code only and flags references a bundler cannot follow', () => {
  const source = [
    "const a = require('./a'), b = require( \"node:fs\" ); // require('../tools/comment')",
    "import c, { d } from '../spec/x.json' with { type: 'json' }; import './side.js'; export * from './again.js';",
    "const text = \"require('../tools/string')\", re = /require\\('\\.\\.\\/tools\\/regex'\\)/, from = Array.from([]);",
    'const later = require(name), lazy = import(`./${name}`), here = __dirname + __filename, url = import.meta.url;',
    "const tool = module.require('../tools/x'), dir = module.path, self = module . filename, root = globalThis.__dirname;",
    'module.exports = { exports: module.exports, own: obj.module.path, name: global.__filename };',
  ].join('\n');
  assert.deepEqual(references(source), {
    names: ['./a', 'node:fs', '../spec/x.json', './side.js', './again.js'],
    unreadable: ['require', 'import()'],
    located: [
      '__dirname',
      '__filename',
      'import.meta',
      'module.require',
      'module.path',
      'module.filename',
      'globalThis.__dirname',
      'global.__filename',
    ],
  });
});
suite.test('lib/ refers only to files in lib/ and to node: modules', () => {
  const problems = [],
    seen = new Set();
  // No file in lib/ refers outside lib/ today, so there is no exception to list.
  for (const file of libFiles()) {
    const { names, unreadable, located } = references(repoText(file));
    for (const name of names) {
      seen.add(name);
      if (name.startsWith('node:')) continue;
      const target = relative(name) ? resolve(file, name) : null;
      if (target?.startsWith('lib/')) continue;
      problems.push(
        `${file} 引用了 ${quote(name)}${target ? `（${target}）` : relative(name) ? '（找不到这个文件）' : ''}，指到了 lib/ 以外。` +
          'lib/ 会原样放进投稿服务、网页编辑器和映场，只能引用 lib/ 里的文件和 node: 内置模块；需要仓库里别的代码或数据时，请在 tools/ 的 Node 入口读好，再作为参数传给 lib/ 的函数。'
      );
    }
    for (const word of unreadable)
      problems.push(
        `${file} 的 ${word} 没有直接写出路径，打包时看不出它要引用什么。请改成 ${word}('./文件名') 这样直接写出 lib/ 里的文件。`
      );
    for (const word of located)
      problems.push(
        `${file} 用了 ${word}，靠它找文件或载入模块就会读到 lib/ 以外。请让调用方把路径或读好的内容作为参数传进来。`
      );
  }
  assert.deepEqual(problems, []);
  for (const name of ['./cheer', './paths', 'node:fs']) assert.ok(seen.has(name), `扫描应当读到 lib/ 里的引用 ${name}`);
});
suite.test(
  'the submission service reaches only worker/, lib/ and spec/ files, and none of them use __dirname or __filename',
  () => {
    const ALLOWED = ['worker/', 'lib/', 'spec/'],
      packages = Object.keys(JSON.parse(repoText('worker', 'package.json')).dependencies);
    const START = 'worker/index.js',
      trail = new Map([[START, [START]]]),
      queue = [START],
      problems = [];
    while (queue.length) {
      const file = queue.shift(),
        via = trail.get(file).join(' → ');
      if (!/\.[cm]?js$/.test(file)) continue; // JSON data refers to nothing.
      const { names, unreadable, located } = references(repoText(file));
      for (const word of located)
        problems.push(
          `${file} 用了 ${word}（引用链：${via}）。Workers 运行时没有 __dirname、__filename 和 module 的路径字段，打包也跟不进 module.require，投稿服务一载入就会崩溃。请让调用方把路径或读好的内容作为参数传进来。`
        );
      for (const word of unreadable)
        problems.push(
          `${file} 的 ${word} 没有直接写出路径（引用链：${via}），打包时看不出它要引用什么。请直接写出要引用的文件。`
        );
      for (const name of names) {
        if (
          name.startsWith('node:') ||
          (!relative(name) && packages.some(pkg => name === pkg || name.startsWith(pkg + '/')))
        )
          continue;
        if (!relative(name)) {
          problems.push(
            `${file} 引用了 ${quote(name)}（引用链：${via}），它不是 worker/package.json 里的依赖，也不是 node: 内置模块。请把它加进 worker/package.json，或改用仓库里的文件。`
          );
          continue;
        }
        const target = resolve(file, name);
        if (!target) {
          problems.push(`${file} 引用的 ${quote(name)} 找不到（引用链：${via}）。`);
          continue;
        }
        if (!ALLOWED.some(dir => target.startsWith(dir)) || target.split('/').includes('node_modules')) {
          problems.push(
            `${file} 引用了 ${quote(name)}，投稿服务因此会带上 ${target}（引用链：${via}）。投稿服务只能用 worker/、lib/、spec/ 里的文件，` +
              `${target.startsWith('tools/') ? 'tools/ 不在投稿服务和公开导出的部署范围里，打包会失败' : '其他目录不随投稿服务部署'}。请把这部分逻辑放回 Node 入口，或移进 lib/ 并只引用 lib/ 里的文件。`
          );
          continue;
        }
        if (!trail.has(target)) {
          trail.set(target, [...trail.get(file), target]);
          queue.push(target);
        }
      }
    }
    assert.deepEqual(problems, []);
    for (const file of ['worker/chart.js', 'lib/library.js', 'lib/cheer.js', 'spec/cheer.schema.json'])
      assert.ok(trail.has(file), `从 ${START} 出发应当走到 ${file}`);
  }
);
