'use strict';
// The site's words come from i18n/translations/<namespace>.csv (tools/translation-table.js) or from one file per language,
// i18n/<locale>/<namespace>.json. Chinese supplies the source text, plural forms and lists; every translation is
// { text, src }, src being the Chinese revision that language was reviewed against, so each language goes stale on its own.
const fs = require('node:fs'),
  path = require('node:path'),
  I = require('../lib/i18n'),
  CSV = require('./translation-table');
const { escapeHTML } = require('./html'),
  { filesIn } = require('./files-in'),
  { expandEditorMarkup } = require('./editor-markup');
const NAMESPACES = Object.freeze({
  common: 'common',
  site: 'site',
  editor: 'editor',
  'mix-form': 'mixForm',
  messages: 'messages',
  'mix-library': 'mixLibrary',
  pages: 'pages', // Song and author pages (tools/build-pages.js), written into their HTML only; no script reads them.
  embed: 'embed', // The read-only embed pages (tools/embed-page.js).
});
const STATUSES = ['machine', 'partial', 'reviewed'];
const BUNDLES = Object.freeze({
  // Bundle only script namespaces. Page-only strings are in HTML.
  site: ['common', 'site'],
  editor: ['common', 'editor', 'messages'],
  'mix-form': ['common', 'mix-form', 'messages'],
  submission: ['messages'],
});
// Keys used by a computed name (`'messages.issue.' + code`); listed here, they count as used.
const DYNAMIC_PREFIXES = Object.freeze([
  'messages.issue.',
  'messages.place.',
  'messages.worker.',
  'mixLibrary.entry.',
  'mixForm.problem.',
]);
const KEY = /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9_-]+)+$/,
  isContentKey = key => key.split('.').includes('content');
const { sourceHash } = CSV;
/** Keep each message together in the diff. */
function formatCatalog(data) {
  const line = ([key, value]) => JSON.stringify(key) + ': ' + JSON.stringify(value);
  const message = entry => '    ' + line(entry);
  const fields = Object.entries(data).map(([key, value]) =>
    key !== 'messages'
      ? line([key, value])
      : '"messages": {' +
        (Object.keys(value).length ? '\n' + Object.entries(value).map(message).join(',\n') + '\n  ' : '') +
        '}'
  );
  return '{\n' + fields.map(field => '  ' + field).join(',\n') + '\n}\n';
}
const tablePath = namespace => `i18n/translations/${namespace}.csv`;
function findTable(namespace, exists) {
  const file = tablePath(namespace);
  return exists(file) ? file : null;
}
function parseCatalog(file, raw) {
  if (file.endsWith('.csv')) {
    try {
      return CSV.readTable(raw);
    } catch (error) {
      throw new Error(`${file}：${error.message}`);
    }
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${file} 不是有效的 JSON：${error.message}`);
  }
}
const tableOf = new WeakMap(); // A catalog expanded from a table, to that table, so problems name the cell to change.
/** One catalog per language from a table: Chinese as written, each translation with its own revision. */
function expandTable(table, namespace, file = tablePath(namespace)) {
  const catalogs = {};
  for (const [locale, meta] of Object.entries(table.meta)) {
    catalogs[locale] = { meta, messages: {} };
    tableOf.set(catalogs[locale], file);
  }
  for (const [key, row] of Object.entries(table.messages)) {
    for (const [locale, cell] of Object.entries(row)) {
      catalogs[locale].messages[key] = cell;
    }
  }
  return catalogs;
}
/** Every available catalog, in locale then namespace order. The build's reader rejects symbolic links. */
function loadCatalogs(root, read = file => fs.readFileSync(path.join(root, file)), onSource) {
  const dir = path.join(root, 'i18n');
  if (!fs.existsSync(dir)) return {};
  const locales = fs.readdirSync(dir).filter(locale => I.LOCALES.includes(locale)),
    catalogs = Object.fromEntries(locales.map(locale => [locale, {}]));
  function parse(file) {
    const raw = String(read(file)),
      data = parseCatalog(file, raw);
    onSource?.(file, data, raw);
    return data;
  }
  for (const namespace of Object.keys(NAMESPACES)) {
    for (const locale of locales) {
      const file = `i18n/${locale}/${namespace}.json`;
      if (fs.existsSync(path.join(root, file))) catalogs[locale][namespace] = parse(file);
    }
    const file = findTable(namespace, name => fs.existsSync(path.join(root, name)));
    if (!file) continue;
    for (const [locale, data] of Object.entries(expandTable(parse(file), namespace, file))) {
      const group = (catalogs[locale] ??= {});
      if (Object.hasOwn(group, namespace)) throw new Error(`${file} 与 i18n/${locale}/${namespace}.json 都有这份译文`);
      group[namespace] = data;
    }
  }
  return Object.fromEntries(
    Object.keys(catalogs)
      .sort()
      .map(locale => [locale, catalogs[locale]])
  );
}
/** One locale's messages from the given namespaces, flat, translations reduced to their text. */
function flatten(catalogs, locale, namespaces = Object.keys(NAMESPACES), include = null) {
  const out = {};
  for (const namespace of namespaces) {
    const messages = catalogs[locale]?.[namespace]?.messages || {};
    for (const [key, value] of Object.entries(messages))
      if (!include || include.test(key)) out[key] = I.entryText(value);
  }
  return out;
}
/** A `t(key, params)` for building a page in `locale`: strict, so a missing word stops the build. */
const buildTranslator = (catalogs, locale) =>
  I.translator({ locale, messages: flatten(catalogs, locale), strict: true });
// `{{rich:key}}`: a word with the page's own inline tags, <code> and <strong>, kept; everything else escaped.
const RICH_TAGS = Object.freeze({
  code: inner => `<code>${inner}</code>`,
  strong: inner => `<strong>${inner}</strong>`,
});
const ANY_MARKER = /\{\{(t|rich):([A-Za-z0-9_.-]+)\}\}/g; // Expand once and escape braces so translations cannot introduce markup.
const renderTemplate = (markup, t, rich = null) =>
  markup.replace(ANY_MARKER, (whole, kind, key) =>
    kind === 'rich'
      ? rich
        ? rich(key, RICH_TAGS)
        : I.richHTML(
            t(key).replace(/[{}]/g, brace => brace + brace),
            RICH_TAGS
          )
      : escapeHTML(t(key))
  );
/** The classic script that gives a page's own scripts their words: `globalThis.CB_MESSAGES`. */
function formatBundle(bundle, locale, messages) {
  const sorted = Object.fromEntries(
    Object.keys(messages)
      .sort()
      .map(key => [key, messages[key]])
  );
  return (
    `// Generated by tools/build-site.js from i18n/${locale}/ (${BUNDLES[bundle].join(', ')}); do not edit.\n` +
    `globalThis.CB_MESSAGES = Object.freeze(${JSON.stringify({ locale, messages: sorted })});\n`
  );
}
const bundleScript = (catalogs, bundle, locale) =>
  formatBundle(bundle, locale, flatten(catalogs, locale, BUNDLES[bundle]));
// Check every translation against its Chinese source.
function markup(text) {
  // Allow reordering. Check nesting only for balanced sources since tags may be literal.
  if (!String(text).includes('<')) return { tags: '', nested: true };
  const tags = [],
    open = [];
  let valid = true;
  for (const [tag, close, name] of String(text).matchAll(/<(\/?)([a-z][a-z0-9-]*)>/g)) {
    tags.push(tag);
    if (!valid) continue;
    if (close) valid = open.pop() === name;
    else if (open.includes(name)) valid = false;
    else open.push(name);
  }
  return { tags: tags.sort().join(''), nested: valid && !open.length };
}
const parameters = texts =>
  texts.some(text => String(text).includes('{'))
    ? [...new Set(texts.flatMap(I.placeholders))].sort().join(',') || '无'
    : '无';
const hasParticle = text => String(text).includes('|') && I.particles(text).length > 0;
const strings = value =>
  typeof value === 'string' ? [value] : Array.isArray(value) ? value : I.isPlural(value) ? Object.values(value) : [];
/** Chinese MIX notes live in the built-in library, with only their translations in the catalogs. */ function mixNoteSources(
  root
) {
  const library = JSON.parse(fs.readFileSync(path.join(root, 'spec/mix-library.json'), 'utf8'));
  return Object.fromEntries(
    library.entries.flatMap(entry =>
      ['note', 'readingNote']
        .filter(field => typeof entry[field] === 'string')
        .map(field => [`mixLibrary.entry.${entry.id}.${field}`, entry[field]])
    )
  );
}
/** A listing is valid only for content keys. A plural can have both wrong and empty forms. */ function shapeProblems(
  key,
  value,
  locale
) {
  if (typeof value === 'string') return value.trim() ? [] : ['是空串'];
  if (Array.isArray(value)) {
    if (!isContentKey(key)) return ['只有 .content. 下的键可以是列表'];
    return value.length && value.every(text => typeof text === 'string' && text.trim()) ? [] : ['列表须是非空文字'];
  }
  if (!I.isPlural(value)) return ['不是文字、复数形式或列表'];
  const wanted = I.pluralCategories(locale).join('/'),
    have = Object.keys(value).sort().join('/'),
    problems = have === wanted ? [] : [`复数类别应为 ${wanted}，现为 ${have}`];
  if (Object.values(value).some(text => !text.trim())) problems.push('复数形式有空串');
  return problems;
}
/** Check translations and, when supplied, key usage. Stale or missing MIX notes only warn. */
function checkCatalogs(catalogs, { used = null, root = path.join(__dirname, '..') } = {}) {
  const problems = [],
    warnings = [],
    source = catalogs[I.SOURCE_LOCALE];
  if (!source) return { problems: ['缺少 i18n/zh-Hans'], warnings };
  const sources = Object.fromEntries(
    Object.entries(source).map(([namespace, file]) => [namespace, file?.messages || {}])
  );
  sources['mix-library'] = I.isObject(source['mix-library']?.messages) ? mixNoteSources(root) : {};
  const originals = new Map();
  for (const [locale, namespaces] of Object.entries(catalogs)) {
    const isSource = locale === I.SOURCE_LOCALE,
      statuses = isSource ? ['reviewed'] : STATUSES;
    for (const [namespace, file] of Object.entries(namespaces)) {
      const table = tableOf.get(file);
      const where = table ? `${table} (${locale})` : `i18n/${locale}/${namespace}.json`;
      if (!I.isObject(file) || !I.isObject(file.meta) || !I.isObject(file.messages)) {
        problems.push(`${where}：须有 meta 与 messages`);
        continue;
      }
      if (file.meta.locale !== locale) problems.push(`${where}：meta.locale 应为 ${locale}`);
      if (!statuses.includes(file.meta.status)) problems.push(`${where}：meta.status 应为 ${statuses.join(' / ')}`);
      if (isSource && namespace === 'mix-library' && Object.keys(file.messages).length) {
        problems.push(`${where}：请保持 messages 为空，中文说明写在 spec/mix-library.json`);
        continue;
      }
      const prefix = NAMESPACES[namespace] + '.',
        zh = sources[namespace] || {},
        translationIssues = namespace === 'mix-library' ? warnings : problems;
      for (const [key, entry] of Object.entries(file.messages)) {
        if (!KEY.test(key) || !key.startsWith(prefix)) {
          problems.push(`${where}：键 ${key} 须以 ${prefix} 开头，只用字母、数字、点、- 与 _`);
          continue;
        }
        const label = `${where}：${key}`;
        if (!isSource && !Object.hasOwn(zh, key)) {
          problems.push(label + ' 在中文里没有');
          continue;
        }
        if (!isSource && (!I.isObject(entry) || !Object.hasOwn(entry, 'text') || typeof entry.src !== 'string')) {
          problems.push(label + ' 须写成 { text, src }');
          continue;
        }
        const value = isSource ? entry : entry.text,
          texts = strings(value);
        for (const problem of shapeProblems(key, value, locale)) problems.push(label + ' ' + problem);
        if (isSource) {
          for (const text of texts) if (hasParticle(text)) problems.push(label + ' 只有韩文可以用助词标记');
          continue;
        }
        const original = zh[key];
        if (!originals.has(original)) {
          const forms = Array.isArray(original) ? [] : strings(original);
          originals.set(original, { hash: sourceHash(original), names: parameters(forms), ...markup(forms[0] || '') });
        }
        const { hash, names, tags, nested } = originals.get(original);
        if (entry.src !== hash) {
          const revision = table ? `${CSV.revisionColumn(locale)} 改为 ${CSV.revisionCell(hash)}` : `src 改为 ${hash}`;
          translationIssues.push(`${label} 的中文原文已改，译文需要更新：照现在的中文改好译文，再把 ${revision}`);
        }
        if (Array.isArray(original)) continue;
        const given = parameters(texts);
        if (names !== given) problems.push(`${label} 的占位与中文不同（中文 ${names}，这里 ${given}）`);
        const wrongTags = text => {
          const actual = markup(text);
          return actual.tags !== tags || (nested && !actual.nested);
        };
        if (texts.length ? texts.some(wrongTags) : tags) problems.push(`${label} 的标签与中文不同`);
        if (locale !== 'ko' && texts.some(hasParticle)) problems.push(`${label} 只有韩文可以用助词标记`);
      }
      if (!isSource)
        for (const key of Object.keys(zh))
          if (!Object.hasOwn(file.messages, key)) translationIssues.push(`${where}：缺少 ${key}`);
    }
    if (!isSource)
      for (const namespace of Object.keys(source))
        if (!namespaces[namespace]) problems.push(`i18n/${locale}/${namespace}.json：缺少这个文件`);
  }
  if (used) {
    const defined = new Set(Object.values(sources).flatMap(Object.keys));
    for (const key of [...used].sort()) if (!defined.has(key)) problems.push(`代码用了没有定义的词条 ${key}`);
    for (const key of [...defined].sort())
      if (!used.has(key) && !DYNAMIC_PREFIXES.some(prefix => key.startsWith(prefix)))
        problems.push(`词条 ${key} 没有被使用（动态拼出的前缀请登记在 tools/i18n.js DYNAMIC_PREFIXES）`);
  }
  return { problems, warnings };
}
const PREFIXES = Object.values(NAMESPACES).join('|'); // Collect template markers and quoted literals with namespace prefixes.
const USED = new RegExp(
  `(['"\`])((?:${PREFIXES})\\.[A-Za-z0-9_.-]*[A-Za-z0-9_-])\\1|\\{\\{(?:t|rich):([A-Za-z0-9_.-]+)\\}\\}`,
  'g'
);
/** The keys named in the files that use catalogs (pages, scripts, the build). */ function usedKeys(root) {
  // Build modules that write pages, by their own literals; a MARKUP module is read where it fills site/**/*.html.
  const { BUILD_MODULES, PAGE } = require('./build-modules');
  const files = Object.keys(BUILD_MODULES).filter(
    file => BUILD_MODULES[file] === PAGE && fs.existsSync(path.join(root, file))
  );
  for (const dir of ['site', 'lib'])
    for (const file of filesIn(root, dir)) if (/\.(?:js|html)$/.test(file)) files.push(file);
  const used = new Set();
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8'),
      source = file.endsWith('.html') ? expandEditorMarkup(text) : text;
    if (file === 'lib/browse.js')
      for (const section of ['site', 'editor']) require('../lib/browse').videoKindNames(key => used.add(key), section);
    if (file === 'site/editor/mix.html') {
      // The MIX summary names the destination of each jump from its field group.
      for (const [, group] of source.matchAll(/\bdata-group="([^"]+)"/g)) used.add('mixForm.group.' + group);
    }
    for (const match of source.matchAll(USED)) {
      if (match[2] && /\.(?:js|css|json|html|jp|com|net|org|tv)$/.test(match[2])) continue; // Skip file and host names like embed.js.
      used.add(match[2] || match[3]);
    }
  }
  for (const key of used) if (DYNAMIC_PREFIXES.some(prefix => prefix === key + '.' || prefix === key)) used.delete(key); // Prefixes are not keys.
  return used;
}
function main(root) {
  const { plain } = require('./check-report');
  const formatting = [];
  let catalogs;
  try {
    catalogs = loadCatalogs(root, undefined, (file, data, raw) => {
      if (!I.isObject(data) || !I.isObject(data.meta) || !I.isObject(data.messages)) return;
      const formatted = file.endsWith('.csv') ? CSV.formatRows(CSV.readRows(raw)) : formatCatalog(data);
      if (raw === formatted) return;
      if (process.argv.includes('--write')) fs.writeFileSync(path.join(root, file), formatted);
      else formatting.push(`${file}：运行 node tools/i18n.js --write 重排词条`);
    });
  } catch (error) {
    if (error.constructor !== Error) throw error; // A TypeError and the like is a bug here: keep its stack.
    console.error(`错误：${plain(error.message)}`);
    return 1;
  }
  const { problems, warnings } = checkCatalogs(catalogs, { root, used: usedKeys(root) });
  problems.push(...formatting);
  for (const warning of warnings) console.warn(`警告：${plain(warning)}`);
  for (const problem of problems) console.error(`错误：${plain(problem)}`);
  if (!problems.length) console.log('四语词表检查通过。');
  return problems.length ? 1 : 0;
}
if (require.main === module) process.exitCode = main(path.join(__dirname, '..'));
module.exports = {
  NAMESPACES,
  BUNDLES,
  DYNAMIC_PREFIXES,
  STATUSES,
  loadCatalogs,
  flatten,
  buildTranslator,
  renderTemplate,
  bundleScript,
  formatBundle,
  sourceHash,
  formatCatalog,
  checkCatalogs,
  usedKeys,
  tablePath,
  findTable,
  parseCatalog,
  expandTable,
};
