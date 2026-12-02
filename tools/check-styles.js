'use strict';
// Offline design checks. Parse declaration boundaries (including quoted URLs and nested functions)
// before classifying values. Selector, enclosing rules and multiplicity identify each item of debt.
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const tokenFile = 'site/tokens.css';
const baselineFile = path.join(__dirname, 'style-baseline.json');
// Migrated surfaces consume the public design vocabulary. Legacy pages keep their
// original aliases until their own migration; per-component layout data is still local.
const publicConsumers = new Set(['site/components.css', 'site/home.css']);

// The standalone submission document has its own stylesheet. Two sheets used by different
// documents cannot supply one another's variables. Unlisted new sheets see the tokens and themselves.
const imports = {
  'site/home.css': ['site/components.css'],
  'site/editor/editor.css': ['site/style.css'],
  'site/editor/mix.css': ['site/style.css', 'site/editor/editor.css'],
};

// Values supplied by CSSOM are data, not design constants. Only admit a producer in the
// stylesheet's actual client and only while the client still contains a write to that property.
const clients = { 'site/editor/editor.css': 'site/editor/app.js' };
const runtimeInputs = new Set(['--member', '--member-shift', '--b', '--seek-fill', '--ph-timing-h',
  '--left-w', '--video-w', '--watch-lyrics-h', '--lyrics-h', '--stick-columns', '--stick-width', '--stick-natural']);

const quoted = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g;
function normalize(value) {
  return value.trim().replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\s+/g, part => /^\s/.test(part) ? ' ' : part);
}

// Top-level separators count only outside functions, attribute selectors and strings.
function parts(source, separators) {
  const result = [];
  let start = 0, depth = 0, quote = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && separators.includes(c)) {
      result.push([source.slice(start, i), c]);
      start = i + 1;
    }
    if (depth < 0) throw new Error('多余的右括号');
  }
  if (depth || quote) throw new Error('引号或括号未闭合');
  result.push([source.slice(start), '']);
  return result;
}

function declarations(file, css) {
  const stack = [], records = [];
  css = css.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\*[\s\S]*?\*\//g, part => part.startsWith('/*') ? ' ' : part);
  for (const [text, separator] of parts(css, '{};')) {
    const field = normalize(text);
    if (separator === '{') { stack.push(field); continue; }
    if (field && !field.startsWith('@')) {
      const colon = field.indexOf(':');
      if (colon < 1 || !stack.length) throw new Error(`${file}：无法读取声明 ${field}`);
      const selectors = stack.filter(p => !p.startsWith('@'));
      const name = field.slice(0, colon).trim();
      records.push({ file, context: stack.filter(p => p.startsWith('@')), selector: selectors.join(' '),
        property: name.startsWith('--') ? name : name.toLowerCase(), value: field.slice(colon + 1).trim() });
    }
    if (separator === '}' && stack.pop() === undefined) throw new Error(`${file}：多余的右花括号`);
  }
  if (stack.length) throw new Error(`${file}：规则未闭合`);
  return records;
}

// Replace var() by a marker plus its fallback, preserving literals inside fallbacks. Quoted
// content and URLs cannot contribute a CSS colour, time or custom-property reference.
function inspectValue(value) {
  const refs = [];
  const input = value.replace(quoted, '""').replace(/url\(\s*(?:""|[^()]*)\s*\)/gi, 'URL');
  function walk(start, nested) {
    let result = '';
    for (let i = start; i < input.length;) {
      if (input[i] === ')' && nested) return { result, end: i + 1 };
      const call = /^[\w-]+\(/.exec(input.slice(i));
      if (!call) { result += input[i++]; continue; }
      const fn = call[0].slice(0, -1).toLowerCase();
      const inner = walk(i + call[0].length, true);
      if (fn === 'var') {
        const comma = inner.result.indexOf(',');
        const name = (comma < 0 ? inner.result : inner.result.slice(0, comma)).trim();
        if (!/^--[\w-]+$/.test(name)) throw new Error(`无效的 var() 名称 ${name}`);
        refs.push({ name, fallback: comma >= 0 });
        result += ' TOKEN ' + (comma < 0 ? '' : inner.result.slice(comma + 1)) + ' ';
      } else result += fn + '(' + inner.result + ')';
      i = inner.end;
    }
    return { result, end: input.length };
  }
  return { refs, literal: walk(0, false).result.replace(/!\s*important\s*$/i, '').trim() };
}

const names = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));
const number = /(?:^|[^\w-])-?(?:\d*\.\d+|\d+)(?:[a-z]+|%|\b)/i;
const lengthOrPercent = /(?:^|[^\w-])-?(?:\d*\.\d+|\d+)(?:px|em|rem|[sld]?v[wh]|vmin|vmax|cqw|cqh|pt|pc|in|cm|mm|q|ch|lh|ex|cap|ic|rlh|%)(?![\w-])/i;
const sizeKeyword = /\b(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger|math)\b/i;
const time = /(?:^|[^\w-])-?(?:\d*\.\d+|\d+)(?:ms|s)\b/i;
const colorFunction = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk|contrast-color)\(/i;
function hasColor(value) {
  return /#[\da-f]{3,8}\b/i.test(value) || colorFunction.test(value) || (value.toLowerCase().match(/[a-z][\w-]*/g) || []).some(word => names.has(word));
}
// Image-producing shorthands (including masks and markers) accept gradients with colour stops.
// Normalise engine prefixes before classification so the fallback and prefixed copy are both checked.
const colorProperty = /(?:color$|^(?:background(?:-image)?|border(?:-(?:top|right|bottom|left|block(?:-start|-end)?|inline(?:-start|-end)?|image(?:-source)?))?|mask(?:-image|-border(?:-source)?|-box-image(?:-source)?)?|list-style(?:-image)?|content|outline|fill|stroke|text-stroke|text-decoration|text-emphasis|column-rule|box-shadow|text-shadow|filter|caret)$)/;
function roles(property) {
  property = property.replace(/^-(?:webkit|moz|ms|o)-/, '');
  const result = [];
  if (colorProperty.test(property)) result.push('color');
  if (property.endsWith('-radius')) result.push('radius');
  if (property === 'font' || property === 'font-size') result.push('font-size');
  if (property === 'box-shadow' || property === 'text-shadow' || property === 'filter') result.push('shadow');
  if (property === 'z-index') result.push('z-index');
  if (/^(transition|animation)(?:-duration|-delay)?$/.test(property)) result.push('duration');
  return result;
}
const reset = /^(?:inherit|initial|unset|revert(?:-layer)?|none|auto|normal)$/i;
function hardcoded(kind, property, literal) {
  if (reset.test(literal)) return false;
  switch (kind) {
    case 'color': return hasColor(literal);
    case 'radius': case 'z-index': return number.test(literal);
    case 'duration': return time.test(literal);
    case 'shadow': return property === 'filter' ? /\bdrop-shadow\([^)]*[-.\d]/i.test(literal) : number.test(literal);
    case 'font-size': {
      if (property !== 'font') return sizeKeyword.test(literal) || number.test(literal);
      // The size precedes /line-height. A numeric weight and a line height aren't a font size.
      const beforeLeading = parts(literal, '/')[0][0];
      return lengthOrPercent.test(beforeLeading) || sizeKeyword.test(beforeLeading) || /(?:^|\s)0(?=\s|$)/.test(beforeLeading);
    }
  }
}

// Cover an @media use by an unconditional definition, or one guarded by the same conditions
// (also when the use has extra nested conditions). Container and supports conditions stay distinct.
function guards(context) {
  return context.filter(x => !/^@(?:layer|keyframes|-webkit-keyframes)\b/.test(x)).flatMap(x =>
    /^@media\s/i.test(x) && !x.includes(',') ? x.slice(7).split(/\s+and\s+/i).map(part => '@media ' + part) : [x]);
}
function selectorCases(selector) {
  function expand(s) {
    const match = /:(is|where|not|has)\(/.exec(s);
    if (!match) return [s];
    let end = match.index + match[0].length, depth = 1;
    for (; end < s.length && depth; end++) { if (s[end] === '(') depth++; if (s[end] === ')') depth--; }
    const inside = s.slice(match.index + match[0].length, end - 1);
    // Negative and relational selectors restrict a definition. Keep them opaque so e.g.
    // :root:not(.dark) cannot establish a default for :root in the dark branch.
    const options = ['is', 'where'].includes(match[1]) ? parts(inside, ',').map(([p]) => p.trim())
      : ['[condition-' + Buffer.from(s.slice(match.index, end)).toString('hex') + ']'];
    return options.flatMap(p => expand(s.slice(0, match.index) + p + s.slice(end)));
  }
  return parts(selector, ',').flatMap(([s]) => expand(s.trim()));
}

function compounds(selector) {
  const groups = [];
  let words = new Set(), edge = ' ';
  function finish() {
    if (!words.size) return;
    // A sibling does not transmit its variables. Retain its constraint on the subject, but
    // remove that sibling from the sequence of ancestors that can transmit definitions.
    if (edge === '+' || edge === '~') {
      const sibling = groups.pop();
      words.add(edge + [...(sibling?.words || [])].sort().join(''));
      edge = sibling?.edge || ' ';
    }
    groups.push({ words, edge });
    words = new Set();
    edge = ' ';
  }
  for (const word of selector.match(/\[[^\]]+\]|[.#][\w-]+|::?[\w-]+|[\w-]+|[>+~]|\s+/g) || []) {
    if (/^[>+~\s]/.test(word)) {
      finish();
      if (!/^\s/.test(word)) edge = word;
    } else words.add(word);
  }
  finish();
  return groups;
}

// Editor styles also load on the surrounding site header/footer. Establish the editor ancestor
// from its HTML fragments and DOM factory calls, excluding shared classes/IDs seen in the shell.
function editorMarkers(scripts, markup) {
  function markers(source) {
    const found = new Set();
    const attrs = /(?:\b(class|id)="([^"]*)"|\b(class|id):\s*['"`]([\w -]+))/g;
    for (const m of source.matchAll(attrs)) {
      const prefix = (m[1] || m[3]) === 'class' ? '.' : '#';
      for (const token of (m[2] ?? m[4]).trim().split(/\s+/)) if (/^[\w-]+$/.test(token)) found.add(prefix + token);
    }
    return found;
  }
  const result = new Set();
  for (const [template, client] of [['site/editor/page.html', 'site/editor/app.js'], ['site/editor/mix.html', 'site/editor/mix.js']]) {
    const html = markup[template] || '';
    if (!/^\s*<div\b[^>]*class="[^"]*\beditor\b/.test(html)) continue;
    for (const word of markers(html + '\n' + (scripts[client] || ''))) result.add(word);
  }
  for (const word of markers([markup.shell, scripts['site/app.js'], scripts['site/browse.js']].join('\n'))) result.delete(word);
  return result;
}

function facts(selector, inside) {
  const chain = compounds(selector);
  for (const { words } of chain) {
    if (words.has('#editor') || words.has('#mixform') || words.has('.mixform')) words.add('.editor');
    if (words.has(':root') || words.has('html')) { words.add('html'); words.add(':root'); }
    for (const word of words) {
      if (word.startsWith('[') && word.includes('=')) words.add(word.split('=')[0] + ']');
      if (word === '[data-ph-seg]') words.add('[data-mode="edit"]');
    }
  }
  const marker = chain.findIndex(g => [...g.words].some(w => inside.has(w)));
  if (marker >= 0 && !chain.some(group => group.words.has('.editor'))) {
    chain.splice(marker, 0, { words: new Set(['.editor']), edge: ' ' });
  }
  chain.unshift({ words: new Set(['html', ':root']), edge: ' ' });
  return chain;
}
function covers(chain, required, orientation) {
  let index = 0, previous = -1;
  for (const { words, edge } of required) {
    while (index < chain.length && ![...words].every(w => chain[index].words.has(w) ||
      (w === orientation && chain[index].words.has('[data-phone]')))) index++;
    if (index === chain.length || (edge === '>' && (index !== previous + 1 || chain[index].edge !== '>'))) return false;
    previous = index++;
  }
  return true;
}

function scan(files, scripts = {}, markup = {}) {
  const insideEditor = editorMarkers(scripts, markup);
  const writers = Object.fromEntries(Object.entries(scripts).map(([file, text]) => [
    file, text.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, part => part.startsWith('/') ? '' : part),
  ]));
  const records = Object.entries(files).flatMap(([file, css]) => declarations(file, css));
  const definitions = new Map(), tokenNames = new Set(), inferred = new Map();
  const issues = [], errors = [];
  for (const record of records) {
    Object.assign(record, inspectValue(record.value));
    record.branches = guards(record.context);
    if (!record.property.startsWith('--')) continue;
    if (!definitions.has(record.property)) definitions.set(record.property, []);
    definitions.get(record.property).push(record);
    if (record.file === tokenFile) tokenNames.add(record.property);
  }
  // Propagate the six roles into component-local calculations. A literal cannot escape the
  // ratchet by being moved into --local and then assigned to e.g. font-size or box-shadow.
  let grew;
  do {
    grew = false;
    for (const record of records) {
      const kinds = record.property.startsWith('--') ? inferred.get(record.property) || [] : roles(record.property);
      for (const { name } of record.refs) {
        if (tokenNames.has(name)) continue;
        if (!inferred.has(name)) inferred.set(name, new Set());
        for (const kind of kinds) if (!inferred.get(name).has(kind)) { inferred.get(name).add(kind); grew = true; }
      }
    }
  } while (grew);

  const cases = new Map();
  function alternatives(selector) {
    if (!cases.has(selector)) cases.set(selector, selectorCases(selector));
    return cases.get(selector);
  }
  function available(record, ref) {
    const visible = [record.file, tokenFile, ...(imports[record.file] || [])];
    const defs = (definitions.get(ref.name) || []).filter(d => visible.includes(d.file));
    const writer = writers[clients[record.file]] || '';
    const producer = new RegExp(`(?:\\.style\\.setProperty\\(\\s*["']${ref.name}["']\\s*,|\\bstyle\\s*:\\s*[^{};,]*\\{\\s*["']${ref.name}["']\\s*:)`);
    if (runtimeInputs.has(ref.name) && producer.test(writer)) return true;
    // Public design tokens must exist throughout the branch, even if a caller wrote a fallback.
    // Local data can be intentionally absent at this element, but needs a real source on this page.
    if (ref.fallback && !ref.name.startsWith('--cb-')) return defs.length > 0;
    const active = defs.filter(d => d.branches.every(branch => record.branches.includes(branch)));
    if (active.some(d => d.selector === ':root' || d.selector === 'html')) return true;
    const required = active.flatMap(d => alternatives(d.selector).map(compounds));
    return alternatives(record.selector).every(s => {
      const chain = facts(s, record.file.startsWith('site/editor/') ? insideEditor : new Set());
      // The phone layout has exactly two orientations. Both must be covered at an unsplit use.
      const layouts = chain.some(({ words }) => words.has('[data-phone]') && ![...words].some(w => w.startsWith('[data-phone=')))
        ? ['[data-phone="tall"]', '[data-phone="wide"]'] : [''];
      return layouts.every(layout => required.some(group => covers(chain, group, layout)));
    });
  }

  // A cycle in one root's effective declarations yields the CSS guaranteed-invalid value,
  // including cycles introduced by a theme override. Parent values inherited by children are
  // already computed; don't combine separately scoped alias graphs into a spurious cycle.
  const rootDefs = records.filter(r => r.property.startsWith('--') && alternatives(r.selector).some(s => s === ':root' || s === 'html'));
  const branches = new Map(rootDefs.map(r => [JSON.stringify([r.file, r.branches]), r]));
  for (const branch of branches.values()) {
    const effective = new Map(rootDefs.filter(r => r.file === branch.file && r.branches.every(x => branch.branches.includes(x))).map(r => [r.property, r]));
    const done = new Set(), visiting = new Set();
    function visit(name) {
      if (!effective.has(name) || done.has(name)) return;
      if (visiting.has(name)) {
        errors.push({ ...effective.get(name), reason: `${name} 在 ${branch.branches.join(' ') || ':root'} 中循环引用` });
        return;
      }
      visiting.add(name);
      for (const ref of effective.get(name).refs) visit(ref.name);
      visiting.delete(name);
      done.add(name);
    }
    for (const name of effective.keys()) visit(name);
  }

  for (const r of records) {
    for (const ref of r.refs) {
      if (publicConsumers.has(r.file) && tokenNames.has(ref.name) && !ref.name.startsWith('--cb-')) {
        errors.push({ ...r, reason: `${ref.name} 是兼容令牌，已迁移的样式表请引用对应的 --cb-* 公共令牌` });
      } else if (!available(r, ref)) errors.push({ ...r, reason: `${ref.name} 在此作用域缺少定义` });
    }
    if (r.file === tokenFile) continue;
    const globalDefinition = r.property.startsWith('--') && alternatives(r.selector).some(selector => /^(?:html|:root|body)$/.test(selector));
    if (globalDefinition || tokenNames.has(r.property) || r.property.startsWith('--cb-')) errors.push({ ...r, reason: '设计令牌只可在 site/tokens.css 中定义或覆盖' });
    const kinds = r.property.startsWith('--') ? inferred.get(r.property) || [] : roles(r.property);
    for (const kind of kinds) if (hardcoded(kind, r.property, r.literal)) {
      issues.push([kind, r.file, r.context.join(' > '), r.selector, r.property, r.value]);
    }
  }
  return { errors, entries: counted(issues) };
}

function counted(issues) {
  const counts = new Map();
  for (const issue of issues) {
    const key = JSON.stringify(issue);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.keys()].sort().map(key => [...JSON.parse(key), counts.get(key)]);
}

function compare(current, baseline) {
  const counts = new Map(baseline.map(row => [JSON.stringify(row.slice(0,-1)), row.at(-1)]));
  const changes = [];
  for (const entry of current) {
    const key = JSON.stringify(entry.slice(0,-1));
    const delta = entry.at(-1) - (counts.get(key) || 0);
    if (delta) changes.push({ entry, delta });
    counts.delete(key);
  }
  for (const [key, n] of counts) changes.push({ entry: JSON.parse(key), delta: -n });
  return changes;
}

function sources(dir, ext) {
  const result = {};
  for (const item of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = dir + '/' + item.name;
    if (item.isDirectory()) Object.assign(result, sources(file, ext));
    else if (item.name.endsWith(ext)) result[file] = fs.readFileSync(path.join(root, file), 'utf8');
  }
  return result;
}
function baselineText(entries) {
  return '{\n  "columns": ["category", "file", "context", "selector", "property", "value", "count"],\n  "entries": [\n' +
    entries.map(row => '    ' + JSON.stringify(row)).join(',\n') + '\n  ]\n}\n';
}
function parseBaseline(text, label) {
  const rows = JSON.parse(text).entries;
  if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row) || row.length !== 7 ||
    row.slice(0, 6).some(field => typeof field !== 'string') || !Number.isSafeInteger(row[6]) || row[6] <= 0)) {
    throw new Error(`${label} 的基线记录格式不正确`);
  }
  return rows;
}

// The worktree's list must be an exact inventory and a subset of each available historical
// list. Keep the checks independent: editing CSS and its allowance together must still fail.
function ratchet(entries, baseline, ceilings) {
  return {
    changes: compare(entries, baseline),
    growth: ceilings.flatMap(({ ref, rows }) => rows === null ? [] :
      compare(baseline, rows).filter(change => change.delta > 0).map(change => ({ ...change, ref }))),
  };
}

function readGit(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_OPTIONAL_LOCKS: '0' } });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || '读取本地 Git 基准失败');
  return result.stdout;
}

function historicalCeilings(base) {
  // Exported snapshots can be unpacked *inside* a different checkout. Never use that
  // enclosing repository as the supposed history of this site.
  if (!fs.existsSync(path.join(root, '.git'))) {
    if (base) throw new Error('--base 需要当前项目的本地 Git 仓库');
    return [];
  }
  const ceilings = [], seen = new Set();
  for (const ref of new Set(base ? ['HEAD', base] : ['HEAD'])) {
    let commit;
    try { commit = readGit(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim(); }
    catch (error) {
      if (ref === 'HEAD' && !readGit(['rev-list', '--all', '--max-count=1']).trim()) continue; // Unborn repository.
      throw new Error(`无法读取本地基准 ${ref}：${error.message}`);
    }
    if (seen.has(commit)) continue;
    seen.add(commit);
    const name = 'tools/style-baseline.json';
    const exists = readGit(['ls-tree', '--full-tree', '--name-only', commit, '--', name]).trim() === name;
    ceilings.push({ ref, rows: exists ? parseBaseline(readGit(['cat-file', 'blob', commit + ':' + name]), ref) : null });
  }
  return ceilings;
}
function main() {
  const { entries, errors } = scan(sources('site', '.css'), sources('site', '.js'), { ...sources('site', '.html'), shell: fs.readFileSync(path.join(__dirname, 'build-site.js'), 'utf8') });
  const summary = {};
  for (const [kind, , , , , , n] of entries) summary[kind] = (summary[kind] || 0) + n;
  console.error('全站样式基线计数', JSON.stringify(summary));
  for (const error of errors) console.error(`  ${error.file} ${error.context.join(' ')} ${error.selector} { ${error.property}: ${error.value} }：${error.reason}`);
  if (errors.length) return 1;
  if (process.argv.includes('--inventory')) { process.stdout.write(baselineText(entries)); return 0; }
  const args = process.argv.slice(2);
  const index = args.indexOf('--base');
  if (index >= 0 && (!args[index + 1] || args[index + 1].startsWith('-'))) throw new Error('--base 后请填写本地已有的提交或引用');
  const baseline = parseBaseline(fs.readFileSync(baselineFile, 'utf8'), baselineFile);
  const ceilings = historicalCeilings(index < 0 ? null : args[index + 1]);
  for (const { ref, rows } of ceilings) if (rows === null) console.error(`本地 ${ref} 尚无样式清单，按首次建表核对当前 CSS。`);
  const { changes, growth } = ratchet(entries, baseline, ceilings);
  for (const { entry, delta, ref } of growth) console.error(`  基线超过本地 ${ref} 上限 ×${delta}，请改用令牌并移除新增额度：${JSON.stringify(entry.slice(0,6))}`);
  if (growth.length) return 1;
  for (const { entry, delta } of changes) console.error(`  ${delta > 0 ? '新增违规，请改用令牌' : '已消除，请删除或调低基线项'} ×${Math.abs(delta)} ${JSON.stringify(entry.slice(0,6))}`);
  if (changes.length && changes.every(change => change.delta < 0) && process.argv.includes('--prune')) {
    fs.writeFileSync(baselineFile, baselineText(entries));
    return 0;
  }
  return changes.length ? 1 : 0;
}

module.exports = { declarations, scan, compare, ratchet, sources, baselineText };
if (require.main === module) {
  try { process.exitCode = main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
