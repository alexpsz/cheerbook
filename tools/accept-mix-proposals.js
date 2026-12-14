#!/usr/bin/env node
'use strict';
// node tools/accept-mix-proposals.js [--check] [--root <repository root>]
// A proposal can conflict with one just accepted. Keep it for review and continue recording other merges.
// Only a broken library makes this command fail. --check previews the changes without writing.
const fs = require('node:fs'),
  path = require('node:path'),
  { readMixLibrary, readMixContributions, regularFile } = require('../lib/library');
const mixes = require('../lib/mixes'),
  { plain } = require('./check-report');
const args = process.argv.slice(2),
  rootFlag = args.indexOf('--root'),
  root = path.resolve(rootFlag >= 0 ? args[rootFlag + 1] : path.join(__dirname, '..'));
const libraryFile = 'spec/mix-library.json',
  { library, problems: libraryProblems } = readMixLibrary(root);
if (libraryProblems.length) {
  for (const found of libraryProblems) console.error(`✗ ${plain(found.file)}：${plain(found.message)}`);
  console.error('内置 MIX 库本身有问题，先修正再并入提议。');
  process.exit(1);
}
const {
  checked: { problems, proposals },
  acceptedLibrary,
} = readMixContributions(root, library);
const proposalProblems = problems.filter(found => found.file.startsWith(mixes.PROPOSALS_DIR + '/'));
if (proposalProblems.length) {
  for (const found of proposalProblems) console.log(`✗ ${plain(found.file)}：${plain(found.message)}`);
  console.log(`有 ${proposalProblems.length} 个问题，这些提议留在原处没有并入，请维护者修正或删除。`);
}
if (!proposals.length) {
  console.log('没有待并入的通用 MIX 提议。');
  process.exit(0);
}
const names = proposals
  .map(item => `${item.proposal.id}（${item.proposal.name}）`)
  .map(plain)
  .join('、');
if (args.includes('--check')) {
  console.log(`可以并入 ${proposals.length} 条：${names}。`);
  process.exit(0);
}
regularFile(root, libraryFile);
fs.writeFileSync(path.join(root, libraryFile), mixes.serializeLibrary(acceptedLibrary));
for (const item of proposals) {
  regularFile(root, item.path);
  fs.unlinkSync(path.join(root, item.path));
}
console.log(`已并入内置 MIX 库 ${proposals.length} 条：${names}。`);
