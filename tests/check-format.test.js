'use strict';
const {
  suite,
  assert,
  expectAll,
  ROOT,
  runTool,
  tempDirectory,
  writeFile,
  fixtureGit,
  fs,
  path,
} = require('./helpers.cjs');
const { init } = fixtureGit('Fixture', 'fixture@example.com');
const writeJson = (root, file, value) => writeFile(root, file, JSON.stringify(value, null, 2) + '\n');
const laidOut = 'const sample = { a: 1, b: [2, 3] };\nexport default sample;\n',
  crammed = 'const sample = {a:1,b:[2,3]}\n';
/** A checkout with one file of each kind. */
function checkout(t) {
  const { root, commit } = init(tempDirectory('check-format-', t));
  commit('fixture', {
    'lib/kept.js': laidOut,
    'lib/crammed.js': crammed,
    'site/style.css': 'a {\n  color: red;\n}\n',
    'tests/fixtures/snapshot/cheers/sample.js': crammed, // Data copied into a sample site, not code.
    'docs/example.js': crammed,
    'lib/data.json': '{"a":1}\n',
    'tools/run': '#!/usr/bin/env node\n' + crammed,
    'sample.js': crammed,
  });
  return root;
}
/** Lend this repository's prettier to `copy`; without one, say to install it here, not in the copy the check runs from. */
function linkPrettier(copy) {
  const modules = path.join(ROOT, 'node_modules');
  if (!fs.existsSync(path.join(modules, 'prettier', 'package.json')))
    assert.fail('没有安装 prettier：请在仓库根目录运行 npm ci --ignore-scripts，再运行测试。');
  fs.symlinkSync(modules, path.join(copy, 'node_modules'), 'dir');
}
/** This repository's format check and rules in a checkout of their own. */
function tool(t, { installed = true } = {}) {
  const copy = tempDirectory('check-format-tool-', t);
  for (const file of ['tools/check-format.js', 'lib', 'package.json', '.prettierrc.json', '.prettierignore'])
    fs.cpSync(path.join(ROOT, file), path.join(copy, file), { recursive: true });
  if (installed) linkPrettier(copy);
  return copy;
}
const check = (source, root, ...args) => {
  const result = runTool('check-format.js', ['--root', root, ...args], { source });
  return { status: result.status, output: result.stdout + result.stderr };
};
/** The file names a failed check lists, one per line. */
const listed = output =>
  output
    .split('\n')
    .filter(line => line.startsWith('  '))
    .map(line => JSON.parse(line.trim()));

suite
  .from('only the scripts and styles in the code folders are checked, new files included', checkout, (root, t) => {
    const source = tool(t);
    writeFile(root, 'worker/new.mjs', crammed);
    writeFile(root, 'site/editor/new.css', 'a{color:red}\n');
    const { status, output } = check(source, root);
    expectAll
      .equal(status, 1, output)
      .match(output, /以下 3 个文件没有按 \.prettierrc\.json 排版/)
      .match(output, /npx prettier --write "lib\/crammed\.js" "site\/editor\/new\.css" "worker\/new\.mjs"/);
    assert.deepEqual(listed(output), ['lib/crammed.js', 'site/editor/new.css', 'worker/new.mjs']);
    writeFile(root, 'lib/crammed.js', laidOut);
    writeFile(root, 'worker/new.mjs', laidOut);
    writeFile(root, 'site/editor/new.css', 'a {\n  color: red;\n}\n');
    assert.deepEqual(check(source, root), { status: 0, output: '排版检查通过：5 个文件。\n' });
  })
  .from(
    'code prettier cannot read fails with the file named, and names from the checkout stay quoted',
    checkout,
    (root, t) => {
      fs.rmSync(path.join(root, 'lib/crammed.js'));
      writeFile(root, 'lib/broken.js', 'const = ;\n');
      writeFile(root, 'lib/##[error]name.js', crammed);
      const { status, output } = check(tool(t), root);
      expectAll
        .equal(status, 1, output)
        .match(output, /"lib\/broken\.js" 无法按 prettier 读取/)
        .match(output, /#\\u0023\[error\]name\.js/);
      assert.doesNotMatch(output, /##\[/);
    }
  );
suite.from(
  '--root names the top of a repository: a folder inside one, a file or a missing path is refused',
  checkout,
  (root, t) => {
    const source = tool(t);
    for (const where of ['lib', 'lib/kept.js', 'missing']) {
      const { status, output } = check(source, path.join(root, where));
      expectAll
        .equal(status, 1, output)
        .match(output, /^排版检查没有运行：".+" 不是 Git 仓库的根目录。请用 --root 指向要检查的仓库根目录。\n$/);
    }
  }
);
suite.test('without the pinned prettier the check stops and says how to install it', t => {
  const source = tool(t, { installed: false }),
    root = checkout(t);
  let result = check(source, root);
  expectAll
    .equal(result.status, 1)
    .match(result.output, /排版检查没有运行：没有安装 prettier/)
    .match(result.output, /npm ci --ignore-scripts/);
  linkPrettier(source);
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
  writeJson(source, 'package.json', { ...manifest, devDependencies: { prettier: '0.0.1' } });
  result = check(source, root);
  expectAll.equal(result.status, 1).match(result.output, /不是钉住的 0\.0\.1/);
});
