#!/usr/bin/env node
'use strict';
// Compare the synthetic Chinese site with tests/fixtures/site-snapshot.json.
// Keep the URL version marker but ignore its value on local scripts and styles.
// Other than localized words, scripts and styles are checked for presence only.
// Run node tools/site-snapshot.js with --keep <dir> to inspect. Commit intentional --update results separately.
const crypto = require('node:crypto'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { buildSite, ASSET_PATH, stamped } = require('./build-site'),
  { filesIn } = require('./files-in'),
  { ROOT, SITE_INPUTS, copyFixture } = require('../tests/helpers.cjs');
const RECORD = path.join(ROOT, 'tests', 'fixtures', 'site-snapshot.json');
function withoutVersion(text, version) {
  // Strip only stamped local versions. A missing marker must still fail.
  if (!/^[0-9a-f]{10}$/.test(String(version))) throw new Error(`不是构建版本：${version}`);
  return text.replace(
    new RegExp(`(["'])(${ASSET_PATH})\\?v=${version}\\1`, 'g'),
    (whole, quote, file) => `${quote}${file}?v=${quote}`
  );
}
/** Files whose bytes are recorded; every other file is recorded only as present. */
const PINNED = file => /\.(?:html|xml|txt|json)$/.test(file) || file === '_headers' || /^i18n\/[^/]+\.js$/.test(file);
/** Builds the fixture site from `root`'s sources and returns { files: { path: sha256 | true } }. */
function snapshot(root = ROOT, keep = null) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-snapshot-'));
  try {
    for (const file of SITE_INPUTS)
      if (fs.existsSync(path.join(root, file)))
        fs.cpSync(path.join(root, file), path.join(work, file), { recursive: true });
    copyFixture(work);
    const out = keep ? path.resolve(keep) : path.join(work, '_site');
    let version;
    buildSite(work, out, {
      onVersion: stamp => {
        version = stamp;
      },
    });
    const files = {};
    for (const file of [...filesIn(out)].sort()) {
      if (file === '.cheerbook-site') continue;
      if (!PINNED(file)) {
        files[file] = true;
        continue;
      }
      const text = fs.readFileSync(path.join(out, file), 'utf8');
      files[file] = crypto.hash('sha256', stamped(file) ? withoutVersion(text, version) : text);
    }
    return { files };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
/** The differences between a recorded snapshot and a new one, one line each, in Chinese. */ function compare(
  recorded,
  current
) {
  const before = entries(recorded),
    after = entries(current),
    names = new Set([...before.keys(), ...after.keys()]);
  return [...names].sort().flatMap(file => {
    const was = before.get(file),
      now = after.get(file);
    if (was === undefined) return '新增文件：' + file;
    return now === undefined ? '少了文件：' + file : was === now ? [] : '内容变了：' + file;
  });
}
/** Store names in directory order. Keep a separate hash for each file checked by content. */ function text({ files }) {
  const hashes = {},
    assets = Object.create(null);
  for (const [file, digest] of Object.entries(files)) {
    if (digest === true) (assets[path.posix.dirname(file)] ??= []).push(path.posix.basename(file));
    else hashes[file] = digest;
  }
  const rows = [];
  for (const [dir, names] of Object.entries(assets))
    for (let i = 0; i < names.length; i += 6) rows.push(JSON.stringify([dir, ...names.slice(i, i + 6)]));
  return (
    '{\n  "assets": [\n    ' +
    rows.join(',\n    ') +
    '\n  ],\n  "files": ' +
    JSON.stringify(hashes, null, 2).replaceAll('\n', '\n  ') +
    '\n}\n'
  );
}
function entries({ files, assets = [] }) {
  const all = new Map(Object.entries(files));
  for (const [dir, ...names] of assets) for (const name of names) all.set(path.posix.join(dir, name), true);
  return all;
}
function main(args) {
  const keepAt = args.indexOf('--keep'),
    current = snapshot(ROOT, keepAt >= 0 ? args[keepAt + 1] : null);
  if (args.includes('--update')) {
    fs.writeFileSync(RECORD, text(current));
    console.log(`已记录中文网站快照：${Object.keys(current.files).length} 个文件。`);
    return 0;
  }
  const lines = compare(JSON.parse(fs.readFileSync(RECORD, 'utf8')), current);
  if (!lines.length) {
    console.log('中文网站快照未变。');
    return 0;
  }
  console.error(
    `中文网站与快照不同（${lines.length} 处）：\n${lines.map(line => '  ' + line).join('\n')}\n` +
      '抽文字不应改变中文网站。若这次就是要改中文网站，请在单独的提交里运行 node tools/site-snapshot.js --update。'
  );
  return 1;
}
module.exports = { snapshot, compare, withoutVersion, PINNED, RECORD };
if (require.main === module) require('./check-result')(main);
