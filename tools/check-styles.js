'use strict'; // Track each declaration by selector, enclosing rules and count. Quoted URLs can contain separators.
const fs = require('node:fs'),
  { spawnSync } = require('node:child_process'),
  path = require('node:path');
const { filesIn } = require('./files-in'),
  { expandEditorMarkup } = require('./editor-markup');
const root = path.resolve(__dirname, '..'),
  tokenFile = 'site/tokens.css',
  baselineFile = path.join(__dirname, 'style-baseline.json');
const componentFile = 'site/components.css'; // Only tokens and components cross page stylesheets.
const clients = { 'site/editor/editor.css': 'site/editor/app.js' }; // Accept runtime values written by this sheet's own client.
const runtimeInputs = new Set([
  '--member',
  '--member-shift',
  '--b',
  '--seek-fill',
  '--ph-timing-h',
  '--left-w',
  '--video-w',
  '--watch-lyrics-h',
  '--watch-page-want',
  '--lyrics-h',
  '--stick-columns',
  '--stick-width',
  '--stick-natural',
]);
const quoted = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g;
const outside = pattern => new RegExp(quoted.source + '|' + pattern.source, 'g'); // Use one quoting rule for comments, space and separators.
const whitespace = outside(/\s+/),
  cssComments = outside(/\/\*[\s\S]*?\*\//);
const scriptComments = outside(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/),
  separatorsAndQuotes = outside(/\\[\s\S]|["'()[\]{},;/]/);
const normalize = value => value.trim().replace(whitespace, part => (/^\s/.test(part) ? ' ' : part));
// Prettier writes CSS strings and attribute values in single quotes; hand-written sheets use double quotes or none.
// Read them one way: in double quotes, unless the text holds a double quote or an escape.
const doubleQuoted = part =>
  part.startsWith("'") && !/["\\]/.test(part.slice(1, -1)) ? '"' + part.slice(1, -1) + '"' : part;
/** `css` with every string in double quotes where it can be, comments as they are. */
const cssQuotes = css => css.replace(cssComments, part => (part.startsWith('/*') ? part : doubleQuoted(part)));
// [name=value] reads as [name="value"].
const selectorText = field => field.replace(/\[([^=\]'"]+)=([^\]'"\s]+)\]/g, '[$1="$2"]');
/** Delimiters in strings, functions or attributes stay with the field they belong to. */ function parts(
  source,
  separators
) {
  const result = [];
  let start = 0,
    depth = 0;
  for (const { 0: token, index } of source.matchAll(separatorsAndQuotes)) {
    if (token === '"' || token === "'") throw new Error('引号或括号未闭合');
    if (token === '(' || token === '[') depth++;
    else if (token === ')' || token === ']') depth--;
    else if (!depth && separators.includes(token)) {
      result.push([source.slice(start, index), token]);
      start = index + 1;
    }
    if (depth < 0) throw new Error('多余的右括号');
  }
  if (depth) throw new Error('引号或括号未闭合');
  result.push([source.slice(start), '']);
  return result;
}
function declarations(file, css) {
  const stack = [],
    records = [];
  css = css.replace(cssComments, part => (part.startsWith('/*') ? ' ' : doubleQuoted(part)));
  for (const [text, separator] of parts(css, '{};')) {
    const field = normalize(text);
    if (separator === '{') {
      stack.push(field.startsWith('@') ? field : selectorText(field));
      continue;
    }
    if (field && !field.startsWith('@')) {
      const colon = field.indexOf(':');
      if (colon < 1 || !stack.length) throw new Error(`${file}：无法读取声明 ${field}`);
      const selectors = stack.filter(p => !p.startsWith('@')),
        name = field.slice(0, colon).trim();
      records.push({
        file,
        context: stack.filter(p => p.startsWith('@')),
        selector: selectors.join(' '),
        property: name.startsWith('--') ? name : name.toLowerCase(),
        value: field.slice(colon + 1).trim(),
      });
    }
    if (separator === '}' && stack.pop() === undefined) throw new Error(`${file}：多余的右花括号`);
  }
  if (stack.length) throw new Error(`${file}：规则未闭合`);
  return records;
}
/** Inspect literal fallbacks recursively. Ignore URLs and quoted strings. */ function inspectValue(value) {
  const refs = [],
    input = value.replace(quoted, '""').replace(/url\(\s*(?:""|[^()]*)\s*\)/gi, 'URL');
  const tokens = input.matchAll(/([\w-]+)\(|[\w-]+|[^\w)-]+|\)/g); // Consume an identifier once, even when it is long and not a function.
  function walk(nested) {
    let result = '';
    for (const [token, name] of tokens) {
      if (nested && token === ')') break;
      if (!name) {
        result += token;
        continue;
      }
      const fn = name.toLowerCase(),
        inner = walk(true);
      if (fn !== 'var') {
        result += fn + '(' + inner + ')';
        continue;
      }
      const comma = inner.indexOf(','),
        ref = inner.slice(0, comma < 0 ? undefined : comma).trim();
      if (!/^--[\w-]+$/.test(ref)) throw new Error(`无效的 var() 名称 ${ref}`);
      refs.push({ name: ref, fallback: comma >= 0 });
      result += ' TOKEN ' + (comma < 0 ? '' : inner.slice(comma + 1)) + ' ';
    }
    return result;
  }
  return {
    refs,
    literal: walk(false)
      .replace(/!\s*important\s*$/i, '')
      .trim(),
  };
}
const names = new Set(
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(
    ' '
  )
);
const number = /(?:^|[^\w-])-?(?:\d*\.\d+|\d+)(?:[a-z]+|%|\b)/i;
const lengthOrPercent =
  /(?:^|[^\w-])-?(?:\d*\.\d+|\d+)(?:px|em|rem|[sld]?v[wh]|vmin|vmax|cqw|cqh|pt|pc|in|cm|mm|q|ch|lh|ex|cap|ic|rlh|%)(?![\w-])/i;
const sizeKeyword = /\b(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger|math)\b/i;
const time = /(?:^|[^\w-])-?(?:\d*\.\d+|\d+)(?:ms|s)\b/i;
const colorFunction =
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk|contrast-color)\(/i;
function hasColor(value) {
  return (
    /#[\da-f]{3,8}\b/i.test(value) ||
    colorFunction.test(value) ||
    (value.toLowerCase().match(/[a-z][\w-]*/g) || []).some(word => names.has(word))
  );
}
// Strip vendor prefixes before checking colour stops in gradients, masks and markers.
const colorProperty =
  /(?:color$|^(?:background(?:-image)?|border(?:-(?:top|right|bottom|left|block(?:-start|-end)?|inline(?:-start|-end)?|image(?:-source)?))?|mask(?:-image|-border(?:-source)?|-box-image(?:-source)?)?|list-style(?:-image)?|content|outline|fill|stroke|text-stroke|text-decoration|text-emphasis|column-rule|box-shadow|text-shadow|filter|caret)$)/;
const numeric = value => number.test(value); // Check literals by property. Variables inherit all roles at use sites.
const checks = {
  color: [colorProperty, hasColor],
  radius: [/-radius$/, numeric],
  'font-size': [
    /^(?:font|font-size)$/,
    (value, property) => {
      if (property !== 'font') return sizeKeyword.test(value) || numeric(value);
      const size = parts(value, '/')[0][0]; // Skip the weight and the line height in a font shorthand.
      return lengthOrPercent.test(size) || sizeKeyword.test(size) || /(?:^|\s)0(?=\s|$)/.test(size);
    },
  ],
  shadow: [
    /^(?:box-shadow|text-shadow|filter)$/,
    (value, property) => (property === 'filter' ? /\bdrop-shadow\([^)]*[-.\d]/i.test(value) : numeric(value)),
  ],
  'z-index': [/^z-index$/, numeric],
  duration: [/^(?:transition|animation)(?:-duration|-delay)?$/, value => time.test(value)],
};
const reset = /^(?:inherit|initial|unset|revert(?:-layer)?|none|auto|normal)$/i;
/** A definition must cover the use unconditionally or under a subset of its media conditions. */
const guards = context =>
  context
    .filter(x => !/^@(?:layer|keyframes|-webkit-keyframes)\b/.test(x))
    .flatMap(x =>
      /^@media\s/i.test(x) && !x.includes(',')
        ? x
            .slice(7)
            .split(/\s+and\s+/i)
            .map(part => '@media ' + part)
        : [x]
    );
const splitSelectors = selector => parts(selector, ',').map(([part]) => part.trim());
function selectorCases(selector) {
  function expand(s) {
    const match = /:(is|where|not|has)\(/.exec(s);
    if (!match) return [s];
    let end = match.index + match[0].length,
      depth = 1;
    for (; end < s.length && depth; end++) {
      if (s[end] === '(') depth++;
      if (s[end] === ')') depth--;
    }
    const inside = s.slice(match.index + match[0].length, end - 1);
    const options = ['is', 'where'].includes(match[1])
      ? splitSelectors(inside) // Keep :not() and relational selectors opaque, even :root:not(.dark).
      : ['[condition-' + Buffer.from(s.slice(match.index, end)).toString('hex') + ']'];
    return options.flatMap(p => expand(s.slice(0, match.index) + p + s.slice(end)));
  }
  return splitSelectors(selector).flatMap(expand);
}
function compounds(selector) {
  const groups = [];
  let edge = ' ';
  for (const token of selector.match(/\[[^\]]+\]|[.#][\w-]+|::?[\w-]+|[\w-]+|[>+~]|\s+/g) || []) {
    if (/^\s/.test(token)) {
      edge ||= ' ';
      continue;
    }
    if (/^[>+~]/.test(token)) {
      edge = token;
      continue;
    }
    if (edge) {
      const words = new Set(); // Siblings constrain the selector but cannot supply inherited values.
      if (edge === '+' || edge === '~') {
        const sibling = groups.pop();
        words.add(edge + [...(sibling?.words || [])].sort().join(''));
        edge = sibling?.edge || ' ';
      }
      groups.push({ words, edge });
      edge = '';
    }
    groups.at(-1).words.add(token);
  }
  return groups;
}
/** A class or id shared with the shell says nothing about having an editor ancestor. */ function editorMarkers(
  scripts,
  markup
) {
  const attrs = /\b(class|id)(?:="([^"]*)"|:\s*['"`]([\w -]+))/g,
    markers = source =>
      new Set(
        [...source.matchAll(attrs)].flatMap(([, key, html, js]) =>
          (html ?? js)
            .trim()
            .split(/\s+/)
            .filter(word => /^[\w-]+$/.test(word))
            .map(word => (key === 'class' ? '.' : '#') + word)
        )
      );
  let found = new Set();
  for (const [page, script] of [
    ['page', 'app'],
    ['mix', 'mix'],
  ]) {
    const html = expandEditorMarkup(markup[`site/editor/${page}.html`] || '');
    if (!/^\s*<div\b[^>]*class="[^"]*\beditor\b/.test(html)) continue;
    found = found.union(markers(html + '\n' + (scripts[`site/editor/${script}.js`] || '')));
  }
  return found.difference(markers([markup.shell, scripts['site/app.js'], scripts['site/browse.js']].join('\n')));
}
function facts(selector, inside) {
  const chain = compounds(selector);
  for (const { words } of chain) {
    if (words.has('#editor') || words.has('#mixform') || words.has('.mixform')) words.add('.editor');
    if (words.has(':root') || words.has('html')) {
      words.add('html');
      words.add(':root');
    }
    for (const word of words) {
      if (word.startsWith('[') && word.includes('=')) words.add(word.split('=')[0] + ']');
      if (word === '[data-ph-seg]') words.add('[data-mode="edit"]');
    }
  }
  const marker = chain.findIndex(group => !group.words.isDisjointFrom(inside)),
    ancestor = (...words) => ({ words: new Set(words), edge: ' ' });
  if (marker >= 0 && !chain.some(g => g.words.has('.editor'))) chain.splice(marker, 0, ancestor('.editor'));
  return [ancestor('html', ':root'), ...chain];
}
function covers(chain, required, orientation) {
  let index = 0,
    previous = -1;
  for (const { words, edge } of required) {
    while (
      index < chain.length &&
      ![...words].every(w => chain[index].words.has(w) || (w === orientation && chain[index].words.has('[data-phone]')))
    )
      index++;
    if (index === chain.length || (edge === '>' && (index !== previous + 1 || chain[index].edge !== '>'))) return false;
    previous = index++;
  }
  return true;
}
function cached(build, keyOf = value => value) {
  const cache = new Map();
  return (...args) => {
    const key = keyOf(...args);
    if (!cache.has(key)) cache.set(key, build(...args));
    return cache.get(key);
  };
}
function scan(files, scripts = {}, markup = {}) {
  const parts = Object.keys(scripts)
    .filter(f => /^site\/editor\/app-[a-z0-9-]+\.js$/.test(f))
    .sort();
  if (parts.length)
    scripts = {
      ...scripts,
      'site/editor/app.js': [scripts['site/editor/app.js'] || '', ...parts.map(f => scripts[f])].join('\n'),
    };
  const insideEditor = editorMarkers(scripts, markup),
    produced = new Map();
  for (const [file, client] of Object.entries(clients)) {
    const js = (scripts[client] || '').replace(scriptComments, part => (part.startsWith('/') ? '' : part));
    const writes = js.matchAll(/\.style\.setProperty\(\s*["'](--[\w-]+)["']\s*,/g),
      styles = js.matchAll(/\bstyle\s*:\s*[^{};,]*\{\s*["'](--[\w-]+)["']\s*:/g);
    produced.set(file, new Set([...writes, ...styles].map(m => m[1])));
  }
  const issues = [],
    errors = [],
    records = Object.entries(files).flatMap(([file, css]) => declarations(file, css));
  for (const r of records) Object.assign(r, inspectValue(r.value), { branches: guards(r.context) });
  const custom = records.filter(r => r.property.startsWith('--')),
    definitions = Map.groupBy(records, r => r.property);
  const tokenNames = new Set(custom.filter(r => r.file === tokenFile).map(r => r.property));
  const rolesByName = new Map([...definitions.keys()].map(name => [name, new Set()])); // Follow design roles across aliases and branches.
  for (const [kind, [property]] of Object.entries(checks)) {
    const queue = new Set(
      [...definitions.keys()].filter(
        name => !name.startsWith('--') && property.test(name.replace(/^-(?:webkit|moz|ms|o)-/, ''))
      )
    );
    for (const name of queue) {
      rolesByName.get(name).add(kind);
      for (const r of definitions.get(name))
        for (const ref of r.refs) if (definitions.has(ref.name) && !tokenNames.has(ref.name)) queue.add(ref.name);
    }
  }
  const alternatives = cached(selectorCases),
    requiredFor = cached(compounds),
    available = cached(
      (record, ref) => {
        if (runtimeInputs.has(ref.name) && produced.get(record.file)?.has(ref.name)) return true;
        const visible = record.file === tokenFile ? [tokenFile] : [record.file, tokenFile, componentFile];
        const defs = (definitions.get(ref.name) || []).filter(d => visible.includes(d.file));
        if (ref.fallback && !ref.name.startsWith('--cb-')) return defs.length > 0; // Only local variables may rely on fallback alone.
        const active = defs.filter(d => d.branches.every(branch => record.branches.includes(branch)));
        if (active.some(d => d.selector === ':root' || d.selector === 'html')) return true;
        const required = active.flatMap(d => alternatives(d.selector).map(requiredFor));
        return alternatives(record.selector).every(s => {
          const chain = facts(s, record.file.startsWith('site/editor/') ? insideEditor : new Set());
          // The phone layout has exactly two orientations. Both must be covered at an unsplit use.
          const layouts = chain.some(
            ({ words }) => words.has('[data-phone]') && ![...words].some(w => w.startsWith('[data-phone='))
          )
            ? ['[data-phone="tall"]', '[data-phone="wide"]']
            : [''];
          return layouts.every(layout => required.some(group => covers(chain, group, layout)));
        });
      },
      (r, ref) => JSON.stringify([r.file, r.selector, r.branches, ref.name, ref.fallback])
    );
  // Check each theme's effective root separately. Inherited aliases have already been resolved in the parent.
  const rootDefs = custom.filter(r => alternatives(r.selector).some(s => s === ':root' || s === 'html'));
  const branches = new Map(rootDefs.map(r => [JSON.stringify([r.file, r.branches]), r]));
  for (const branch of branches.values()) {
    const effective = new Map(
      rootDefs
        .filter(r => r.file === branch.file && r.branches.every(x => branch.branches.includes(x)))
        .map(r => [r.property, r])
    );
    const done = new Set(),
      visiting = new Set();
    function visit(name) {
      if (!effective.has(name) || done.has(name)) return;
      if (visiting.has(name)) {
        errors.push({
          ...effective.get(name),
          reason: `${name} 在 ${branch.branches.join(' ') || ':root'} 中循环引用`,
        });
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
    for (const ref of r.refs) if (!available(r, ref)) errors.push({ ...r, reason: `${ref.name} 在此作用域缺少定义` });
    if (r.file === tokenFile) {
      // Keeping an unused compatibility alias in the public sheet would allow it back into any page.
      if (r.property.startsWith('--') && !r.property.startsWith('--cb-'))
        errors.push({ ...r, reason: '全站设计令牌使用 --cb-* 公共命名，布局和运行时数据应留在各自组件' });
      continue;
    }
    const globalDefinition =
      r.property.startsWith('--') && alternatives(r.selector).some(selector => /^(?:html|:root|body)$/.test(selector));
    if (globalDefinition || tokenNames.has(r.property) || r.property.startsWith('--cb-'))
      errors.push({ ...r, reason: '设计令牌只可在 site/tokens.css 中定义或覆盖' });
    if (reset.test(r.literal)) continue;
    for (const kind of rolesByName.get(r.property))
      if (checks[kind][1](r.literal, r.property))
        issues.push([kind, r.file, r.context.join(' > '), r.selector, r.property, r.value]);
  }
  return { errors, entries: counted(issues) };
}
function counted(issues) {
  const groups = Map.groupBy(issues, issue => JSON.stringify(issue));
  return [...groups.keys()].sort().map(key => [...groups.get(key)[0], groups.get(key).length]);
}
function compare(current, baseline) {
  const counts = new Map(baseline.map(row => [JSON.stringify(row.slice(0, -1)), row.at(-1)])),
    changes = [];
  for (const entry of current) {
    const key = JSON.stringify(entry.slice(0, -1)),
      delta = entry.at(-1) - (counts.get(key) || 0);
    if (delta) changes.push({ entry, delta });
    counts.delete(key);
  }
  for (const [key, n] of counts) changes.push({ entry: JSON.parse(key), delta: -n });
  return changes;
}
function sources(dir, ext, files = filesIn(root, dir)) {
  return Object.fromEntries(
    [...files].filter(file => file.endsWith(ext)).map(file => [file, fs.readFileSync(path.join(root, file), 'utf8')])
  );
}
const baselineText = entries =>
  '{\n  "columns": ["category", "file", "context", "selector", "property", "value", "count"],\n  "entries": [\n' +
  entries.map(row => '    ' + JSON.stringify(row)).join(',\n') +
  '\n  ]\n}\n';
function parseBaseline(text, label) {
  const rows = JSON.parse(text).entries;
  if (
    !Array.isArray(rows) ||
    rows.some(
      row =>
        !Array.isArray(row) ||
        row.length !== 7 ||
        row.slice(0, 6).some(field => typeof field !== 'string') ||
        !Number.isSafeInteger(row[6]) ||
        row[6] <= 0
    )
  )
    throw new Error(`${label} 的基线记录格式不正确`);
  return rows;
}
const ratchet = (entries, baseline, ceilings) => ({
  changes: compare(entries, baseline), // Check inventory separately from historical ceilings.
  growth: ceilings.flatMap(({ ref, rows }) =>
    rows === null
      ? []
      : compare(baseline, rows)
          .filter(change => change.delta > 0)
          .map(change => ({ ...change, ref }))
  ),
});
function readGit(args) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_OPTIONAL_LOCKS: '0' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || '读取本地 Git 基准失败');
  return result.stdout;
}
function historicalCeilings(base) {
  if (!fs.existsSync(path.join(root, '.git'))) {
    // An exported snapshot can sit inside another checkout. Ignore enclosing Git history.
    if (base) throw new Error('--base 需要当前项目的本地 Git 仓库');
    return [];
  }
  const ceilings = [],
    seen = new Set();
  for (const ref of new Set(base ? ['HEAD', base] : ['HEAD'])) {
    let commit;
    try {
      commit = readGit(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
    } catch (error) {
      if (ref === 'HEAD' && !readGit(['rev-list', '--all', '--max-count=1']).trim()) continue; // Unborn repository.
      throw new Error(`无法读取本地基准 ${ref}：${error.message}`);
    }
    if (seen.has(commit)) continue;
    seen.add(commit);
    const name = 'tools/style-baseline.json',
      exists = readGit(['ls-tree', '--full-tree', '--name-only', commit, '--', name]).trim() === name;
    ceilings.push({
      ref,
      rows: exists ? parseBaseline(readGit(['cat-file', 'blob', commit + ':' + name]), ref) : null,
    });
  }
  return ceilings;
}
function main(args) {
  const files = [...filesIn(root, 'site')],
    siteSources = ext => sources('site', ext, files);
  const { entries, errors } = scan(siteSources('.css'), siteSources('.js'), {
    ...siteSources('.html'),
    shell: fs.readFileSync(path.join(__dirname, 'build-site.js'), 'utf8'),
  });
  const summary = {};
  for (const [kind, , , , , , n] of entries) summary[kind] = (summary[kind] || 0) + n;
  console.error('全站样式基线计数', JSON.stringify(summary));
  for (const error of errors)
    console.error(
      `  ${error.file} ${error.context.join(' ')} ${error.selector} { ${error.property}: ${error.value} }：${error.reason}`
    );
  if (errors.length) return 1;
  if (args.includes('--inventory')) {
    process.stdout.write(baselineText(entries));
    return 0;
  }
  const index = args.indexOf('--base');
  if (index >= 0 && (!args[index + 1] || args[index + 1].startsWith('-')))
    throw new Error('--base 后请填写本地已有的提交或引用');
  const baseline = parseBaseline(fs.readFileSync(baselineFile, 'utf8'), baselineFile),
    ceilings = historicalCeilings(index < 0 ? null : args[index + 1]);
  for (const { ref, rows } of ceilings)
    if (rows === null) console.error(`本地 ${ref} 尚无样式清单，按首次建表核对当前 CSS。`);
  const { changes, growth } = ratchet(entries, baseline, ceilings);
  for (const { entry, delta, ref } of growth)
    console.error(
      `  基线超过本地 ${ref} 上限 ×${delta}，请改用令牌并移除新增额度：${JSON.stringify(entry.slice(0, 6))}`
    );
  if (growth.length) return 1;
  for (const { entry, delta } of changes)
    console.error(
      `  ${delta > 0 ? '新增违规，请改用令牌' : '已消除，请删除或调低基线项'} ×${Math.abs(delta)} ${JSON.stringify(entry.slice(0, 6))}`
    );
  if (changes.length && changes.every(change => change.delta < 0) && args.includes('--prune')) {
    fs.writeFileSync(baselineFile, baselineText(entries));
    return 0;
  }
  return changes.length ? 1 : 0;
}
module.exports = { declarations, splitSelectors, cssQuotes, scan, compare, ratchet, sources, baselineText };
if (require.main === module) require('./check-result')(main);
