#!/usr/bin/env node
'use strict'; // Give the run one disposable root so temporary sites and workspaces from any test cannot pile up and fill the disk.
const { spawnSync } = require('node:child_process'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const ROOT = path.join(__dirname, '..'),
  files = fs
    .readdirSync(path.join(ROOT, 'tests'))
    .filter(name => name.endsWith('.test.js'))
    .sort()
    .map(name => path.join('tests', name));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-tests-'));
let status = 1;
try {
  status =
    spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
    }).status ?? 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(status);
