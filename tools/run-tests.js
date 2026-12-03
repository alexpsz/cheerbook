#!/usr/bin/env node
'use strict';
// npm test runs every test with its own temporary directory and removes it afterwards. Tests and the tools
// they drive make temporary sites and workspaces (os.tmpdir()) and several never removed them: tens of thousands
// piled up and filled the disk. One root for the run, deleted at the end, also catches tests added later.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const files = fs.readdirSync(path.join(ROOT, 'tests')).filter(name => name.endsWith('.test.js')).sort()
  .map(name => path.join('tests', name));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-tests-'));
let status = 1;
try {
  const run = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
  });
  status = run.status ?? 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(status);
