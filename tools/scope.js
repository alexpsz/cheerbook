#!/usr/bin/env node
'use strict';
// Feed git diff -z --no-renames --name-only <base> <head> to node tools/scope.js [--root <head's files>]
// Only removed MIX proposals can accompany a library update as contributions. Names alone cannot prove removal.
// The base branch runs this check. Changes to the library still require maintainer review.
const fs = require('node:fs'),
  path = require('node:path'),
  { buffer } = require('node:stream/consumers'),
  { appendSummary, plural } = require('./check-report');
const rootFlag = process.argv.indexOf('--root'),
  root = rootFlag >= 0 && process.argv[rootFlag + 1] ? path.resolve(process.argv[rootFlag + 1]) : null;
buffer(process.stdin).then(bytes => {
  const {
    contributions = [],
    docs = [],
    sensitive = [],
  } = Object.groupBy(bytes.toString('utf8').split('\0').filter(Boolean), file => {
    if (file.split('/').includes('..')) return 'sensitive';
    if (/^(?:cheers|mix\/(?:proposals|artists))\//.test(file)) return 'contributions';
    return file.startsWith('docs/') || (file.endsWith('.md') && !file.includes('/')) ? 'docs' : 'sensitive';
  });
  const others = docs.length + sensitive.length,
    annotate = process.env.GITHUB_ACTIONS === 'true',
    records = ['spec/mix-library.json', 'contributors.json'];
  const removed = file => fs.lstatSync(path.join(root, file), { throwIfNoEntry: false }) === undefined;
  const acceptsProposals =
    root !== null &&
    contributions.every(file => file.startsWith('mix/proposals/') && removed(file)) &&
    !docs.length &&
    sensitive.includes('spec/mix-library.json') &&
    sensitive.every(file => records.includes(file));
  const say = (chinese, english) => {
    console.log(chinese);
    if (annotate) console.log(english);
  };
  if (contributions.length && others && !acceptsProposals) {
    const zh = '投稿（cheers/ 与 mix/ 下的文件）请单独发起 Pull Request，不要与其他修改放在一起。';
    const en =
      'Submit contributions (files under cheers/ and mix/) in a pull request of their own, apart from any other change.';
    say(zh, en);
    if (annotate) {
      console.log(`::error::${zh} / ${en}`);
      appendSummary(() => ['## 修改范围不对 · Wrong scope', '', zh, '', en, ''].join('\n'));
    }
    process.exitCode = 1;
    return;
  }
  if (sensitive.length) {
    say(
      `此 Pull Request 修改了 ${sensitive.length} 个代码、格式、网站或配置文件，需要维护者逐行审查（自动检查用的是基准分支的代码，不代表这些修改正确）。`,
      `This pull request changes ${plural(sensitive.length, 'code, format, website or configuration file')}, which the maintainer must review line by line (the checks run the base branch's code, so passing them does not mean these changes are correct).`
    );
    if (annotate)
      console.log(
        '::warning::此 Pull Request 修改了代码、格式、网站或配置文件，需要维护者逐行审查。 / This pull request changes code, format, website or configuration files, which the maintainer must review line by line.'
      );
  }
  say(
    `修改范围：${contributions.length} 个投稿文件，${others} 个其他文件。`,
    `Scope: ${plural(contributions.length, 'contribution file')}, ${plural(others, 'other file')}.`
  );
});
