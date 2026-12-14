#!/usr/bin/env node
'use strict'; // node tools/check.js [repository root] checks submissions and the MIX library. Exit 1 for violations.
const path = require('node:path'),
  { checkLibrary } = require('../lib/library'),
  report = require('./check-report');
const { librarySources } = require('./library-sources');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const result = checkLibrary(root, null, null, librarySources(root)),
  annotate = process.env.GITHUB_ACTIONS === 'true';
for (const line of report.consoleLines(result, { annotate })) console.log(line);
if (annotate)
  report.appendSummary(
    () => report.summary(result),
    error => console.log(`无法写入检查摘要：${report.plain(error.message)}`)
  );
process.exitCode = result.problems.length ? 1 : 0;
