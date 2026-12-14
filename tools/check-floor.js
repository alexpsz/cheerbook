'use strict';
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { execFileSync } = require('node:child_process');
const { maskLiterals } = require('./check-cjk'),
  { readBlobs } = require('./git-blobs');
const { parseArgs } = require('node:util'),
  { quote: quoteText } = require('../lib/contributors');
// The runner also recognizes the legacy command prefix inside a log line.
const quote = value => quoteText(value).replaceAll('##[', '#\\u0023[');

let root = process.cwd();

const exceptionsFile = 'floor-exceptions.json';
const style = 'tools/style-baseline.json',
  cjk = 'tools/cjk-baseline.json';
const kinds = ['delete', 'skip', 'assert', 'baseline', 'wait'];
const testScript = file => file.startsWith('tests/') && /\.[cm]?[jt]sx?$/.test(file);
const browser = file => file.startsWith('tests/') && file.endsWith('-browser.cjs');
const watched = file => testScript(file) || file === style || file === cjk;
const zero = id => /^0+$/.test(id);

function git(args, env = process.env, { input, stdout = 'pipe' } = {}) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root,
    env,
    input,
    encoding: 'utf8',
    stdio: ['pipe', stdout, 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

// Recognize unstaged renames without touching the repository's index or object store.
function snapshot(base) {
  const objects = git(['rev-parse', '--path-format=absolute', '--git-path', 'objects']).trimEnd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-floor-'));
  try {
    const env = {
      ...process.env,
      GIT_INDEX_FILE: path.join(tmp, 'index'),
      GIT_OBJECT_DIRECTORY: path.join(tmp, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [objects, process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES]
        .filter(Boolean)
        .join(path.delimiter),
    };
    fs.mkdirSync(env.GIT_OBJECT_DIRECTORY);
    // A copied index can hide a same-size rewrite within one clock tick.
    const paths = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
    const run = (args, options) => git(args, env, options);
    run(['update-index', '--add', '--remove', '-z', '--stdin'], { input: paths });
    const fields = run([
      'diff',
      '--cached',
      '--raw',
      '-z',
      '--no-color',
      '--no-abbrev',
      '--find-renames',
      base,
      '--',
    ]).split('\0');
    const changes = [],
      ids = new Set();
    for (let i = 0; fields[i];) {
      const [, , oldId, newId, status] = fields[i++].split(' ');
      const oldFile = fields[i++],
        file = status.startsWith('R') ? fields[i++] : oldFile;
      const inspect = watched(oldFile) || watched(file);
      if (inspect || oldFile === exceptionsFile) ids.add(oldId);
      if (inspect) ids.add(newId);
      changes.push({ oldFile, file, oldId, newId, status, inspect });
    }
    const revisions = [...ids].filter(id => !zero(id)).map(id => ({ id }));
    const texts = new Map();
    for (const [{ id }, bytes] of readBlobs(run, tmp, revisions)) texts.set(id, bytes.toString());
    return check(run, changes, id => (zero(id) ? '' : texts.get(id)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Only a skip marker or a failing check needs a diff to locate the exact line.
function changedLines(run, oldId, newId, before, after) {
  const added = [],
    removed = [];
  const numbered = source => source.split('\n').map((text, i) => ({ text, line: i + 1 }));
  if (zero(oldId)) return { added: numbered(after), removed };
  if (zero(newId)) return { added, removed: numbered(before) };
  const diff = run(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--text', '-U0', oldId, newId]);
  let oldLine, newLine;
  for (const text of diff.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
    } else if (newLine !== undefined && text.startsWith('+')) added.push({ text: text.slice(1), line: newLine++ });
    else if (newLine !== undefined && text.startsWith('-')) removed.push({ text: text.slice(1), line: oldLine++ });
    else if (text.startsWith(' ')) {
      oldLine++;
      newLine++;
    }
  }
  return { added, removed };
}

function readExceptions(text) {
  const entries = JSON.parse(text);
  if (
    !Array.isArray(entries) ||
    entries.some(
      e =>
        !e ||
        typeof e.file !== 'string' ||
        !e.file.trim() ||
        !kinds.includes(e.kind) ||
        typeof e.reason !== 'string' ||
        !e.reason.trim()
    )
  ) {
    throw new Error(`${exceptionsFile}:1 请用数组逐项填写 file、kind（${kinds.join('、')}）和非空 reason。`);
  }
  return entries;
}

function balance(file, source) {
  if (!source) return [0, 0, 0];
  const data = JSON.parse(source),
    counts = file === style ? data.entries.map(row => row[6]) : Object.values(data.counts);
  if (!counts.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error(`${file}:1 记账数量须为非负整数。`);
  return [counts.length, counts.reduce((sum, n) => sum + n, 0), file === cjk ? Object.keys(data.exempt).length : 0];
}

// Preserve line positions while ignoring comments and quoted fixture data in test scripts.
function codeLines(source) {
  return source.replace(
    /"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|`(?:\\[\s\S]|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    match => match.replace(/[^\n]/g, ' ')
  );
}

// Count assertions in loops and callbacks too. Nested calls like text.match() do not add a check to a chain.
function assertions(text) {
  const perLine = [0],
    outer = [];
  const tokens =
    /\n|(?<![\w$.])(assert(?:\.\w+)*)(?=\s*\()|(?<![\w$.])(expectAll)\b|(\.(?:ok|equal|notEqual|deepEqual|notDeepEqual|match|doesNotMatch))(?=\s*\()|\w+|\S/g;
  let linked = false;
  for (const [token, direct, start, method] of maskLiterals(text).matchAll(tokens)) {
    if (token === '\n') perLine.push(0);
    else if (token === '(') {
      outer.push(linked);
      linked = false;
    } else if (token === ')') linked = outer.pop();
    else {
      linked = !!(method && linked);
      if (direct || linked) perLine[perLine.length - 1]++;
      if (start) linked = true;
    }
  }
  return { perLine, total: perLine.reduce((n, count) => n + count, 0) };
}

const disabled = /\.\s*(?:skip|todo)\s*\(|\b(?:test|describe)\s*\.\s*only\b|\{\s*(?:skip|todo)\s*:/g;
// A marker is known by the words of its own test around it, without layout: blanks, line breaks, quotes and their
// escapes, commas, semicolons and parentheses. Re-wrapping a test keeps the key; moving or copying the marker to another
// test does not.
const layoutFree = text => text.replace(/[\s'"\\,;()]+/g, '');
const markerKey = (text, index) =>
  layoutFree(text.slice(Math.max(0, index - 4096), index)).slice(-48) +
  '|' +
  layoutFree(text.slice(index, index + 4096)).slice(0, 32);
// Markers in code only, not in comments or quoted fixture data; the key reads the source itself, test titles included.
const markers = source =>
  Array.from(codeLines(source).matchAll(disabled), match => ({ match, key: markerKey(source, match.index) }));

function disabledTests(before, source, changes) {
  const known = new Map();
  for (const { key } of markers(before)) known.set(key, (known.get(key) || 0) + 1);
  const found = new Set();
  let newLines;
  for (const { match, key } of markers(source)) {
    const left = known.get(key) || 0;
    if (left) {
      known.set(key, left - 1);
      continue;
    }
    newLines ??= new Set(changes().added.map(row => row.line));
    const first = source.slice(0, match.index).split('\n').length;
    for (let i = 0; i < match[0].split('\n').length; i++) {
      if (newLines.has(first + i)) {
        found.add(first + i);
        break;
      }
    }
  }
  return found;
}

function waits(source) {
  let total = 0;
  const unknown = new Map();
  const declarations = /\bconst\s+([\w$]+)\s*=\s*([.\w+-]+)\s*(?=[;,\n]|$)/g;
  const constants = new Map(Array.from(source.matchAll(declarations), ([, name, value]) => [name, value]));
  for (const match of source.matchAll(/\.\s*waitForTimeout\s*\(\s*([^)]*)\)/g)) {
    const arg = match[1].trim(),
      literal = (constants.get(arg) ?? arg).replaceAll('_', ''),
      ms = literal ? Number(literal) : NaN;
    if (Number.isFinite(ms)) total += ms;
    else unknown.set(arg, (unknown.get(arg) || 0) + 1);
  }
  return { total, unknown };
}

function check(run, changes, blob) {
  const entries = run(['ls-files', '--', exceptionsFile]) ? readExceptions(run(['show', ':' + exceptionsFile])) : [];
  const modified = changes.find(c => c.file === exceptionsFile || c.oldFile === exceptionsFile);
  const old = !modified
    ? entries
    : modified.oldFile === exceptionsFile
      ? readExceptions(blob(modified.oldId) || '[]')
      : [];
  const same = (a, b) => a.file === b.file && a.kind === b.kind && a.reason === b.reason;
  // Exceptions expire at the merge base, even if the same file and rule change again.
  const added = entries.filter(e => !old.some(o => same(e, o)));
  for (const e of entries.filter(e => !added.includes(e)))
    console.log(`已失效 ${quote(e.file)} [${e.kind}] 基准版本已有这条例外，不再放宽，请从 ${exceptionsFile} 删除。`);
  if (modified) {
    console.log(`${exceptionsFile} 已变更，本次放宽了 ${added.length} 处底线。`);
    for (const e of added) console.log(`  新增 ${quote(e.file)} [${e.kind}] ${quote(e.reason)}`);
    for (const e of old.filter(o => !entries.some(e => same(e, o))))
      console.log(`  移除 ${quote(e.file)} [${e.kind}] ${quote(e.reason)}`);
  }

  let failed = 0;
  const used = new Set();
  function report(file, line, kind, message) {
    const exception = added.find(e => e.file === file && e.kind === kind);
    used.add(exception);
    const label = exception ? '已放宽' : '违规';
    console.log(
      `${label} ${quote(file)}:${line} [${kind}] ${message}${exception ? ' 理由：' + quote(exception.reason) : ''}`
    );
    if (!exception) failed++;
  }

  const delays = [];
  for (const { file, oldFile, oldId, newId, status, inspect } of changes) {
    if (status === 'D' && file.startsWith('tests/')) report(file, 1, 'delete', '测试文件被删除，请恢复文件。');
    if (!inspect) continue;
    const before = blob(oldId),
      after = blob(newId),
      code = testScript(file) ? codeLines(after) : '';
    let diff;
    const lines = () => (diff ??= changedLines(run, oldId, newId, before, after));
    if (file === style || file === cjk) {
      const previous = balance(file, oldFile === file ? before : ''),
        current = balance(file, after);
      if (current.some((n, i) => n > previous[i]))
        report(
          file,
          lines().added[0]?.line || 1,
          'baseline',
          `记账条目、数量或豁免净增加（${previous.join('/')} → ${current.join('/')}），请恢复基线。`
        );
    }
    if (testScript(file) && status !== 'D') {
      const earlier = testScript(oldFile) ? before : '';
      for (const line of disabledTests(earlier, after, lines))
        report(file, line, 'skip', '新增了跳过、待做或仅运行单项测试的标记，请恢复正常运行。');
      const previous = assertions(before),
        lost = previous.total - assertions(after).total;
      if (lost > 0) {
        const line = lines().removed.find(row => previous.perLine[row.line - 1])?.line || 1;
        const message =
          previous.perLine.some(n => n > 1) || after.includes('expectAll.')
            ? `断言调用净减少 ${lost} 次`
            : `断言调用行净减少 ${lost} 行`;
        report(file, line, 'assert', message + '（基准文件行号），请恢复断言。');
      }
    }
    if (browser(file) || browser(oldFile)) {
      const prior = waits(browser(oldFile) ? codeLines(before) : ''),
        next = waits(browser(file) ? code : '');
      const line = () =>
        lines().added.find(row => row.text.includes('waitForTimeout'))?.line || lines().added[0]?.line || 1;
      for (const [arg, n] of next.unknown) {
        if (n > (prior.unknown.get(arg) || 0))
          report(file, line(), 'wait', '新增等待的毫秒数无法静态核对，请改为等待页面状态，或写明固定毫秒数。');
      }
      const delta = next.total - prior.total;
      if (delta) delays.push({ file, line: line(), delta });
    }
  }
  if (delays.reduce((sum, d) => sum + d.delta, 0) > 0) {
    for (const d of delays.filter(d => d.delta > 0))
      report(
        d.file,
        d.line,
        'wait',
        `浏览器回归的固定等待总量净增加，此文件增加了 ${d.delta} 毫秒，请等待实际页面状态。`
      );
  }
  for (const e of added.filter(e => !used.has(e)))
    console.log(`提示 ${quote(exceptionsFile)}:1 [${e.kind}] 为 ${quote(e.file)} 新增的例外没有用到，请删除。`);
  console.log(failed ? `守底线检查失败：${failed} 处违规。` : '守底线检查通过。');
  return failed ? 1 : 0;
}

function main(args) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: { base: { type: 'string' }, root: { type: 'string' } } }));
  } catch {
    console.error('用法：node tools/check-floor.js [--root <工作树>] [--base <提交>]');
    return 2;
  }
  root = path.resolve(values.root || '.');
  let base;
  try {
    base = (
      values.base !== undefined
        ? git(['rev-parse', '--verify', '--end-of-options', values.base + '^{commit}'])
        : git(['merge-base', 'origin/main', 'HEAD'])
    ).trim();
  } catch {
    console.error(
      `无法取得基准提交 ${quote(values.base || 'origin/main 与 HEAD 的合并基点')}，请核对本地提交或指定 --base。`
    );
    return 2;
  }
  return snapshot(base);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error('守底线检查未完成：' + quote(error.message));
  process.exitCode = 1;
}
