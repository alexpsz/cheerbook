'use strict';
const { readRows } = require('./translation-table');
const name = 'glossary.csv',
  table = 'i18n/' + name;
/** A concept and all its translations share a row. A vertical bar separates alternatives in a list. */ function readTerms(
  text,
  locales
) {
  const [labels, ...rows] = readRows(text),
    concept = ['id', 'zh', 'zhAlt', 'pos', 'context', 'definition'],
    translation = ['term', 'alt', 'forbidden', 'note'];
  const review = ['status', 'confidence', 'note'],
    columns = [...concept, ...locales.flatMap(code => translation.map(key => code + '.' + key)), ...review];
  if (!rows.length || JSON.stringify(labels) !== JSON.stringify(columns))
    throw new Error(table + ' 请保留完整的表头和术语。');
  const ids = new Set();
  return rows.map((row, i) => {
    const [id] = row,
      where = table + ':' + (i + 2) + ' ' + id;
    if (!id || ids.has(id) || row.length !== columns.length)
      throw new Error(where + ' 概念编号须唯一，列数须与表头相同。');
    ids.add(id);
    let column = 0;
    const fields = keys =>
      Object.fromEntries(
        keys.flatMap(key => {
          const cell = row[column++];
          if (!cell) return [];
          return [[key, ['zhAlt', 'context', 'alt', 'forbidden'].includes(key) ? cell.split('|') : cell]];
        })
      );
    const main = fields(concept);
    if (!main.zh?.trim() || !main.definition?.trim()) throw new Error(where + ' 请补全中文名称和定义。');
    const entries = Object.fromEntries(
      locales.map(code => {
        const entry = fields(translation);
        if (!entry.term?.trim()) throw new Error(where + ' 请补全 ' + code + ' 译法。');
        return [code, entry];
      })
    );
    return { ...main, ...entries, ...fields(review) };
  });
}
function expandGlossary(source, csv) {
  if (typeof source?.terms === 'string' || csv !== undefined) {
    if (source?.terms !== name || csv === undefined || source.concepts || source.translations || source.defaults)
      throw new Error(table + ' 须与指向它的 glossary.json 一起使用，不能另写一份译文。');
    return { ...source, terms: readTerms(csv, source.meta.locales) };
  }
  if (!source || !Object.hasOwn(source, 'concepts')) return source; // Published terms are complete. Older dictionaries were per language.
  const { defaults, concepts, translations, ...header } = source,
    locales = header.meta.locales;
  for (const [locale, rows] of Object.entries(translations)) {
    if (!locales.includes(locale)) throw new Error(`术语表：meta.locales 没有语言 ${locale}`);
    for (const id of Object.keys(rows))
      if (!Object.hasOwn(concepts, id)) throw new Error(`术语表：${locale} 引用了未知概念 ${id}`);
  }
  const terms = Object.entries(concepts).map(([id, concept]) => {
    const { zh, zhAlt, pos, context, definition, status, confidence, ...extra } = { ...defaults, ...concept };
    const entries = Object.fromEntries(
      locales.map(locale => {
        if (!Object.hasOwn(translations[locale] || {}, id)) throw new Error(`术语表：${id} 缺少 ${locale} 译法`);
        return [locale, translations[locale][id]];
      })
    );
    return {
      id,
      ...(zhAlt === undefined ? { zh } : { zh, zhAlt }),
      pos,
      context,
      definition,
      ...entries,
      status,
      confidence,
      ...extra,
    };
  });
  return { ...header, terms };
}
module.exports = { expandGlossary, table };
