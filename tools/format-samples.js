'use strict';
const crypto = require('node:crypto'),
  { readRows } = require('./translation-table');
const sources = ['spec/sample-bases.json', 'spec/sample-changes.tsv', 'spec/sample-results.csv'];
function expectedFile(header, keys, rows) {
  // Blank omits. Keep null, [] and absence distinct. Record separate reader and schema expectations.
  const strings = ['file', 'sharing', 'isrc', 'language'],
    entries = rows.map(row => {
      if (row.length !== keys.length) throw new Error('请核对样例预期结果的列数：' + row[0]);
      const fields = [];
      row.forEach((value, i) => {
        if (!value) return;
        const key = keys[i];
        fields.push('      ' + JSON.stringify(key) + ': ' + (strings.includes(key) ? JSON.stringify(value) : value));
      });
      return '    {\n' + fields.join(',\n') + '\n    }';
    });
  return JSON.stringify(header, null, 2).slice(0, -2) + ',\n  "samples": [\n' + entries.join(',\n') + '\n  ]\n}\n';
}
/** Expand only the indicated containers. Child fields of an inline object also stay inline. */
function formatted(value, lines, compact = false, path = '', indent = '') {
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const list = Array.isArray(value),
    [open, close] = list ? '[]' : '{}',
    multiline = !path || lines.includes(path);
  if (!multiline && compact) return JSON.stringify(value);
  const inner = multiline ? indent + '  ' : '',
    fields = Object.entries(value).map(([key, item]) => {
      const name = list ? '' : JSON.stringify(key) + ': ';
      return inner + name + formatted(item, lines, compact, path ? path + '.' + key : key, inner);
    });
  if (!fields.length) return open + close;
  if (multiline) return open + '\n' + fields.join(',\n') + '\n' + indent + close;
  return list ? '[' + fields.join(', ') + ']' : '{ ' + fields.join(', ') + ' }';
}
/** Retain the formatting of the three archived inputs independently of the editor's serializer. */ function archiveText(
  chart,
  hash,
  file
) {
  const sorted = (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(k => [k, value[k]])
        )
      : value;
  const text = JSON.stringify(chart, sorted, 2)
    .replace(/^( +"[^"\r\n]+"):/gm, '$1 :')
    .replace(
      /^( +)(.*)(\{\}|\[\])(,?)$/gm,
      (_, spaces, prefix, pair, comma) => spaces + prefix + pair[0] + '\n\n' + spaces + pair[1] + comma
    );
  if (crypto.hash('sha256', text) !== hash) throw Error(file + ' 与存档不一致，请核对底稿与字段变更。');
  return text;
}
const layouts = {
  credits: ['credits'],
  roster: ['members'],
  mix: ['events.1'],
  title: ['song'],
  extensions: ['members', 'credits'],
  optional: ['events.1', 'credits'],
  source: ['credits', 'credits.sources', 'credits.sources.0'],
};
function chartText(chart, style, file, archives) {
  if (style === 'literal') return chart;
  if (style === 'full' || style === 'saved') return archiveText(chart, archives[file], file);
  if (style === 'video' || style === 'negative') {
    const text = JSON.stringify(chart, null, 2) + '\n';
    return style === 'negative' ? text.replace('"page": 1,', '"page": 1.0,') : text; // Preserve fractional page spelling.
  }
  return formatted(chart, style === 'language' ? [] : ['events', ...(layouts[style] ?? [])]) + '\n';
}
function examples(read, exists) {
  // Short rows extend edits. Older edits used TSV. Keep input and expected results independent.
  const [, changes, results] = sources,
    [keys, ...rows] = readRows(read(results));
  if (keys[1] !== 'base') {
    const [columns, ...lines] = read(changes).trimEnd().split('\n');
    if (columns !== 'file\tbase\tfield\tvalue') throw new Error(changes + ' 请核对表头。');
    return { keys, rows, edits: lines.map(line => line.split('\t')) };
  }
  if (exists?.(changes)) throw Error(changes + ' 和 ' + results + ' 重复定义了样例输入。');
  if (keys.slice(0, 4).join() !== 'file,base,field,value') throw Error(results + ' 请核对表头。');
  const expected = [],
    edits = [];
  let file, base;
  for (const [name, style, field, value, ...outcome] of rows) {
    if (outcome.length + 4 !== keys.length) throw Error(results + ' 请核对列数：' + (name || file));
    if (name) {
      expected.push([name, ...outcome]);
      file = name;
      base = style;
      if (!base && !field && !value) continue;
    } else if (!base || style || outcome.some(Boolean)) throw Error(results + ' 请核对样例的续行。');
    edits.push([file, base, field, value]);
  }
  return { keys: ['file', ...keys.slice(4)], rows: expected, edits };
}
/** All changes to a sample are adjacent. Paths only descend through fields belonging to its own copy. */ function* samples(
  read,
  exists
) {
  const [models] = sources,
    { header, overflow, archives, standard: originalBase, matches } = JSON.parse(read(models));
  const original = name => read('spec/samples/valid/' + name + '.cheer.json'),
    raw = original('bom-prefixed');
  if (!raw.startsWith('\uFEFF')) throw Error('请保留 bom-prefixed 样例开头的字节顺序标记。');
  const literal = raw.slice(1);
  const standard = originalBase ?? JSON.parse(literal),
    full = JSON.parse(original('full-fields')); // --head may still have a standard chart.
  [full.events[0], full.events[1]] = [full.events[1], full.events[0]]; // The archived chart recorded these two events in the opposite order.
  const video = JSON.parse(original('videos-one'));
  const members = Array.from({ length: overflow.members }, (_, i) => ({
    id: 'm' + i,
    name: '成员' + i,
    color: '#E4007F',
  }));
  const bases = {
    standard,
    literal,
    full,
    credits: standard,
    mix: standard,
    source: standard,
    title: standard,
    overflow: standard,
    extensions: standard,
    optional: standard,
    video,
    negative: { ...video, credits: standard.credits },
    language: JSON.parse(original('language')),
    roster: { ...standard, members },
    saved: { ...standard, members: [], events: [], videos: [] },
  };
  if (overflow.bytes !== undefined) {
    const start = literal.trimEnd();
    yield ['invalid/too-large.cheer.json', start + ' '.repeat(overflow.bytes - Buffer.byteLength(start) - 1) + '\n'];
  }
  if (matches) {
    const { song, examples, ...metadata } = matches,
      cases = examples.map(([description, file, playing, expected]) => ({
        description,
        file: { ...song, ...file },
        playing: { ...song, ...playing },
        expected,
      }));
    const layout = ['cases', ...cases.map((_, i) => 'cases.' + i)];
    yield ['match-cases.json', formatted({ ...metadata, cases }, layout) + '\n'];
  }
  const { keys, rows, edits } = examples(read, exists);
  yield ['expected.json', expectedFile(header, keys, rows)];
  let previous, style, chart;
  const result = () => [previous, chartText(chart, style, previous, archives)];
  for (const [file, base, path, value, ...extra] of edits) {
    if (extra.length || !path || !value || !Object.hasOwn(bases, base))
      throw new Error(file + ' 请核对样例底稿、字段和值。');
    if (!/^(valid|invalid)\/[a-z0-9-]+\.cheer\.json$/.test(file)) throw new Error('请核对样例文件名：' + file);
    if (file !== previous) {
      if (previous) yield result();
      previous = file;
      style = base;
      chart = structuredClone(bases[base]);
      if (base === 'overflow')
        chart.events = Array.from({ length: overflow.count }, () => structuredClone(overflow.event));
    }
    if (base !== style) throw new Error(file + ' 只能有一种底稿。');
    if (base === 'literal') {
      // Keep duplicate keys, escapes and numeric spellings that do not survive a JSON round trip.
      if (chart.split(path).length !== 2) throw Error(file + ' 中要替换的片段应只出现一次：' + path);
      chart = chart.replace(path, () => value.replaceAll('\\n', '\n'));
      continue;
    }
    const steps = path.split('.'),
      key = steps.pop();
    let target = chart;
    for (const step of steps) {
      if (!Object.hasOwn(target, step)) throw new Error(file + ' 请核对字段：' + path);
      target = target[step];
    }
    if (value === 'omit') delete target[key];
    else
      Object.defineProperty(target, key, {
        value: JSON.parse(value),
        configurable: true,
        writable: true,
        enumerable: true,
      });
  }
  if (previous) yield result();
}
/** Only omit a row's field names if the columns reproduce the same keys in the same order. */ function rowValues(
  keys,
  item
) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const names = Object.keys(item);
  return keys.length === names.length && names.every((key, i) => keys[i] === key) ? Object.values(item) : null;
}
function readColumns(keys) {
  if (!Array.isArray(keys) || !keys.every(k => typeof k === 'string') || new Set(keys).size !== keys.length)
    throw Error('source columns changed');
  return row => {
    if (!Array.isArray(row) || row.length !== keys.length) throw Error('source columns changed');
    return Object.fromEntries(keys.map((name, i) => [name, row[i]]));
  };
}
/**
 * The files the published spec/samples/ gets from spec/sample-*, as [path, text]; none where those sources are gone (the
 * public library ships the samples already made). `generator` is this module at any revision, so tools/spec-samples.js
 * can compare with an older commit. A name that is also a hand-written file is refused.
 */
function generatedSamples(read, exists, generator = module.exports) {
  if (!generator.sources.some(exists)) return [];
  return Array.from(generator.samples(read, exists), ([name, text]) => {
    const file = 'spec/samples/' + name;
    if (exists(file)) throw new Error(`${file} 既是手写文件，又由 tools/format-samples.js 生成，请只保留一处。`);
    return [file, text];
  });
}
module.exports = { sources, samples, generatedSamples, formatted, rowValues, readColumns };
