#!/usr/bin/env node
'use strict';
// Checks every contribution under cheers/ and mix/, and the MIX library (lib/library.js).
//   node tools/check.js [repository root]
// Exits 1 when any file breaks a rule. On GitHub Actions each problem is also written as an
// annotation on the file, so it shows in the pull request, and a summary in Chinese and English
// goes to the job's summary page (tools/check-report.js). File names and messages carry text
// from contributors, so every line is printed with control and line-break characters escaped:
// nothing a contributor writes can start a line of its own, where the runner would read it as a
// workflow command.
const fs = require('node:fs');
const path = require('node:path');
const { checkLibrary } = require('../lib/library');
const report = require('./check-report');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const result = checkLibrary(root);
const annotate = process.env.GITHUB_ACTIONS === 'true';

for (const line of report.consoleLines(result, { annotate })) console.log(line);
if (annotate && process.env.GITHUB_STEP_SUMMARY) {
  try {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.summary(result) + '\n');
  } catch (error) {
    console.log(`无法写入检查摘要：${report.plain(error.message)}`);
  }
}
process.exitCode = result.problems.length ? 1 : 0;
