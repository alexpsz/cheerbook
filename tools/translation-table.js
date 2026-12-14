'use strict';
// A translation table, i18n/translations/<namespace>.csv, holds one namespace in every language:
//   key,form,zh-Hans,en,ja,ko,en.src,ja.src,ko.src
//   ,status,reviewed,machine,machine,machine,,,
// The second row gives each language's review status. Each later row is one message, or one plural form or list item
// of it (form: blank, a plural category, or a list index from 0). After the text columns, each translated language has
// its own <locale>.src column: the Chinese revision (sha256: and the first 8 hex digits of the SHA-256 of the Chinese
// value) that this language's text was reviewed against. Write it once per message, on any of its rows, and only for a
// language that has text. One language's revision never vouches for another, so a translation goes stale on its own.
const crypto = require('node:crypto');
const { LOCALES, SOURCE_LOCALE, PLURAL_CATEGORIES } = require('../lib/i18n');
function readRows(text) {
  // Keep quoted commas and newlines. Decode doubled quotes as one.
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n?|\n|$)/gy;
  if (text.startsWith('\uFEFF')) field.lastIndex = 1;
  const rows = [];
  let row = [];
  while (field.lastIndex < text.length || row.length) {
    const match = field.exec(text);
    if (!match) throw new Error(`第 ${rows.length + 1} 条记录的引号或逗号有误`);
    row.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (match[3] !== ',') {
      rows.push(row);
      row = [];
    }
  }
  return rows;
}
function formatRows(rows) {
  const quote = text => (/[",\r\n]|^\s|\s$/u.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text);
  return rows.map(row => row.map(quote).join(',')).join('\n') + '\n';
}
/** Blank cells omit that form in that language. A deliberately empty text is \e. Double a leading backslash. */
function textCell(raw) {
  if (raw === '\\e') return '';
  return raw.startsWith('\\\\') ? raw.slice(1) : raw;
}
function messageValue(forms, where) {
  if (forms.has('')) {
    if (forms.size === 1) return forms.get('');
  } else if ([...forms.keys()].every(form => PLURAL_CATEGORIES.includes(form))) {
    return Object.fromEntries(forms);
  } else {
    const items = [...forms].sort(([a], [b]) => Number(a) - Number(b));
    if (items.every(([form], index) => form === String(index))) return items.map(([, text]) => text);
  }
  throw new Error(`${where} 的 form 须为空、复数类别或从 0 起连续的列表下标`);
}
/** The first 8 hex digits of the SHA-256 of a Chinese value: the revision a translation is reviewed against. */
const sourceHash = value =>
  crypto
    .createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex')
    .slice(0, 8);
const revisionColumn = locale => locale + '.src';
/** A spreadsheet must keep leading zeroes and hashes that look like scientific notation. */
const revisionCell = hash => 'sha256:' + hash;
function reviewRevision(raw, where) {
  if (!raw.startsWith('sha256:')) {
    throw new Error(`${where} 须以 sha256: 开头`);
  }
  return raw.slice(7);
}
function tableColumns(locales) {
  const translations = locales.filter(locale => locale !== SOURCE_LOCALE);
  return ['key', 'form', ...locales, ...translations.map(revisionColumn)];
}
function readLocales(header) {
  const named = header.slice(2).filter(column => !column.endsWith('.src'));
  const locales = named.filter((locale, i) => LOCALES.includes(locale) && named.indexOf(locale) === i);
  const layout = tableColumns(locales.length ? locales : LOCALES).join(',');
  if (!locales.length || locales.length !== named.length || header.join(',') !== layout) {
    throw new Error(
      `表头须写成 ${layout}：先写各语言的文字栏（${LOCALES.join('、')}），再为每种译文语言写一栏 <语言>.src`
    );
  }
  return locales;
}
function readMeta(statuses, header, locales) {
  const revisions = statuses.slice(2 + locales.length);
  if (statuses.length !== header.length || statuses[0] || statuses[1] !== 'status' || revisions.some(Boolean)) {
    throw new Error('第二行须在 status 后填写各语言的校对状态，版本栏留空');
  }
  return Object.fromEntries(locales.map((locale, i) => [locale, { locale, status: statuses[2 + i] }]));
}
function missingRevision(key, locale, chinese) {
  const value =
    chinese === undefined
      ? 'sha256: 加中文原文 SHA-256 的前 8 位'
      : '按现在的中文审核过就填 ' + revisionCell(sourceHash(chinese));
  return `${key} 的 ${locale} 有译文，请在 ${revisionColumn(locale)} 填它审核时对应的中文版本（${value}）`;
}
/** Chinese as written; each translation as { text, src } with the revision recorded for that language. */
function readMessage(key, { forms, revisions }, locales) {
  const message = {};
  for (const locale of locales) {
    if (forms.get(locale).size) {
      message[locale] = messageValue(forms.get(locale), key + ' ' + locale);
    }
  }
  for (const locale of locales) {
    if (locale === SOURCE_LOCALE) {
      continue;
    }
    const src = revisions.get(locale);
    if (!Object.hasOwn(message, locale)) {
      if (src !== undefined) {
        throw new Error(`${key} 的 ${locale} 没有译文，${revisionColumn(locale)} 留空`);
      }
      continue;
    }
    if (src === undefined) {
      throw new Error(missingRevision(key, locale, message[SOURCE_LOCALE]));
    }
    message[locale] = { text: message[locale], src };
  }
  return message;
}
function readTable(text) {
  const [header = [], statuses = [], ...rows] = readRows(text);
  const locales = readLocales(header);
  const meta = readMeta(statuses, header, locales);
  const translations = locales.filter(locale => locale !== SOURCE_LOCALE);
  const groups = new Map();
  for (const row of rows) {
    const [key, form] = row;
    if (!key || row.length !== header.length) {
      throw new Error(`${key || '空键'} 须有词条名称，列数须与表头相同`);
    }
    if (!groups.has(key)) {
      groups.set(key, { forms: new Map(locales.map(locale => [locale, new Map()])), revisions: new Map() });
    }
    const group = groups.get(key);
    locales.forEach((locale, i) => {
      const raw = row[2 + i];
      const forms = group.forms.get(locale);
      if (!raw) {
        return;
      }
      if (forms.has(form)) {
        throw new Error(`${key} 的 ${locale} 重复填写 ${form || '文字'}`);
      }
      forms.set(form, textCell(raw));
    });
    translations.forEach((locale, i) => {
      const raw = row[2 + locales.length + i];
      const column = revisionColumn(locale);
      if (!raw) {
        return;
      }
      if (group.revisions.has(locale)) {
        throw new Error(`${key} 的 ${column} 重复：每个词条只在一行填写`);
      }
      group.revisions.set(locale, reviewRevision(raw, `${key} 的 ${column}`));
    });
  }
  const messages = {};
  for (const [key, group] of groups) {
    messages[key] = readMessage(key, group, locales);
  }
  return { meta, messages };
}
module.exports = { readRows, formatRows, readTable, sourceHash, revisionColumn, revisionCell };
