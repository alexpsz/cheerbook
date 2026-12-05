'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { quote: quoteText } = require('../lib/contributors');
const { BASELINE: publicText, countHits, scanContent, validateBaseline } = require('./check-public-text');
// The runner also recognizes the legacy command prefix inside a log line.
const quote = value => quoteText(value).replaceAll('##[', '#\\u0023[');

let root = process.cwd();

const exceptionsFile = 'floor-exceptions.json';
const style = 'tools/style-baseline.json';
const cjk = 'tools/cjk-baseline.json';
const kinds = ['delete', 'skip', 'assert', 'baseline', 'wait'];
const testScript = file => file.startsWith('tests/') && /\.[cm]?[jt]sx?$/.test(file);
const browser = file => file.startsWith('tests/') && file.endsWith('-browser.cjs');
const zero = id => /^0+$/.test(id);

function git(args, env = process.env, input) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  });
}

// Stage the actual working files into a disposable index AND object directory. Git can
// then recognize renames even when the destination hasn't been staged or tracked yet.
function snapshot(base, inspect) {
  const objects = git(['rev-parse', '--path-format=absolute', '--git-path', 'objects']).trimEnd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-floor-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index'), GIT_OBJECT_DIRECTORY: path.join(tmp, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [objects, process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES].filter(Boolean).join(path.delimiter) };
    fs.mkdirSync(env.GIT_OBJECT_DIRECTORY);
    // Re-read bytes from disk, including staged files with further edits. Copying the
    // real index's stat cache can hide a same-size rewrite within one clock tick.
    const paths = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
    git(['update-index', '--add', '--remove', '-z', '--stdin'], env, paths);
    const run = args => git(args, env);
    const fields = run(['diff', '--cached', '--raw', '-z', '--no-abbrev', '--find-renames', base, '--']).split('\0');
    const changes = [];
    for (let i = 0; fields[i];) {
      const [, , oldId, newId, status] = fields[i++].split(' ');
      const oldFile = fields[i++];
      const file = status.startsWith('R') ? fields[i++] : oldFile;
      changes.push({ oldFile, file, oldId, newId, status });
    }
    return inspect(run, changes, base);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Keep both line-number spaces. A deleted assertion is located in the base revision.
function changedLines(run, oldId, newId, before, after) {
  const added = [], removed = [];
  const numbered = source => source.split('\n').map((text, i) => ({ text, line: i + 1 }));
  if (zero(oldId)) return { added: numbered(after), removed };
  if (zero(newId)) return { added, removed: numbered(before) };
  const diff = run(['diff', '--no-ext-diff', '--no-textconv', '--text', '-U0', oldId, newId]);
  let oldLine, newLine;
  for (const text of diff.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text);
    if (hunk) { oldLine = Number(hunk[1]); newLine = Number(hunk[2]); }
    else if (newLine !== undefined && text.startsWith('+')) added.push({ text: text.slice(1), line: newLine++ });
    else if (newLine !== undefined && text.startsWith('-')) removed.push({ text: text.slice(1), line: oldLine++ });
    else if (text.startsWith(' ')) { oldLine++; newLine++; }
  }
  return { added, removed };
}

function readExceptions(text) {
  const entries = JSON.parse(text);
  if (!Array.isArray(entries) || entries.some(e => !e || typeof e.file !== 'string' || !e.file.trim() ||
      !kinds.includes(e.kind) || typeof e.reason !== 'string' || !e.reason.trim())) {
    throw new Error(`${exceptionsFile}:1 请用数组逐项填写 file、kind（${kinds.join('、')}）和非空 reason。`);
  }
  return entries;
}

function balance(file, source) {
  if (!source) return [0, 0, 0];
  const data = JSON.parse(source);
  const counts = file === style ? data.entries.map(row => row[6]) : Object.values(data.counts);
  if (!counts.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error(`${file}:1 记账数量须为非负整数。`);
  return [counts.length, counts.reduce((sum, n) => sum + n, 0), file === cjk ? Object.keys(data.exempt).length : 0];
}

// On first registration only, derive the ceiling from blobs that existed before the
// checker was introduced. This also works when the comparison base predates its introduction.
function originalTextDebt(run, base, requested) {
  if (run(['ls-tree', base, '--', 'tools/check-public-text.js'])) return {};
  const first = run(['log', '--first-parent', '--reverse', '--diff-filter=A', '--format=%H',
    base + '..HEAD', '--', publicText]).split('\n')[0];
  const revision = first ? first + '^1' : 'HEAD';
  const counts = Object.create(null);
  for (const row of run(['ls-tree', '-r', '-z', revision]).split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t'), file = row.slice(tab + 1);
    if (!Object.hasOwn(requested, file)) continue;
    const [mode, , id] = row.slice(0, tab).split(' ');
    if (mode === '120000') counts[file] = { 'symbolic link': 1 };
    if (mode.startsWith('100')) {
      const hits = scanContent(file, Buffer.from(run(['cat-file', 'blob', id])));
      counts[file] = countHits(hits)[file];
    }
  }
  return counts;
}

// Preserve line positions while ignoring comments and quoted fixture data in test scripts.
function codeLines(source) {
  return source.replace(/"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|`(?:\\[\s\S]|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    match => match.replace(/[^\n]/g, ' '));
}

function disabledTests(source, added) {
  const disabled = /\.\s*(?:skip|todo)\s*\(|\b(?:test|describe)\s*\.\s*only\b|\{\s*(?:skip|todo)\s*:/g;
  const newLines = new Set(added.map(row => row.line));
  const found = new Set();
  for (const match of source.matchAll(disabled)) {
    const first = source.slice(0, match.index).split('\n').length;
    for (let i = 0; i < match[0].split('\n').length; i++) {
      if (newLines.has(first + i)) { found.add(first + i); break; }
    }
  }
  return found;
}

function waits(source) {
  let total = 0;
  const unknown = new Map();
  const constants = new Map();
  for (const match of source.matchAll(/\bconst\s+([\w$]+)\s*=\s*([.\w+-]+)\s*(?=[;,\n]|$)/g)) {
    constants.set(match[1], match[2]);
  }
  for (const match of source.matchAll(/\.\s*waitForTimeout\s*\(\s*([^)]*)\)/g)) {
    const arg = match[1].trim();
    const literal = (constants.get(arg) ?? arg).replaceAll('_', '');
    const ms = literal ? Number(literal) : NaN;
    if (Number.isFinite(ms)) total += ms;
    else unknown.set(arg, (unknown.get(arg) || 0) + 1);
  }
  return { total, unknown };
}

function check(run, changes, base) {
  const blob = id => zero(id) ? '' : run(['cat-file', 'blob', id]);
  const entries = run(['ls-files', '--', exceptionsFile]) ? readExceptions(run(['show', ':' + exceptionsFile])) : [];
  const modified = changes.find(c => c.file === exceptionsFile || c.oldFile === exceptionsFile);
  const old = !modified ? entries : modified.oldFile === exceptionsFile ? readExceptions(blob(modified.oldId) || '[]') : [];
  const same = (a, b) => a.file === b.file && a.kind === b.kind && a.reason === b.reason;
  // An exception holds until it reaches the base (origin/main): the changes of one unpushed batch share
  // it. Once it is in the base it is spent; otherwise it would wave through every later weakening of the
  // same file. A spent entry also stands in the way of registering the same words again, so it is to be deleted.
  const added = entries.filter(e => !old.some(o => same(e, o)));
  for (const e of entries.filter(e => !added.includes(e))) {
    console.log(`已失效 ${quote(e.file)} [${e.kind}] 基准版本已有这条例外，不再放宽，请从 ${exceptionsFile} 删除。`);
  }
  if (modified) {
    console.log(`${exceptionsFile} 已变更，本次放宽了 ${added.length} 处底线。`);
    for (const e of added) console.log(`  新增 ${quote(e.file)} [${e.kind}] ${quote(e.reason)}`);
    for (const e of old.filter(o => !entries.some(e => same(e, o)))) console.log(`  移除 ${quote(e.file)} [${e.kind}] ${quote(e.reason)}`);
  }

  let failed = 0;
  const used = new Set();
  function report(file, line, kind, message) {
    const exception = added.find(e => e.file === file && e.kind === kind);
    used.add(exception);
    const label = exception ? '已放宽' : '违规';
    console.log(`${label} ${quote(file)}:${line} [${kind}] ${message}${exception ? ' 理由：' + quote(exception.reason) : ''}`);
    if (!exception) failed++;
  }

  const delays = [];
  for (const { file, oldFile, oldId, newId, status } of changes) {
    if (status === 'D' && file.startsWith('tests/')) report(file, 1, 'delete', '测试文件被删除，请恢复文件。');
    if (![oldFile, file].some(f => testScript(f) || f === style || f === cjk || f === publicText)) continue;
    const before = blob(oldId), after = blob(newId);
    const { added, removed } = changedLines(run, oldId, newId, before, after);
    if (file === publicText && after) {
      const current = validateBaseline(JSON.parse(after));
      const previous = oldFile === file && before ? validateBaseline(JSON.parse(before)) : originalTextDebt(run, base, current);
      for (const [name, rules] of Object.entries(current)) {
        for (const [rule, count] of Object.entries(rules)) {
          const limit = previous[name]?.[rule] ?? 0;
          if (count > limit) report(file, added[0]?.line || 1, 'baseline',
            `请把 ${quote(name)} 的 ${quote(rule)} 从 ${count} 调低到 ${limit} 或更少。`);
        }
      }
    }
    if (file === style || file === cjk) {
      const previous = balance(file, oldFile === file ? before : '');
      const current = balance(file, after);
      if (current.some((n, i) => n > previous[i])) report(file, added[0]?.line || 1, 'baseline',
        `记账条目、数量或豁免净增加（${previous.join('/')} → ${current.join('/')}），请恢复基线。`);
    }
    if (testScript(file) && status !== 'D') {
      for (const line of disabledTests(codeLines(after), added)) {
        report(file, line, 'skip', '新增了跳过、待做或仅运行单项测试的标记，请恢复正常运行。');
      }
      const assertion = /^\s*(?:await\s+)?assert(?:\.\w+)*\s*\(/;
      const lost = removed.filter(({ text }) => assertion.test(text));
      const gain = added.filter(({ text }) => assertion.test(text)).length;
      if (lost.length > gain) report(file, lost[0].line, 'assert',
        `断言调用行净减少 ${lost.length - gain} 行（基准文件行号），请恢复断言。`);
    }
    if (browser(file) || browser(oldFile)) {
      const prior = waits(browser(oldFile) ? codeLines(before) : '');
      const next = waits(browser(file) ? codeLines(after) : '');
      const line = added.find(row => row.text.includes('waitForTimeout'))?.line || added[0]?.line || 1;
      for (const [arg, n] of next.unknown) {
        if (n > (prior.unknown.get(arg) || 0)) report(file, line, 'wait',
          '新增等待的毫秒数无法静态核对，请改为等待页面状态，或写明固定毫秒数。');
      }
      const delta = next.total - prior.total;
      if (delta) delays.push({ file, line, delta });
    }
  }
  if (delays.reduce((sum, d) => sum + d.delta, 0) > 0) {
    for (const d of delays.filter(d => d.delta > 0)) report(d.file, d.line, 'wait',
      `浏览器回归的固定等待总量净增加，此文件增加了 ${d.delta} 毫秒，请等待实际页面状态。`);
  }
  // Pointed out, not failed: it loosens nothing, and it is spent as soon as it reaches the base.
  for (const e of added.filter(e => !used.has(e))) {
    console.log(`提示 ${quote(exceptionsFile)}:1 [${e.kind}] 为 ${quote(e.file)} 新增的例外没有用到，请删除。`);
  }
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
    base = (values.base !== undefined ? git(['rev-parse', '--verify', '--end-of-options', values.base + '^{commit}']) :
      git(['merge-base', 'origin/main', 'HEAD'])).trim();
  } catch {
    console.error(`无法取得基准提交 ${quote(values.base || 'origin/main 与 HEAD 的合并基点')}，请核对本地提交或指定 --base。`);
    return 2;
  }
  return snapshot(base, check);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error('守底线检查未完成：' + quote(error.message));
  process.exitCode = 1;
}
