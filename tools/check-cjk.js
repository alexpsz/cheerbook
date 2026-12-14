'use strict';
// Count CJK in JavaScript strings and templates, HTML text and attributes, and CSS strings.
// Move visible words into the translation tables. New files start at zero. --prune only lowers existing counts.
// Any increase or exemption requires a reviewed change to tools/cjk-baseline.json.
const fs = require('node:fs'),
  path = require('node:path'),
  { filesIn } = require('./files-in');
const root = path.resolve(__dirname, '..'),
  baselineFile = path.join(__dirname, 'cjk-baseline.json');
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const SCOPES = [
  { dir: 'lib', deep: false },
  { dir: 'site', deep: true },
  { dir: 'worker', deep: false },
]; // Site, editor and Worker replies.
const EXTENSIONS = new Set(['.js', '.html', '.css']);

const { BUILD_ENTRIES, BUILD_MODULES, MARKUP, PAGE, pageModule } = require('./build-modules');
const BUILD_CODE = /^(?:tools|lib)\/.+\.c?js$/; // The code followed from BUILD_ENTRIES. Only its tools modules are listed.

/** Every file the ratchet looks at, as repository paths, sorted. */ function files(base = root) {
  const exists = file => fs.existsSync(path.join(base, file)),
    sources = SCOPES.filter(({ dir }) => exists(dir)).flatMap(({ dir, deep }) =>
      [...filesIn(base, dir, name => deep && name !== 'node_modules')].filter(file =>
        EXTENSIONS.has(path.extname(file))
      )
    );
  const built = Object.keys(BUILD_MODULES).filter(file => pageModule(file) && exists(file));
  return sources.concat(built).sort();
}

const LITERAL_REQUEST = /\s*(['"`])([^'"`\\$\n]*)\1\s*\)/y;
/**
 * The require calls in the code of a script, comments and strings left out: `{ request }` when the path is written out, and
 * `{ line }` when a relative path is put together at run time, which the check cannot follow. A package chosen at run time,
 * such as require(process.env.PLAYWRIGHT_PATH || 'playwright-core'), is left out.
 */
function requiresIn(source) {
  const code = maskLiterals(source);
  const found = [];
  for (const call of code.matchAll(/(?<![\w$.])require\s*\(/g)) {
    const open = call.index + call[0].length - 1;
    LITERAL_REQUEST.lastIndex = open + 1;
    const literal = LITERAL_REQUEST.exec(source);
    if (literal) {
      found.push({ request: literal[2] });
      continue;
    }
    let close = open;
    for (let depth = 0; close < code.length; close++) {
      if (code[close] === '(') depth++;
      else if (code[close] === ')' && --depth === 0) break;
    }
    if (/__dirname|__filename|['"`]\.\.?\//.test(source.slice(open, close)))
      found.push({ line: source.slice(0, open).split('\n').length });
  }
  return found;
}

/**
 * Follow the site build from BUILD_ENTRIES along its requires, through tools/ and lib/.
 * Returns the tools modules it loads, sorted, and a problem for each require the check cannot follow.
 */
function walkBuild(base) {
  const seen = new Set();
  const untraced = [];
  const queue = BUILD_ENTRIES.filter(file => fs.existsSync(path.join(base, file)));
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { request, line } of requiresIn(fs.readFileSync(path.join(base, file), 'utf8'))) {
      if (line) {
        untraced.push(
          `${file}:${line}：require 的路径请直接写成 './…' 或 '../…' 这样的字面量，tools/check-cjk.js 才能找出网站构建加载了哪些模块。`
        );
        continue;
      }
      if (!/^\.\.?\//.test(request)) continue; // A package or a node: built-in.
      const target = path.posix.join(path.posix.dirname(file), request);
      const loaded = [target, target + '.js', target + '.cjs'].find(
        name => BUILD_CODE.test(name) && fs.existsSync(path.join(base, name))
      );
      if (loaded) queue.push(loaded);
    }
  }
  return { modules: [...seen].filter(file => file.startsWith('tools/')).sort(), untraced };
}
/** The tools modules the site build loads, directly or through lib/, as repository paths, sorted. */
const buildModules = (base = root) => walkBuild(base).modules;

/** Where BUILD_MODULES and the modules the build loads (`loaded`) disagree, one sentence per module. */
function registryProblems(loaded) {
  const unlisted = loaded
    .filter(file => !Object.hasOwn(BUILD_MODULES, file))
    .map(
      file =>
        `${file}：网站构建会加载它，但 tools/build-modules.js 的 BUILD_MODULES 没有登记。它往页面里写字就登记为 PAGE，只给命令行用就写上理由。`
    );
  const stale = Object.keys(BUILD_MODULES)
    .filter(file => pageModule(file) && !loaded.includes(file))
    .map(file => `${file}：网站构建已不再加载它，请从 tools/build-modules.js 的 BUILD_MODULES 删掉这一项。`);
  return unlisted.concat(stale);
}
const REGEX_AFTER = new Set([...'(,=:[!&|?{};+-*%<>~^']); // A slash after any of these starts a regex. Else it divides.
const REGEX_KEYWORDS = new Set([
  'return',
  'typeof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'instanceof',
  'yield',
  'await',
]);
// Text inside a throw statement or passed to one of these calls goes to the command line, never into a page a build module writes.
const MESSAGE_CALL = /^(?:console\.\w+|process\.std(?:out|err)\.write)$|(?:^|\.)(?:[A-Z]\w*)?Error$/;
/** Preserve columns and template substitutions when masking literals and comments for ownership checks. */ function scanScript(
  source,
  maskCode,
  messages = true
) {
  const parts = [];
  let visible = 0,
    i = 0;
  let quiet = 0; // Above zero inside a throw statement or a MESSAGE_CALL.
  /** Collect a literal, unless it is a command-line message and the caller leaves those out. */
  function keep(text) {
    if (!maskCode && (messages || quiet === 0)) parts.push(text);
  }
  function hide(start, replacement = '') {
    if (!maskCode) return;
    parts.push(
      source.slice(visible, start),
      source.slice(start, i - replacement.length).replace(/[^\n]/g, ' '),
      replacement
    );
    visible = i;
  }
  // Match only at the cursor. Each rule consumes escapes before looking for its closing delimiter.
  const tokens =
    /(\s+)|([\w$]+)|(\/\/[^\n]*|\/\*.*?(?:\*\/|$))|"((?:\\(?:.|$)|[^"\\\n])*)(?:"|\n|$)|'((?:\\(?:.|$)|[^'\\\n])*)(?:'|\n|$)|./sy;
  const chunk = /(?:\\(?:.|$)|[^`\\$]|\$(?!\{))*/sy;
  // A slash ends a regexp only outside a character class. Capture the terminator for incomplete edits.
  const pattern = /\/(?:\\(?:.|$)|[^\\[/\n]|\[(?:\\(?:.|$)|[^\]\\\n])*(?:\]|(?=\n|$)))*(\/|\n|$)[a-z]*/isy;
  function take(rule) {
    rule.lastIndex = i;
    const match = rule.exec(source);
    i = rule.lastIndex;
    return match;
  }
  function template(start) {
    let text = '';
    for (;;) {
      text += take(chunk)[0];
      if (source[i] !== '$') break;
      i += 2;
      hide(start, '(');
      code(1);
      text += '${}';
      start = i;
    }
    if (source[i] === '`') i++;
    hide(start);
    keep(text);
  }
  const canStartRegex = previous =>
    !(maskCode && previous === '}') && (!previous || REGEX_AFTER.has(previous) || REGEX_KEYWORDS.has(previous));
  function code(depth) {
    let previous = '';
    const outer = quiet;
    const open = []; // One entry per open bracket: true when it starts a MESSAGE_CALL.
    let callee = ''; // The dotted name just read, such as console.log.
    let dotted = false;
    let thrown = -1; // The bracket depth of the throw statement being read.
    function endThrow() {
      if (thrown < 0) return;
      thrown = -1;
      quiet--;
    }
    while (i < source.length) {
      const start = i,
        [token, space, name, comment, double, single] = take(tokens);
      if ((space || comment) && thrown === open.length && token.includes('\n')) endThrow(); // A line break ends a throw at its own depth.
      if (space) continue;
      if (comment) {
        hide(start);
        continue;
      }
      const afterDot = dotted;
      dotted = false;
      if (name) {
        callee = afterDot ? callee + '.' + name : name;
        if (name === 'throw' && previous !== '.' && thrown < 0) {
          thrown = open.length;
          quiet++;
        }
        previous = previous !== '.' && REGEX_KEYWORDS.has(name) ? name : 'value'; // obj.in / 2 uses a property, not a keyword.
        continue;
      }
      const called = callee;
      callee = '';
      if (double != null || single != null) {
        hide(start);
        keep(double ?? single);
      } else if (token === '`') {
        template(start);
      } else if (token === '/' && canStartRegex(previous)) {
        i = start; // Division after an object literal can contain a binding. Keep it visible, as well as an unclosed regexp.
        if (take(pattern)[1] !== '/' && maskCode) {
          previous = '/';
          i = start + 1;
          continue;
        }
        hide(start);
      } else if (
        (token === '+' || token === '-') &&
        source[i] === token &&
        (previous === 'value' || REGEX_KEYWORDS.has(previous))
      ) {
        i++; // i++ / 2 is division.
        continue;
      } else {
        if (token === '.' && called) {
          callee = called;
          dotted = true;
        } else if (token === '(' || token === '[' || token === '{') {
          const message = token === '(' && MESSAGE_CALL.test(called);
          open.push(message);
          if (message) quiet++;
        } else if (token === ')' || token === ']' || token === '}') {
          if (open.length && open.pop()) quiet--;
          if (thrown > open.length) endThrow();
        } else if (token === ';' && thrown === open.length) {
          endThrow();
        }
        if (depth && token === '{') depth++;
        if (depth && token === '}' && --depth === 0) {
          quiet = outer;
          hide(start, ')');
          return;
        }
        previous = token;
        continue;
      }
      previous = 'value';
    }
  }
  code(0);
  return maskCode ? parts.join('') + source.slice(visible) : parts;
}
const jsLiterals = source => scanScript(source, false),
  maskLiterals = source => scanScript(source, true);
/** The literals a build module can put on a page: everything jsLiterals finds except command-line messages. */
const pageLiterals = source => scanScript(source, false, false);
/** Text runs and attribute values of a page template, comments left out. */ function htmlPieces(source) {
  return Array.from(source.replace(/<!--[\s\S]*?-->/g, ' ').matchAll(/<[^>]*>|[^<]+/g), match => match[0]).flatMap(
    part => (part.startsWith('<') ? Array.from(part.matchAll(/=\s*("[^"]*"|'[^']*')/g), match => match[1]) : [part])
  );
}
/** Strings of a stylesheet, comments left out. */ const cssStrings = source =>
  [...source.replace(/\/\*[\s\S]*?\*\//g, ' ').matchAll(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g)].map(
    m => m[0]
  );
/** How many readable pieces of `source` (a file of type `ext`) contain CJK. */ function count(source, ext) {
  const pieces =
    ext === '.js'
      ? jsLiterals(source)
      : ext === '.html'
        ? htmlPieces(source)
        : ext === '.css'
          ? cssStrings(source)
          : [];
  return pieces.filter(piece => CJK.test(piece)).length;
}
/** The markup a MARKUP module writes into the placeholders of the page template `page`: the placeholders alone, expanded. */
function expandedPlaceholders(base, file, page) {
  const placeholders = page.match(/<!--[\s\S]*?-->/g) || [];
  const { expandEditorMarkup } = require(path.join(base, file));
  if (typeof expandEditorMarkup !== 'function')
    throw new Error(`${file} 登记为 MARKUP，却没有给出 expandEditorMarkup。`);
  return expandEditorMarkup(placeholders.join('\n'));
}
/** Counts for every file in scope, `{ path: n }`, files without CJK left out. */ function measure(base = root) {
  const scanned = files(base);
  const read = file => fs.readFileSync(path.join(base, file), 'utf8');
  const templates = scanned.filter(file => path.extname(file) === '.html').map(read);
  function occurrences(file) {
    if (BUILD_MODULES[file] === MARKUP)
      return templates.reduce((n, page) => n + count(expandedPlaceholders(base, file, page), '.html'), 0);
    if (BUILD_MODULES[file] === PAGE) return pageLiterals(read(file)).filter(piece => CJK.test(piece)).length;
    return count(read(file), path.extname(file));
  }
  return Object.fromEntries(scanned.map(file => [file, occurrences(file)]).filter(([, n]) => n));
}
function readBaseline(file = baselineFile) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || typeof data.counts !== 'object' || typeof data.exempt !== 'object')
    throw new Error('cjk-baseline.json 需要 counts 与 exempt 两项');
  for (const [name, reason] of Object.entries(data.exempt))
    if (typeof reason !== 'string' || !reason.trim()) throw new Error(`豁免 ${name} 没有写理由`);
  return data;
}
/** Problems (a file went up, or a new file has CJK) and the files that went down. */ function compare(
  counts,
  baseline
) {
  const problems = [],
    lower = [];
  for (const [file, n] of Object.entries(counts)) {
    if (Object.hasOwn(baseline.exempt, file)) continue;
    const was = Object.hasOwn(baseline.counts, file) ? baseline.counts[file] : 0;
    if (n > was)
      problems.push(
        `${file}：代码里的 CJK 文字从 ${was} 处增加到 ${n} 处。界面文字请放进 i18n 对应词条的中文栏，用 t('…') 或 {{t:…}} 取用。`
      );
    else if (n < was) lower.push(file);
  }
  for (const [file, was] of Object.entries(baseline.counts))
    if (!Object.hasOwn(counts, file) && was > 0) lower.push(file);
  return { problems, lower: lower.sort() };
}
/** The baseline with every count lowered to what it is now; never raised. */ function pruned(counts, baseline) {
  const next = {};
  for (const [file, was] of Object.entries(baseline.counts)) {
    const n = counts[file] || 0;
    if (n > 0) next[file] = Math.min(n, was);
  }
  return { ...baseline, counts: Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))) };
}
if (require.main === module) {
  const baseline = readBaseline(),
    counts = measure(),
    { problems, lower } = compare(counts, baseline);
  const build = walkBuild(root);
  problems.push(...registryProblems(build.modules), ...build.untraced);
  if (process.argv.includes('--prune')) {
    fs.writeFileSync(baselineFile, JSON.stringify(pruned(counts, baseline), null, 2) + '\n');
    console.log(`CJK 基线已收紧：${lower.length} 个文件。`);
  }
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  const total = Object.entries(counts)
    .filter(([file]) => !Object.hasOwn(baseline.exempt, file))
    .reduce((sum, [, n]) => sum + n, 0);
  console.log(
    `CJK 文字棘轮：${total} 处${lower.length && !process.argv.includes('--prune') ? `，${lower.length} 个文件已减少（可运行 node tools/check-cjk.js --prune 收紧基线）` : ''}。`
  );
}
module.exports = {
  files,
  buildModules,
  registryProblems,
  jsLiterals,
  maskLiterals,
  pageLiterals,
  htmlPieces,
  cssStrings,
  count,
  measure,
  readBaseline,
  compare,
  pruned,
};
