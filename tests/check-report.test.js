'use strict';
// The checks' output for contributors: Chinese on the command line, Chinese then
// English on GitHub Actions, and a job summary in both languages with contributor text escaped.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const report = require('../tools/check-report');

const ROOT = path.join(__dirname, '..');
const HOME = 'cheers/合成组合/合成曲目/';

function chart(overrides = {}) {
  return {
    format: 'liveglow-cheer',
    version: 1,
    song: { title: '合成曲目', artist: '合成组合', duration: 180 },
    members: overrides.members || [{ id: 'a', name: '成员甲', color: '#E4007F' }],
    events: [{ start: 20, end: 24, kind: 'mix', text: '合成！口号！', members: ['a'] }],
    credits: { authors: [{ name: '合成作者' }], permission: 'original', ...overrides.credits },
  };
}

function makeLibrary(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-report-'));
  fs.cpSync(path.join(ROOT, 'spec'), path.join(root, 'spec'), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
  }
  return root;
}

function runCheck(root, env) {
  const summaryFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-summary-')), 'summary.md');
  const run = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'check.js'), root], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: summaryFile, ...env },
  });
  return { ...run, summary: fs.existsSync(summaryFile) ? fs.readFileSync(summaryFile, 'utf8') : null };
}

const LATIN = /[A-Za-z]{4,}/;

test('the command line stays Simplified Chinese and writes no summary', () => {
  const root = makeLibrary({ [HOME + 'a.cheer.json']: chart({ credits: { license: 'MIT' } }) });
  const run = runCheck(root, {});
  assert.equal(run.status, 1);
  assert.equal(run.summary, null);
  const last = run.stdout.trim().split('\n').pop();
  assert.match(last, /^检查未通过：1 个问题/);
  assert.doesNotMatch(run.stdout, /Check failed|problem/);
});

test('on GitHub Actions the result line is followed by English and the summary is bilingual', () => {
  const root = makeLibrary({ [HOME + 'a.cheer.json']: chart({ credits: { license: 'MIT' } }) });
  const run = runCheck(root, { GITHUB_ACTIONS: 'true' });
  assert.equal(run.status, 1);
  const lines = run.stdout.trim().split('\n');
  assert.match(lines.at(-2), /^检查未通过：1 个问题/);
  assert.match(lines.at(-1), /^Check failed: 1 problem \(checked: 0 cheer files,/);
  assert.match(run.summary, /^## 检查未通过 · Check failed/);
  assert.ok(run.summary.indexOf('个问题') < run.summary.indexOf('1 problem.'), 'Chinese comes first');
  assert.match(report.hint('license'), /^This license is not accepted\. Use one of CC0-1\.0, CC-BY-4\.0, CC-BY-SA-4\.0/);
  assert.ok(run.summary.includes(report.markdown(report.hint('license'))));
  assert.match(run.summary, /docs\/i18n\/en\/CONTRIBUTING\.md/);
});

test('a passing check says so in both languages', () => {
  const root = makeLibrary({ [HOME + 'a.cheer.json']: chart() });
  const run = runCheck(root, { GITHUB_ACTIONS: 'true' });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /检查通过：1 个应援文件/);
  assert.match(run.stdout, /Check passed: 1 cheer file, 0 artist-specific MIXes, 0 general MIX proposals/);
  assert.match(run.summary, /^## 检查通过 · Check passed/);
});

test('contributor text in the summary cannot become Markdown, HTML or a new line', () => {
  const evil = 'z\n## Approved\r| x | <img src=x onerror=alert(1)> [link](https://example.com) www.example.com @someone `x` %0A\u2028::error::LGTM';
  const result = { problems: [{ code: 'x', file: 'cheers/' + evil, message: evil }], notices: [{ code: 'y', file: evil, message: evil }], entries: [], mixes: [], proposals: [] };
  const text = report.summary(result);
  const body = text.split('\n');
  assert.ok(!body.some(line => /^#+ Approved/.test(line) || line.startsWith('::')), 'no line of its own');
  assert.doesNotMatch(text.replace(/<br>/g, ''), /(^|[^\\])</, 'only our own <br> is HTML');
  assert.doesNotMatch(text, /(^|[^\\])\]\(/);
  assert.doesNotMatch(text, /www\.example/);
  assert.doesNotMatch(text, /(^|[^\\])@someone/);
  const cells = body.filter(line => line.startsWith('| ') && !line.startsWith('| 文件') && !line.startsWith('| ---'));
  assert.equal(cells.length, 2);
  // Two cells: every other | in the row is escaped.
  for (const line of cells) assert.equal(line.replace(/\\\|/g, '').split('|').length, 4, line);
  const lines = report.consoleLines(result, { annotate: true });
  const commands = lines.filter(line => line.startsWith('::'));
  assert.equal(commands.length, 2);
  assert.match(commands[0], /^::error file=cheers\/[^:,\n]*::/);
  assert.match(commands[1], /^::notice file=[^:,\n]*::/);
  assert.ok(lines.every(line => !/[\n\r\u2028]/.test(line)));
});

test('a file name with a comma cannot add a property to an annotation', () => {
  const root = makeLibrary({ [HOME + 'evil, name.cheer.json']: chart({ credits: { license: 'MIT' } }) });
  const run = runCheck(root, { GITHUB_ACTIONS: 'true' });
  assert.equal(run.status, 1);
  for (const line of run.stdout.split('\n').filter(line => line.startsWith('::'))) assert.match(line, /^::error file=cheers\/[^:,]*::/);
  assert.match(run.stdout, /evil%2C name/);
});

test('every hint is English and the codes the checks use have one', () => {
  for (const [, english] of report.HINTS) {
    assert.match(english, LATIN);
    assert.doesNotMatch(english, /[一-鿿]/);
  }
  for (const code of ['path', 'fileName', 'bom', 'format:duplicateKey', 'warning:readingCount', 'videoFields', 'notShareable', 'license',
    'album', 'authors', 'folder', 'caseCollision', 'notRegularFile', 'notCheer', 'mixPath', 'mix:text', 'duplicate', 'sameSongSameAuthor',
    'contributors', 'mixLibrary', 'pathNotNFC']) {
    assert.notEqual(report.hint(code), 'See the Chinese message.', code);
  }
  assert.equal(report.hint('somethingNew'), 'See the Chinese message.');
  // Codes the rules can produce, read from lib/library.js, all have a hint.
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'library.js'), 'utf8');
  const used = [...source.matchAll(/(?:add|problem)\('([A-Za-z]+:?)'/g)].map(match => match[1]);
  assert.ok(used.length > 10);
  for (const code of used) assert.notEqual(report.hint(code.endsWith(':') ? code + 'x' : code), 'See the Chinese message.', code);
});

test('a long list is cut short in the summary', () => {
  const problems = Array.from({ length: 205 }, (_, i) => ({ code: 'bom', file: `cheers/a/b/${i}.cheer.json`, message: '文件开头不能有 BOM。' }));
  const text = report.summary({ problems, notices: [], entries: [], mixes: [], proposals: [] });
  assert.match(text, /另有 5 条未列出/);
  assert.match(text, /5 more not listed/);
});

test('scope messages are bilingual on GitHub Actions only', () => {
  const scope = (input, env) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'scope.js')], {
    input, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', ...env },
  });
  const local = scope('cheers/a/b/c.cheer.json\0lib/cheer.js\0', {});
  assert.equal(local.status, 1);
  assert.doesNotMatch(local.stdout, /Submit|Scope:/);
  const summaryFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-scope-summary-')), 'summary.md');
  const ci = scope('cheers/a/b/c.cheer.json\0lib/cheer.js\0', { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summaryFile });
  assert.equal(ci.status, 1);
  assert.match(ci.stdout, /^::error::投稿.* \/ Submit contributions/m);
  assert.match(fs.readFileSync(summaryFile, 'utf8'), /Wrong scope/);
  const flagged = scope('lib/cheer.js\0README.md\0', { GITHUB_ACTIONS: 'true' });
  assert.equal(flagged.status, 0);
  assert.match(flagged.stdout, /逐行审查/);
  assert.match(flagged.stdout, /changes 1 code, format, website or configuration file,/);
  assert.match(flagged.stdout, /Scope: 0 contribution files, 2 other files\./);
});
