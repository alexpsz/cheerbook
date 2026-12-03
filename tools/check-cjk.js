'use strict';
// CJK literal ratchet. Words the site shows belong in i18n/<locale>/*.json;
// Chinese written straight into code is debt to pay off. Per file, this counts the pieces of
// text that contain CJK and that a visitor could read:
//   .js    string and template literals (comments and regular expressions are not counted);
//   .html  runs of text and attribute values outside comments;
//   .css   strings outside comments (content: "…").
// A file may only go down from its number in tools/cjk-baseline.json; a new file starts at 0.
// `--prune` writes lower numbers back (and drops files that are gone); it never raises one. Raising a
// number, or exempting a file, is an edit of the baseline by hand, with its reason, in review.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const baselineFile = path.join(__dirname, 'cjk-baseline.json');
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// The code that renders the site, the editor and the Worker's answers.
const SCOPES = [{ dir: 'lib', deep: false }, { dir: 'site', deep: true }, { dir: 'worker', deep: false }];
const EXTRA = ['tools/build-site.js'];
const EXTENSIONS = new Set(['.js', '.html', '.css']);

/** Every file the ratchet looks at, as repository paths, sorted. */
function files(base = root) {
  const out = [];
  const walk = (dir, deep) => {
    const full = path.join(base, dir);
    if (!fs.existsSync(full)) return;
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      const rel = dir + '/' + entry.name;
      if (entry.isDirectory()) { if (deep && entry.name !== 'node_modules') walk(rel, deep); }
      else if (EXTENSIONS.has(path.extname(entry.name))) out.push(rel);
    }
  };
  for (const scope of SCOPES) walk(scope.dir, scope.deep);
  for (const extra of EXTRA) if (fs.existsSync(path.join(base, extra))) out.push(extra);
  return out.sort();
}

// A `/` starts a regular expression after these characters or keywords, and divides after anything else.
const REGEX_AFTER = new Set([...'(,=:[!&|?{};+-*%<>~^']);
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);

/** The string and template literals of a script, comments and regular expressions left out. */
function jsLiterals(source) {
  const literals = [];
  let i = 0, last = '', word = '';
  const n = source.length;
  // Template literal: its text parts and, inside ${…}, whatever literals the code there has.
  function template() {
    let text = '';
    i++;
    while (i < n) {
      const c = source[i];
      if (c === '\\') { text += source.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { i++; break; }
      if (c === '$' && source[i + 1] === '{') {
        i += 2;
        last = ''; word = '';
        code(1);
        text += '${}';
        continue;
      }
      text += c; i++;
    }
    literals.push(text);
  }
  function code(depth) {
    while (i < n) {
      const c = source[i];
      if (c === '/' && source[i + 1] === '/') { const end = source.indexOf('\n', i); i = end < 0 ? n : end; continue; }
      if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end < 0 ? n : end + 2; continue; }
      if (c === '"' || c === "'") {
        let j = i + 1, text = '';
        while (j < n && source[j] !== c && source[j] !== '\n') { if (source[j] === '\\') { text += source.slice(j, j + 2); j += 2; } else text += source[j++]; }
        literals.push(text);
        i = j + 1; last = 'x'; word = '';
        continue;
      }
      if (c === '`') { template(); last = 'x'; word = ''; continue; }
      if (c === '/' && (last === '' || REGEX_AFTER.has(last) || REGEX_KEYWORDS.has(word))) {
        // A regular expression: skip it, classes and escapes included.
        let j = i + 1, inClass = false;
        while (j < n && source[j] !== '\n') {
          const d = source[j];
          if (d === '\\') { j += 2; continue; }
          if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) break;
          j++;
        }
        i = j + 1;
        while (i < n && /[a-z]/i.test(source[i])) i++;
        last = 'x'; word = '';
        continue;
      }
      if (depth > 0 && c === '{') depth++;
      if (depth > 0 && c === '}' && --depth === 0) { i++; return; }
      if (/\s/.test(c)) { i++; continue; }
      if (/[\w$]/.test(c)) {
        let j = i;
        while (j < n && /[\w$]/.test(source[j])) j++;
        // A property named like a keyword (obj.in / 2) is a value, not the keyword.
        word = last === '.' ? '' : source.slice(i, j); last = 'x'; i = j;
        continue;
      }
      // i++ / 2: after a postfix ++ or --, a slash divides.
      if ((c === '+' || c === '-') && source[i + 1] === c && last === 'x') { i += 2; continue; }
      last = c; word = ''; i++;
    }
  }
  code(0);
  return literals;
}

/** Text runs and attribute values of a page template, comments left out. */
function htmlPieces(source) {
  const body = source.replace(/<!--[\s\S]*?-->/g, ' ');
  const pieces = [];
  for (const match of body.matchAll(/<[^>]*>|[^<]+/g)) {
    const part = match[0];
    if (part.startsWith('<')) for (const value of part.matchAll(/=\s*("[^"]*"|'[^']*')/g)) pieces.push(value[1]);
    else pieces.push(part);
  }
  return pieces;
}

/** Strings of a stylesheet, comments left out. */
function cssStrings(source) {
  return [...source.replace(/\/\*[\s\S]*?\*\//g, ' ').matchAll(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g)].map(m => m[0]);
}

/** How many readable pieces of `source` (a file of type `ext`) contain CJK. */
function count(source, ext) {
  const pieces = ext === '.js' ? jsLiterals(source) : ext === '.html' ? htmlPieces(source) : ext === '.css' ? cssStrings(source) : [];
  return pieces.filter(piece => CJK.test(piece)).length;
}

/** Counts for every file in scope, `{ path: n }`, files without CJK left out. */
function measure(base = root) {
  const counts = {};
  for (const file of files(base)) {
    const n = count(fs.readFileSync(path.join(base, file), 'utf8'), path.extname(file));
    if (n) counts[file] = n;
  }
  return counts;
}

function readBaseline(file = baselineFile) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || typeof data.counts !== 'object' || typeof data.exempt !== 'object') throw new Error('cjk-baseline.json 需要 counts 与 exempt 两项');
  for (const [name, reason] of Object.entries(data.exempt)) {
    if (typeof reason !== 'string' || !reason.trim()) throw new Error(`豁免 ${name} 没有写理由`);
  }
  return data;
}

/** Problems (a file went up, or a new file has CJK) and the files that went down. */
function compare(counts, baseline) {
  const problems = [], lower = [];
  for (const [file, n] of Object.entries(counts)) {
    if (Object.hasOwn(baseline.exempt, file)) continue;
    const was = Object.hasOwn(baseline.counts, file) ? baseline.counts[file] : 0;
    if (n > was) problems.push(`${file}：代码里的 CJK 文字从 ${was} 处增加到 ${n} 处。界面文字请放进 i18n/zh-Hans/*.json，用 t('…') 或 {{t:…}} 取用。`);
    else if (n < was) lower.push(file);
  }
  for (const [file, was] of Object.entries(baseline.counts)) if (!Object.hasOwn(counts, file) && was > 0) lower.push(file);
  return { problems, lower: lower.sort() };
}

/** The baseline with every count lowered to what it is now; never raised. */
function pruned(counts, baseline) {
  const next = {};
  for (const [file, was] of Object.entries(baseline.counts)) {
    const n = counts[file] || 0;
    if (n > 0) next[file] = Math.min(n, was);
  }
  return { ...baseline, counts: Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))) };
}

if (require.main === module) {
  const baseline = readBaseline();
  const counts = measure();
  const { problems, lower } = compare(counts, baseline);
  if (process.argv.includes('--prune')) {
    fs.writeFileSync(baselineFile, JSON.stringify(pruned(counts, baseline), null, 2) + '\n');
    console.log(`CJK 基线已收紧：${lower.length} 个文件。`);
  }
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  const total = Object.entries(counts).filter(([file]) => !Object.hasOwn(baseline.exempt, file)).reduce((sum, [, n]) => sum + n, 0);
  console.log(`CJK 文字棘轮：${total} 处${lower.length && !process.argv.includes('--prune') ? `，${lower.length} 个文件已减少（可运行 node tools/check-cjk.js --prune 收紧基线）` : ''}。`);
}

module.exports = { files, jsLiterals, htmlPieces, cssStrings, count, measure, readBaseline, compare, pruned };
