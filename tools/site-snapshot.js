#!/usr/bin/env node
'use strict';
// The Chinese site, frozen. Moving words out of the pages into
// i18n/zh-Hans must not change a byte of what Chinese visitors get, so the site is built from a fixed
// synthetic library (tests/fixtures/snapshot/, never the repository's cheers/) and compared with the
// recorded fingerprints in tests/fixtures/site-snapshot.json:
// - pages, _headers, sitemap, the published data files and the Chinese words for scripts
//   (/i18n/<bundle>.zh-Hans.js): their bytes, with the build version taken out of each reference to
//   the site's own scripts and styles (`"/app.js?v=0123456789"` is recorded as `"/app.js?v="`), since
//   it changes with any script or style; a reference that lost its version, or `?v=` anywhere else,
//   still counts;
// - other scripts and styles: only that they exist. Their code changes all the time; the tests check it.
// A change that is meant to change the Chinese site records the new fingerprints, in its own commit:
//   node tools/site-snapshot.js            compare (also run by npm test)
//   node tools/site-snapshot.js --update   record
//   node tools/site-snapshot.js --keep <dir>  also leave the build there to look at
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSite, ASSET_PATH, stamped } = require('./build-site');

const ROOT = path.join(__dirname, '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'snapshot');
const RECORD = path.join(ROOT, 'tests', 'fixtures', 'site-snapshot.json');
// What the build reads from the repository besides the library.
const SOURCES = ['spec', 'site', 'lib', 'i18n'];
/** `text` with `version` (the one the build stamped) taken out of its quoted references to the site's own files,
 *  keeping that each had one. Any other version, or a version anywhere else, stays. */
function withoutVersion(text, version) {
  if (!/^[0-9a-f]{10}$/.test(String(version))) throw new Error(`不是构建版本：${version}`);
  const stamp = new RegExp(`(["'])(${ASSET_PATH})\\?v=${version}\\1`, 'g');
  return text.replace(stamp, (whole, quote, file) => `${quote}${file}?v=${quote}`);
}
/** Files whose bytes are recorded; every other file is recorded only as present. */
const PINNED = file => /\.(?:html|xml|txt|json)$/.test(file) || file === '_headers' || /^i18n\/[^/]+\.js$/.test(file);

function walk(dir, base = '') {
  const files = [];
  for (const entry of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) files.push(...walk(dir, relative));
    else files.push(relative);
  }
  return files;
}

/** Builds the fixture site from `root`'s sources and returns { files: { path: sha256 | true } }. */
function snapshot(root = ROOT, keep = null) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-snapshot-'));
  try {
    for (const dir of SOURCES) if (fs.existsSync(path.join(root, dir))) fs.cpSync(path.join(root, dir), path.join(work, dir), { recursive: true });
    fs.cpSync(FIXTURE, work, { recursive: true });
    const out = keep ? path.resolve(keep) : path.join(work, '_site');
    let version;
    buildSite(work, out, { onVersion: stamp => { version = stamp; } });
    const files = {};
    for (const file of walk(out).sort()) {
      if (file === '.cheerbook-site') continue;
      if (!PINNED(file)) { files[file] = true; continue; }
      const text = fs.readFileSync(path.join(out, file), 'utf8');
      files[file] = crypto.createHash('sha256').update(stamped(file) ? withoutVersion(text, version) : text).digest('hex');
    }
    return { files };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** The differences between a recorded snapshot and a new one, one line each, in Chinese. */
function compare(recorded, current) {
  const lines = [];
  const names = new Set([...Object.keys(recorded.files), ...Object.keys(current.files)]);
  for (const file of [...names].sort()) {
    const was = recorded.files[file], now = current.files[file];
    if (was === undefined) lines.push(`新增文件：${file}`);
    else if (now === undefined) lines.push(`少了文件：${file}`);
    else if (was !== now) lines.push(`内容变了：${file}`);
  }
  return lines;
}

const text = value => JSON.stringify(value, null, 2) + '\n';

function main(args) {
  const keepAt = args.indexOf('--keep');
  const current = snapshot(ROOT, keepAt >= 0 ? args[keepAt + 1] : null);
  if (args.includes('--update')) {
    fs.writeFileSync(RECORD, text(current));
    console.log(`已记录中文网站快照：${Object.keys(current.files).length} 个文件。`);
    return 0;
  }
  const recorded = JSON.parse(fs.readFileSync(RECORD, 'utf8'));
  const lines = compare(recorded, current);
  if (!lines.length) { console.log('中文网站快照未变。'); return 0; }
  console.error(`中文网站与快照不同（${lines.length} 处）：\n${lines.map(line => '  ' + line).join('\n')}\n` +
    '抽文字不应改变中文网站。若这次就是要改中文网站，请在单独的提交里运行 node tools/site-snapshot.js --update。');
  return 1;
}

module.exports = { snapshot, compare, withoutVersion, PINNED, RECORD };
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
