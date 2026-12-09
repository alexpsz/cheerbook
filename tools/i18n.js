'use strict';
// The catalogs of the site's words, on the build side. Sources live in
// i18n/<locale>/<namespace>.json:
//   { "meta": { "locale": "ja", "status": "machine" | "partial" | "reviewed" },
//     "messages": { "<namespace prefix>.<key>": value } }
// Chinese (zh-Hans) is the source: a value is a string, plural forms ({ "other": "…" }), or under a
// `.content.` key a list of strings (suggestions offered to the maker, not interface text). Every other
// language stores { "text": <the same shape>, "src": "<first 8 hex of the Chinese value's SHA-256>" },
// so a translation whose Chinese has changed since is known to be stale.
// Pages get their words when they are built; scripts get one classic script per page and language,
// /i18n/<bundle>.<locale>.js, named literally in the page so it carries the build's version.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const I = require('../lib/i18n');
const { escapeHTML } = require('./html');

const NAMESPACES = Object.freeze({
  common: 'common', site: 'site', editor: 'editor', 'mix-form': 'mixForm', messages: 'messages', 'mix-library': 'mixLibrary',
  // Song and author pages (tools/build-pages.js), written into their HTML only; no script reads them.
  pages: 'pages',
  // The read-only embed pages (tools/embed-page.js).
  embed: 'embed',
});
const STATUSES = ['machine', 'partial', 'reviewed'];
// The scripts of each bundle and the namespaces they read at run time. Words only a page's HTML uses
// are written into the page and never sent again.
const BUNDLES = Object.freeze({
  site: ['common', 'site'],
  editor: ['common', 'editor', 'messages'],
  'mix-form': ['common', 'mix-form', 'messages'],
  submission: ['messages'],
});
// Keys used by a computed name (`'messages.issue.' + code`); listed here, they count as used.
const DYNAMIC_PREFIXES = Object.freeze(['messages.issue.', 'messages.place.', 'messages.worker.', 'mixLibrary.entry.', 'mixForm.problem.']);
const KEY = /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9_-]+)+$/;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isContentKey = key => key.split('.').includes('content');
/** The first 8 hex digits of the SHA-256 of a Chinese value, as a translation's `src`. */
const sourceHash = value => crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 8);
/** A catalog's file text: meta on one line, then one message per line, so a diff shows only the words that changed. */
function formatCatalog(data) {
  const line = ([key, value]) => JSON.stringify(key) + ': ' + JSON.stringify(value);
  const fields = Object.entries(data).map(([key, value]) => key !== 'messages' ? line([key, value])
    : '"messages": {' + (Object.keys(value).length ? '\n' + Object.entries(value).map(entry => '    ' + line(entry)).join(',\n') + '\n  ' : '') + '}');
  return '{\n' + fields.map(field => '  ' + field).join(',\n') + '\n}\n';
}

/** Every catalog under `root`/i18n: { [locale]: { [namespace]: { meta, messages } } }. Missing folder: {}.
 *  `read` reads one file by its repository path (the build's refuses symbolic links). */
function loadCatalogs(root, read = file => fs.readFileSync(path.join(root, file))) {
  const dir = path.join(root, 'i18n');
  const catalogs = {};
  if (!fs.existsSync(dir)) return catalogs;
  for (const locale of fs.readdirSync(dir).sort()) {
    if (!I.LOCALES.includes(locale)) continue;
    catalogs[locale] = {};
    for (const namespace of Object.keys(NAMESPACES)) {
      const file = `i18n/${locale}/${namespace}.json`;
      if (!fs.existsSync(path.join(root, file))) continue;
      const text = String(read(file));
      try { catalogs[locale][namespace] = JSON.parse(text); }
      catch (error) { throw new Error(`${file} 不是有效的 JSON：${error.message}`); }
    }
  }
  return catalogs;
}

/** One locale's messages from the given namespaces, flat, translations reduced to their text. */
function flatten(catalogs, locale, namespaces = Object.keys(NAMESPACES)) {
  const out = {};
  for (const namespace of namespaces) {
    const messages = catalogs[locale]?.[namespace]?.messages || {};
    for (const [key, value] of Object.entries(messages)) out[key] = I.entryText(value);
  }
  return out;
}

/** A `t(key, params)` for building a page in `locale`: strict, so a missing word stops the build. */
function buildTranslator(catalogs, locale) {
  return I.translator({ locale, messages: flatten(catalogs, locale), strict: true });
}

// `{{rich:key}}`: a word with the page's own inline tags, <code> and <strong>, kept; everything else escaped.
const RICH_TAGS = Object.freeze({ code: inner => `<code>${inner}</code>`, strong: inner => `<strong>${inner}</strong>` });
/** A page template (site/editor/page.html, mix.html) with every `{{t:key}}` replaced by the escaped word,
 *  and every `{{rich:key}}` by the word with its RICH_TAGS. A template word has no parameters, so its
 *  braces, already read once by `t`, are doubled again for `richHTML`, which reads them a second time. */
// One pass over the template, so a word's own text is never read again as a marker.
const ANY_MARKER = /\{\{(t|rich):([A-Za-z0-9_.-]+)\}\}/g;
const renderTemplate = (markup, t, rich = null) => markup.replace(ANY_MARKER, (whole, kind, key) => (kind === 'rich'
  ? (rich ? rich(key, RICH_TAGS) : I.richHTML(t(key).replace(/[{}]/g, brace => brace + brace), RICH_TAGS))
  : escapeHTML(t(key))));

/** The classic script that gives a page's own scripts their words: `globalThis.CB_MESSAGES`. */
function bundleScript(catalogs, bundle, locale) {
  const messages = flatten(catalogs, locale, BUNDLES[bundle]);
  const sorted = Object.fromEntries(Object.keys(messages).sort().map(key => [key, messages[key]]));
  return `// Generated by tools/build-site.js from i18n/${locale}/ (${BUNDLES[bundle].join(', ')}); do not edit.\n` +
    `globalThis.CB_MESSAGES = Object.freeze(${JSON.stringify({ locale, messages: sorted })});\n`;
}

// ---------------------------------------------------------------------------------------------
// The alignment check: one Chinese source, every other language in step.

const TAG = /<\/?([a-z][a-z0-9-]*)>/g;
/** The tags of a text, as a sorted list: which tags, how often, in any order (a translation may reorder them). */
const TAGS = text => [...String(text).matchAll(TAG)].map(m => m[0]).sort();
/** Whether every tag of a text closes, in order, one that opened before it: `</link>…<link>` and
 *  `<a><b></a></b>` are not, and `rich` would show them as text. A translation is held to it only when its
 *  Chinese is (a literal `<br>` in the Chinese is text, and its translation may keep it as text). */
function wellNested(text) {
  const open = [];
  for (const [tag, name] of String(text).matchAll(TAG)) {
    if (!tag.startsWith('</')) {
      if (open.includes(name)) return false;
      open.push(name);
    }
    else if (open.pop() !== name) return false;
  }
  return open.length === 0;
}
const strings = value => (typeof value === 'string' ? [value] : Array.isArray(value) ? value : I.isPlural(value) ? Object.values(value) : []);
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Chinese MIX notes live in the built-in library, with only their translations in the catalogs. */
function mixNoteSources(root) {
  const library = JSON.parse(fs.readFileSync(path.join(root, 'spec/mix-library.json'), 'utf8'));
  const messages = {};
  for (const entry of library.entries) {
    for (const field of ['note', 'readingNote']) {
      if (typeof entry[field] === 'string') messages[`mixLibrary.entry.${entry.id}.${field}`] = entry[field];
    }
  }
  return messages;
}

/** Problems with one value's shape: a string, plural forms, or (content keys only) a list of strings. */
function shapeProblems(key, value, locale) {
  if (typeof value === 'string') return value.trim() === '' ? ['是空串'] : [];
  if (Array.isArray(value)) {
    if (!isContentKey(key)) return ['只有 .content. 下的键可以是列表'];
    return !value.length || value.some(item => typeof item !== 'string' || !item.trim()) ? ['列表须是非空文字'] : [];
  }
  if (I.isPlural(value)) {
    const wanted = I.pluralCategories(locale);
    const have = Object.keys(value).sort();
    const problems = [];
    if (!sameList(have, wanted)) problems.push(`复数类别应为 ${wanted.join('/')}，现为 ${have.join('/')}`);
    if (Object.values(value).some(text => !text.trim())) problems.push('复数形式有空串');
    return problems;
  }
  return ['不是文字、复数形式或列表'];
}

/**
 * Every problem in the catalogs, one Chinese line each (empty when all is in step). `used` is the
 * set of keys the code names; with it, keys used but not defined, and defined but unused, are problems.
 * `root` is the repository the catalogs came from and supplies the Chinese MIX notes.
 * Missing or stale translations of mix-library notes only warn.
 */
function checkCatalogs(catalogs, { used = null, root = path.join(__dirname, '..') } = {}) {
  const problems = [], warnings = [];
  const source = catalogs[I.SOURCE_LOCALE];
  if (!source) return { problems: ['缺少 i18n/zh-Hans'], warnings };
  const sources = Object.fromEntries(Object.entries(source).map(([namespace, file]) => [namespace, file?.messages || {}]));
  sources['mix-library'] = isObject(source['mix-library']?.messages) ? mixNoteSources(root) : {};
  for (const [locale, namespaces] of Object.entries(catalogs)) {
    for (const [namespace, file] of Object.entries(namespaces)) {
      const where = `i18n/${locale}/${namespace}.json`;
      if (!isObject(file) || !isObject(file.meta) || !isObject(file.messages)) { problems.push(`${where}：须有 meta 与 messages`); continue; }
      if (file.meta.locale !== locale) problems.push(`${where}：meta.locale 应为 ${locale}`);
      if (locale === I.SOURCE_LOCALE ? file.meta.status !== 'reviewed' : !STATUSES.includes(file.meta.status)) {
        problems.push(`${where}：meta.status 应为 ${locale === I.SOURCE_LOCALE ? 'reviewed' : STATUSES.join(' / ')}`);
      }
      if (locale === I.SOURCE_LOCALE && namespace === 'mix-library' && Object.keys(file.messages).length) {
        problems.push(`${where}：请保持 messages 为空，中文说明写在 spec/mix-library.json`);
        continue;
      }
      const prefix = NAMESPACES[namespace] + '.';
      const zh = sources[namespace] || {};
      const translationIssues = namespace === 'mix-library' ? warnings : problems;
      for (const [key, entry] of Object.entries(file.messages)) {
        if (!KEY.test(key) || !key.startsWith(prefix)) { problems.push(`${where}：键 ${key} 须以 ${prefix} 开头，只用字母、数字、点、- 与 _`); continue; }
        if (locale === I.SOURCE_LOCALE) {
          for (const problem of shapeProblems(key, entry, locale)) problems.push(`${where}：${key} ${problem}`);
          for (const text of strings(entry)) if (I.particles(text).length) problems.push(`${where}：${key} 只有韩文可以用助词标记`);
          continue;
        }
        if (!Object.hasOwn(zh, key)) { problems.push(`${where}：${key} 在中文里没有`); continue; }
        if (!isObject(entry) || !Object.hasOwn(entry, 'text') || typeof entry.src !== 'string') { problems.push(`${where}：${key} 须写成 { text, src }`); continue; }
        for (const problem of shapeProblems(key, entry.text, locale)) problems.push(`${where}：${key} ${problem}`);
        if (entry.src !== sourceHash(zh[key])) translationIssues.push(`${where}：${key} 的中文原文已改，译文需要更新`);
        if (Array.isArray(zh[key])) continue;
        const zhTexts = strings(zh[key]), texts = strings(entry.text);
        const names = list => [...new Set(list.flatMap(I.placeholders))].sort();
        if (!sameList(names(zhTexts), names(texts))) problems.push(`${where}：${key} 的占位与中文不同（中文 ${names(zhTexts).join(',') || '无'}，这里 ${names(texts).join(',') || '无'}）`);
        if (!sameList(TAGS(zhTexts[0] || ''), TAGS(texts[0] || '')) || texts.some(text => !sameList(TAGS(text), TAGS(zhTexts[0] || '')) || (wellNested(zhTexts[0] || '') && !wellNested(text)))) problems.push(`${where}：${key} 的标签与中文不同`);
        if (locale !== 'ko' && texts.some(text => I.particles(text).length)) problems.push(`${where}：${key} 只有韩文可以用助词标记`);
      }
      if (locale !== I.SOURCE_LOCALE) for (const key of Object.keys(zh)) if (!Object.hasOwn(file.messages, key)) translationIssues.push(`${where}：缺少 ${key}`);
    }
    if (locale !== I.SOURCE_LOCALE) for (const namespace of Object.keys(source)) if (!namespaces[namespace]) problems.push(`i18n/${locale}/${namespace}.json：缺少这个文件`);
  }
  if (used) {
    const defined = new Set(Object.values(sources).flatMap(Object.keys));
    for (const key of [...used].sort()) if (!defined.has(key)) problems.push(`代码用了没有定义的词条 ${key}`);
    for (const key of [...defined].sort()) {
      if (!used.has(key) && !DYNAMIC_PREFIXES.some(prefix => key.startsWith(prefix))) problems.push(`词条 ${key} 没有被使用（动态拼出的前缀请登记在 tools/i18n.js DYNAMIC_PREFIXES）`);
    }
  }
  return { problems, warnings };
}

// A key named in code: a quoted literal that starts with a namespace prefix, or a page template marker.
const PREFIXES = Object.values(NAMESPACES).join('|');
const USED = new RegExp(`(['"\`])((?:${PREFIXES})\\.[A-Za-z0-9_.-]*[A-Za-z0-9_-])\\1|\\{\\{(?:t|rich):([A-Za-z0-9_.-]+)\\}\\}`, 'g');
/** The keys named in the files that use catalogs (pages, scripts, the build). */
function usedKeys(root) {
  const files = ['tools/build-site.js', 'tools/build-pages.js', 'tools/make-og.cjs', 'tools/embed-page.js', 'tools/share-page.js'].filter(file => fs.existsSync(path.join(root, file)));
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir + '/' + entry.name;
      if (entry.isDirectory()) walk(relative);
      else if (/\.(?:js|html)$/.test(entry.name)) files.push(relative);
    }
  };
  for (const dir of ['site', 'lib']) walk(dir);
  const used = new Set();
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of text.matchAll(USED)) {
      // A file name of the `embed` namespace's word ('embed.js' for /submit/) is not a key, nor a host name
      // ('embed.nicovideo.jp', niconico's player): keys end in a name of their own, never a file type or a domain.
      if (match[2] && /\.(?:js|css|json|html|jp|com|net|org|tv)$/.test(match[2])) continue;
      used.add(match[2] || match[3]);
    }
  }
  // A literal that only names a prefix (`'messages.issue.' + code`) is not a key.
  for (const key of used) if (DYNAMIC_PREFIXES.some(prefix => prefix === key + '.' || prefix === key)) used.delete(key);
  return used;
}

if (require.main === module) {
  const { plain } = require('./check-report');
  const root = path.join(__dirname, '..');
  const catalogs = loadCatalogs(root);
  const { problems, warnings } = checkCatalogs(catalogs, { root, used: usedKeys(root) });
  for (const [locale, namespaces] of Object.entries(catalogs)) for (const [namespace, data] of Object.entries(namespaces)) {
    const where = `i18n/${locale}/${namespace}.json`;
    if (!isObject(data) || !isObject(data.meta) || !isObject(data.messages)) continue;   // checkCatalogs already names the broken shape.
    if (fs.readFileSync(path.join(root, where), 'utf8') === formatCatalog(data)) continue;
    if (process.argv.includes('--write')) fs.writeFileSync(path.join(root, where), formatCatalog(data));
    else problems.push(`${where}：请每条词写一行，运行 node tools/i18n.js --write 重排`);
  }
  for (const warning of warnings) console.warn(`警告：${plain(warning)}`);
  for (const problem of problems) console.error(`错误：${plain(problem)}`);
  if (!problems.length) console.log('四语词表检查通过。');
  process.exitCode = problems.length ? 1 : 0;
}

module.exports = {
  NAMESPACES, BUNDLES, DYNAMIC_PREFIXES, STATUSES,
  loadCatalogs, flatten, buildTranslator, renderTemplate, bundleScript, sourceHash, formatCatalog, checkCatalogs, usedKeys,
};
