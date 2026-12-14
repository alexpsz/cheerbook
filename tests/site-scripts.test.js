'use strict'; // Every script the site publishes compiles the way a browser loads it, whatever the layout of its source.
const {
  suite,
  assert,
  expectAll,
  builtSite,
  SNAPSHOT,
  tempDirectory,
  writeFile,
  textAt,
  spawnSync,
} = require('./helpers.cjs');
const { filesIn } = require('../tools/files-in');
const path = require('node:path').posix;
/** The site file a script address names from `page`: '/editor/app.js?v=…' → 'editor/app.js'; other addresses → null. */
const local = (address, page = '') => {
  if (!/^\.{0,2}\/[^?#]*\.m?js(?:[?#].*)?$/.test(address)) return null; // Only scripts of this site.
  return path
    .join(address.startsWith('/') ? '' : path.dirname(page), address.replace(/[?#].*$/, ''))
    .replace(/^\//, '');
};
// What makes a file a module: a static import or re-export, import('…'), or a worker started with { type: 'module' }.
const MODULE_LINKS =
  /\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]|\bnew Worker\(\s*['"]([^'"]+)['"]\s*,\s*\{\s*type:\s*['"]module['"]/g;
/** Site paths a browser loads as modules: module script tags, then whatever those load as modules, and so on. */
function moduleFiles(out, pages, scripts) {
  const modules = new Set();
  const add = file => file && modules.add(file);
  for (const page of pages)
    for (const m of textAt(out, page).matchAll(/<script type="module" src="([^"]+)"/g)) add(local(m[1], page));
  for (const file of scripts) {
    for (const m of textAt(out, file).matchAll(MODULE_LINKS))
      if (m[2] && /\bimport\s*\(/.test(m[0])) add(local(m[2], file));
  }
  for (const file of modules) {
    // The set grows while it is read.
    for (const m of textAt(out, file).matchAll(MODULE_LINKS)) add(local(m[1] ?? m[2] ?? m[3], file));
  }
  return modules;
}
// Compiled in a child process: only there can Node parse module code without running it.
const COMPILE = `const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const { root, scripts } = JSON.parse(fs.readFileSync(0, 'utf8')), failures = [];
for (const { file, module } of scripts) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  try {
    if (module) new vm.SourceTextModule(text, { identifier: file });
    else new vm.Script(text, { filename: file });
  } catch (error) {
    failures.push(file + ': ' + error.message);
  }
}
process.stdout.write(JSON.stringify(failures));`;
/** 'file: message' for every script in `scripts` ({ file, module }) under `root` that does not compile. */
function compileErrors(root, scripts) {
  const args = ['--experimental-vm-modules', '--no-warnings', '-e', COMPILE];
  const result = spawnSync(process.execPath, args, { input: JSON.stringify({ root, scripts }), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
suite.test('the compile step reports a stray bracket in a module and module syntax in a classic script', t => {
  const root = tempDirectory('site-scripts-', t);
  writeFile(root, 'wrapped.js', "import {\n  a,\n  b,\n} from '/editor/dom.js';\nawait a(b);\nexport default a;\n");
  writeFile(root, 'broken.js', "import {\n  a,\n} from '/editor/dom.js';\n}\n");
  writeFile(root, 'classic.js', 'export const a = 1;\n');
  const failures = compileErrors(root, [
    { file: 'wrapped.js', module: true },
    { file: 'broken.js', module: true },
    { file: 'classic.js', module: false },
  ]);
  assert.deepEqual(
    failures.map(failure => failure.split(':')[0]),
    ['broken.js', 'classic.js']
  );
});
suite.test('every script the site publishes compiles: modules as modules, the others as classic scripts', t => {
  const { out } = builtSite({}, { fixture: SNAPSHOT, t }),
    files = [...filesIn(out)];
  const pages = files.filter(file => file.endsWith('.html')),
    scripts = files.filter(file => /\.m?js$/.test(file));
  const modules = moduleFiles(out, pages, scripts);
  for (const file of ['editor/app.js', 'editor/lib.js', 'editor/analysis-worker.js', 'browse.js', 'browse-lib.js'])
    assert.ok(modules.has(file), file + ' loads as a module');
  for (const file of ['locale.js', 'i18n-lib.js', 'editor/cover-sync.js', 'submit/embed.js', 'i18n/editor.zh-Hans.js'])
    assert.ok(scripts.includes(file) && !modules.has(file), file + ' loads as a classic script');
  expectAll.ok(
    [...modules].every(file => scripts.includes(file)),
    'every module is a published file'
  );
  assert.deepEqual(
    compileErrors(
      out,
      scripts.map(file => ({ file, module: modules.has(file) }))
    ),
    []
  );
});
